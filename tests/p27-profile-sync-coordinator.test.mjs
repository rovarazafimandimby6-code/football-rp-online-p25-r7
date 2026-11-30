import test from 'node:test';
import assert from 'node:assert/strict';
import { ProfileSyncCoordinator } from '../src/profile-sync-coordinator.js';

const identity = { accountId: 'account-1', id: 'FRP-123456' };

function fixture({ sync = async () => ({ uploaded: 1, remaining: 0 }) } = {}) {
  const calls = { sync: 0 };
  const outbox = {
    status: () => ({ pending: 1 }),
    enqueue: () => ({ operationId: 'operation-1234567890' }),
  };
  const accountClient = {
    hasSession: true,
    account: { id: identity.accountId, playerId: identity.id },
    enqueueProfileSnapshot: (_profile, queue) => queue.enqueue('profile_snapshot', { displayName: 'Test' }),
    syncPendingProfileSnapshots: async (...args) => { calls.sync++; return sync(...args); },
  };
  const coordinator = new ProfileSyncCoordinator({
    accountClient, outbox, getProfile: () => ({ identity: { displayName: 'Test' } }),
    getLocalIdentity: () => identity,
  });
  return { coordinator, calls, accountClient };
}

test('profile sync coalesces simultaneous flush requests into one upload', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const f = fixture({ sync: async () => { await gate; return { uploaded: 1, remaining: 0 }; } });
  const first = f.coordinator.flush();
  const second = f.coordinator.flush();
  assert.equal(first, second);
  await Promise.resolve();
  assert.equal(f.calls.sync, 1);
  release();
  assert.deepEqual(await first, { uploaded: 1, remaining: 0 });
  assert.equal(f.coordinator.flushPromise, null);
});

test('profile sync releases its single-flight lock after a failed upload so it can retry', async () => {
  let attempts = 0;
  const f = fixture({ sync: async () => {
    attempts++;
    if (attempts === 1) throw new Error('NETWORK_OFFLINE');
    return { uploaded: 1, remaining: 0 };
  } });
  await assert.rejects(f.coordinator.flush(), /NETWORK_OFFLINE/);
  assert.deepEqual(await f.coordinator.flush(), { uploaded: 1, remaining: 0 });
  assert.equal(attempts, 2);
});

test('profile sync refuses to deliver pending data to a different linked identity', async () => {
  const f = fixture();
  f.accountClient.account = { id: 'another-account', playerId: 'FRP-654321' };
  const result = await f.coordinator.flush();
  assert.equal(result.reason, 'ACCOUNT_LOCAL_IDENTITY_MISMATCH');
  assert.equal(result.blocked, 1);
  assert.equal(f.calls.sync, 0);
});
