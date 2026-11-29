import test from 'node:test';
import assert from 'node:assert/strict';
import { PlayerProfileStore } from '../src/player-profile.js';
import { CareerManager } from '../src/career-manager.js';
import { P27LocalEconomy } from '../src/p27-local-economy.js';
import { applyCareerMatchReward } from '../src/career-reward-reconciliation.js';

function memoryStorage() {
  const data = new Map();
  return { getItem:key=>data.get(key) ?? null, setItem:(key,value)=>data.set(key,String(value)), removeItem:key=>data.delete(key) };
}

test('P27 portefeuille local : carrière, salaires et progression partagent le même solde', () => {
  const storage = memoryStorage();
  const profile = new PlayerProfileStore(storage);
  const localEconomy = new P27LocalEconomy({ storage, clubs:[{id:'club-origin',budget:5000}], playerWallet:profile });
  const career = new CareerManager({
    initialCoins:2500, storage, storageKey:'career-shared-wallet',
    walletStore:profile, salarySettlement:payment=>localEconomy.payPlayerSalary(payment),
    transferWindows:[{start:'2027-01-01T00:00:00.000Z',end:'2027-01-31T23:59:59.999Z'}]
  });
  const migration = career.migrateLegacyWallet();
  assert.equal(migration.ok,true);
  assert.equal(profile.profile.progression.coins,2750);
  assert.equal(career.wallet,2750);

  const signed = career.signContract({
    clubId:'club-origin', salary:100, durationDays:365,
    signedAt:'2027-01-01T00:00:00.000Z'
  });
  assert.equal(signed.ok,true);
  const salary = career.processSalary(Date.UTC(2027,0,15));
  assert.equal(salary.paid,200);
  assert.equal(career.wallet,2950);
  assert.equal(profile.profile.progression.coins,2950);
  assert.equal(localEconomy.store.balance('club-origin'),4800);

  const practice = profile.practice('control',1);
  assert.equal(practice.ok,true);
  assert.equal(career.wallet,2870);
  assert.equal(profile.profile.progression.coins,2870);
});

test('P27 portefeuille local : le transfert débite les pièces communes et ne facture pas deux fois', () => {
  const storage = memoryStorage();
  const profile = new PlayerProfileStore(storage);
  const localEconomy = new P27LocalEconomy({ storage, clubs:[{id:'club-a',budget:5000},{id:'club-b',budget:5000}], playerWallet:profile });
  const career = new CareerManager({
    initialCoins:2500, storage, storageKey:'career-transfer-wallet',
    walletStore:profile, salarySettlement:payment=>localEconomy.payPlayerSalary(payment),
    transferSettlement:payment=>localEconomy.settleTransferFee(payment),
    transferWindows:[{start:'2027-01-01T00:00:00.000Z',end:'2027-01-31T23:59:59.999Z'}]
  });
  career.migrateLegacyWallet();
  career.signContract({clubId:'club-a',salary:100,durationDays:365,signedAt:'2027-01-01T00:00:00.000Z'});
  const offer = career.makeOffer({fromClubId:'club-b',salary:120,fee:500,at:Date.UTC(2027,0,15)});
  assert.equal(offer.ok,true);
  const accepted = career.acceptOffer(offer.offer.id,Date.UTC(2027,0,15));
  assert.equal(accepted.ok,true);
  assert.equal(career.wallet,2950);
  assert.equal(profile.profile.progression.coins,2950);
  assert.equal(localEconomy.store.balance('club-a'),5300);
  assert.equal(localEconomy.store.balance('club-b'),4500);
  assert.equal(career.acceptOffer(offer.offer.id,Date.UTC(2027,0,15)).reason,'offer-unavailable');
  assert.equal(profile.profile.progression.coins,2950);
});

test('P27 portefeuille local : une récompense de match est créditée une seule fois dans le portefeuille commun', () => {
  const storage = memoryStorage();
  const profile = new PlayerProfileStore(storage);
  const career = new CareerManager({ initialCoins:2500, storage, storageKey:'career-match-wallet', walletStore:profile });
  career.migrateLegacyWallet();
  const before = career.wallet;
  const reward = career.recordMatch({result:'win',goals:1,matchId:'shared-match-1'});
  const applied = applyCareerMatchReward({careerReward:reward,profileStore:profile,matchId:'shared-match-1'});
  assert.equal(applied.ok,true);
  assert.equal(career.wallet,before+reward.coins);
  assert.equal(profile.profile.progression.coins,before+reward.coins);
  const duplicate = career.recordMatch({result:'loss',goals:0,matchId:'shared-match-1'});
  assert.equal(duplicate.duplicate,true);
  assert.equal(profile.profile.progression.coins,before+reward.coins);
});

test('P27 portefeuille local : migration historique retire les récompenses déjà présentes dans le profil', () => {
  const storage = memoryStorage();
  const profile = new PlayerProfileStore(storage);
  const legacyCareer = new CareerManager({initialCoins:2500,storage,storageKey:'career-legacy-migration'});
  const reward = legacyCareer.recordMatch({result:'win',goals:2,matchId:'legacy-match-1'});
  profile.grantMatchRewards({...reward,matchId:'legacy-match-1'});
  const combinedBeforeMigration = profile.profile.progression.coins + legacyCareer.wallet - reward.coins;
  const migratedCareer = new CareerManager({
    initialCoins:2500,storage,storageKey:'career-legacy-migration',walletStore:profile
  });
  const migration = migratedCareer.migrateLegacyWallet();
  assert.equal(migration.ok,true);
  assert.equal(profile.profile.progression.coins,combinedBeforeMigration);
  assert.equal(migratedCareer.wallet,combinedBeforeMigration);
  assert.equal(migratedCareer.migrateLegacyWallet().duplicate,true);
  assert.equal(profile.profile.progression.coins,combinedBeforeMigration);
});
