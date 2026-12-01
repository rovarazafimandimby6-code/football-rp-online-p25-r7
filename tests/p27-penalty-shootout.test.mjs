import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPenaltyShootout,
  getPenaltyControlForPlayer,
  getPenaltyShootoutScore,
  getPenaltyShootoutTurn,
  resolvePenaltyAttempt,
} from '../src/penalty-shootout.js';

const kickers = prefix => Array.from({ length: 5 }, (_, index) => `${prefix}-${index + 1}`);

test('P27 penalties: five initial alternating kicks, then sudden death', () => {
  let state = createPenaltyShootout({ blueKickers: kickers('b'), redKickers: kickers('r') });
  const order = [];
  for (let i = 0; i < 10; i++) {
    const turn = getPenaltyShootoutTurn(state);
    order.push(turn.team);
    state = resolvePenaltyAttempt(state, { team: turn.team, scored: true });
  }
  assert.deepEqual(order, ['blue','red','blue','red','blue','red','blue','red','blue','red']);
  assert.equal(getPenaltyShootoutTurn(state).suddenDeath, true);
  assert.equal(getPenaltyShootoutTurn(state).attemptNumber, 6);
  state = resolvePenaltyAttempt(state, { team: 'blue', scored: true });
  assert.equal(getPenaltyShootoutTurn(state).team, 'red');
  state = resolvePenaltyAttempt(state, { team: 'red', scored: false });
  assert.equal(state.phase, 'complete');
  assert.equal(state.winner, 'blue');
  assert.deepEqual(getPenaltyShootoutScore(state), {
    blue: 6, red: 5, attempts: { blue: 6, red: 6 }, phase: 'complete', winner: 'blue',
  });
});

test('P27 penalties: an uncatchable lead ends the shootout before five kicks', () => {
  let state = createPenaltyShootout({ blueKickers: kickers('b'), redKickers: kickers('r') });
  for (const scored of [true, false, true, false, true, false, true]) {
    if (state.phase !== 'active') break;
    const turn = getPenaltyShootoutTurn(state);
    state = resolvePenaltyAttempt(state, { team: turn.team, scored });
  }
  assert.equal(state.phase, 'complete');
  assert.equal(state.winner, 'blue');
  assert.equal(getPenaltyShootoutScore(state).attempts.red, 3);
});

test('P27 penalties: a human goalkeeper controls only the defending keeper turn', () => {
  const state = createPenaltyShootout({
    blueKickers: kickers('b'),
    redKickers: kickers('r'),
    blueKeeperId: 'human-blue-gk',
    redKeeperId: null,
  });
  assert.equal(getPenaltyControlForPlayer(state, 'b-1'), 'shooter');
  assert.equal(getPenaltyControlForPlayer(state, 'human-blue-gk'), 'spectator');
  const next = resolvePenaltyAttempt(state, { team: 'blue', scored: false });
  assert.equal(getPenaltyControlForPlayer(next, 'human-blue-gk'), 'goalkeeper');
  assert.equal(getPenaltyShootoutTurn(next).goalkeeperController, 'human');
  assert.equal(getPenaltyShootoutTurn(next).goalkeeperId, 'human-blue-gk');
  assert.equal(getPenaltyShootoutTurn(next).team, 'red');
  assert.equal(getPenaltyShootoutTurn(next).goalkeeperController, 'human');
});

test('P27 penalties: missing human goalkeeper falls back to system control', () => {
  const state = createPenaltyShootout({ blueKickers: kickers('b'), redKickers: kickers('r') });
  assert.equal(getPenaltyShootoutTurn(state).goalkeeperController, 'system');
  assert.throws(() => resolvePenaltyAttempt(state, { team: 'red', scored: true }), /PENALTY_INVALID_ATTEMPT/);
});

test('P27 penalties: invalid rosters and duplicate kickers are rejected', () => {
  assert.throws(() => createPenaltyShootout({ blueKickers: ['same','same'], redKickers: kickers('r') }), /PENALTY_FIVE_KICKERS_REQUIRED|PENALTY_INVALID_KICKERS/);
  assert.throws(() => createPenaltyShootout({ blueKickers: kickers('b'), redKickers: kickers('r'), blueKeeperId: 'b-1' }), /PENALTY_KEEPER_CANNOT_BE_KICKER/);
});
