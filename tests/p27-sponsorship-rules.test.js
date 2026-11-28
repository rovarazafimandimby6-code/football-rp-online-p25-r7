import test from 'node:test';
import assert from 'node:assert/strict';
import {
  P27_SPONSOR_CATALOGUE,
  P27_SPONSOR_LEVELS,
  P27_SPONSOR_BUDGET_SPLIT,
  P27_SPONSOR_PAYMENT_MILESTONES,
  calculateP27SponsorMilestones,
  getP27Sponsor,
  isP27SponsorEligible,
  splitP27SponsorBudget
} from '../server/p27-sponsorship-rules.js';

test('P27 V1 catalogue contains 25 sponsors: 18 real and 7 fictional', () => {
  assert.equal(P27_SPONSOR_CATALOGUE.length, 25);
  assert.equal(P27_SPONSOR_CATALOGUE.filter(item => item.brandType === 'real').length, 18);
  assert.equal(P27_SPONSOR_CATALOGUE.filter(item => item.brandType === 'fictional').length, 7);
  assert.equal(new Set(P27_SPONSOR_CATALOGUE.map(item => item.id)).size, 25);
  assert.deepEqual(P27_SPONSOR_LEVELS, [
    { level: 1, name: 'local', sponsorCount: 5 },
    { level: 2, name: 'regional', sponsorCount: 5 },
    { level: 3, name: 'national', sponsorCount: 5 },
    { level: 4, name: 'international', sponsorCount: 5 },
    { level: 5, name: 'global', sponsorCount: 5 }
  ]);
  for (const level of P27_SPONSOR_LEVELS) {
    assert.equal(P27_SPONSOR_CATALOGUE.filter(item => item.level === level.level).length, 5);
  }
});

test('all catalogue levels cover every league division pending reputation thresholds', () => {
  for (const sponsor of P27_SPONSOR_CATALOGUE) {
    for (const division of ['D1', 'D2', 'D3', 'D4', 'D5']) {
      assert.equal(isP27SponsorEligible({
        sponsorId: sponsor.id, division, contractType: 'club-main'
      }), true);
    }
  }
});

test('catalogue rejects unknown sponsors, divisions and contract types', () => {
  assert.equal(getP27Sponsor('unknown'), null);
  assert.equal(isP27SponsorEligible({ sponsorId: 'unknown', division: 'D1', contractType: 'club-main' }), false);
  assert.equal(isP27SponsorEligible({ sponsorId: 'orange', division: 'D6', contractType: 'club-main' }), false);
  assert.equal(isP27SponsorEligible({ sponsorId: 'orange', division: 'D1', contractType: 'unapproved' }), false);
});

test('sponsor budget allocation preserves the complete budget and approved split', () => {
  assert.deepEqual(P27_SPONSOR_BUDGET_SPLIT, { clubs: 60, players: 25, competitionsAndEvents: 15 });
  const split = splitP27SponsorBudget(475001);
  assert.equal(split.ok, true);
  assert.equal(split.clubs + split.players + split.competitionsAndEvents, 475001);
  assert.equal(split.players, 118750);
  assert.equal(split.competitionsAndEvents, 71250);
  assert.equal(split.clubs, 285001);
  const maximum = splitP27SponsorBudget(Number.MAX_SAFE_INTEGER);
  assert.equal(maximum.clubs + maximum.players + maximum.competitionsAndEvents, Number.MAX_SAFE_INTEGER);
  assert.equal(splitP27SponsorBudget(-1).ok, false);
  assert.equal(splitP27SponsorBudget(1.5).ok, false);
});

test('fixed sponsor contract payments follow the approved 30/40/30 schedule', () => {
  assert.deepEqual(P27_SPONSOR_PAYMENT_MILESTONES.map(item => item.percentage), [30, 40, 30]);
  const result = calculateP27SponsorMilestones(10001);
  assert.equal(result.ok, true);
  assert.deepEqual(result.payments.map(item => item.amount), [3000, 4000, 3001]);
  assert.equal(result.payments.reduce((sum, item) => sum + item.amount, 0), 10001);
  const maximum = calculateP27SponsorMilestones(Number.MAX_SAFE_INTEGER);
  assert.equal(maximum.payments.reduce((sum, item) => sum + item.amount, 0), Number.MAX_SAFE_INTEGER);
  assert.equal(calculateP27SponsorMilestones(0).ok, false);
});
