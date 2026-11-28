import test from 'node:test';
import assert from 'node:assert/strict';
import { P27LocalEconomy } from '../src/p27-local-economy.js';
import { PlayerProfileStore } from '../src/player-profile.js';

function memoryStorage() {
  const data = new Map();
  return { getItem:key=>data.get(key) ?? null, setItem:(key,value)=>data.set(key,String(value)) };
}

test('P27 économie locale : ouvre les trésoreries sans réinitialiser les comptes existants', () => {
  const storage = memoryStorage();
  const wallet = new PlayerProfileStore(storage);
  const first = new P27LocalEconomy({ storage, clubs:[{id:'club-a',budget:10000}], playerWallet:wallet });
  first.store.post('club-a',{id:'opening-income',category:'other',amount:500,direction:'income'});
  const restarted = new P27LocalEconomy({ storage, clubs:[{id:'club-a',budget:10000}], playerWallet:wallet });
  assert.equal(restarted.store.balance('club-a'),10500);
  assert.equal(restarted.bootstrap([{id:'club-a',budget:10000}]).created,0);
});

test('P27 économie locale : paie un salaire par débit club et crédit joueur idempotents', () => {
  const storage = memoryStorage();
  const wallet = new PlayerProfileStore(storage);
  const economy = new P27LocalEconomy({ storage, clubs:[{id:'club-a',budget:5000}], playerWallet:wallet });
  const payment = { contract:{clubId:'club-a'}, amount:600, transactionId:'salary-test-1', paidThrough:1000 };
  const first = economy.payPlayerSalary(payment);
  assert.equal(first.ok,true);
  assert.equal(first.playerBalance,850);
  assert.equal(first.clubBalance,4400);
  const replay = economy.payPlayerSalary(payment);
  assert.equal(replay.ok,true);
  assert.equal(replay.duplicate,true);
  assert.equal(wallet.profile.progression.coins,850);
  assert.equal(economy.store.getAccount('club-a').totalExpenses,600);
});

test('P27 économie locale : un salaire non finançable reste impayé et ne crédite pas le joueur', () => {
  const storage = memoryStorage();
  const wallet = new PlayerProfileStore(storage);
  const economy = new P27LocalEconomy({ storage, clubs:[{id:'poor-club',budget:100}], playerWallet:wallet });
  const result = economy.payPlayerSalary({
    contract:{clubId:'poor-club'}, amount:200, transactionId:'salary-unpaid', paidThrough:2000
  });
  assert.equal(result.ok,false);
  assert.equal(result.reason,'insufficient-funds');
  assert.equal(wallet.profile.progression.coins,250);
  assert.equal(economy.store.balance('poor-club'),100);
});

test('P27 économie locale : les indemnités passent du nouveau club à l’ancien club sans toucher au joueur', () => {
  const storage = memoryStorage();
  const wallet = new PlayerProfileStore(storage);
  const economy = new P27LocalEconomy({
    storage, clubs:[{id:'old-club',budget:1000},{id:'new-club',budget:3000}], playerWallet:wallet
  });
  const result = economy.settleTransferFee({
    fromClubId:'new-club',toClubId:'old-club',amount:700,
    transactionId:'transfer-local-1',createdAt:3000
  });
  assert.equal(result.ok,true);
  assert.equal(result.fromBalance,2300);
  assert.equal(result.toBalance,1700);
  assert.equal(wallet.profile.progression.coins,250);
  assert.equal(economy.settleTransferFee({
    fromClubId:'new-club',toClubId:'old-club',amount:700,
    transactionId:'transfer-local-1',createdAt:3000
  }).duplicate,true);
  assert.equal(economy.store.balance('new-club'),2300);
  assert.equal(economy.store.balance('old-club'),1700);
});

test('P27 économie locale : récompenses collectives et billetterie sont créditées au club', () => {
  const storage = memoryStorage();
  const wallet = new PlayerProfileStore(storage);
  const economy = new P27LocalEconomy({ storage, clubs:[{id:'club-prize',budget:1000}], playerWallet:wallet });
  const reward = economy.recordClubReward({rewardId:'promotion-2027',clubId:'club-prize',amount:5000});
  assert.equal(reward.ok,true);
  assert.equal(reward.account.balance,6000);
  const matchday = economy.recordMatchdayRevenue({
    revenueId:'matchday-1',clubId:'club-prize',attendance:100,averageTicketPrice:20,createdAt:4000
  });
  assert.equal(matchday.ok,true);
  assert.equal(matchday.revenue,2000);
  assert.equal(economy.store.balance('club-prize'),8000);
  assert.equal(wallet.profile.progression.coins,250);
});
