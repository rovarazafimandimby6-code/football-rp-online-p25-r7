import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CLUBS } from '../src/club-manager.js';
import { JsonProgressionStore } from '../server/progression-store.js';
import { JsonClubFinanceService } from '../server/club-finance-service.js';
import { P27EconomySettlementService } from '../server/economy-settlement-service.js';

function setup() {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'p27-economy-settlement-'));
  const progressionStore = new JsonProgressionStore(path.join(directory, 'progression'));
  const clubFinanceService = new JsonClubFinanceService(path.join(directory, 'finance'), { clubs: DEFAULT_CLUBS });
  const service = new P27EconomySettlementService(path.join(directory, 'settlement'), { clubFinanceService, progressionStore });
  return { directory, progressionStore, clubFinanceService, service, cleanup: () => rmSync(directory, { recursive: true, force: true }) };
}

test('P27 économie : une prime est débitée du club et créditée au joueur une seule fois', () => {
  const f = setup();
  try {
    const clubId = DEFAULT_CLUBS[0].id;
    const before = f.clubFinanceService.store.balance(clubId);
    const first = f.service.payPlayerFromClub({
      paymentId: 'goal-bonus-001', clubId, accountId: 'player-account',
      amount: 350, category: 'player-bonus', description: 'Prime de but', createdAt: 1000
    });
    assert.equal(first.ok, true);
    assert.equal(first.clubBalance, before - 350);
    assert.equal(first.playerBalance, 600);
    const replay = f.service.payPlayerFromClub({
      paymentId: 'goal-bonus-001', clubId, accountId: 'player-account',
      amount: 350, category: 'player-bonus', description: 'Prime de but', createdAt: 1000
    });
    assert.equal(replay.ok, true);
    assert.equal(replay.duplicate, true);
    assert.equal(f.clubFinanceService.store.balance(clubId), before - 350);
    assert.equal(f.progressionStore.get('player-account').coins, 600);
    assert.equal(f.service.audit().ok, true);
  } finally { f.cleanup(); }
});

test('P27 économie : un débit sans crédit reste en attente et se récupère après redémarrage', () => {
  const f = setup();
  try {
    const clubId = DEFAULT_CLUBS[0].id;
    const persist = f.progressionStore.persist.bind(f.progressionStore);
    f.progressionStore.persist = () => { throw new Error('DISK_FULL'); };
    const failed = f.service.payPlayerFromClub({
      paymentId: 'recovery-payment', clubId, accountId: 'recovery-player',
      amount: 500, category: 'player-bonus', createdAt: 2000
    });
    assert.equal(failed.ok, false);
    assert.equal(failed.stage, 'player-credit');
    assert.equal(f.clubFinanceService.store.getAccount(clubId).totalExpenses, 500);
    f.progressionStore.persist = persist;
    const restarted = new P27EconomySettlementService(path.join(f.directory, 'settlement'), {
      clubFinanceService: f.clubFinanceService, progressionStore: f.progressionStore
    });
    const retry = restarted.payPlayerFromClub({
      paymentId: 'recovery-payment', clubId, accountId: 'recovery-player',
      amount: 500, category: 'player-bonus', createdAt: 2000
    });
    assert.equal(retry.ok, true);
    assert.equal(retry.playerBalance, 750);
    assert.equal(f.clubFinanceService.store.getAccount(clubId).totalExpenses, 500);
    assert.equal(restarted.audit().ok, true);
  } finally { f.cleanup(); }
});

test('P27 économie : les identifiants de paiement ne peuvent pas être réutilisés avec un autre montant', () => {
  const f = setup();
  try {
    const clubId = DEFAULT_CLUBS[0].id;
    const input = { paymentId: 'immutable-payment', clubId, accountId: 'player-one', amount: 200, category: 'player-bonus', createdAt: 3000 };
    assert.equal(f.service.payPlayerFromClub(input).ok, true);
    assert.equal(f.service.payPlayerFromClub({ ...input, amount: 201 }).reason, 'payment-id-conflict');
    assert.equal(f.clubFinanceService.store.getAccount(clubId).totalExpenses, 200);
    assert.equal(f.progressionStore.get('player-one').coins, 450);
  } finally { f.cleanup(); }
});

