import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/room-manager.js';

function fixture() {
  let now = 10_000;
  const manager = new RoomManager({
    now: () => now,
    disconnectGraceMs: 300_000,
    reconnectWindowMs: 15_000,
  });
  const room = manager.create();
  const joined = manager.join(room.id, { displayName: 'Humain déconnecté' });
  const internal = manager.rooms.get(room.id);
  const human = internal.players.get(joined.playerId);
  human.role = 'DEF';
  const reserve = [...internal.players.values()].find(player =>
    player.isBot && player.team === human.team && player.isOnPitch === false
  );
  reserve.role = 'DEF';
  return {
    manager, roomId: room.id, joined, internal, human, reserve,
    advance(ms) { now += ms; manager.tick(0); },
  };
}

test('P27 déconnexion : relais système temporaire pendant 15 secondes puis remplacement par une réserve du même poste', () => {
  const f = fixture();
  const originalSlot = f.human.slot;
  f.manager.leave(f.roomId, f.joined.token);

  f.advance(14_999);
  let state = f.manager.get(f.roomId);
  let human = state.players.find(player => player.id === f.joined.playerId);
  assert.equal(human.isOnPitch, true);
  assert.equal(human.aiControlled, true);
  assert.equal(human.reconnectRemainingMs, 1);

  f.advance(1);
  state = f.manager.get(f.roomId);
  human = state.players.find(player => player.id === f.joined.playerId);
  const replacement = state.players.find(player => player.id === f.reserve.id);
  assert.equal(human.isOnPitch, false);
  assert.equal(human.controlMode, 'bench');
  assert.equal(human.aiControlled, false);
  assert.equal(replacement.isOnPitch, true);
  assert.equal(replacement.slot, originalSlot);
  assert.equal(replacement.role, 'DEF');
  assert.ok(state.events.some(event => event.type === 'system-replacement' && event.playerId === f.joined.playerId));
});

test('P27 reconnexion : le joueur récupère son avatar si la reconnexion arrive avant 15 secondes', () => {
  const f = fixture();
  f.manager.leave(f.roomId, f.joined.token);
  f.advance(14_999);
  const result = f.manager.reconnect(f.roomId, f.joined.token);
  const human = result.state.players.find(player => player.id === f.joined.playerId);
  assert.equal(human.connected, true);
  assert.equal(human.isOnPitch, true);
  assert.equal(human.controlMode, 'human');
  assert.equal(human.aiControlled, false);
  assert.ok(result.state.events.some(event => event.type === 'control-restored' && event.playerId === f.joined.playerId));
});

test('P27 reconnexion tardive : le joueur revient sur le banc après remplacement et peut demander sa réentrée', () => {
  const f = fixture();
  f.manager.leave(f.roomId, f.joined.token);
  f.advance(15_000);
  const result = f.manager.reconnect(f.roomId, f.joined.token);
  const human = result.state.players.find(player => player.id === f.joined.playerId);
  assert.equal(human.connected, true);
  assert.equal(human.isOnPitch, false);
  assert.equal(human.controlMode, 'bench');
  assert.ok(result.state.events.some(event => event.type === 'human-reconnected-on-bench' && event.playerId === f.joined.playerId));
  const request = f.manager.requestEntry(f.roomId, f.joined.token);
  assert.equal(request.queued, true);
});
