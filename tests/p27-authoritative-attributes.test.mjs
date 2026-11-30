import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlayerAction, stepRoomSimulation } from '../server/simulation.js';

function player(id, team, attributes = {}, extra = {}) {
  return {
    id, team, role: 'FWD', isOnPitch: true, connected: true, aiControlled: false,
    attributes, x: 0, z: 0, vx: 0, vz: 0, facing: Math.PI / 2,
    input: { x: 0, z: 0, sprint: false }, stats: {}, ...extra,
  };
}
function roomWith(owner, other = null) {
  const players = new Map([[owner.id, owner]]);
  if (other) players.set(other.id, other);
  return {
    players, ball: { x: 0.5, y: 0.36, z: 0, vx: 0, vy: 0, vz: 0, ownerId: owner.id, lastTouchTeam: owner.team },
    score: { blue: 0, red: 0 }, events: [], elapsedMs: 1000,
    goalPauseMs: 0, stoppageMs: 0, attackDirection: { blue: 1, red: -1 },
  };
}

test('P27 serveur : la note TIR augmente la puissance sans supprimer les limites', () => {
  const weak = player('weak', 'blue', { shooting: 25 });
  const strong = player('strong', 'blue', { shooting: 85 });
  const a = roomWith(weak), b = roomWith(strong);
  assert.equal(applyPlayerAction(a, weak, 'shoot', 1000), true);
  assert.equal(applyPlayerAction(b, strong, 'shoot', 1000), true);
  assert.ok(Math.hypot(b.ball.vx, b.ball.vz) > Math.hypot(a.ball.vx, a.ball.vz));
  assert.ok(Math.hypot(b.ball.vx, b.ball.vz) < 22);
});

test('P27 serveur : la note PASSE influence la vitesse de livraison', () => {
  const weak = player('weak-pass', 'blue', { passing: 25 });
  const strong = player('strong-pass', 'blue', { passing: 85 });
  const a = roomWith(weak), b = roomWith(strong);
  applyPlayerAction(a, weak, 'pass', 1000);
  applyPlayerAction(b, strong, 'pass', 1000);
  assert.ok(Math.hypot(b.ball.vx, b.ball.vz) > Math.hypot(a.ball.vx, a.ball.vz));
});

test('P27 serveur : la note DEFENSE augmente la portée utile du duel', () => {
  const victimA = player('victim-a', 'red', { control: 50 }, { x: 1.5, facing: -Math.PI / 2 });
  const low = player('low-def', 'blue', { defense: 45 }, { facing: Math.PI / 2 });
  const roomLow = roomWith(victimA, low);
  roomLow.ball.ownerId = victimA.id;
  assert.equal(applyPlayerAction(roomLow, low, 'tackle', 1000), true);
  assert.equal(roomLow.ball.ownerId, victimA.id);

  const victimB = player('victim-b', 'red', { control: 50 }, { x: 1.5, facing: -Math.PI / 2 });
  const high = player('high-def', 'blue', { defense: 99 }, { facing: Math.PI / 2 });
  const roomHigh = roomWith(victimB, high);
  roomHigh.ball.ownerId = victimB.id;
  assert.equal(applyPlayerAction(roomHigh, high, 'tackle', 1000), true);
  assert.equal(roomHigh.ball.ownerId, high.id);
});

function firstTouch(control) {
  const receiver = player('receiver', 'blue', { control });
  const room = roomWith(receiver);
  room.ball.ownerId = null;
  room.ball.x = 0.5;
  room.ball.vx = -3;
  room.ball.vz = 0;
  stepRoomSimulation(room, 0.05);
  return Math.abs(room.ball.vx);
}
test('P27 serveur : le CONTROLE réduit la vitesse résiduelle après une réception', () => {
  assert.ok(firstTouch(90) < firstTouch(20));
});

function sprintTick(endurance) {
  const runner = player('runner', 'blue', { pace: 55, stamina: endurance }, {
    input: { x: 1, z: 0, sprint: true }, stamina: 1,
  });
  const room = roomWith(runner);
  room.ball.x = 20;
  room.ball.ownerId = null;
  for (let i = 0; i < 20; i++) stepRoomSimulation(room, 0.05);
  return runner;
}
test('P27 serveur : ENDURANCE réduit la dépense de stamina pendant les sprints', () => {
  const low = sprintTick(15);
  const high = sprintTick(90);
  assert.ok(high.stamina > low.stamina);
  assert.ok(high.vx > low.vx);
});


test('P27 serveur : les postes spécialisés modulent les actions sans les interdire', () => {
  const forward = player('role-forward', 'blue', { shooting: 60, passing: 60 }, { role: 'FWD' });
  const midfielder = player('role-mid', 'blue', { shooting: 60, passing: 60 }, { role: 'MID' });
  const defender = player('role-def', 'blue', { defense: 60 }, { role: 'DEF' });
  const goalkeeper = player('role-gk', 'blue', { defense: 60, control: 60 }, { role: 'GK' });
  const shotFwd = roomWith(forward), shotMid = roomWith(midfielder);
  assert.equal(applyPlayerAction(shotFwd, forward, 'shoot', 1000), true);
  assert.equal(applyPlayerAction(shotMid, midfielder, 'shoot', 1000), true);
  assert.ok(Math.hypot(shotFwd.ball.vx, shotFwd.ball.vz) > Math.hypot(shotMid.ball.vx, shotMid.ball.vz));

  const passMidPlayer = player('role-mid-pass', 'blue', { passing: 60 }, { role: 'MID' });
  const passFwdPlayer = player('role-forward-pass', 'blue', { passing: 60 }, { role: 'FWD' });
  const passMid = roomWith(passMidPlayer), passFwd = roomWith(passFwdPlayer);
  assert.equal(applyPlayerAction(passMid, passMidPlayer, 'pass', 1000), true);
  assert.equal(applyPlayerAction(passFwd, passFwdPlayer, 'pass', 1000), true);
  assert.ok(Math.hypot(passMid.ball.vx, passMid.ball.vz) > Math.hypot(passFwd.ball.vx, passFwd.ball.vz));

  const victimDef = player('role-victim-def', 'red', {}, { x: 1.2, facing: -Math.PI / 2 });
  const victimGk = player('role-victim-gk', 'red', {}, { x: 1.2, facing: -Math.PI / 2 });
  const tackleDef = roomWith(victimDef, defender); tackleDef.ball.ownerId = victimDef.id;
  const tackleGk = roomWith(victimGk, goalkeeper); tackleGk.ball.ownerId = victimGk.id;
  assert.equal(applyPlayerAction(tackleDef, defender, 'tackle', 1000), true);
  assert.equal(applyPlayerAction(tackleGk, goalkeeper, 'tackle', 1000), true);
  assert.equal(tackleDef.ball.ownerId, defender.id);
  assert.equal(tackleGk.ball.ownerId, goalkeeper.id);
});

test('P27 serveur : la portée du gardien dépend de ses qualités défensives et du tir', async () => {
  const { goalkeeperSaveReach } = await import('../src/gameplay-tuning.js');
  const low = player('keeper-low', 'blue', { defense: 25, control: 25 }, { role: 'GK' });
  const high = player('keeper-high', 'blue', { defense: 90, control: 90 }, { role: 'GK' });
  assert.ok(goalkeeperSaveReach(1.2, high, 10) > goalkeeperSaveReach(1.2, low, 10));
  assert.ok(goalkeeperSaveReach(1.2, high, 13) < goalkeeperSaveReach(1.2, high, 8));
});
