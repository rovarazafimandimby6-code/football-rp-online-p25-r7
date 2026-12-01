import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePlayerAppearance, resolveStablePlayerId, PLAYER_APPEARANCE_OPTIONS } from '../src/player-appearance.js';
import { validateProfile } from '../src/player-profile.js';
import { gaitProfile } from '../src/animation-tuning.js';
import { setKitMaterials, cloneHairMaterials, disposePlayerVisualResources, configurePlayerMeshPerformance } from '../src/player-materials.js';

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
    faceShape: 'square', eyeShape: 'hooded', beardStyle: 'beard',
    kitColors: { primary: '#112233', secondary: '#223344', accent: '#334455' }
  };
  const result = resolvePlayerAppearance({ playerId: 'FRP-675757', appearance: custom });
  for (const key of ['skinTone','bodyBuild','hairStyle','hairColor','faceShape','eyeShape']) assert.equal(result[key], custom[key]);
  assert.equal(result.beardStyle, 'beard');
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


test('legacy system players without IDs receive distinct stable identities per squad slot', () => {
  const firstId = resolveStablePlayerId({ team: 'blue', role: 'MID', number: 8, slotIndex: 0 });
  const secondId = resolveStablePlayerId({ team: 'blue', role: 'MID', number: 8, slotIndex: 1 });
  const restoredId = resolveStablePlayerId({ team: 'blue', role: 'MID', number: 8, slotIndex: 0 });
  assert.notEqual(firstId, secondId);
  assert.equal(firstId, restoredId);
  assert.match(firstId, /^legacy-blue-MID-8-0$/);
  assert.notDeepEqual(resolvePlayerAppearance({ playerId: firstId }), resolvePlayerAppearance({ playerId: secondId }));
});

test('persistent human IDs keep the same appearance across teams and match instances', () => {
  const humanId = 'FRP-675757';
  const first = resolvePlayerAppearance({ playerId: humanId, team: 'blue', number: 10 });
  const laterMatch = resolvePlayerAppearance({ playerId: humanId, team: 'red', number: 27 });
  assert.deepEqual(laterMatch, first);
});


test('GLTF superhero atlas is not tinted with team kit colours and materials are isolated per player', async () => {
  const makeMaterial = name => ({ name, roughness: 0.4, color: { value: null, set(value) { this.value = value; } }, map: { texture: true }, clone() { return makeMaterial(name); } });
  const original = makeMaterial('MI_Superhero_Male');
  const meshA = { isMesh: true, material: original };
  const meshB = { isMesh: true, material: original };
  setKitMaterials({ traverse(fn) { fn(meshA); } }, 'blue', false, null);
  setKitMaterials({ traverse(fn) { fn(meshB); } }, 'red', false, null);
  assert.notEqual(meshA.material, original);
  assert.notEqual(meshB.material, original);
  assert.notEqual(meshA.material, meshB.material);
  assert.equal(meshA.material.color.value, null);
  assert.equal(meshB.material.color.value, null);
  assert.deepEqual(meshA.material.map, { texture: true });
});

test('explicit football jersey materials receive team colours without changing skin materials', async () => {
  const makeMaterial = name => ({ name, color: { value: null, set(value) { this.value = value; } }, clone() { return makeMaterial(name); } });
  const jersey = { isMesh: true, material: makeMaterial('MI_Jersey') };
  const skin = { isMesh: true, material: makeMaterial('MI_Skin') };
  setKitMaterials({ traverse(fn) { fn(jersey); fn(skin); } }, 'blue', false, { kitColors: { primary: '#112233', secondary: '#223344', accent: '#334455' } });
  assert.equal(jersey.material.color.value, '#112233');
  assert.equal(skin.material.color.value, null);
});
test('expanded hair colours are valid, persistent appearance choices', () => {
  for (const hairColor of ['dark', 'black', 'brown', 'auburn', 'blond', 'gray']) {
    const result = resolvePlayerAppearance({ playerId: 'hair-' + hairColor, appearance: { hairColor } });
    assert.equal(result.hairColor, hairColor);
    assert.ok(PLAYER_APPEARANCE_OPTIONS.hairColors.includes(hairColor));
  }
});

