import test from 'node:test';
import assert from 'node:assert/strict';
import { paceSpeedFactor, paceAccelerationRate } from '../src/gameplay-tuning.js';

test('P27 attribut RAP : une note de 45 produit une vitesse sensiblement inférieure à une note de 75', () => {
  const slowForward = { role: 'FWD', attributes: { pace: 45 } };
  const fastForward = { role: 'FWD', attributes: { pace: 75 } };
  assert.ok(paceSpeedFactor(slowForward) < paceSpeedFactor(fastForward));
  assert.ok(paceSpeedFactor(slowForward) <= paceSpeedFactor(fastForward) * 0.88);
});

test('P27 attribut RAP : le joueur rapide accélère aussi plus vite', () => {
  assert.ok(paceAccelerationRate({ attributes: { pace: 45 } }) < paceAccelerationRate({ attributes: { pace: 75 } }));
});

test('P27 attribut RAP : les facteurs restent bornés pour les notes extrêmes', () => {
  assert.ok(paceSpeedFactor({ attributes: { pace: 1 } }) >= 0.75);
  assert.ok(paceSpeedFactor({ attributes: { pace: 99 } }) <= 1.22);
  assert.ok(paceAccelerationRate(1) >= 6.1);
  assert.ok(paceAccelerationRate(99) <= 16.9);
});
