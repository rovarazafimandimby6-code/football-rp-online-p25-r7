import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CLUBS } from '../src/club-manager.js';
import { JsonProgressionStore } from '../server/progression-store.js';
import { JsonClubFinanceService } from '../server/club-finance-service.js';
import { P27SponsorshipService } from '../server/p27-sponsorship-service.js';

function setup(programBudget = 100000) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'p27-sponsorship-service-'));
  const progressionStore = new JsonProgressionStore(path.join(directory, 'progression'));
  const clubFinanceService = new JsonClubFinanceService(path.join(directory, 'finance'), { clubs: DEFAULT_CLUBS });
  const service = new P27SponsorshipService(path.join(directory, 'sponsorship'), {
    clubFinanceService, progressionStore, programBudget, now: () => Date.UTC(2027, 0, 1)
  });
  return { directory, progressionStore, clubFinanceService, service, cleanup: () => rmSync(directory, { recursive: true, force: true }) };
}

test('P27 sponsoring : réserve les budgets 60/25/15 et paie le contrat club en 30/40/30', () => {
  const f = setup();
  try {
    const clubId = DEFAULT_CLUBS[0].id;
    const before = f.clubFinanceService.store.balance(clubId);
    const start = Date.UTC(2027, 0, 1);
    const signed = f.service.signContract({
      id: 'club-sponsor-contract', sponsorId: 'orange', division: 'D5',
      contractType: 'club-main', recipientId: clubId, fixedAmount: 10000,
      bonusBudget: 2000, signedAt: start, midSeasonAt: start + 7 * 86400000,
      endsAt: start + 14 * 86400000
    });
    assert.equal(signed.ok, true);
    assert.deepEqual(signed.remainingBudget, { clubs: 48000, players: 25000, competitionsAndEvents: 15000 });
    const activation = f.service.settleDue(start);
    assert.equal(activation.paid, 1);
    assert.equal(f.clubFinanceService.store.balance(clubId), before + 3000);
    assert.equal(f.service.settleDue(start).paid, 0);
    assert.equal(f.service.settleDue(start + 7 * 86400000).paid, 1);
    assert.equal(f.clubFinanceService.store.balance(clubId), before + 7000);
    const final = f.service.settleDue(start + 14 * 86400000);
    assert.equal(final.paid, 1);
    assert.equal(f.clubFinanceService.store.balance(clubId), before + 10000);
    assert.equal(f.service.getContracts({ recipientId: clubId })[0].status, 'completed');
    assert.equal(f.service.audit().ok, true, JSON.stringify(f.service.audit().issues));
    assert.equal(f.service.state.remainingBudget.clubs, 50000);
  } finally { f.cleanup(); }
});

test('P27 sponsoring : un sponsor personnel crédite le portefeuille joueur et ses bonus exigent un objectif validé', () => {
  const f = setup();
  try {
    const start = Date.UTC(2027, 0, 1);
    const rejected = f.service.signContract({
      id: 'unknown-sponsor', sponsorId: 'unknown-brand', division: 'D3', contractType: 'player-personal',
      recipientId: 'player-d3', fixedAmount: 1000, signedAt: start,
      midSeasonAt: start + 7, endsAt: start + 14
    });
    assert.equal(rejected.reason, 'invalid-sponsor-contract');
    const signed = f.service.signContract({
      id: 'personal-sponsor', sponsorId: 'nike', division: 'D1',
      contractType: 'player-personal', recipientId: 'player-d1',
      fixedAmount: 10000, bonusBudget: 1500, signedAt: start,
      midSeasonAt: start + 7 * 86400000, endsAt: start + 14 * 86400000
    });
    assert.equal(signed.ok, true);
    assert.equal(f.service.settleDue(start).paid, 1);
    assert.equal(f.progressionStore.get('player-d1').coins, 3250);
    assert.equal(f.service.payBonus({ contractId: 'personal-sponsor', bonusId: 'goal-10', amount: 500 }).reason, 'sponsor-bonus-not-validated');
    const bonus = f.service.payBonus({
      contractId: 'personal-sponsor', bonusId: 'goal-10', amount: 500,
      objectiveValidated: true, validatedAt: start + 100
    });
    assert.equal(bonus.ok, true);
    assert.equal(f.progressionStore.get('player-d1').coins, 3750);
    assert.equal(f.service.payBonus({
      contractId: 'personal-sponsor', bonusId: 'goal-10', amount: 500,
      objectiveValidated: true, validatedAt: start + 100
    }).duplicate, true);
    assert.equal(f.progressionStore.get('player-d1').coins, 3750);
  } finally { f.cleanup(); }
});

test('P27 sponsoring : réserve le budget à la signature et refuse les contrats non financés', () => {
  const f = setup(1000);
  try {
    const start = Date.UTC(2027, 0, 1);
    const clubId = DEFAULT_CLUBS[0].id;
    const result = f.service.signContract({
      id: 'too-large', sponsorId: 'orange', division: 'D5', contractType: 'club-main',
      recipientId: clubId, fixedAmount: 700, bonusBudget: 100,
      signedAt: start, midSeasonAt: start + 7, endsAt: start + 14
    });
    assert.equal(result.reason, 'sponsor-budget-unavailable');
    assert.equal(f.service.state.contracts.length, 0);
    assert.equal(f.service.state.remainingBudget.clubs, 600);
  } finally { f.cleanup(); }
});

test('P27 sponsoring : reprend sans double paiement après un échec de sauvegarde du contrat', () => {
  const f = setup();
  try {
    const start = Date.UTC(2027, 0, 1), clubId = DEFAULT_CLUBS[0].id;
    f.service.signContract({
      id: 'restart-sponsor', sponsorId: 'orange', division: 'D5', contractType: 'club-main',
      recipientId: clubId, fixedAmount: 10000, signedAt: start,
      midSeasonAt: start + 7 * 86400000, endsAt: start + 14 * 86400000
    });
    const before = f.clubFinanceService.store.balance(clubId);
    const persist = f.service.persist.bind(f.service);
    let fail = true;
    f.service.persist = next => { if (fail) { fail = false; return false; } return persist(next); };
    const failed = f.service.settleDue(start);
    assert.equal(failed.paid, 0);
    assert.equal(f.clubFinanceService.store.balance(clubId), before + 3000);
    f.service.persist = persist;
    const retry = f.service.settleDue(start);
    assert.equal(retry.paid, 1);
    assert.equal(f.clubFinanceService.store.balance(clubId), before + 3000);
    assert.equal(f.service.audit().ok, true);
  } finally { f.cleanup(); }
});

test('P27 sponsoring : les paiements de compétition sont affectés à un registre événementiel distinct', () => {
  const f = setup();
  try {
    const start = Date.UTC(2027, 0, 1);
    const signed = f.service.signContract({
      id: 'event-sponsor', sponsorId: 'coca-cola', division: 'D2',
      contractType: 'competition-event', recipientId: 'p27-final',
      fixedAmount: 5000, signedAt: start, midSeasonAt: start + 7, endsAt: start + 14
    });
    assert.equal(signed.ok, true);
    assert.equal(f.service.settleDue(start).paid, 1);
    assert.deepEqual(f.service.state.eventPayments.map(item => item.amount), [1500]);
    assert.equal(f.service.audit().ok, true);
  } finally { f.cleanup(); }
});
