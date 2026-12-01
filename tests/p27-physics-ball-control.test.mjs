import test from 'node:test';
import assert from 'node:assert/strict';
import { PhysicsEngine } from '../src/physics.js';
import { PITCH } from '../src/pitch.js';

function makeBall(owner) {
  return {
    owner,
    pos: { x: 0, y: PITCH.BALL_R, z: 0 },
    vel: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    syncVisual() {}
  };
}

test('physics places a pressured dribble touch away from the nearest defender', () => {
  const carrier = {
    team: 'blue', role: 'MID', preferredFoot: 'right',
    attributes: { control: 90 },
    pos: { x: 0, z: 0 }, vel: { x: 0, z: 0 },
    facing: 0, dribblePhase: 0, dribbleSprintHeld: false
  };
  const defender = { team: 'red', pos: { x: 1.1, z: 0 }, isOnPitch: true };
  const ball = makeBall(carrier);
  new PhysicsEngine().stepBall(ball, [carrier, defender], 0.1);
  assert.ok(ball.pos.x < 0, 'ball should shift away from a defender approaching on the carrier right');
  assert.ok(ball.pos.z > 0, 'ball remains in front of the carrier');
  assert.ok(carrier.dribblePressure > 0.8);
});

test('physics does not invent a shielding offset when no opponent is nearby', () => {
  const carrier = {
    team: 'blue', role: 'MID', attributes: { control: 90 },
    pos: { x: 0, z: 0 }, vel: { x: 0, z: 0 },
    facing: 0, dribblePhase: 0, dribbleSprintHeld: false
  };
  const ball = makeBall(carrier);
  new PhysicsEngine().stepBall(ball, [carrier], 0.1);
  assert.equal(carrier.dribblePressure, 0);
  assert.equal(ball.pos.x > 0, true, 'only the normal alternating touch offset remains');
});


import { firstTouchProfile } from '../src/gameplay-tuning.js';

test('first-touch profile rewards body alignment and the preferred foot', () => {
  const player = { preferredFoot: 'right', attributes: { control: 88 } };
  const clean = firstTouchProfile(player, 8, 0.9, 0, 0, 'right');
  const poor = firstTouchProfile(player, 8, -0.8, 0, 0, 'right');
  const weak = firstTouchProfile(player, 8, 0.9, 0, 0, 'left');
  assert.ok(clean.retention < poor.retention, 'a reception from behind should retain more incoming speed');
  assert.equal(weak.weakFoot, true);
  assert.ok(weak.retention > clean.retention, 'weak-foot contact should be less clean');
});

test('first-touch profile redirects away from a close defender and stays bounded', () => {
  const player = { preferredFoot: 'right', attributes: { control: 92 } };
  const open = firstTouchProfile(player, 9, 0.8, 0, 0, 'right');
  const pressured = firstTouchProfile(player, 9, 0.8, 0.9, 1, 'right');
  assert.ok(pressured.lateralOutlet < 0, 'defender on the right should bias the outlet left');
  assert.ok(pressured.retention <= 0.9 && pressured.retention >= 0.025);
  assert.ok(pressured.redirect >= 0.06 && pressured.redirect <= 0.28);
  assert.equal(open.lateralOutlet, 0);
});

test('physics applies a pressure-aware first touch and tracks the contact foot', () => {
  const receiver = {
    team: 'blue', role: 'MID', preferredFoot: 'right',
    attributes: { control: 90 }, pos: { x: 0, z: 0 }, vel: { x: 0, z: 0 },
    facing: 0, actionCooldown: 0,
    triggerAnim() {}
  };
  const defender = { team: 'red', pos: { x: 0.9, z: 0 }, isOnPitch: true };
  const ball = {
    owner: null, lastTouchTeam: 'red',
    pos: { x: 0, y: PITCH.BALL_R, z: 0.12 },
    vel: { x: 0, y: 0, z: -6, set(x, y, z) { this.x = x; this.y = y; this.z = z; }, multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; } },
    syncVisual() {}
  };
  new PhysicsEngine().stepBall(ball, [receiver, defender], 0.01);
  assert.equal(ball.owner, receiver);
  assert.ok(receiver.firstTouchPressure > 0.8);
  assert.equal(receiver.firstTouchFoot, 'right');
  assert.equal(receiver.firstTouchWeakFoot, false);
  assert.ok(ball.vel.x < 0, 'first touch should angle away from a defender on the right');
});
