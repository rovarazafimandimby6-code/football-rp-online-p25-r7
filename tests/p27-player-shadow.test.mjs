import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolveGroundShadow } from '../src/player-shadow.js';

test('P27 ombres : un joueur au sol conserve une ombre de contact douce', () => {
  const shadow = resolveGroundShadow(0.92, 'idle');
  assert.equal(shadow.scaleX, 1);
  assert.equal(shadow.scaleZ, 1);
  assert.ok(shadow.contactOpacity > shadow.ambientOpacity);
  assert.ok(shadow.contactOpacity > 0);
});

test('P27 ombres : l’ombre s’élargit et s’adoucit pendant un saut', () => {
  const grounded = resolveGroundShadow(0.92, 'idle');
  const jumping = resolveGroundShadow(1.3, 'celebrate');
  assert.ok(jumping.scaleX > grounded.scaleX);
  assert.ok(jumping.scaleZ > grounded.scaleZ);
  assert.ok(jumping.contactOpacity < grounded.contactOpacity);
  assert.ok(jumping.ambientOpacity < grounded.ambientOpacity);
});

test('P27 ombres : une posture basse conserve une ombre étalée au sol', () => {
  const shadow = resolveGroundShadow(0.42, 'tackle');
  assert.ok(shadow.scaleX > 1);
  assert.ok(shadow.scaleZ < 1);
  assert.ok(shadow.contactOpacity > 0);
});

test('P27 ombres : la géométrie de contact est indépendante des ombres GPU', async () => {
  const source = await readFile(new URL('../src/player.js', import.meta.url), 'utf8');
  const scene = await readFile(new URL('../src/scene.js', import.meta.url), 'utf8');
  assert.match(source, /player-ground-shadow/);
  assert.match(source, /player-shadow-soft/);
  assert.match(source, /player-shadow-contact/);
  assert.match(source, /resolveGroundShadow\(v\.body\.position\.y, state\)/);
  assert.match(scene, /renderer\.shadowMap\.enabled = profile\.shadows/);
});
