import test from 'node:test';
import assert from 'node:assert/strict';
import { OfflineMatchOutbox } from '../src/offline-match-outbox.js';

const playerId = 'FRP-123456';
const accountId = '123e4567-e89b-42d3-a456-426614174000';
function memoryStorage() {
  const map = new Map();
  return {
    getItem: key => map.has(key) ? map.get(key) : null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key)
  };
}
const match = (overrides = {}) => ({
  matchId: 'offline-match-0001', result: 'win', finalizedAt: 1_800_000_000_000,
  teamName: 'Tana FC', opponent: 'Coastal FC', role: 'FWD',
  minutesPlayedMs: 240_000, rating: 8.4, cleanSheet: true, playerOfMatch: true,
  stats: { goals: 2, assists: 1, shots: 4, passes: 12, completedPasses: 10 },
  ...overrides
});
function make(storage = memoryStorage(), now = () => 1_800_000_000_000) {
  let id = 0;
  return new OfflineMatchOutbox({ storage, now, operationIdFactory: () => 'offline-operation-' + String(++id).padStart(4, '0') });
}

test('offline result is persisted and restored as explicitly unverified evidence', () => {
  const storage = memoryStorage();
  const queue = make(storage);
  const result = queue.enqueue({ playerId, accountId, match: match() });
  const restored = new OfflineMatchOutbox({ storage });
  assert.equal(result.queued, true);
  assert.equal(restored.pending()[0].source, 'offline-unverified');
  assert.equal(restored.pending()[0].match.stats.goals, 2);
  assert.equal(restored.status().pending, 1);
});

test('offline result enqueue is idempotent by player and match ID', () => {
  const queue = make();
  const first = queue.enqueue({ playerId, accountId, match: match() });
  const duplicate = queue.enqueue({ playerId, accountId, match: match({ result: 'loss' }) });
  assert.equal(first.operation.operationId, duplicate.operation.operationId);
  assert.equal(duplicate.duplicate, true);
  assert.equal(queue.pending()[0].match.result, 'win');
});

test('offline result rejects identity conflicts and malformed identities', () => {
  const queue = make();
  queue.enqueue({ playerId, accountId, match: match() });
  assert.throws(() => queue.enqueue({ playerId, accountId: '123e4567-e89b-42d3-a456-426614174001', match: match() }), /IDENTITY_CONFLICT/);
  assert.throws(() => queue.enqueue({ playerId: 'not-an-id', match: match() }), /IDENTITY_INVALID/);
  assert.throws(() => queue.enqueue({ playerId, match: match({ result: 'void' }) }), /MATCH_INVALID/);
});

test('offline result payload is bounded and sanitized before persistence', () => {
  const queue = make();
  queue.enqueue({ playerId, match: match({
    teamName: '<script>Team</script>',
    stats: { goals: -3, assists: 2.9, passes: 4 }
  }) });
  const saved = queue.pending()[0].match;
  assert.equal(saved.teamName, 'scriptTeam/script');
  assert.equal(saved.stats.goals, 0);
  assert.equal(saved.stats.assists, 0);
  assert.equal(saved.stats.passes, 4);
});

test('offline result retry metadata is persisted and acknowledgement removes only its operation', () => {
  const storage = memoryStorage();
  const queue = make(storage, () => 1000);
  const op = queue.enqueue({ playerId, match: match() }).operation;
  assert.equal(queue.markAttempt(op.operationId), true);
  const restored = new OfflineMatchOutbox({ storage });
  assert.equal(restored.pending()[0].attempts, 1);
  assert.equal(restored.pending()[0].nextAttemptAt, 31_000);
  assert.equal(restored.acknowledge(op.operationId), true);
  assert.equal(restored.status().pending, 0);
  assert.equal(restored.acknowledge(op.operationId), false);
});

test('offline result queue fails closed on corrupt persisted state', () => {
  const storage = memoryStorage();
  storage.setItem('fpro.offline-match-outbox.v1', '{broken');
  const queue = make(storage);
  assert.throws(() => queue.pending(), /OUTBOX_CORRUPT/);
});

test('offline pending delivery is restricted to the exact local account and career player', () => {
  const queue = make(memoryStorage(), () => 1000);
  const item = queue.enqueue({ playerId, accountId, match: match() }).operation;
  assert.equal(queue.pendingForIdentity({ playerId, accountId }).length, 1);
  assert.equal(queue.pendingForIdentity({ playerId: 'FRP-654321', accountId }).length, 0);
  assert.equal(queue.pendingForIdentity({ playerId, accountId: '123e4567-e89b-42d3-a456-426614174001' }).length, 0);
  queue.markAttempt(item.operationId);
  assert.equal(queue.pendingForIdentity({ playerId, accountId, at: 1_000 }).length, 0);
  assert.equal(queue.pendingForIdentity({ playerId, accountId, at: 100_000 }).length, 1);
});

test('offline match outbox rejects unsafe acknowledgement inputs without clearing other rows', () => {
  const queue = make();
  const a = queue.enqueue({ playerId, accountId, match: match() }).operation;
  const b = queue.enqueue({ playerId, accountId, match: match({ matchId: 'offline-match-0002' }) }).operation;
  assert.equal(queue.acknowledge('not-a-real-operation'), false);
  assert.equal(queue.status().pending, 2);
  assert.equal(queue.acknowledge(a.operationId), true);
  assert.deepEqual(queue.pending().map(row => row.operationId), [b.operationId]);
});


test('offline outbox rejects operation IDs that the server cannot accept', () => {
  const invalid = new OfflineMatchOutbox({ storage: memoryStorage(), operationIdFactory: () => 'bad operation id 123' });
  assert.throws(() => invalid.enqueue({ playerId, accountId, match: match() }), /OPERATION_ID_INVALID/);
  const storage = memoryStorage();
  storage.setItem('fpro.offline-match-outbox.v1', JSON.stringify({ version: 1, operations: [{
    operationId: 'bad operation id 123', playerId, accountId, source: 'offline-unverified',
    createdAt: 1, attempts: 0, nextAttemptAt: 0, match: match()
  }] }));
  assert.throws(() => new OfflineMatchOutbox({ storage }).pending(), /OUTBOX_CORRUPT/);
});


test('offline outbox strips client-supplied official fixture and club authority fields',()=>{
 const queue=make();
 queue.enqueue({playerId,accountId,match:match({
  fixtureId:'forged-official-fixture',competitionId:'forged-coc',homeClubId:'forged-home',
  awayClubId:'forged-away',officialScore:{home:99,away:0},humanParticipants:2
 })});
 const operation=queue.pending()[0];
 assert.equal(operation.source,'offline-unverified');
 assert.equal(Object.hasOwn(operation.match,'fixtureId'),false);
 assert.equal(Object.hasOwn(operation.match,'competitionId'),false);
 assert.equal(Object.hasOwn(operation.match,'homeClubId'),false);
 assert.equal(Object.hasOwn(operation.match,'awayClubId'),false);
 assert.equal(Object.hasOwn(operation.match,'officialScore'),false);
 assert.equal(Object.hasOwn(operation.match,'humanParticipants'),false);
});
