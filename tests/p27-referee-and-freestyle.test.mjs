import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseSkillMove } from '../src/skill-moves.js';
import { classifyTackle } from '../src/referee.js';

test('P27 arbitrage : calcule la vitesse relative depuis les champs vx/vz sans confondre position et vitesse', () => {
  const result = classifyTackle({
    tackler: { team: 'red', x: 0, z: -1, vx: 0, vz: 10 },
    victim: { team: 'blue', x: 0, z: 0, vx: 0, vz: 0, facing: 0 },
  });
  assert.deepEqual(result, { foul: true, reason: 'rear-challenge' });
});

test('P27 arbitrage : une vitesse explicite reste prioritaire', () => {
  const result = classifyTackle({
    tackler: { team: 'red', x: 0, z: 1, vx: 0, vz: 20 },
    victim: { team: 'blue', x: 0, z: 0, vx: 0, vz: 0, facing: 0 },
    closingSpeed: 1,
  });
  assert.deepEqual(result, { foul: false, reason: 'fair-challenge' });
});

test('P27 arbitrage : une charge excessive est sanctionnée même sans tacle par derrière', () => {
  const result = classifyTackle({
    tackler: { team: 'red', x: 1, z: 0, vel: { x: -10, z: 0 } },
    victim: { team: 'blue', x: 0, z: 0, vel: { x: 0, z: 0 }, facing: Math.PI / 2 },
  });
  assert.deepEqual(result, { foul: true, reason: 'excessive-force' });
});

test('P27 arbitrage : positions invalides et contacts éloignés ne produisent pas de faute', () => {
  assert.deepEqual(classifyTackle({ tackler: { team: 'red', x: NaN, z: 0 }, victim: { team: 'blue', x: 0, z: 0 } }), { foul: false, reason: 'invalid-position' });
  assert.deepEqual(classifyTackle({ tackler: { team: 'red', x: 3, z: 0 }, victim: { team: 'blue', x: 0, z: 0 } }), { foul: false, reason: 'no-contact' });
});

test('P27 freestyle : débloque progressivement les gestes selon le contrôle technique', () => {
  assert.equal(chooseSkillMove({ attributes: { control: 45, pace: 40 } }).id, 'body-feint');
  assert.equal(chooseSkillMove({ attributes: { control: 65, pace: 65 } }).id, 'double-touch');
  assert.equal(chooseSkillMove({ attributes: { control: 80, pace: 50 } }).id, 'stepover');
  assert.equal(chooseSkillMove({ attributes: { control: 92, pace: 50 } }).id, 'roulette');
});

test('P27 freestyle : le geste s’échappe du côté opposé au défenseur', () => {
  const move = chooseSkillMove(
    { pos: { x: 0, z: 0 }, facing: 0, attributes: { control: 80 } },
    { pos: { x: 1, z: 0 } }
  );
  assert.equal(move.side, -1);
});

import { isDoubleTap } from '../src/touch-gestures.js';

test('P27 gestes tactiles : valide un double-tap rapide dans une zone stable', () => {
  assert.equal(isDoubleTap(
    { x: 500, y: 260, time: 1000 },
    { x: 530, y: 280, time: 1240 }
  ), true);
});

test('P27 gestes tactiles : refuse un tap trop lent, trop éloigné ou sans premier tap', () => {
  const first = { x: 500, y: 260, time: 1000 };
  assert.equal(isDoubleTap(first, { x: 510, y: 265, time: 1400 }), false);
  assert.equal(isDoubleTap(first, { x: 590, y: 265, time: 1200 }), false);
  assert.equal(isDoubleTap(null, { x: 510, y: 265, time: 1200 }), false);
});
