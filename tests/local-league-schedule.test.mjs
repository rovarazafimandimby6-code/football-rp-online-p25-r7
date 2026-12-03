import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLocalLeagueSchedule } from '../src/local-league-schedule.js';

const clubs = (division, count, conference = null, prefix = division.toLowerCase()) =>
  Array.from({ length: count }, (_, index) => ({ id: prefix + '-' + (index + 1), division, conference }));

test('D1-D3 local calendars create complete home and away rounds', () => {
  const schedule = buildLocalLeagueSchedule(clubs('D1', 4), { startAt: 1000 });
  assert.equal(schedule.fixtures.length, 12);
  assert.equal(schedule.groups[0].rounds, 6);
  const pairs = new Map();
  for (const fixture of schedule.fixtures) {
    const key = [fixture.homeClubId, fixture.awayClubId].sort().join(':');
    pairs.set(key, (pairs.get(key) || 0) + 1);
  }
  assert.equal(pairs.size, 6);
  assert.ok([...pairs.values()].every(count => count === 2));
});

test('D4-D5 calendars keep conferences separate and use a single leg', () => {
  const schedule = buildLocalLeagueSchedule([
    ...clubs('D4', 4, 'A', 'd4a'),
    ...clubs('D4', 4, 'B', 'd4b'),
    ...clubs('D5', 3, 'C', 'd5c')
  ], { startAt: 1000 });
  assert.equal(schedule.fixtures.length, 6 + 6 + 3);
  assert.deepEqual(schedule.groups.map(group => group.competitionId), [
    'p27-local-season-D4-A','p27-local-season-D4-B','p27-local-season-D5-C'
  ]);
  assert.ok(schedule.fixtures.every(item => item.leg === 1));
  assert.ok(schedule.fixtures.every(item => item.homeClubId.slice(0,3) === item.awayClubId.slice(0,3)));
});

test('odd-sized leagues schedule a bye without double-booking a club', () => {
  const schedule = buildLocalLeagueSchedule(clubs('D5', 5, 'A'), { startAt: 5000 });
  assert.equal(schedule.fixtures.length, 10);
  for (let round = 1; round <= 5; round++) {
    const matches = schedule.fixtures.filter(item => item.round === round);
    const used = matches.flatMap(item => [item.homeClubId, item.awayClubId]);
    assert.equal(new Set(used).size, used.length);
    assert.equal(used.length, 4);
  }
});

test('local calendar rejects invalid configuration and duplicate club identities', () => {
  assert.throws(() => buildLocalLeagueSchedule(null), /INVALID_LOCAL_LEAGUE_INPUT/);
  const schedule = buildLocalLeagueSchedule([
    { id: 'same-club', division: 'D5', conference: 'A' },
    { id: 'same-club', division: 'D5', conference: 'A' },
    { id: 'other-club', division: 'D5', conference: 'A' }
  ], { startAt: 0 });
  assert.equal(schedule.fixtures.length, 1);
});
