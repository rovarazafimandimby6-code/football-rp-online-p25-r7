import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const readAsset = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const basePath = '../assets/players/base/Superhero_Male_FullBody.gltf';
const beardPath = '../assets/players/hairstyles/Hair_Beard.gltf';
const hairPath = '../assets/players/hairstyles/Hair_SimpleParted.gltf';

function skinJointNames(gltf) {
  const skin = gltf.skins?.[0];
  assert.ok(skin, 'skinned player asset must expose a glTF skin');
  return skin.joints.map(index => gltf.nodes[index]?.name);
}

test('provisional player, beard and hairstyle share the same named 65-bone rig', async () => {
  const [base, beard, hair] = await Promise.all([readAsset(basePath), readAsset(beardPath), readAsset(hairPath)]);
  const baseBones = skinJointNames(base);
  assert.equal(baseBones.length, 65);
  assert.ok(baseBones.includes('Head'));
  assert.deepEqual(skinJointNames(beard), baseBones);
  assert.deepEqual(skinJointNames(hair), baseBones);
});

test('provisional player asset limitations remain explicit until a realistic replacement is approved', async () => {
  const base = await readAsset(basePath);
  const materialNames = (base.materials || []).map(material => material.name || '');
  const meshPrimitives = (base.meshes || []).flatMap(mesh => mesh.primitives || []);
  const morphTargetCount = meshPrimitives.reduce((count, primitive) => count + (primitive.targets?.length || 0), 0);

  assert.equal(morphTargetCount, 0, 'the provisional model has no facial/body morph targets');
  assert.ok(!materialNames.some(name => /skin|jersey|shirt|short|trouser/i.test(name)),
    'the provisional model must not be mistaken for a model with isolated skin and kit materials');
  assert.ok(materialNames.includes('MI_Superhero_Male'), 'keep the known combined body atlas identified');
  assert.ok((base.nodes || []).some(node => node.name === 'Head'), 'head bone must remain available for compatible accessories');
});

test('humanoid asset loader can retry transient failures and cancels disposed instances', async () => {
  const source = await readFile(new URL('../src/player-models.js', import.meta.url), 'utf8');
  assert.match(source, /basePromise = null/);
  assert.match(source, /animationPromise = null/);
  assert.match(source, /beardPromise = null/);
  assert.match(source, /hairPromises\.delete\(file\)/);
  assert.ok((source.match(/root\?\.userData\?\.disposed/g) || []).length >= 2,
    'disposed player roots must be checked before and after asynchronous accessory loading');
});


test('mobile mesh render policy is applied after hair and beard are attached', async () => {
  const source = await readFile(new URL('../src/player-models.js', import.meta.url), 'utf8');
  const hair = source.indexOf('attachHair(model, hair, appearance)');
  const beard = source.indexOf('attachHair(model, beard, appearance)');
  const policy = source.indexOf('configurePlayerMeshPerformance(model)', beard);
  assert.ok(hair >= 0 && beard > hair && policy > beard,
    'the render policy must include optional hairstyle and beard meshes');
});


test('humanoid procedural animation covers throw-ins, set pieces and skill moves', async () => {
  const source = await readFile(new URL('../src/player-models.js', import.meta.url), 'utf8');
  for (const state of ["throwin", "corner", "goalkick", "skill"]) {
    assert.ok(source.includes(`state === '${state}'`), `missing humanoid pose for ${state}`);
  }
  assert.match(source, /preferredFoot === 'left'/);
  assert.match(source, /action\.phase/);
});


test('skill animation receives the selected move and differentiates its four signatures', async () => {
  const [models, player] = await Promise.all([
    readFile(new URL('../src/player-models.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/player.js', import.meta.url), 'utf8')
  ]);
  assert.ok(player.includes('skillMoveId: this.skillMoveId'));
  for (const move of ['roulette', 'stepover', 'double-touch']) {
    assert.ok(models.includes("moveId === '" + move + "'"), 'missing dedicated humanoid pose for ' + move);
  }
  assert.ok(models.includes("action.skillMoveId || 'body-feint'"), 'missing body-feint fallback pose');
  assert.ok(models.includes('Math.sin(progress * Math.PI * 2)'));
});


test('player visual update forwards first-touch context to the humanoid animation rig', async () => {
  const [player, models] = await Promise.all([
    readFile(new URL('../src/player.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/player-models.js', import.meta.url), 'utf8')
  ]);
  for (const field of ['firstTouchFoot', 'firstTouchWeakFoot', 'firstTouchQuality', 'firstTouchApproach', 'firstTouchPressure']) {
    assert.ok(player.includes(field + ': this.' + field), 'missing animation payload field ' + field);
  }
  assert.ok(models.includes("action.firstTouchFoot === 'left'"));
  assert.ok(models.includes('action.firstTouchWeakFoot === true'));
  assert.ok(models.includes('action.firstTouchPressure > 0.55'));
  assert.ok(models.includes('const poorReception = 1 - quality'));
});


test('duel physique : une collision significative déclenche une récupération animée', async () => {
  const [player, models, physics] = await Promise.all([
    readFile(new URL('../src/player.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/player-models.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/physics.js', import.meta.url), 'utf8')
  ]);
  assert.match(player, /duelImpact >= 0\.24/);
  assert.match(player, /triggerAnim\('contact'/);
  assert.match(player, /duelImpact: this\.contactReactionStrength/);
  assert.match(models, /state === 'contact'/);
  assert.match(models, /action\.duelSide === -1/);
  assert.match(physics, /lastDuelSide = dx \* Math\.cos/);
  assert.match(physics, /lastDuelImpact = 0/);
});
