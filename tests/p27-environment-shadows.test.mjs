import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('P27 ombres : le ballon possède une ombre de contact et une ombre diffuse dynamiques', async () => {
  const source = await readFile(new URL('../src/ball.js', import.meta.url), 'utf8');
  assert.match(source, /ball-ground-shadow/);
  assert.match(source, /ball-shadow-soft/);
  assert.match(source, /ball-shadow-contact/);
  assert.match(source, /this\.shadowSoft\.material\.opacity = Math\.max/);
  assert.match(source, /this\.shadowContact\.scale\.setScalar/);
});

test('P27 ombres : les cages et les fanions ont des ombres au sol peu coûteuses', async () => {
  const source = await readFile(new URL('../src/field.js', import.meta.url), 'utf8');
  assert.match(source, /function createGroundBlobShadow/);
  assert.match(source, /frameShadow/);
  assert.match(source, /leftFootShadow/);
  assert.match(source, /rightFootShadow/);
  assert.match(source, /flagShadow/);
  assert.match(source, /toneMapped: false/);
});

test('P27 ombres : les ombres statiques sont indépendantes des shadow maps GPU', async () => {
  const source = await readFile(new URL('../src/field.js', import.meta.url), 'utf8');
  const scene = await readFile(new URL('../src/scene.js', import.meta.url), 'utf8');
  assert.match(source, /userData\.isGroundShadow = true/);
  assert.match(scene, /renderer\.shadowMap\.enabled = profile\.shadows/);
});
