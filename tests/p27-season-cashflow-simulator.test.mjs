import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CLUBS } from '../src/club-manager.js';
import { simulateP27SeasonCashflow, simulateP27ClubFinanceLedger } from '../server/p27-season-cashflow-simulator.js';
import { ClubFinanceStore } from '../src/p27-club-finance.js';

test('P27 cashflow : rejoue les recettes et dépenses dans l’ordre chronologique', () => {
  const club = DEFAULT_CLUBS[0];
  const report = simulateP27SeasonCashflow({
    clubs: [club],
    events: [
      { id: 'salary-1', clubId: club.id, category: 'salary', direction: 'expense', amount: 1000, createdAt: 300 },
      { id: 'ticketing-1', clubId: club.id, category: 'ticketing', direction: 'income', amount: 500, createdAt: 100 },
      { id: 'sponsor-1', clubId: club.id, category: 'sponsorship', direction: 'income', amount: 700, createdAt: 200 }
    ]
  });
  assert.equal(report.ok, true);
  assert.equal(report.eventCount, 3);
  assert.deepEqual(report.ledger.map(item => item.eventId), ['ticketing-1', 'sponsor-1', 'salary-1']);
  assert.equal(report.clubs[0].balance, club.budget + 200);
  assert.equal(report.totals.income, 1200);
  assert.equal(report.totals.expensesPaid, 1000);
  assert.equal(report.totals.expensesUnpaid, 0);
});

test('P27 cashflow : bloque une dépense non finançable sans créer de découvert', () => {
  const club = { ...DEFAULT_CLUBS[0], budget: 100 };
  const report = simulateP27SeasonCashflow({
    clubs: [club],
    events: [
      { id: 'large-wage', clubId: club.id, category: 'salary', direction: 'expense', amount: 150, createdAt: 10 },
      { id: 'later-income', clubId: club.id, category: 'ticketing', direction: 'income', amount: 500, createdAt: 20 }
    ]
  });
  assert.equal(report.ok, true);
  assert.equal(report.clubs[0].balance, 600);
  assert.equal(report.clubs[0].expensesUnpaid, 150);
  assert.equal(report.clubs[0].unpaidEvents, 1);
  assert.equal(report.clubs[0].solvent, false);
  assert.equal(report.ledger[0].paid, false);
  assert.equal(report.ledger[0].shortfall, 50);
  assert.equal(report.totals.clubsWithUnpaidExpenses, 1);
});

test('P27 cashflow : vérifie l’intégrité des événements et des clubs', () => {
  const club = DEFAULT_CLUBS[0];
  const event = { id: 'valid-1', clubId: club.id, category: 'ticketing', direction: 'income', amount: 20, createdAt: 10 };
  assert.equal(simulateP27SeasonCashflow({ clubs: [club], events: [event, event] }).reason, 'invalid-cashflow-event');
  assert.equal(simulateP27SeasonCashflow({ clubs: [club], events: [{ ...event, clubId: 'missing-club' }] }).reason, 'invalid-cashflow-event');
  assert.equal(simulateP27SeasonCashflow({ clubs: [club], events: [{ ...event, direction: 'expense' }] }).reason, 'invalid-cashflow-event');
});

test('P27 cashflow : refuse les catalogues de clubs dupliqués ou les entrées mal formées', () => {
  const club = DEFAULT_CLUBS[0];
  assert.equal(simulateP27SeasonCashflow({ clubs: [club, club] }).reason, 'invalid-club-record');
  assert.equal(simulateP27SeasonCashflow({ clubs: [], events: [] }).reason, 'empty-club-catalogue');
  assert.equal(simulateP27SeasonCashflow({ clubs: [club], events: null }).reason, 'invalid-simulation-input');
});

