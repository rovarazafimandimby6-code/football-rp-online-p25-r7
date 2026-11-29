import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
    const restarted = new P27SponsorshipService(path.join(f.directory, 'sponsorship'), {
      clubFinanceService: f.clubFinanceService,
      progressionStore: f.progressionStore,
      programBudget: 100000
    });
    assert.equal(restarted.getContracts({ recipientId: clubId })[0].status, 'completed');
    assert.equal(restarted.audit().ok, true, JSON.stringify(restarted.audit().issues));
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


test('P27 sponsoring : conserve la date comptable du bonus après reprise post-paiement', () => {
  const f = setup();
  try {
    const start = Date.UTC(2027, 0, 1);
    const clubId = DEFAULT_CLUBS[0].id;
    const signed = f.service.signContract({
      id: 'bonus-retry-date', sponsorId: 'orange', division: 'D5',
      contractType: 'club-main', recipientId: clubId,
      fixedAmount: 10000, bonusBudget: 1000, signedAt: start,
      midSeasonAt: start + 7 * 86400000, endsAt: start + 14 * 86400000
    });
    assert.equal(signed.ok, true);
    const persist = f.service.persist.bind(f.service);
    let calls = 0;
    f.service.persist = next => {
      calls++;
      if (calls === 2) return false;
      return persist(next);
    };
    const first = f.service.payBonus({
      contractId: 'bonus-retry-date', bonusId: 'objective-1', amount: 500,
      objectiveValidated: true, validatedAt: start + 1234
    });
    assert.equal(first.ok, false);
    assert.equal(first.pending, true);
    f.service.persist = persist;
    const retry = f.service.payBonus({
      contractId: 'bonus-retry-date', bonusId: 'objective-1', amount: 500,
      objectiveValidated: true, validatedAt: start + 987654
    });
    assert.equal(retry.ok, true);
    assert.equal(retry.bonus.paidAt, start + 1234);
    const entry = f.clubFinanceService.store.getAccount(clubId).entries.find(item => item.id === 'sb-bonus-retry-date-objective-1');
    assert.equal(entry.createdAt, start + 1234);
    assert.equal(f.service.audit().ok, true, JSON.stringify(f.service.audit().issues));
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


test('P27 sponsoring : une offre acceptée crée le contrat et réserve le budget en une seule opération', () => {
  const f = setup();
  try {
    const start = Date.UTC(2027, 0, 1);
    const clubId = DEFAULT_CLUBS[0].id;
    const offer = f.service.createOffer({
      id: 'orange-offer-001', sponsorId: 'orange', division: 'D5',
      contractType: 'club-main', recipientId: clubId,
      fixedAmount: 10000, bonusBudget: 1000,
      offeredAt: start, expiresAt: start + 2 * 86400000,
      midSeasonAt: start + 7 * 86400000, endsAt: start + 14 * 86400000
    });
    assert.equal(offer.ok, true);
    assert.equal(f.service.state.remainingBudget.clubs, 60000);
    const accepted = f.service.acceptOffer('orange-offer-001', start + 1000);
    assert.equal(accepted.ok, true);
    assert.equal(accepted.contract.fixedAmount, 10000);
    assert.equal(accepted.contract.midSeasonAt, start + 7 * 86400000);
    assert.equal(accepted.contract.endsAt, start + 14 * 86400000);
    assert.equal(f.service.state.remainingBudget.clubs, 49000);
    const duplicate = f.service.acceptOffer('orange-offer-001', start + 2000);
    assert.equal(duplicate.ok, true);
    assert.equal(duplicate.duplicate, true);
    assert.equal(f.service.state.contracts.length, 1);
    assert.equal(f.service.state.remainingBudget.clubs, 49000);
    assert.equal(f.service.settleDue(start + 2000).paid, 1);
    assert.equal(f.service.audit().ok, true, JSON.stringify(f.service.audit().issues));
  } finally { f.cleanup(); }
});

test('P27 sponsoring : les offres expirées ou refusées ne réservent aucun budget', () => {
  const f = setup();
  try {
    const start = Date.UTC(2027, 0, 1);
    const clubId = DEFAULT_CLUBS[0].id;
    const expired = f.service.createOffer({
      id: 'expired-offer', sponsorId: 'airtel', division: 'D5',
      contractType: 'club-secondary', recipientId: clubId,
      fixedAmount: 5000, offeredAt: start, expiresAt: start + 100,
      midSeasonAt: start + 1000, endsAt: start + 2000
    });
    assert.equal(expired.ok, true);
    assert.equal(f.service.acceptOffer('expired-offer', start + 100).reason, 'sponsor-offer-expired');
    assert.equal(f.service.state.remainingBudget.clubs, 60000);
    const declined = f.service.createOffer({
      id: 'declined-offer', sponsorId: 'decathlon', division: 'D5',
      contractType: 'club-secondary', recipientId: clubId,
      fixedAmount: 5000, offeredAt: start, expiresAt: start + 500,
      midSeasonAt: start + 1000, endsAt: start + 2000
    });
    assert.equal(declined.ok, true);
    assert.equal(f.service.declineOffer('declined-offer', start + 50).ok, true);
    assert.equal(f.service.declineOffer('declined-offer', start + 60).duplicate, true);
    assert.equal(f.service.getOffers({ recipientId: clubId, status: 'declined' }).length, 1);
    assert.equal(f.service.state.remainingBudget.clubs, 60000);
  } finally { f.cleanup(); }
});

test('P27 sponsoring : le renouvellement d’offre après redémarrage conserve son état', () => {
  const f = setup();
  try {
    const start = Date.UTC(2027, 0, 1);
    const clubId = DEFAULT_CLUBS[0].id;
    f.service.createOffer({
      id: 'persisted-offer', sponsorId: 'mavoka', division: 'D5',
      contractType: 'club-main', recipientId: clubId,
      fixedAmount: 2500, offeredAt: start, expiresAt: start + 500,
      midSeasonAt: start + 1000, endsAt: start + 2000
    });
    const restarted = new P27SponsorshipService(path.join(f.directory, 'sponsorship'), {
      clubFinanceService: f.clubFinanceService, progressionStore: f.progressionStore,
      programBudget: 100000, now: () => start
    });
    assert.equal(restarted.getOffers({ status: 'pending' })[0].id, 'persisted-offer');
    assert.equal(restarted.expireOffers(start + 500).expired, 1);
    assert.equal(restarted.getOffers({ status: 'expired' }).length, 1);
  } finally { f.cleanup(); }
});


test('P27 sponsoring : le règlement économique expire automatiquement les invitations échues', () => {
  const f = setup();
  try {
    const start = Date.UTC(2027, 0, 1);
    const clubId = DEFAULT_CLUBS[0].id;
    f.service.createOffer({
      id: 'auto-expire-offer', sponsorId: 'airtel', division: 'D5',
      contractType: 'club-main', recipientId: clubId,
      fixedAmount: 1200, offeredAt: start, expiresAt: start + 100,
      midSeasonAt: start + 1000, endsAt: start + 2000
    });
    const settlement = f.service.settleDue(start + 100);
    assert.equal(settlement.ok, true);
    assert.equal(settlement.expiredOffers, 1);
    assert.equal(f.service.getOffers({ status: 'expired' }).length, 1);
    assert.equal(f.service.state.remainingBudget.clubs, 60000);
  } finally { f.cleanup(); }
});

test('P27 sponsoring : audit rapproche les échéances payées avec le compte du bénéficiaire', () => {
  const f = setup();
  try {
    const start = Date.UTC(2027, 0, 1);
    const clubId = DEFAULT_CLUBS[0].id;
    const signed = f.service.signContract({
      id: 'audit-recipient-sponsor',
      sponsorId: 'orange',
      division: 'D5',
      contractType: 'club-main',
      recipientId: clubId,
      fixedAmount: 10000,
      bonusBudget: 1000,
      signedAt: start,
      midSeasonAt: start + 7 * 86400000,
      endsAt: start + 14 * 86400000
    });
    assert.equal(signed.ok, true);
    assert.equal(f.service.settleDue(start).paid, 1);
    assert.equal(f.service.audit().ok, true);
    const account = f.clubFinanceService.store.accounts.get(clubId);
    account.entries = account.entries.filter(entry => entry.id !== 'sp-audit-recipient-sponsor-activation');
    const audit = f.service.audit();
    assert.equal(audit.ok, false);
    assert.ok(audit.issues.some(issue => issue.type === 'sponsor-recipient-payment-missing'));
  } finally {
    f.cleanup();
  }
});


test('P27 sponsoring : conserve la date du bonus événementiel après reprise de paiement', () => {
  const f = setup();
  try {
    const start = Date.UTC(2027, 0, 1);
    const signed = f.service.signContract({
      id: 'event-bonus-retry-date', sponsorId: 'coca-cola', division: 'D2',
      contractType: 'competition-event', recipientId: 'p27-event-final',
      fixedAmount: 5000, bonusBudget: 1000, signedAt: start,
      midSeasonAt: start + 7 * 86400000, endsAt: start + 14 * 86400000
    });
    assert.equal(signed.ok, true);
    const persist = f.service.persist.bind(f.service);
    let calls = 0;
    f.service.persist = next => {
      calls++;
      if (calls === 2) return false;
      return persist(next);
    };
    const first = f.service.payBonus({
      contractId: 'event-bonus-retry-date', bonusId: 'finalist',
      amount: 500, objectiveValidated: true, validatedAt: start + 1234
    });
    assert.equal(first.ok, false);
    assert.equal(first.pending, true);
    f.service.persist = persist;
    const retry = f.service.payBonus({
      contractId: 'event-bonus-retry-date', bonusId: 'finalist',
      amount: 500, objectiveValidated: true, validatedAt: start + 987654
    });
    assert.equal(retry.ok, true);
    assert.equal(retry.bonus.paidAt, start + 1234);
    assert.equal(f.service.state.eventPayments[0].paidAt, start + 1234);
    assert.equal(f.service.audit().ok, true, JSON.stringify(f.service.audit().issues));
  } finally { f.cleanup(); }
});


test('P27 sponsoring : refuse au redémarrage les journaux de paiements ou bonus corrompus', () => {
  const f = setup();
  try {
    const start = Date.UTC(2027, 0, 1);
    const clubId = DEFAULT_CLUBS[0].id;
    const signed = f.service.signContract({
      id: 'strict-persisted-sponsor', sponsorId: 'orange', division: 'D5',
      contractType: 'club-main', recipientId: clubId, fixedAmount: 10000,
      bonusBudget: 1000, signedAt: start,
      midSeasonAt: start + 7 * 86400000, endsAt: start + 14 * 86400000
    });
    assert.equal(signed.ok, true);
    const valid = structuredClone(f.service.state);
    const cases = [
      ['missing milestone', state => { state.contracts[0].payments.pop(); }],
      ['wrong milestone amount', state => { state.contracts[0].payments[0].amount++; }],
      ['wrong milestone date', state => { state.contracts[0].payments[1].dueAt++; }],
      ['unknown milestone status', state => { state.contracts[0].payments[0].status = 'settled'; }],
      ['paid milestone without timestamp', state => {
        state.contracts[0].payments[0].status = 'paid';
      }],
      ['bonus reservation mismatch', state => {
        state.contracts[0].bonuses.push({
          id: 'bonus-corrupt', amount: 200, validatedAt: start, status: 'pending'
        });
      }],
      ['pending bonus with paid timestamp', state => {
        state.contracts[0].bonuses.push({
          id: 'bonus-corrupt', amount: 200, validatedAt: start,
          status: 'pending', paidAt: start
        });
        state.contracts[0].remainingBonusBudget -= 200;
      }],
      ['duplicate event payment', state => {
        const payment = {
          id: 'sp-event-1', contractId: 'strict-persisted-sponsor',
          eventId: 'event-1', sponsorId: 'orange', amount: 100, paidAt: start
        };
        state.eventPayments.push(payment, structuredClone(payment));
      }],
      ['altered global budget', state => { state.totalBudget++; }],
      ['altered remaining pool', state => { state.remainingBudget.clubs++; }]
    ];
    for (const [name, corrupt] of cases) {
      const state = structuredClone(valid);
      corrupt(state);
      writeFileSync(f.service.file, JSON.stringify(state));
      assert.throws(() => new P27SponsorshipService(path.join(f.directory, 'sponsorship'), {
        clubFinanceService: f.clubFinanceService,
        progressionStore: f.progressionStore,
        programBudget: 100000
      }), /P27_SPONSORSHIP_STORE_CORRUPT/, name);
    }
  } finally {
    f.cleanup();
  }
});