test('GLTF hair materials are cloned and tinted without mutating shared source materials', async () => {
  const makeMaterial = () => ({
    color: { value: '#ffffff', set(value) { this.value = value; } },
    roughness: 0.4,
    clone() { return makeMaterial(); }
  });
  const source = makeMaterial();
  const first = cloneHairMaterials(source, { hairColor: 'auburn' });
  const second = cloneHairMaterials(source, { hairColor: 'gray' });
  assert.notEqual(first, source);
  assert.notEqual(second, source);
  assert.notEqual(first, second);
  assert.equal(first.color.value, '#713b24');
  assert.equal(second.color.value, '#888b91');
  assert.equal(source.color.value, '#ffffff');
  assert.equal(first.roughness, 0.78);
});

test('player profile validation preserves the expanded creator appearance fields', () => {
  const profile = validateProfile({
    identity: { displayName: 'Testeur', number: 9, preferredFoot: 'left', role: 'FWD' },
    appearance: { skinTone: 'olive', hairStyle: 'long', hairColor: 'auburn', bodyBuild: 'lean', faceShape: 'angular', eyeShape: 'hooded', beardStyle: 'beard' }
  });
  assert.equal(profile.appearance.skinTone, 'olive');
  assert.equal(profile.appearance.hairStyle, 'long');
  assert.equal(profile.appearance.hairColor, 'auburn');
  assert.equal(profile.appearance.bodyBuild, 'lean');
  assert.equal(profile.appearance.faceShape, 'angular');
  assert.equal(profile.appearance.eyeShape, 'hooded');
  assert.equal(profile.appearance.beardStyle, 'beard');
});

test('GLTF player materials apply hair colour and eye shape without tinting the skin atlas', () => {
  const makeMaterial = name => ({ name, color: { value: null, set(value) { this.value = value; } }, clone() { return makeMaterial(name); } });
  const hair = { isMesh: true, name: 'Hair', material: makeMaterial('MI_Hair_1'), scale: { x: 1, y: 1 } };
  const eyes = { isMesh: true, name: 'Eyes', material: makeMaterial('MI_Eyes'), scale: { x: 1, y: 1 } };
  const body = { isMesh: true, name: 'SuperHero_Male', material: makeMaterial('MI_Superhero_Male'), scale: { x: 1, y: 1 } };
  setKitMaterials({ traverse(fn) { fn(hair); fn(eyes); fn(body); } }, 'blue', false, { hairColor: 'auburn', eyeShape: 'hooded', kitColors: { primary: '#112233', secondary: '#223344', accent: '#334455' } });
  assert.equal(hair.material.color.value, '#713b24');
  assert.equal(eyes.scale.y, 0.7);
  assert.equal(body.material.color.value, null);
});


test('eye-shape application is idempotent when the appearance preview is refreshed', () => {
  const eyes = { isMesh: true, name: 'Eyes', material: null, scale: { x: 1.2, y: 0.9, z: 1.1 } };
  const model = { traverse(fn) { fn(eyes); } };
  const appearance = { eyeShape: 'hooded' };
  setKitMaterials(model, 'blue', false, appearance);
  const first = { ...eyes.scale };
  setKitMaterials(model, 'blue', false, appearance);
  assert.deepEqual(eyes.scale, first);
  assert.equal(eyes.scale.x, 1.2 * 1.02);
  assert.equal(eyes.scale.y, 0.9 * 0.7);
  assert.equal(eyes.scale.z, 1.1);
});


