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
