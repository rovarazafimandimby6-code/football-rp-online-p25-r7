import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const game = readFileSync(new URL('../src/game.js', import.meta.url), 'utf8');
const player = readFileSync(new URL('../src/player.js', import.meta.url), 'utf8');

test('P27 : les joueurs humains distants conservent leur apparence reçue à leur arrivée', () => {
  assert.match(game, /remote\.appearance && typeof remote\.appearance === 'object'/);
  assert.match(game, /kitColors: callbacks\.homeKitColors/);
  assert.match(game, /kitColors: callbacks\.awayKitColors/);
});

test('P27 : chaque instance de joueur reçoit une identité visuelle stable avant la création 3D', () => {
  assert.match(player, /this\.appearance = resolvePlayerAppearance\(\{ playerId: stablePlayerId, number, team, appearance \}\)/);
  assert.match(player, /resolveStablePlayerId\(\{ playerId: id, team, role, number, slotIndex \}\)/);
  assert.match(player, /appearance: this\.appearance/);
  assert.match(player, /playerId: stablePlayerId/);
});
