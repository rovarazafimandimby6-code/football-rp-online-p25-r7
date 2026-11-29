const INCOME_CATEGORIES = new Set([
  'ticketing', 'sponsorship', 'competition-prize', 'transfer-income', 'other-income'
]);
const EXPENSE_CATEGORIES = new Set([
  'salary', 'player-bonus', 'transfer-fee', 'operating-cost', 'other-expense'
]);

/**
 * Replays an explicit set of club cashflow events against the current club
 * opening balances. It does not create fictional salaries, rewards or prices:
 * every amount must come from the scenario or a real game-service event.
 *
 * Expenses that cannot be fully covered are marked unpaid and do not create
 * an overdraft. This makes liquidity risk visible without silently inventing
 * a credit facility.
 */
export function simulateP27SeasonCashflow({ clubs, events = [] } = {}) {
  if (!Array.isArray(clubs) || !Array.isArray(events)) {
    return { ok: false, reason: 'invalid-simulation-input' };
  }
  const accounts = new Map();
  for (const club of clubs) {
    if (!club || typeof club.id !== 'string' || !club.id.trim() ||
        accounts.has(club.id) || !['D1', 'D2', 'D3', 'D4', 'D5'].includes(club.division) ||
        !Number.isSafeInteger(club.budget) || club.budget < 0) {
      return { ok: false, reason: 'invalid-club-record', clubId: club?.id ?? null };
    }
    accounts.set(club.id, {
      clubId: club.id, division: club.division, openingBalance: club.budget,
      balance: club.budget, income: 0, expensesPaid: 0, expensesUnpaid: 0,
      paidEvents: 0, unpaidEvents: 0, lowestBalance: club.budget
    });
  }
  if (!accounts.size) return { ok: false, reason: 'empty-club-catalogue' };

  const ids = new Set();
  const ordered = events.map((event, index) => ({ event, index })).sort((a, b) =>
    a.event?.createdAt - b.event?.createdAt || a.index - b.index
  );
  const ledger = [];
  for (const { event } of ordered) {
    const category = event?.category;
    const direction = INCOME_CATEGORIES.has(category) ? 'income'
      : EXPENSE_CATEGORIES.has(category) ? 'expense' : null;
    const account = accounts.get(event?.clubId);
    if (!event || typeof event.id !== 'string' || !event.id.trim() || ids.has(event.id) ||
        !account || !direction || event.direction !== direction ||
        !Number.isSafeInteger(event.amount) || event.amount <= 0 ||
        !Number.isSafeInteger(event.createdAt) || event.createdAt < 0) {
      return { ok: false, reason: 'invalid-cashflow-event', eventId: event?.id ?? null };
    }
    ids.add(event.id);
    if (direction === 'income') {
      const next = account.balance + event.amount;
      if (!Number.isSafeInteger(next) || !Number.isSafeInteger(account.income + event.amount)) {
        return { ok: false, reason: 'cashflow-overflow', eventId: event.id };
      }
      const nextIncome = account.income + event.amount;
      if (!Number.isSafeInteger(nextIncome)) {
        return { ok: false, reason: 'cashflow-overflow', eventId: event.id };
      }
      account.balance = next;
      account.income = nextIncome;
      account.paidEvents++;
      ledger.push({ eventId: event.id, clubId: event.clubId, category, direction, amount: event.amount, paid: true, balanceAfter: account.balance });
      continue;
    }
    if (account.balance >= event.amount) {
      const nextExpensesPaid = account.expensesPaid + event.amount;
      if (!Number.isSafeInteger(nextExpensesPaid)) {
        return { ok: false, reason: 'cashflow-overflow', eventId: event.id };
      }
      account.balance -= event.amount;
      account.expensesPaid = nextExpensesPaid;
      account.paidEvents++;
      account.lowestBalance = Math.min(account.lowestBalance, account.balance);
      ledger.push({ eventId: event.id, clubId: event.clubId, category, direction, amount: event.amount, paid: true, balanceAfter: account.balance });
    } else {
      const nextExpensesUnpaid = account.expensesUnpaid + event.amount;
      if (!Number.isSafeInteger(nextExpensesUnpaid)) {
        return { ok: false, reason: 'cashflow-overflow', eventId: event.id };
      }
      account.expensesUnpaid = nextExpensesUnpaid;
      account.unpaidEvents++;
      ledger.push({
        eventId: event.id, clubId: event.clubId, category, direction,
        amount: event.amount, paid: false, shortfall: event.amount - account.balance,
        balanceAfter: account.balance
      });
    }
  }

  const rows = [...accounts.values()];
  const totals = {
    openingBalance: rows.reduce((sum, row) => sum + row.openingBalance, 0),
    closingBalance: rows.reduce((sum, row) => sum + row.balance, 0),
    income: rows.reduce((sum, row) => sum + row.income, 0),
    expensesPaid: rows.reduce((sum, row) => sum + row.expensesPaid, 0),
    expensesUnpaid: rows.reduce((sum, row) => sum + row.expensesUnpaid, 0),
    unpaidEvents: rows.reduce((sum, row) => sum + row.unpaidEvents, 0),
    clubsWithUnpaidExpenses: rows.filter(row => row.unpaidEvents > 0).length
  };
  if (Object.values(totals).some(value => !Number.isSafeInteger(value))) {
    return { ok: false, reason: 'cashflow-overflow' };
  }

  const divisions = {};
  for (const division of ['D1', 'D2', 'D3', 'D4', 'D5']) {
    const rows = [...accounts.values()].filter(item => item.division === division);
    if (!rows.length) continue;
    divisions[division] = {
      clubs: rows.length,
      openingBalance: rows.reduce((sum, row) => sum + row.openingBalance, 0),
      closingBalance: rows.reduce((sum, row) => sum + row.balance, 0),
      income: rows.reduce((sum, row) => sum + row.income, 0),
      expensesPaid: rows.reduce((sum, row) => sum + row.expensesPaid, 0),
      expensesUnpaid: rows.reduce((sum, row) => sum + row.expensesUnpaid, 0),
      clubsWithUnpaidExpenses: rows.filter(row => row.unpaidEvents > 0).length
    };
  }
  return {
    ok: true,
    clubCount: rows.length,
    eventCount: ledger.length,
    totals,
    divisions,
    clubs: rows.map(row => ({ ...row, solvent: row.unpaidEvents === 0 })),
    ledger,
    assumptions: [
      'Opening balances use the current club catalogue budget field and are not approved final starting balances.',
      'All event amounts are supplied by the caller; no economic rate or reward is invented.',
      'An expense that exceeds available cash is left unpaid; no overdraft or automatic loan is created.',
      'Unpaid obligations are reported separately and are not automatically paid by later income.'
    ]
  };
}

