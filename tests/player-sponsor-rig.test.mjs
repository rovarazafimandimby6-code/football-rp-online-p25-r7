import test from 'node:test';
import assert from 'node:assert/strict';
import { findSponsorChestBone } from '../src/player-models.js';

function fakeRig(names) {
  const bones = names.map(name => ({ isBone: true, name }));
  return {
    bones,
    traverse(callback) { bones.forEach(callback); }
  };
}

test('sponsor badge resolves common Mixamo and Blender chest bone names', () => {
  const rig = fakeRig(['mixamorig:Hips', 'mixamorig:Spine', 'mixamorig:Spine2', 'mixamorig:Neck']);
  assert.equal(findSponsorChestBone(rig), rig.bones[2]);
});

test('sponsor badge prefers the upper chest over the lower spine', () => {
  const rig = fakeRig(['spine_01', 'chest', 'spine_02']);
  assert.equal(findSponsorChestBone(rig), rig.bones[2]);
});

test('sponsor badge safely skips rigs without a chest bone', () => {
  assert.equal(findSponsorChestBone(fakeRig(['Hips', 'Neck', 'Head'])), null);
  assert.equal(findSponsorChestBone(null), null);
});
