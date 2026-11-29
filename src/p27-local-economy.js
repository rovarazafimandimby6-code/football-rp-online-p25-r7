import { ClubFinanceStore } from './p27-club-finance.js';

const validId = (value, max = 80) => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max;
const safeAmount = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

/** Lightweight offline economy using the same club ledger rules as the server. */
export class P27LocalEconomy {
  constructor({ storage = null, clubs = [], playerWallet, storageKey = 'p27-local-club-finance' } = {}) {
    if (!playerWallet?.creditCoins || !Array.isArray(clubs)) throw new Error('LOCAL_ECONOMY_DEPENDENCIES_REQUIRED');
    this.playerWallet = playerWallet;
    this.store = new ClubFinanceStore(storage, storageKey);
    this.bootstrap(clubs);
  }

  bootstrap(clubs) {
    let created = 0;
    for (const club of clubs) {
      if (!validId(club?.id)) continue;
      const opening = safeAmount(club.budget);
      if (opening === null) continue;
      const result = this.store.openAccount(club.id, opening);
      if (result.ok && result.created) created++;
    }
    return { clubs:clubs.length, accounts:this.store.listAccounts().length, created };
  }

  payPlayerSalary({ contract, amount, transactionId, paidThrough } = {}) {
    const clubId = contract?.clubId;
    const value = safeAmount(amount);
    if (!validId(clubId, 48) || !this.store.getAccount(clubId) || value === null ||
        !validId(transactionId, 62) || !Number.isSafeInteger(paidThrough) || paidThrough < 0) {
      return { ok:false, reason:'invalid-player-salary' };
    }
    if (value === 0) return { ok:true, skipped:true };
    const debit = this.store.post(clubId, {
      id:`player-salary-out-${transactionId}`, category:'wages', amount:value,
      direction:'expense', description:'Salaire hebdomadaire du joueur',
      createdAt:paidThrough, referenceId:transactionId
    });
    if (!debit.ok) return { ok:false, reason:debit.reason, stage:'club-debit' };
    const credit = this.playerWallet.creditCoins({
      transactionId:`player-salary-in-${transactionId}`, amount:value
    });
    if (!credit.ok) return { ok:false, reason:credit.reason, stage:'player-credit', pending:true };
    return {
      ok:true, duplicate:debit.duplicate === true && credit.duplicate === true,
      amount:value, clubBalance:debit.account.balance,
      playerBalance:credit.progression.coins
    };
  }

  settleTransferFee({ fromClubId, toClubId, amount, transactionId, createdAt = null } = {}) {
    const value = safeAmount(amount);
    if (!validId(fromClubId, 48) || !validId(toClubId, 48) || fromClubId === toClubId ||
        !validId(transactionId, 62) || value === null || (createdAt !== null && (!Number.isSafeInteger(createdAt) || createdAt < 0)) ||
        !this.store.getAccount(fromClubId) || !this.store.getAccount(toClubId)) {
      return { ok:false, reason:'invalid-club-transfer' };
    }
    if (value === 0) return { ok:true, skipped:true };
    const debitId = `transfer-fee-out-${transactionId}`;
    const prior = this.store.getAccount(fromClubId)?.entries.find(entry => entry.id === debitId);
    const timestamp = createdAt === null ? (prior?.createdAt ?? Date.now()) : createdAt;
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) return { ok:false, reason:'invalid-transfer-time' };
    const debit = this.store.post(fromClubId, {
      id:debitId, category:'transfer-expense',
      amount:value, direction:'expense', description:'Indemnité de transfert versée',
      createdAt:timestamp, referenceId:transactionId
    });
    if (!debit.ok) return { ok:false, reason:debit.reason, stage:'debit' };
    const credit = this.store.post(toClubId, {
      id:`transfer-fee-in-${transactionId}`, category:'transfer-income',
      amount:value, direction:'income', description:'Indemnité de transfert reçue',
      createdAt:timestamp, referenceId:transactionId
    });
    if (!credit.ok) return { ok:false, reason:credit.reason, stage:'credit', pending:true };
    return { ok:true, duplicate:debit.duplicate === true && credit.duplicate === true,
      fromBalance:debit.account.balance, toBalance:credit.account.balance };
  }

  recordClubReward({ rewardId, clubId, amount, category = 'competition-prize', description = 'Récompense collective', createdAt = null } = {}) {
    if (!validId(rewardId, 66) || !validId(clubId, 48) || safeAmount(amount) === null || amount <= 0 ||
        !['competition-prize','matchday','ticketing','other'].includes(category) ||
        (createdAt !== null && (!Number.isSafeInteger(createdAt) || createdAt < 0))) return { ok:false, reason:'invalid-club-reward' };
    const entryId = `club-reward-${rewardId}`;
    const prior = this.store.getAccount(clubId)?.entries.find(entry => entry.id === entryId);
    const timestamp = createdAt === null ? (prior?.createdAt ?? Date.now()) : createdAt;
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) return { ok:false, reason:'invalid-reward-time' };
    const result = this.store.post(clubId, {
      id:entryId, category, amount, direction:'income',
      description:String(description).replace(/[<>]/g,'').replace(/[\x00-\x1f\x7f]/g,'').slice(0,120),
      createdAt:timestamp, referenceId:rewardId
    });
    return result.ok ? { ok:true, duplicate:result.duplicate === true, account:result.account } : result;
  }

  recordMatchdayRevenue({ revenueId, clubId, attendance, averageTicketPrice, createdAt = null } = {}) {
    const calculation = ClubFinanceStore.calculateMatchdayRevenue({ attendance, averageTicketPrice });
    if (!calculation.ok) return calculation;
    if (calculation.revenue === 0) return { ok:true, skipped:true, revenue:0 };
    const result = this.recordClubReward({
      rewardId:revenueId, clubId, amount:calculation.revenue, category:'matchday',
      description:'Recettes de billetterie', createdAt
    });
    return { ...result, revenue:calculation.revenue };
  }

  getClubSummary(clubId) {
    const account = this.store.getAccount(clubId);
    if (!account) return null;
    return {
      clubId:account.clubId, balance:account.balance,
      totalIncome:account.totalIncome, totalExpenses:account.totalExpenses,
      weeklyPayroll:account.entries.filter(entry => entry.category === 'wages' && entry.direction === 'expense')
        .reduce((sum, entry) => sum + entry.amount, 0),
      recentEntries:account.entries.slice(-30)
    };
  }
}