test('P27 économie : les récompenses collectives sont créditées à la trésorerie et idempotentes', () => {
  const f = setup();
  try {
    const clubId = DEFAULT_CLUBS[1].id;
    const before = f.clubFinanceService.store.balance(clubId);
    const reward = f.service.recordClubReward({ rewardId: 'division-prize-2027', clubId, amount: 12000 });
    assert.equal(reward.ok, true);
    assert.equal(reward.account.balance, before + 12000);
    assert.equal(f.service.recordClubReward({ rewardId: 'division-prize-2027', clubId, amount: 12000 }).duplicate, true);
    assert.equal(f.clubFinanceService.store.balance(clubId), before + 12000);
    assert.equal(f.service.recordClubReward({ rewardId: 'division-prize-2027', clubId, amount: 12001 }).reason, 'transaction-id-conflict');
  } finally { f.cleanup(); }
});

test('P27 économie : billetterie, primes de compétition et bonus validés rejoignent les bons comptes', () => {
  const f = setup();
  try {
    const clubId = DEFAULT_CLUBS[2].id;
    const before = f.clubFinanceService.store.balance(clubId);
    const matchday = f.service.recordMatchdayRevenue({
      revenueId:'matchday-revenue-1', clubId, attendance:200, averageTicketPrice:15, createdAt:5000
    });
    assert.equal(matchday.ok,true);
    assert.equal(matchday.revenue,3000);
    const prize = f.service.recordCompetitionPrize({ prizeId:'league-prize-1', clubId, amount:9000 });
    assert.equal(prize.ok,true);
    const denied = f.service.payValidatedContractBonus({
      bonusId:'goal-bonus-1', clubId, accountId:'bonus-player', amount:400
    });
    assert.equal(denied.reason,'bonus-objective-not-validated');
    const paid = f.service.payValidatedContractBonus({
      bonusId:'goal-bonus-1', clubId, accountId:'bonus-player', amount:400, objectiveValidated:true
    });
    assert.equal(paid.ok,true);
    assert.equal(paid.playerBalance,650);
    assert.equal(f.clubFinanceService.store.balance(clubId),before + 3000 + 9000 - 400);
  } finally { f.cleanup(); }
});

test('P27 économie : détecte les débits et crédits orphelins sans journal de règlement',()=>{
 const f=setup();try{
  const clubId=DEFAULT_CLUBS[0].id;
  const paid=f.service.payPlayerFromClub({
   paymentId:'orphan-audit-payment',clubId,accountId:'orphan-audit-player',
   amount:275,category:'player-bonus',description:'Prime audit',createdAt:4000
  });
  assert.equal(paid.ok,true);
  f.service.state.payments=[];
  const audit=f.service.audit();
  assert.equal(audit.ok,false);
  assert.ok(audit.issues.some(issue=>issue.type==='orphan-player-payment-debit'));
  assert.ok(audit.issues.some(issue=>issue.type==='orphan-player-payment-credit'));
 }finally{f.cleanup();}
});

test('P27 économie : vérifie les métadonnées exactes du débit du club',()=>{
 const f=setup();try{
  const clubId=DEFAULT_CLUBS[0].id;
  f.service.payPlayerFromClub({
   paymentId:'metadata-audit-payment',clubId,accountId:'metadata-player',
   amount:125,category:'player-bonus',description:'Prime metadata',createdAt:5000
  });
  const account=f.clubFinanceService.store.accounts.get(clubId);
  account.entries.find(entry=>entry.id==='player-payment-out-metadata-audit-payment').createdAt++;
  const audit=f.service.audit();
  assert.equal(audit.ok,false);
  assert.ok(audit.issues.some(issue=>issue.type==='payment-debit-entry-invalid'));
 }finally{f.cleanup();}
});