const FINANCE_CATEGORY_MAP = Object.freeze({
  sponsorship: 'sponsorship',
  ticketing: 'ticketing',
  matchday: 'ticketing',
  merchandise: 'other',
  'transfer-income': 'transfer-income',
  'transfer-expense': 'transfer-fee',
  wages: 'salary',
  'player-bonus': 'player-bonus',
  staff: 'operating-cost',
  'stadium-maintenance': 'operating-cost',
  medical: 'operating-cost',
  training: 'operating-cost',
  travel: 'operating-cost',
  'competition-prize': 'competition-prize',
  other: 'other'
});

/**
 * Adapts the real ClubFinanceStore ledger to the season simulator.
 * Loan entries are rejected because credit/repayment policy is not enabled
 * for this P27 V1 simulation and must not be silently treated as income.
 */
export function simulateP27ClubFinanceLedger({ clubs, financeStore } = {}) {
  if (!Array.isArray(clubs) || !financeStore?.accounts || !(financeStore.accounts instanceof Map)) {
    return { ok: false, reason: 'invalid-finance-store-input' };
  }
  const accounts = [...financeStore.accounts.values()];
  const accountById = new Map();
  for (const account of accounts) {
    if (!account || typeof account.clubId !== 'string' || accountById.has(account.clubId) ||
        !Number.isSafeInteger(account.openingBalance) || account.openingBalance < 0 ||
        !Array.isArray(account.entries)) {
      return { ok: false, reason: 'invalid-finance-account', clubId: account?.clubId ?? null };
    }
    accountById.set(account.clubId, account);
  }
  const scenarioClubs = [];
  const events = [];
  for (const club of clubs) {
    const account = accountById.get(club?.id);
    if (!account) return { ok: false, reason: 'finance-account-not-found', clubId: club?.id ?? null };
    scenarioClubs.push({ ...club, budget: account.openingBalance });
    for (const entry of account.entries) {
      if (entry?.category === 'loan') {
        return { ok: false, reason: 'unsupported-loan-ledger-entry', eventId: entry.id };
      }
      const mapped = FINANCE_CATEGORY_MAP[entry?.category];
      const category = mapped === 'other'
        ? (entry?.direction === 'income' ? 'other-income' : 'other-expense')
        : mapped;
      events.push({
        id: entry?.id,
        clubId: account.clubId,
        category,
        direction: entry?.direction,
        amount: entry?.amount,
        createdAt: entry?.createdAt
      });
    }
  }
  return simulateP27SeasonCashflow({ clubs: scenarioClubs, events });
}
