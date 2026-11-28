import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  calculateP27SponsorMilestones,
  isP27SponsorEligible,
  getP27Sponsor,
  splitP27SponsorBudget
} from './p27-sponsorship-rules.js';

const safeId = (value, max = 96) => typeof value === 'string' && value.length > 0 &&
  value.length <= max && value.trim() === value && !/[<>\u0000-\u001f\u007f]/.test(value) ? value : null;
const positiveAmount = value => Number.isSafeInteger(value) && value > 0 && value <= 1_000_000_000 ? value : null;
const DIVISIONS = new Set(['D1', 'D2', 'D3', 'D4', 'D5']);
const poolFor = type => type === 'player-personal' ? 'players'
  : type === 'competition-event' ? 'competitionsAndEvents' : 'clubs';

/**
 * Server-side P27 sponsorship contracts.
 * Budget is reserved at signature; fixed payments use the approved 30/40/30
 * schedule; variable bonuses are paid only after explicit objective validation.
 */
export class P27SponsorshipService {
  constructor(directory, { clubFinanceService, progressionStore, programBudget = 0, now = () => Date.now() } = {}) {
    if (!clubFinanceService?.store || !progressionStore) throw new Error('SPONSORSHIP_DEPENDENCIES_REQUIRED');
    const allocation = splitP27SponsorBudget(programBudget);
    if (!allocation.ok) throw new Error('INVALID_SPONSOR_PROGRAM_BUDGET');
    this.directory = path.resolve(directory);
    mkdirSync(this.directory, { recursive: true });
    this.file = path.join(this.directory, 'p27-sponsorship.json');
    this.clubFinanceService = clubFinanceService;
    this.progressionStore = progressionStore;
    this.now = now;
    this.state = this.load(allocation);
  }