test('P27 cashflow : inclut les 156 clubs et restitue les agrégats par division', () => {
  const report = simulateP27SeasonCashflow({ clubs: DEFAULT_CLUBS });
  assert.equal(report.ok, true);
  assert.equal(report.clubCount, 156);
  assert.deepEqual(Object.fromEntries(Object.entries(report.divisions).map(([id, row]) => [id, row.clubs])), {
    D1: 16, D2: 20, D3: 24, D4: 32, D5: 64
  });
  assert.equal(report.totals.openingBalance, report.totals.closingBalance);
  assert.equal(report.totals.income, 0);
  assert.equal(report.totals.expensesPaid, 0);
  assert.equal(report.totals.expensesUnpaid, 0);
});

test('P27 cashflow : adapte les écritures réelles de ClubFinanceStore sans inventer de montants', () => {
  const club = DEFAULT_CLUBS[0];
  const storage = {
    value: null,
    getItem() { return this.value; },
    setItem(_key, value) { this.value = value; }
  };
  const financeStore = new ClubFinanceStore(storage, 'finance-test');
  assert.equal(financeStore.openAccount(club.id, 5000).ok, true);
  assert.equal(financeStore.post(club.id, {
    id: 'real-ticketing', category: 'ticketing', amount: 300,
    direction: 'income', description: 'Billetterie', createdAt: 10
  }).ok, true);
  assert.equal(financeStore.post(club.id, {
    id: 'real-wages', category: 'wages', amount: 500,
    direction: 'expense', description: 'Salaires', createdAt: 20
  }).ok, true);
  assert.equal(financeStore.post(club.id, {
    id: 'real-transfer', category: 'transfer-expense', amount: 200,
    direction: 'expense', description: 'Indemnité', createdAt: 30
  }).ok, true);

  const report = simulateP27ClubFinanceLedger({ clubs: [club], financeStore });
  assert.equal(report.ok, true);
  assert.equal(report.clubs[0].openingBalance, 5000);
  assert.equal(report.clubs[0].income, 300);
  assert.equal(report.clubs[0].expensesPaid, 700);
  assert.equal(report.clubs[0].balance, 4600);
  assert.deepEqual(report.ledger.map(item => item.category), ['ticketing', 'salary', 'transfer-fee']);
});

test('P27 cashflow : refuse les prêts non validés et les comptes club manquants dans le registre source', () => {
  const club = DEFAULT_CLUBS[0];
  const storage = {
    value: null,
    getItem() { return this.value; },
    setItem(_key, value) { this.value = value; }
  };
  const financeStore = new ClubFinanceStore(storage, 'finance-loan-test');
  financeStore.openAccount(club.id, 5000);
  financeStore.post(club.id, {
    id: 'legacy-loan', category: 'loan', amount: 1000,
    direction: 'income', description: 'Prêt', createdAt: 10
  });
  assert.equal(simulateP27ClubFinanceLedger({ clubs: [club], financeStore }).reason, 'unsupported-loan-ledger-entry');
  const emptyStore = new ClubFinanceStore(null, 'finance-empty');
  assert.equal(simulateP27ClubFinanceLedger({ clubs: [club], financeStore: emptyStore }).reason, 'finance-account-not-found');
});


test('P27 cashflow : refuse les agrégats qui dépassent la précision entière sûre',()=>{
  const report=simulateP27SeasonCashflow({
    clubs:[
      {id:'club-overflow-a',division:'D1',budget:Number.MAX_SAFE_INTEGER},
      {id:'club-overflow-b',division:'D1',budget:1}
    ]
  });
  assert.deepEqual(report,{ok:false,reason:'cashflow-overflow'});
});

test('P27 cashflow : refuse le cumul de dépenses impayées non représentable exactement',()=>{
  const club={id:'club-unpaid-overflow',division:'D1',budget:0};
  const report=simulateP27SeasonCashflow({
    clubs:[club],
    events:[
      {id:'unpaid-a',clubId:club.id,category:'salary',direction:'expense',amount:Number.MAX_SAFE_INTEGER,createdAt:1},
      {id:'unpaid-b',clubId:club.id,category:'salary',direction:'expense',amount:1,createdAt:2}
    ]
  });
  assert.deepEqual(report,{ok:false,reason:'cashflow-overflow',eventId:'unpaid-b'});
});
