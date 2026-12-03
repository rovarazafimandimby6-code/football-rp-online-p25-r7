import test from 'node:test';
import assert from 'node:assert/strict';
import { P27_OFFLINE_ONLY, P27_RUNTIME_MODE, getP27RuntimeCapabilities } from '../src/offline-runtime.js';

test('P27 remains offline-only even when a network connection exists', () => {
  assert.equal(P27_OFFLINE_ONLY, true);
  assert.equal(P27_RUNTIME_MODE, 'offline');
});

test('core game systems are local and no network service is required', () => {
  const capabilities = getP27RuntimeCapabilities();
  for (const key of ['localProfile','localCareer','localMatchSimulation','localProgression','localTransferMarket','localCompetitions','localResults']) {
    assert.equal(capabilities[key], true, key);
  }
  for (const key of ['onlineAccounts','onlineMatchmaking','cloudSynchronization','networkRequired']) {
    assert.equal(capabilities[key], false, key);
  }
});