test('player disposal releases instance materials and owned accessory geometry only', () => {
  const disposed = { baseGeometry: 0, hairGeometry: 0, baseMaterial: 0, hairMaterial: 0 };
  const base = {
    isMesh: true,
    geometry: { dispose() { disposed.baseGeometry += 1; } },
    material: { userData: { p27OwnedByPlayer: true }, dispose() { disposed.baseMaterial += 1; } },
    userData: {}
  };
  const hair = {
    isMesh: true,
    geometry: { dispose() { disposed.hairGeometry += 1; } },
    material: [{ userData: { p27OwnedByPlayer: true }, dispose() { disposed.hairMaterial += 1; } }],
    userData: { p27OwnsGeometry: true }
  };
  disposePlayerVisualResources({ traverse(fn) { fn(base); fn(hair); } });
  assert.deepEqual(disposed, { baseGeometry: 0, hairGeometry: 1, baseMaterial: 1, hairMaterial: 1 });
});


test('player disposal never destroys shared source materials and is idempotent', () => {
  let sharedDisposals = 0;
  let ownedDisposals = 0;
  const shared = { dispose() { sharedDisposals += 1; } };
  const owned = { userData: { p27OwnedByPlayer: true }, dispose() { ownedDisposals += 1; } };
  const mesh = { isMesh: true, material: [shared, owned], geometry: null, userData: {} };
  const model = { userData: {}, traverse(fn) { fn(mesh); } };
  disposePlayerVisualResources(model);
  disposePlayerVisualResources(model);
  assert.equal(sharedDisposals, 0);
  assert.equal(ownedDisposals, 1);
});


test('player mesh rendering keeps body shadows but avoids accessory and receive-shadow cost', () => {
  const body = { isMesh: true, isSkinnedMesh: true, name: 'SuperHero_Male', castShadow: false, receiveShadow: true, frustumCulled: true };
  const hair = { isMesh: true, isSkinnedMesh: true, name: 'Custom_Hair', castShadow: true, receiveShadow: true, frustumCulled: true };
  const staticDetail = { isMesh: true, isSkinnedMesh: false, name: 'Boot_Detail', castShadow: true, receiveShadow: true, frustumCulled: true };
  configurePlayerMeshPerformance({ traverse(fn) { fn(body); fn(hair); fn(staticDetail); } });
  assert.equal(body.castShadow, true);
  assert.equal(body.receiveShadow, false);
  assert.equal(body.frustumCulled, false);
  assert.equal(hair.castShadow, false);
  assert.equal(hair.receiveShadow, false);
  assert.equal(hair.frustumCulled, false);
  assert.equal(staticDetail.castShadow, false);
  assert.equal(staticDetail.receiveShadow, false);
  assert.equal(staticDetail.frustumCulled, true);
});


test('football gait distinguishes sprinting, braking, backpedaling and lateral movement', () => {
  const sprint = gaitProfile(8, 1, 0.2, 3, 0.4, 7.8);
  assert.equal(sprint.running, true);
  assert.ok(sprint.footLift > 0.2);
  const braking = gaitProfile(5, 0.9, 0, -10, 0, 5);
  assert.ok(braking.braking > 0.8);
  assert.ok(braking.accelerationLean < 0);
  const backpedal = gaitProfile(3, 1, 0, 0, 0, -2.2);
  assert.equal(backpedal.backpedaling, true);
  assert.equal(backpedal.running, false);
  assert.ok(backpedal.bodyLean < 0);
  const lateral = gaitProfile(3, 1, 2.8, 0, 2, 0.4);
  assert.equal(lateral.sideStepping, true);
  assert.ok(Math.abs(lateral.counterRotation) <= 0.16);
  assert.ok(Math.abs(lateral.lateralLean) <= 0.22);
});

test('gait profile remains finite and bounded at extreme inputs', () => {
  for (const values of [[0, 0, 0, 0, 0, 0], [99, 0, 99, 99, 99, -99], [-4, 2, -40, -40, -40, 40]]) {
    const profile = gaitProfile(...values);
    for (const value of Object.values(profile)) {
      if (typeof value === 'number') assert.ok(Number.isFinite(value));
    }
    assert.ok(profile.strideRate >= 0 && profile.strideRate <= 18);
    assert.ok(Math.abs(profile.counterRotation) <= 0.16);
  }
});
