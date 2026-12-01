import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePlayerAppearance, PLAYER_APPEARANCE_OPTIONS } from '../src/player-appearance.js';

test('all match players receive a stable visual identity based on persistent player ID', () => {
  const first = resolvePlayerAppearance({ playerId: 'club-a-ai-01', number: 1, team: 'blue' });
  const restored = resolvePlayerAppearance({ playerId: 'club-a-ai-01', number: 1, team: 'red' });
  assert.deepEqual(restored, first);
  assert.ok(PLAYER_APPEARANCE_OPTIONS.skinTones.includes(first.skinTone));
  assert.ok(PLAYER_APPEARANCE_OPTIONS.bodyBuilds.includes(first.bodyBuild));
  assert.ok(PLAYER_APPEARANCE_OPTIONS.hairStyles.includes(first.hairStyle));
  assert.ok(PLAYER_APPEARANCE_OPTIONS.faceShapes.includes(first.faceShape));
  assert.ok(PLAYER_APPEARANCE_OPTIONS.eyeShapes.includes(first.eyeShape));
});

test('different system and future human IDs receive varied, repeatable appearances', () => {
  const ids = Array.from({ length: 40 }, (_, index) => 'player-' + (index + 1));
  const appearances = ids.map(playerId => resolvePlayerAppearance({ playerId }));
  assert.ok(new Set(appearances.map(item => item.skinTone)).size > 1);
  assert.ok(new Set(appearances.map(item => item.hairStyle)).size > 1);
  assert.ok(new Set(appearances.map(item => item.faceShape)).size > 1);
  assert.deepEqual(appearances, ids.map(playerId => resolvePlayerAppearance({ playerId })));
});

test('human custom appearance always takes precedence over generated defaults', () => {
  const custom = {
    skinTone: 'deep', bodyBuild: 'lean', hairStyle: 'long', hairColor: 'blond',
    faceShape: 'square', eyeShape: 'hooded',
    kitColors: { primary: '#112233', secondary: '#223344', accent: '#334455' }
  };
  const result = resolvePlayerAppearance({ playerId: 'FRP-675757', appearance: custom });
  for (const key of ['skinTone','bodyBuild','hairStyle','hairColor','faceShape','eyeShape']) assert.equal(result[key], custom[key]);
  assert.deepEqual(result.kitColors, custom.kitColors);
});

test('invalid legacy appearance fields are safely completed without losing valid club kit colors', () => {
  const result = resolvePlayerAppearance({
    playerId: 'legacy-player-17',
    appearance: { skinTone: 'unknown', bodyBuild: 'huge', kitColors: { primary: '#abcdef', secondary: '#123456', accent: '#fedcba' } }
  });
  assert.ok(PLAYER_APPEARANCE_OPTIONS.skinTones.includes(result.skinTone));
  assert.ok(PLAYER_APPEARANCE_OPTIONS.bodyBuilds.includes(result.bodyBuild));
  assert.deepEqual(result.kitColors, { primary: '#abcdef', secondary: '#123456', accent: '#fedcba' });
});


test('legacy system players without IDs receive distinct stable visual identities per squad slot', async () => {
  const { Player } = await import('../src/player.js');
  const make = (slotIndex) => new Player({ team: 'blue', number: 8, name: 'System player', role: 'MID', slotIndex, homePos: { x: slotIndex, z: 0 } });
  const first = make(0);
  const second = make(1);
  const restored = make(0);
  assert.notEqual(first.id, second.id);
  assert.deepEqual(first.appearance, restored.appearance);
  assert.notDeepEqual(first.appearance, second.appearance);
  first.visual.dispose?.(); second.visual.dispose?.(); restored.visual.dispose?.();
});

test('persistent human IDs keep the same appearance across teams and match instances', () => {
  const humanId = 'FRP-675757';
  const first = resolvePlayerAppearance({ playerId: humanId, team: 'blue', number: 10 });
  const laterMatch = resolvePlayerAppearance({ playerId: humanId, team: 'red', number: 27 });
  assert.deepEqual(laterMatch, first);
});
