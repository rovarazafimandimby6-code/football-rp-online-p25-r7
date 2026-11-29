import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ClubFinanceStore } from '../src/p27-club-finance.js';

const strictId = (value, max = 100) =>
  typeof value === 'string' && value.length > 0 && value.length <= max &&
  value.trim() === value && !/[<>\u0000-\u001f\u007f]/.test(value) ? value : null;
const safeAmount = value => Number.isSafeInteger(value) && value > 0 && value <= 1_000_000_000 ? value : null;

/**
 * Coordinates payments that cross the club and player stores.
 * The durable journal makes club debits and player credits replay-safe.
 */
export class P27EconomySettlementService {
  constructor(directory, { clubFinanceService, progressionStore, now = () => Date.now() } = {}) {
    if (!clubFinanceService?.store || !progressionStore) throw new Error('ECONOMY_SETTLEMENT_DEPENDENCIES_REQUIRED');
    this.directory = path.resolve(directory);
    mkdirSync(this.directory, { recursive: true });
    this.file = path.join(this.directory, 'player-payments.json');
    this.clubFinanceService = clubFinanceService;
    this.progressionStore = progressionStore;
    this.now = now;
    this.state = this.load();
  }

  load() {
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8'));
      if (parsed?.version !== 1 || !Array.isArray(parsed.payments)) throw new Error('bad schema');
      const ids = new Set();
      for (const item of parsed.payments) {
        if (!item || !strictId(item.id) || ids.has(item.id) || !strictId(item.clubId, 80) ||
            !strictId(item.accountId, 64) || safeAmount(item.amount) === null ||
            !['wages', 'player-bonus'].includes(item.category) ||
            !Number.isSafeInteger(item.createdAt) || item.createdAt < 0 ||
            typeof item.debitPosted !== 'boolean' || typeof item.creditPosted !== 'boolean' ||
            !['pending', 'completed'].includes(item.status)) {
          throw new Error('bad payment');
        }
        ids.add(item.id);
      }
      return parsed;
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('ECONOMY_PAYMENT_JOURNAL_CORRUPT');
      const initial = { version: 1, payments: [] };
      if (!this.persist(initial)) throw new Error('ECONOMY_PAYMENT_JOURNAL_INITIALIZATION_FAILED');
      return initial;
    }
  }

  persist(next = this.state) {
    const temporary = `${this.file}.${process.pid}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 });
      renameSync(temporary, this.file);
      this.state = next;
      return true;
    } catch {
      try { unlinkSync(temporary); } catch {}
      return false;
    }
  }

  payPlayerFromClub({ paymentId, clubId, accountId, amount, category = 'player-bonus', description = 'Prime versée par le club', createdAt = null } = {}) {
    const id = strictId(paymentId, 60), club = strictId(clubId, 48), account = strictId(accountId, 64);
    const value = safeAmount(amount);
    if (!id || !club || !account || value === null || !['wages', 'player-bonus'].includes(category) ||
        typeof description !== 'string' || (createdAt !== null && (!Number.isSafeInteger(createdAt) || createdAt < 0))) {
      return { ok: false, reason: 'invalid-player-payment' };
    }
    const safeDescription = description.replace(/[<>]/g, '').replace(/[\\x00-\\x1f\\x7f]/g, '').slice(0, 120);
    let record = this.state.payments.find(item => item.id === id);
    const timestamp = createdAt === null ? (record?.createdAt ?? this.now()) : createdAt;
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) return { ok:false, reason:'invalid-payment-time' };
    if (record && (record.clubId !== club || record.accountId !== account || record.amount !== value ||
        record.category !== category || record.description !== safeDescription || record.createdAt !== timestamp)) {
      return { ok: false, reason: 'payment-id-conflict' };
    }
    if (!record) {
      const next = structuredClone(this.state);
      record = { id, clubId: club, accountId: account, amount: value, category,
        description:safeDescription,
        createdAt:timestamp, debitPosted: false, creditPosted: false, status: 'pending' };
      next.payments.push(record);
      if (!this.persist(next)) return { ok: false, reason: 'journal-persistence-failed', stage: 'prepare' };
      record = this.state.payments.find(item => item.id === id);
    }

    const debit = this.clubFinanceService.store.post(club, {
      id: `player-payment-out-${id}`, category, amount: value, direction: 'expense',
      description: record.description, createdAt:timestamp, referenceId: id
    });
    if (!debit.ok) return { ok: false, reason: debit.reason, stage: 'club-debit', pending: true };
    if (!record.debitPosted) {
      const next = structuredClone(this.state);
      next.payments.find(item => item.id === id).debitPosted = true;
      if (!this.persist(next)) return { ok: false, reason: 'journal-persistence-failed', stage: 'debit-checkpoint', pending: true };
      record = this.state.payments.find(item => item.id === id);
    }

    let credit;
    try {
      credit = this.progressionStore.creditCoins(account, {
        transactionId: `club-payment-in-${id}`, amount: value
      });
    } catch (error) {
      return { ok:false, reason:String(error?.message || 'player-credit-failed'), stage:'player-credit', pending:true };
    }
    if (!credit.ok) return { ok: false, reason: credit.reason, stage: 'player-credit', pending: true };
    const next = structuredClone(this.state);
    const completed = next.payments.find(item => item.id === id);
    completed.debitPosted = true;
    completed.creditPosted = true;
    completed.status = 'completed';
    if (!this.persist(next)) return { ok: false, reason: 'journal-persistence-failed', stage: 'completion-checkpoint', pending: true };
    return { ok: true, duplicate: debit.duplicate === true && credit.duplicate === true,
      payment: structuredClone(this.state.payments.find(item => item.id === id)),
      clubBalance: this.clubFinanceService.store.balance(club),
      playerBalance: credit.progression.coins };
  }

  retryPendingPayments() {
    const pending = this.state.payments.filter(item => item.status !== 'completed');
    let completed = 0;
    const failed = [];
    for (const item of pending) {
      const result = this.payPlayerFromClub({
        paymentId: item.id, clubId: item.clubId, accountId: item.accountId,
        amount: item.amount, category: item.category,
        description: item.description, createdAt: item.createdAt
      });
      if (result.ok) completed++;
      else failed.push({ paymentId: item.id, reason: result.reason, stage: result.stage || null });
    }
    return { ok: failed.length === 0, attempted: pending.length, completed, failed };
  }

  recordClubReward({ rewardId, clubId, amount, category = 'competition-prize', description = 'Récompense collective', createdAt = null } = {}) {
    const id = strictId(rewardId, 66), club = strictId(clubId, 48), value = safeAmount(amount);
    if (!id || !club || value === null || !['competition-prize', 'matchday', 'ticketing', 'other'].includes(category) ||
        typeof description !== 'string' || (createdAt !== null && (!Number.isSafeInteger(createdAt) || createdAt < 0))) {
      return { ok: false, reason: 'invalid-club-reward' };
    }
    const entryId = `club-reward-${id}`;
    const prior = this.clubFinanceService.store.getAccount(club)?.entries.find(entry => entry.id === entryId);
    const timestamp = createdAt === null ? (prior?.createdAt ?? this.now()) : createdAt;
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) return { ok:false, reason:'invalid-reward-time' };
    const result = this.clubFinanceService.store.post(club, {
      id:entryId, category, amount:value, direction:'income',
      description:description.replace(/[<>]/g, '').replace(/[\x00-\x1f\x7f]/g, '').slice(0,120),
      createdAt:timestamp, referenceId:id
    });
    return result.ok ? { ok: true, duplicate: result.duplicate === true, account: result.account } : result;
  }

  recordCompetitionPrize({ prizeId, clubId, amount, description = 'Prime de compétition', createdAt = null } = {}) {
    return this.recordClubReward({
      rewardId:prizeId, clubId, amount, category:'competition-prize', description, createdAt
    });
  }

  recordMatchdayRevenue({ revenueId, clubId, attendance, averageTicketPrice, createdAt = null } = {}) {
    const calculation = ClubFinanceStore.calculateMatchdayRevenue({ attendance, averageTicketPrice });
    if (!calculation.ok) return calculation;
    if (calculation.revenue === 0) return { ok:true, skipped:true, revenue:0 };
    const result = this.recordClubReward({
      rewardId:revenueId, clubId, amount:calculation.revenue,
      category:'matchday', description:'Recettes de billetterie', createdAt
    });
    return { ...result, revenue:calculation.revenue };
  }

  payValidatedContractBonus({ bonusId, clubId, accountId, amount, objectiveValidated = false, createdAt = null } = {}) {
    if (objectiveValidated !== true) return { ok:false, reason:'bonus-objective-not-validated' };
    if (!strictId(bonusId, 45)) return { ok:false, reason:'invalid-bonus-id' };
    return this.payPlayerFromClub({
      paymentId:`contract-bonus-${bonusId}`, clubId, accountId, amount,
      category:'player-bonus', description:'Prime contractuelle validée', createdAt
    });
  }

  audit() {
    const issues = [];
    const ids = new Set();
    for (const payment of this.state.payments) {
      if (ids.has(payment.id)) issues.push({ type: 'duplicate-payment-id', paymentId: payment.id });
      ids.add(payment.id);
      const account = this.clubFinanceService.store.getAccount(payment.clubId);
      const debit = account?.entries.find(entry => entry.id === `player-payment-out-${payment.id}`);
      const player = this.progressionStore.get(payment.accountId);
      const credit = player.coinTransactions.find(entry => entry.id === `club-payment-in-${payment.id}`);
      if (payment.debitPosted !== Boolean(debit)) issues.push({ type: 'payment-debit-checkpoint-mismatch', paymentId: payment.id });
      if (payment.creditPosted !== Boolean(credit)) issues.push({ type: 'payment-credit-checkpoint-mismatch', paymentId: payment.id });
      if (debit && (debit.amount !== payment.amount || debit.direction !== 'expense' ||
          debit.category !== payment.category || debit.referenceId !== payment.id ||
          debit.createdAt !== payment.createdAt || debit.description !== payment.description))
        issues.push({ type: 'payment-debit-entry-invalid', paymentId: payment.id });
      if (credit && (credit.amount !== payment.amount || credit.direction !== 'credit'))
        issues.push({ type: 'payment-credit-entry-invalid', paymentId: payment.id });
      if (payment.status === 'completed' && (!debit || !credit)) issues.push({ type: 'completed-payment-incomplete', paymentId: payment.id });
    }
    // A ledger entry without a durable settlement record cannot be safely
    // retried or explained; report it instead of silently adopting it.
    for (const [clubId, account] of this.clubFinanceService.store.accounts) {
      for (const entry of account.entries || []) {
        if (!entry.id.startsWith('player-payment-out-')) continue;
        const paymentId = entry.id.slice('player-payment-out-'.length);
        const payment = this.state.payments.find(item => item.id === paymentId);
        if (!payment) issues.push({ type:'orphan-player-payment-debit', clubId, entryId:entry.id });
        else if (payment.clubId !== clubId)
          issues.push({ type:'player-payment-debit-account-mismatch', clubId, paymentId, expectedClubId:payment.clubId });
      }
    }
    for (const player of this.progressionStore.state?.players || []) {
      for (const tx of player.progression?.coinTransactions || []) {
        if (!tx.id.startsWith('club-payment-in-')) continue;
        const paymentId = tx.id.slice('club-payment-in-'.length);
        const payment = this.state.payments.find(item => item.id === paymentId);
        if (!payment) issues.push({ type:'orphan-player-payment-credit', accountId:player.accountId, transactionId:tx.id });
        else if (payment.accountId !== player.accountId)
          issues.push({ type:'player-payment-credit-account-mismatch', accountId:player.accountId, paymentId, expectedAccountId:payment.accountId });
      }
    }
    return { ok: issues.length === 0, payments: this.state.payments.length, pending: this.state.payments.filter(item => item.status !== 'completed').length, issues };
  }
}
