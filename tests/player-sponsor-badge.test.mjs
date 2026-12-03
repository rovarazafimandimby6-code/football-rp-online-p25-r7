import test from 'node:test';
import assert from 'node:assert/strict';
import { sponsorInitials } from '../src/player-sponsor-badge.js';

test('sponsor initials are deterministic and readable', () => {
  assert.equal(sponsorInitials('PurePlay Energy'), 'PE');
  assert.equal(sponsorInitials('Madagascar'), 'MAD');
  assert.equal(sponsorInitials('  Nova   Finance  '), 'NF');
});

test('empty or markup-only sponsor names never create a visible identity', () => {
  assert.equal(sponsorInitials(''), '');
  assert.equal(sponsorInitials(null), '');
  assert.equal(sponsorInitials('<script></script>'), '');
});
