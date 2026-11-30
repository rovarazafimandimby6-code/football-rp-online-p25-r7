import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyTackle } from '../src/referee.js';

test('P27 arbitrage : la vitesse de rapprochement est calculée si elle n’est pas fournie', () => {
  const result = classifyTackle({
    tackler: { team: 'red', x: 0, z: -1, vx: 0, vz: 10 },
    victim: { team: 'blue', x: 0, z: 0, vx: 0, vz: 0, facing: 0 },
  });
  assert.deepEqual(result, { foul: true, reason: 'rear-challenge' });
});

test('P27 arbitrage : une vitesse de rapprochement explicite reste prioritaire', () => {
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

test('P27 arbitrage : une position invalide ou un contact trop éloigné ne produit pas de faute', () => {
  assert.deepEqual(classifyTackle({
    tackler: { team: 'red', x: Number.NaN, z: 0 },
    victim: { team: 'blue', x: 0, z: 0 },
  }), { foul: false, reason: 'invalid-position' });
  assert.deepEqual(classifyTackle({
    tackler: { team: 'red', x: 3, z: 0 },
    victim: { team: 'blue', x: 0, z: 0 },
  }), { foul: false, reason: 'no-contact' });
});
