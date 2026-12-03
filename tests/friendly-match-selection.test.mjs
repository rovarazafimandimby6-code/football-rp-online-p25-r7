import test from 'node:test';
import assert from 'node:assert/strict';
import { selectAutomaticFriendlyMatchup } from '../src/friendly-match-selection.js';

const clubs = [
  { id: 'club-a' },
  { id: 'club-b' },
  { id: 'club-c' }
];

test('friendly match selects two distinct system clubs automatically', () => {
  const matchup = selectAutomaticFriendlyMatchup(clubs, null, () => 0);
  assert.deepEqual(matchup, { home: 'club-a', away: 'club-b' });
});

test('active career club is retained and opponent is selected automatically', () => {
  const matchup = selectAutomaticFriendlyMatchup(clubs, 'club-c', () => 0.5);
  assert.equal(matchup.home, 'club-c');
  assert.ok(matchup.away !== 'club-c');
});

test('invalid preferred club falls back to automatic home selection', () => {
  const matchup = selectAutomaticFriendlyMatchup(clubs, 'missing-club', () => 0.99);
  assert.deepEqual(matchup, { home: 'club-c', away: 'club-b' });
});

test('selection rejects a pool with fewer than two clubs', () => {
  assert.throws(() => selectAutomaticFriendlyMatchup([{ id: 'only-one' }]), /REQUIRES_TWO_CLUBS/);
});
