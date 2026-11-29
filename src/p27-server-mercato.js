const text = value => typeof value === 'string' ? value : '';
const finiteAmount = value => Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0;
const dateValue = value => {
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};

export function buildP27ServerMercatoView(payload, clubs = []) {
  const career = payload?.career;
  if (!career || typeof career !== 'object' || Array.isArray(career)
    || typeof career.playerId !== 'string'
    || !Array.isArray(career.offers) || !Array.isArray(career.history)
    || !Array.isArray(career.loanOffers) || !Array.isArray(career.loanHistory)
    || typeof career.transferWindowOpen !== 'boolean'
    || !(career.contract === null || (career.contract && typeof career.contract === 'object' && !Array.isArray(career.contract)))) {
    return { ok: false, reason: 'invalid-server-career' };
  }
  const names = new Map((Array.isArray(clubs) ? clubs : []).filter(club => club && typeof club.id === 'string')
    .map(club => [club.id, text(club.name) || club.id]));
  const contract = career.contract ? {
    clubId: text(career.contract.clubId),
    salary: finiteAmount(career.contract.salary),
    signedAt: dateValue(career.contract.signedAt),
    expiresAt: dateValue(career.contract.expiresAt),
    status: text(career.contract.status),
    loan: career.contract.loan && typeof career.contract.loan === 'object' ? {
      status: text(career.contract.loan.status),
      parentClubId: text(career.contract.loan.parentClubId),
      expiresAt: dateValue(career.contract.loan.expiresAt)
    } : null
  } : null;
  if (contract && (!contract.clubId || !contract.signedAt || !contract.expiresAt)) {
    return { ok: false, reason: 'invalid-server-contract' };
  }
  const offers = career.offers.filter(item => item && typeof item.id === 'string').map(item => ({
    id: item.id, clubId: text(item.fromClubId), clubName: names.get(item.fromClubId) || text(item.fromClubName) || text(item.fromClubId),
    salary: finiteAmount(item.salary), fee: finiteAmount(item.fee), status: text(item.status),
    expiresAt: dateValue(item.expiresAt)
  }));
  const loanOffers = career.loanOffers.filter(item => item && typeof item.id === 'string').map(item => ({
    id: item.id, clubId: text(item.toClubId), clubName: names.get(item.toClubId) || text(item.toClubName) || text(item.toClubId),
    durationDays: finiteAmount(item.durationDays), status: text(item.status), expiresAt: dateValue(item.expiresAt)
  }));
  const history = career.history.slice(-30).reverse().map(item => ({
    type: text(item.type), at: dateValue(item.at), clubId: text(item.clubId),
    fromClubId: text(item.fromClubId), toClubId: text(item.toClubId),
    amount: finiteAmount(item.amount), salary: finiteAmount(item.salary), fee: finiteAmount(item.fee)
  }));
  const loanHistory = career.loanHistory.slice(-20).reverse().map(item => ({
    type: text(item.type), at: dateValue(item.at), fromClubId: text(item.fromClubId),
    toClubId: text(item.toClubId), durationDays: finiteAmount(item.durationDays)
  }));
  return {
    ok: true,
    playerId: career.playerId,
    wallet: finiteAmount(career.wallet),
    clubId: text(career.clubId) || null,
    clubName: names.get(career.clubId) || text(career.clubId) || 'Sans club',
    contract,
    transferWindowOpen: career.transferWindowOpen,
    offers,
    pendingOffers: offers.filter(item => item.status === 'pending'),
    loanOffers,
    pendingLoanOffers: loanOffers.filter(item => item.status === 'pending'),
    history,
    loanHistory,
    rosterSyncPending: finiteAmount(payload.rosterSync?.pending)
  };
}
