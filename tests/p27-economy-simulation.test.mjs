import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CLUBS } from '../src/club-manager.js';
import { simulateP27EconomyBaseline } from '../server/p27-economy-simulation.js';

test('P27 economy baseline audits all 156 clubs and the approved 60/25/15 sponsor split', () => {
  const report = simulateP27EconomyBaseline({ clubs: DEFAULT_CLUBS, sponsorBudget: 475000 });
  assert.equal(report.ok, true, JSON.stringify(report));
  assert.equal(report.clubCount, 156);
  assert.equal(report.totalOpeningCapital, Object.values(report.divisions).reduce((sum, item) => sum + item.openingCapital, 0));
  assert.deepEqual(Object.fromEntries(Object.entries(report.divisions).map(([id, item]) => [id, item.clubs])), {
    D1: 16, D2: 20, D3: 24, D4: 32, D5: 64
  });
  assert.deepEqual(report.sponsorBudget, {
    total: 475000, clubs: 285000, players: 118750, competitionsAndEvents: 71250
  });
  assert.equal(report.conferences.D4.A.clubs, 16);
  assert.equal(report.conferences.D4.B.clubs, 16);
  for (const conference of Object.values(report.conferences.D5)) assert.equal(conference.clubs, 16);
  assert.equal(report.scope.excluded.includes('savings-interest'), true);
});

test('P27 economy baseline rejects incomplete or duplicated club catalogues', () => {
  assert.equal(simulateP27EconomyBaseline({ clubs: DEFAULT_CLUBS.slice(1) }).reason, 'invalid-club-count');
  const duplicate = [...DEFAULT_CLUBS];
  duplicate[1] = { ...duplicate[1], id: duplicate[0].id };
  assert.equal(simulateP27EconomyBaseline({ clubs: duplicate }).reason, 'invalid-club-record');
});

test('P27 economy baseline rejects unapproved invalid sponsor budget inputs', () => {
  assert.equal(simulateP27EconomyBaseline({ clubs: DEFAULT_CLUBS, sponsorBudget: -1 }).reason, 'invalid-sponsor-budget');
  assert.equal(simulateP27EconomyBaseline({ clubs: DEFAULT_CLUBS, sponsorBudget: 1.5 }).reason, 'invalid-sponsor-budget');
});
