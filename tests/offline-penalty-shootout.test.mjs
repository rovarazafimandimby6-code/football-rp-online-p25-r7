import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createOfflinePenaltyShootout,
  getOfflinePenaltyShootoutView,
  resolveOfflinePenaltyAttempt
} from '../src/offline-penalty-shootout.js';

const roster = (prefix, role = 'FWD') => Array.from({ length: 5 }, (_, index) => ({
  id: `${prefix}-${index + 1}`,
  role: index === 0 ? role : 'MID',
  attributes: { control: 75, shooting: 72, defense: 68, reflexes: 70 }
}));
const constantRandom = value => () => value;

test('offline shootout includes the career player and gives all other players system control', () => {
  const state = createOfflinePenaltyShootout({
    blueRoster: roster('blue'),
    redRoster: roster('red'),
    playerId: 'blue-3'
  });
  assert.equal(state.mode, 'offline');
  assert.equal(state.kickers.blue.includes('blue-3'), true);
  assert.equal(state.keepers.blue, null);
  assert.equal(state.keepers.red, null);
});

test('offline shootout requires input only when the career player takes the kick', () => {
  const state = createOfflinePenaltyShootout({
    blueRoster: roster('blue'),
    redRoster: roster('red'),
    playerId: 'blue-1',
    firstTeam: 'blue'
  });
  assert.throws(() => resolveOfflinePenaltyAttempt(state), /OFFLINE_PENALTY_SHOT_REQUIRED/);
  const result = resolveOfflinePenaltyAttempt(state, {
    shot: { x: 0, y: 0.6, power: 0.7 },
    random: constantRandom(0.99)
  });
  assert.equal(result.turn.shooterId, 'blue-1');
  assert.equal(result.state.attempts.length, 1);
  assert.equal(result.score.attempts.blue, 1);
});

test('offline goalkeeper controls dives when the career player is the keeper', () => {
  const state = createOfflinePenaltyShootout({
    blueRoster: roster('blue', 'GK'),
    redRoster: roster('red'),
    playerId: 'blue-1',
    firstTeam: 'red'
  });
  assert.equal(state.keepers.blue, 'blue-1');
  assert.throws(() => resolveOfflinePenaltyAttempt(state), /OFFLINE_PENALTY_DIVE_REQUIRED/);
  const result = resolveOfflinePenaltyAttempt(state, {
    dive: { x: 0, y: 0.5 },
    random: constantRandom(0.99)
  });
  assert.equal(result.turn.goalkeeperId, 'blue-1');
  assert.equal(result.state.attempts.length, 1);
});

test('offline shootout validates roster and exposes score/turn without network state', () => {
  assert.throws(() => createOfflinePenaltyShootout({ blueRoster: [], redRoster: roster('red'), playerId: 'x' }), /FIVE_PLAYERS_REQUIRED/);
  const state = createOfflinePenaltyShootout({ blueRoster: roster('blue'), redRoster: roster('red'), playerId: 'blue-2' });
  const view = getOfflinePenaltyShootoutView(state);
  assert.equal(view.phase, 'active');
  assert.equal(view.blueAttempts, 0);
  assert.equal(view.redAttempts, 0);
  assert.equal(view.turn.team, 'blue');
});