  load(allocation) {
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8'));
      if (parsed?.version !== 1 || !Number.isSafeInteger(parsed.totalBudget) ||
          !parsed.remainingBudget || !Array.isArray(parsed.contracts) || !Array.isArray(parsed.eventPayments) ||
          ['clubs', 'players', 'competitionsAndEvents'].some(key =>
            !Number.isSafeInteger(parsed.remainingBudget[key]) || parsed.remainingBudget[key] < 0)) {
        throw new Error('bad schema');
      }
      const ids = new Set();
      for (const contract of parsed.contracts) {
        if (!contract || !safeId(contract.id) || ids.has(contract.id) ||
            !getP27Sponsor(contract.sponsorId) || !DIVISIONS.has(contract.division) ||
            !['club-main', 'club-secondary', 'player-personal', 'competition-event'].includes(contract.contractType) ||
            !safeId(contract.recipientId) || positiveAmount(contract.fixedAmount) === null ||
            !Number.isSafeInteger(contract.bonusBudget) || contract.bonusBudget < 0 ||
            !Number.isSafeInteger(contract.remainingBonusBudget) || contract.remainingBonusBudget < 0 ||
            contract.remainingBonusBudget > contract.bonusBudget ||
            !Number.isSafeInteger(contract.signedAt) || !Number.isSafeInteger(contract.midSeasonAt) ||
            !Number.isSafeInteger(contract.endsAt) || contract.signedAt >= contract.midSeasonAt ||
            contract.midSeasonAt >= contract.endsAt || !Array.isArray(contract.payments) ||
            !Array.isArray(contract.bonuses) || !['active', 'completed'].includes(contract.status)) {
          throw new Error('bad contract');
        }
        ids.add(contract.id);
      }
      return parsed;
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('P27_SPONSORSHIP_STORE_CORRUPT');
      const initial = {
        version: 1,
        totalBudget: allocation.total,
        remainingBudget: {
          clubs: allocation.clubs,
          players: allocation.players,
          competitionsAndEvents: allocation.competitionsAndEvents
        },
        contracts: [],
        eventPayments: []
      };
      if (!this.persist(initial)) throw new Error('P27_SPONSORSHIP_STORE_INITIALIZATION_FAILED');
      return this.state;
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

  signContract({
    id, sponsorId, division, contractType, recipientId, fixedAmount,
    bonusBudget = 0, signedAt = this.now(), midSeasonAt, endsAt
  } = {}) {
    const contractId = safeId(id), recipient = safeId(recipientId);
    const sponsor = getP27Sponsor(sponsorId);
    const fixed = positiveAmount(fixedAmount);
    if (!contractId || !recipient || !sponsor || !DIVISIONS.has(division) ||
        !isP27SponsorEligible({ sponsorId, division, contractType }) || fixed === null ||
        !Number.isSafeInteger(bonusBudget) || bonusBudget < 0 || bonusBudget > 1_000_000_000 ||
        !Number.isSafeInteger(signedAt) || signedAt < 0 ||
        !Number.isSafeInteger(midSeasonAt) || !Number.isSafeInteger(endsAt) ||
        signedAt >= midSeasonAt || midSeasonAt >= endsAt) {
      return { ok: false, reason: 'invalid-sponsor-contract' };
    }
    if (contractType.startsWith('club-') && !this.clubFinanceService.store.getAccount(recipient))
      return { ok: false, reason: 'club-account-not-found' };
    if (this.state.contracts.some(item => item.id === contractId))
      return { ok: false, reason: 'sponsor-contract-id-exists' };

    const totalReserve = fixed + bonusBudget;
    if (!Number.isSafeInteger(totalReserve)) return { ok: false, reason: 'sponsor-budget-limit' };
    const pool = poolFor(contractType);
    if (this.state.remainingBudget[pool] < totalReserve)
      return { ok: false, reason: 'sponsor-budget-unavailable', pool, available: this.state.remainingBudget[pool] };

    const milestones = calculateP27SponsorMilestones(fixed);
    if (!milestones.ok) return milestones;
    const contract = {
      id: contractId, sponsorId: sponsor.id, sponsorName: sponsor.name, sponsorTier: sponsor.tier,
      division, contractType, recipientId: recipient, pool, fixedAmount: fixed,
      bonusBudget, remainingBonusBudget: bonusBudget,
      signedAt, midSeasonAt, endsAt,
      payments: milestones.payments.map(payment => ({
        milestone: payment.milestone, amount: payment.amount,
        dueAt: payment.milestone === 'activation' ? signedAt
          : payment.milestone === 'mid-season' ? midSeasonAt : endsAt,
        status: 'pending'
      })),
      bonuses: [], status: 'active'
    };
    const next = structuredClone(this.state);
    next.remainingBudget[pool] -= totalReserve;
    next.contracts.push(contract);
    if (!this.persist(next)) return { ok: false, reason: 'sponsor-persistence-failed' };
    return { ok: true, contract: structuredClone(contract), remainingBudget: { ...this.state.remainingBudget } };
  }

  postRecipientPayment(contract, paymentId, amount, createdAt, description) {
    if (amount === 0) return { ok: true, skipped: true };
    if (contract.contractType.startsWith('club-')) {
      return this.clubFinanceService.store.post(contract.recipientId, {
        id: paymentId, category: 'sponsorship', amount, direction: 'income',
        description, createdAt, referenceId: contract.id
      });
    }
    if (contract.contractType === 'player-personal') {
      return this.progressionStore.creditCoins(contract.recipientId, { transactionId: paymentId, amount });
    }
    return { ok: true, eventPayment: true };
  }

  settleDue(now = this.now()) {
    if (!Number.isSafeInteger(now) || now < 0) return { ok: false, reason: 'invalid-time', paid: 0, failed: [] };
    let paid = 0;
    const failed = [];
    for (const contractSnapshot of this.state.contracts) {
      if (contractSnapshot.status !== 'active') continue;
      for (const paymentSnapshot of contractSnapshot.payments) {
        if (paymentSnapshot.status === 'paid' || paymentSnapshot.dueAt > now) continue;
        const paymentId = `p27-sponsor-${contractSnapshot.id}-${paymentSnapshot.milestone}`;
        const result = this.postRecipientPayment(
          contractSnapshot, paymentId, paymentSnapshot.amount, paymentSnapshot.dueAt,
          `Sponsoring ${contractSnapshot.sponsorName} · ${paymentSnapshot.milestone}`
        );
        if (!result.ok) {
          failed.push({ contractId: contractSnapshot.id, milestone: paymentSnapshot.milestone, reason: result.reason || 'payment-failed' });
          continue;
        }
        const next = structuredClone(this.state);
        const contract = next.contracts.find(item => item.id === contractSnapshot.id);
        const payment = contract.payments.find(item => item.milestone === paymentSnapshot.milestone);
        payment.status = 'paid';
        payment.paidAt = now;
        if (contract.contractType === 'competition-event' && paymentSnapshot.amount > 0) {
          next.eventPayments.push({
            id: paymentId, contractId: contract.id, eventId: contract.recipientId,
            sponsorId: contract.sponsorId, amount: paymentSnapshot.amount, paidAt: now
          });
        }
        if (contract.payments.every(item => item.status === 'paid') && now >= contract.endsAt) {
          contract.status = 'completed';
          next.remainingBudget[contract.pool] += contract.remainingBonusBudget;
          contract.remainingBonusBudget = 0;
        }
        if (!this.persist(next)) {
          failed.push({ contractId: contractSnapshot.id, milestone: paymentSnapshot.milestone, reason: 'sponsor-persistence-failed' });
          continue;
        }
        paid++;
      }
    }
    return { ok: failed.length === 0, paid, failed, remainingBudget: { ...this.state.remainingBudget } };
  }

  payBonus({ contractId, bonusId, amount, objectiveValidated = false, validatedAt = this.now() } = {}) {
    const id = safeId(contractId), bonus = safeId(bonusId);
    const value = positiveAmount(amount);
    if (!id || !bonus || value === null || objectiveValidated !== true ||
        !Number.isSafeInteger(validatedAt) || validatedAt < 0) {
      return { ok: false, reason: 'sponsor-bonus-not-validated' };
    }
    const snapshot = this.state.contracts.find(item => item.id === id);
    if (!snapshot) return { ok: false, reason: 'sponsor-contract-not-found' };
    const prior = snapshot.bonuses.find(item => item.id === bonus);
    if (prior) {
      if (prior.amount !== value) return { ok: false, reason: 'sponsor-bonus-id-conflict' };
      if (prior.status === 'paid') return { ok: true, duplicate: true, bonus: structuredClone(prior) };
    } else {
      if (snapshot.status !== 'active' || snapshot.remainingBonusBudget < value)
        return { ok: false, reason: 'sponsor-bonus-budget-unavailable' };
      const next = structuredClone(this.state);
      const contract = next.contracts.find(item => item.id === id);
      contract.remainingBonusBudget -= value;
      contract.bonuses.push({ id: bonus, amount: value, validatedAt, status: 'pending' });
      if (!this.persist(next)) return { ok: false, reason: 'sponsor-persistence-failed', stage: 'reserve' };
    }
    const contract = this.state.contracts.find(item => item.id === id);
    const result = this.postRecipientPayment(
      contract, `p27-sponsor-bonus-${id}-${bonus}`, value, validatedAt,
      `Bonus sponsor ${contract.sponsorName}`
    );
    if (!result.ok) return { ok: false, reason: result.reason || 'sponsor-bonus-payment-failed', pending: true };
    const next = structuredClone(this.state);
    const completed = next.contracts.find(item => item.id === id).bonuses.find(item => item.id === bonus);
    completed.status = 'paid';
    completed.paidAt = validatedAt;
    if (contract.contractType === 'competition-event') {
      next.eventPayments.push({
        id: `p27-sponsor-bonus-${id}-${bonus}`, contractId: id,
        eventId: contract.recipientId, sponsorId: contract.sponsorId, amount: value, paidAt: validatedAt
      });
    }
    if (!this.persist(next)) return { ok: false, reason: 'sponsor-persistence-failed', stage: 'completion', pending: true };
    return { ok: true, duplicate: false, bonus: structuredClone(completed) };
  }

  getContracts({ recipientId, contractType } = {}) {
    return this.state.contracts.filter(contract =>
      (!recipientId || contract.recipientId === recipientId) &&
      (!contractType || contract.contractType === contractType)
    ).map(contract => structuredClone(contract));
  }

  audit() {
    const issues = [];
    const paidEvents = new Set();
    for (const contract of this.state.contracts) {
      const sponsor = getP27Sponsor(contract.sponsorId);
      if (!sponsor || !isP27SponsorEligible({ sponsorId: contract.sponsorId, division: contract.division, contractType: contract.contractType }))
        issues.push({ type: 'sponsor-contract-ineligible', contractId: contract.id });
      const milestones = calculateP27SponsorMilestones(contract.fixedAmount);
      if (!milestones.ok || milestones.payments.reduce((sum, item) => sum + item.amount, 0) !== contract.fixedAmount)
        issues.push({ type: 'sponsor-contract-payment-total-invalid', contractId: contract.id });
      for (const payment of contract.payments) {
        if (payment.status === 'paid') {
          const expected = `p27-sponsor-${contract.id}-${payment.milestone}`;
          if (paidEvents.has(expected)) issues.push({ type: 'sponsor-payment-duplicate', paymentId: expected });
          paidEvents.add(expected);
        }
      }
    }
    const allocation = splitP27SponsorBudget(this.state.totalBudget);
    const reserved = { clubs: 0, players: 0, competitionsAndEvents: 0 };
    for (const contract of this.state.contracts) {
      if (contract.status === 'active') {
        reserved[contract.pool] += contract.payments.filter(item => item.status === 'pending').reduce((sum, item) => sum + item.amount, 0);
        reserved[contract.pool] += contract.remainingBonusBudget;
      }
    }
    for (const key of Object.keys(reserved)) {
      if (!allocation.ok || this.state.remainingBudget[key] + reserved[key] > allocation[key])
        issues.push({ type: 'sponsor-budget-overcommitted', pool: key });
    }
    return { ok: issues.length === 0, totalBudget: this.state.totalBudget, remainingBudget: { ...this.state.remainingBudget }, contracts: this.state.contracts.length, eventPayments: this.state.eventPayments.length, issues };
  }
}
