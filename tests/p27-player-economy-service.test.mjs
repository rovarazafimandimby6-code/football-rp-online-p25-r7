import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JsonProgressionStore } from '../server/progression-store.js';
import { JsonTransferStore } from '../server/transfer-store.js';
import { P27PlayerEconomyService } from '../server/player-economy-service.js';

function setup({ now = Date.UTC(2027, 0, 15), initialWallet = 2500 } = {}) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'p27-player-economy-'));
  const progressionStore = new JsonProgressionStore(path.join(directory, 'progression'));
  const transferStore = new JsonTransferStore(path.join(directory, 'transfers'), { now: () => now, initialWallet });
  const service = new P27PlayerEconomyService({ progressionStore, transferStore, now: () => now });
  return { directory, progressionStore, transferStore, service, cleanup: () => rmSync(directory, { recursive: true, force: true }) };
}

test('P27 économie joueur : importe une fois le portefeuille historique sans perdre les pièces de progression', () => {
  const f = setup();
  try {
    f.progressionStore.creditCoins('account-legacy', { transactionId: 'match-reward', amount: 300 });
    const career = f.transferStore.getCareer('account-legacy');
    const first = f.service.reconcileAccount('account-legacy', { career });
    assert.equal(first.ok, true);
    assert.equal(first.importedLegacyWallet, 2500);
    assert.equal(first.progression.coins, 3050);
    const again = f.service.reconcileAccount('account-legacy');
    assert.equal(again.ok, true);
    assert.equal(again.importedLegacyWallet, 0);
    assert.equal(again.progression.coins, 3050);
    assert.equal(again.career.wallet, 3050);
  } finally { f.cleanup(); }
});

test('P27 économie joueur : les salaires postérieurs à la migration sont crédités une fois', () => {
  const f = setup({ now: Date.UTC(2027, 0, 1) });
  try {
    f.transferStore.getCareer('account-salary');
    const migrated = f.service.reconcileAccount('account-salary');
    assert.equal(migrated.ok, true);
    const before = migrated.progression.coins;
    const row = f.transferStore.career('account-salary');
    row.contract = {
      id: 'contract-salary', clubId: 'club-salary', playerId: row.playerId,
      salary: 700, signedAt: new Date(Date.UTC(2027, 0, 1)).toISOString(),
      lastSalaryPaidAt: new Date(Date.UTC(2027, 0, 1)).toISOString(),
      expiresAt: new Date(Date.UTC(2027, 2, 1)).toISOString(), status: 'active'
    };
    row.clubId = 'club-salary';
    f.transferStore.persist();
    f.transferStore.now = () => Date.UTC(2027, 0, 16);
    const career = f.transferStore.getCareer('account-salary');
    const paid = f.service.reconcileAccount('account-salary', { career });
    assert.equal(paid.ok, true);
    assert.equal(paid.salaryEventsCredited, 2);
    assert.equal(paid.progression.coins, before + 1400);
    const repeated = f.service.reconcileAccount('account-salary');
    assert.equal(repeated.salaryEventsCredited, 0);
    assert.equal(repeated.progression.coins, before + 1400);
  } finally { f.cleanup(); }
});

test('P27 économie joueur : une panne pendant le crédit laisse le salaire récupérable', () => {
  const f = setup({ now: Date.UTC(2027, 0, 1) });
  try {
    f.transferStore.getCareer('account-retry');
    f.service.reconcileAccount('account-retry');
    const row = f.transferStore.career('account-retry');
    row.contract = {
      id: 'contract-retry', clubId: 'club-retry', playerId: row.playerId,
      salary: 500, signedAt: new Date(Date.UTC(2027, 0, 1)).toISOString(),
      lastSalaryPaidAt: new Date(Date.UTC(2027, 0, 1)).toISOString(),
      expiresAt: new Date(Date.UTC(2027, 2, 1)).toISOString(), status: 'active'
    };
    row.clubId = 'club-retry';
    f.transferStore.persist();
    f.transferStore.now = () => Date.UTC(2027, 0, 8);
    const career = f.transferStore.getCareer('account-retry');
    const persist = f.progressionStore.persist.bind(f.progressionStore);
    f.progressionStore.persist = () => { throw new Error('DISK_FULL'); };
    assert.throws(() => f.service.reconcileAccount('account-retry', { career }), /DISK_FULL/);
    f.progressionStore.persist = persist;
    const retry = f.service.reconcileAccount('account-retry', { career });
    assert.equal(retry.ok, true);
    assert.equal(retry.salaryEventsCredited, 1);
  } finally { f.cleanup(); }
});
