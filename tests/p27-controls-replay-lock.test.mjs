import test from 'node:test';
import assert from 'node:assert/strict';
import { ControlsManager } from '../src/controls.js';

test('P27 controls : le replay neutralise déplacement et sprint même si un état était encore actif', () => {
  const controls = Object.create(ControlsManager.prototype);
  Object.assign(controls, {
    replayMode: true,
    benchMode: false,
    joy: { x: 1, z: -1 },
    keys: new Set(['ShiftLeft', 'ArrowRight']),
    sprintHeld: true,
    role: 'MID',
  });

  assert.deepEqual(controls.getMoveVector(), { x: 0, z: 0 });
  assert.equal(controls.isSprinting(), false);
});

test('P27 controls : les commandes redeviennent disponibles après la fin du replay', () => {
  const controls = Object.create(ControlsManager.prototype);
  Object.assign(controls, {
    replayMode: true,
    benchMode: false,
    joy: { x: 0.8, z: 0 },
    keys: new Set(),
    sprintHeld: true,
    role: 'MID',
  });

  controls.replayMode = false;
  assert.ok(controls.getMoveVector().x > 0);
  assert.equal(controls.isSprinting(), true);
});
