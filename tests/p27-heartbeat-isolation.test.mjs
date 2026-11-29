import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/room-manager.js';

test('P27 heartbeat : une session active conserve ses commandes sans checkpoint de reconnexion', () => {
  let now = 1_000;
  const manager = new RoomManager({ now: () => now });
  const created = manager.create();
  const joined = manager.join(created.id, { displayName: 'Joueur actif' });
  const room = manager.rooms.get(created.id);
  const player = room.players.get(joined.playerId);
  player.input = { x: 0.75, z: -0.25, sprint: true };
  player.lastInputSequence = 7;
  let checkpoints = 0;
  manager.persistRoom = () => { checkpoints++; return true; };

  now = 6_000;
  const heartbeat = manager.heartbeat(created.id, joined.token);

  assert.deepEqual(player.input, { x: 0.75, z: -0.25, sprint: true });
  assert.equal(player.lastSeen, now);
  assert.equal(room.updatedAt, now);
  assert.deepEqual(heartbeat, { alive: true, nextSequence: 8 });
  assert.equal(checkpoints, 0);
});

test('P27 heartbeat : une session réellement déconnectée restaure le contrôle humain', () => {
  let now = 2_000;
  const manager = new RoomManager({ now: () => now });
  const created = manager.create();
  const joined = manager.join(created.id, { displayName: 'Joueur revenu' });
  const room = manager.rooms.get(created.id);
  const player = room.players.get(joined.playerId);
  player.connected = false;
  player.aiControlled = true;
  player.controlMode = 'ai';
  player.disconnectedAt = 1_500;
  player.input = { x: 1, z: 1, sprint: true };

  const heartbeat = manager.heartbeat(created.id, joined.token);

  assert.equal(heartbeat.alive, true);
  assert.equal(player.connected, true);
  assert.equal(player.aiControlled, false);
  assert.equal(player.controlMode, 'human');
  assert.equal(player.disconnectedAt, null);
  assert.deepEqual(player.input, { x: 0, z: 0, sprint: false });
  assert.ok(room.events.some(event => event.type === 'control-restored' && event.playerId === player.id));
});
