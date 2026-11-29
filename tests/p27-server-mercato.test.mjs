import test from 'node:test';
import assert from 'node:assert/strict';
import { buildP27ServerMercatoView } from '../src/p27-server-mercato.js';

const payload = overrides => ({
  career: {
    playerId: 'human-12345678', wallet: 12500, clubId: 'club-a',
    contract: { clubId: 'club-a', salary: 450, signedAt: '2026-01-01T00:00:00.000Z', expiresAt: '2026-06-30T00:00:00.000Z', status: 'active' },
    offers: [{ id: 'offer-12345678', fromClubId: 'club-b', fromClubName: 'Club B', salary: 600, fee: 1200, status: 'pending', expiresAt: '2026-02-01T00:00:00.000Z' }],
    history: [{ type: 'signing', clubId: 'club-a', at: '2026-01-01T00:00:00.000Z' }],
    loanOffers: [{ id: 'loan-12345678', fromClubId: 'club-a', toClubId: 'club-c', toClubName: 'Club C', durationDays: 30, status: 'pending', expiresAt: '2026-02-01T00:00:00.000Z' }],
    loanHistory: [{ type: 'start', fromClubId: 'club-a', toClubId: 'club-c', startedAt: '2026-01-01T00:00:00.000Z', expiresAt: '2026-01-31T00:00:00.000Z' }],
    transferWindowOpen: true
  },
  rosterSync: { pending: 2 },
  ...overrides
});

test('P27 server mercato: normalise contrat, offres, prêts et historique du compte', () => {
  const view = buildP27ServerMercatoView(payload(), [{ id: 'club-a', name: 'Club A' }, { id: 'club-b', name: 'Club B' }]);
  assert.equal(view.ok, true);
  assert.equal(view.wallet, 12500);
  assert.equal(view.clubName, 'Club A');
  assert.equal(view.contract.salary, 450);
  assert.equal(view.pendingOffers[0].clubName, 'Club B');
  assert.equal(view.pendingLoanOffers[0].clubName, 'Club C');
  assert.equal(view.history[0].type, 'signing');
  assert.equal(view.loanHistory[0].type, 'start');
  assert.equal(view.rosterSyncPending, 2);
});

test('P27 server mercato: conserve le soldes et fenêtres fermées sans inventer de disponibilité', () => {
  const source = payload();
  source.career.wallet = -50;
  source.career.transferWindowOpen = false;
  const view = buildP27ServerMercatoView(source);
  assert.equal(view.wallet, 0);
  assert.equal(view.transferWindowOpen, false);
});

test('P27 server mercato: refuse les instantanés incomplets ou les contrats mal formés', () => {
  assert.deepEqual(buildP27ServerMercatoView({ career: {} }), { ok: false, reason: 'invalid-server-career' });
  const source = payload();
  source.career.contract = { clubId: 'club-a', salary: 100 };
  assert.deepEqual(buildP27ServerMercatoView(source), { ok: false, reason: 'invalid-server-contract' });
});

test('P27 server mercato: expose la relation de prêt sans perdre le contrat parent', () => {
  const source = payload();
  source.career.contract.loan = { status: 'active', parentClubId: 'club-a', expiresAt: '2026-02-01T00:00:00.000Z' };
  const view = buildP27ServerMercatoView(source);
  assert.deepEqual(view.contract.loan, { status: 'active', parentClubId: 'club-a', expiresAt: '2026-02-01T00:00:00.000Z' });
});

test('P27 server mercato: ignore les entrées d’offre invalides et borne l’historique affiché', () => {
  const source = payload();
  source.career.offers.push(null, { id: 'broken' });
  source.career.history = Array.from({ length: 40 }, (_, i) => ({ type: 'salary', at: '2026-01-01T00:00:00.000Z', amount: i }));
  const view = buildP27ServerMercatoView(source);
  assert.equal(view.offers.length, 2);
  assert.equal(view.history.length, 30);
  assert.equal(view.history[0].amount, 39);
});
