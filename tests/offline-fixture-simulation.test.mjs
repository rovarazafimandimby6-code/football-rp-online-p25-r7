import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { collectDueSystemFixtures, simulateSystemFixtureScore, simulateDueSystemFixtures } from '../src/offline-fixture-simulation.js';

const clubs = [{ id:'alpha', rating:78 }, { id:'beta', rating:62 }, { id:'gamma', rating:54 }];
const fixture = (id, homeClubId, awayClubId, overrides = {}) => ({
  id, type:'league', status:'scheduled', homeClubId, awayClubId,
  scheduledAt:'2026-12-04T08:00:00.000Z', ...overrides
});

test('offline system fixtures: only elapsed league matches between system clubs are selected', () => {
  const due = [fixture('system-1','alpha','beta'), fixture('career-match','alpha','gamma'),
    fixture('future','beta','gamma',{ scheduledAt:'2026-12-04T12:00:00.000Z' }),
    fixture('friendly','beta','gamma',{ type:'friendly' }),
    fixture('already-played','beta','gamma',{ status:'completed' })];
  const selected = collectDueSystemFixtures({ fixtures:due, clubs, playerClubId:'alpha', now:Date.parse('2026-12-04T10:00:00.000Z') });
  assert.deepEqual(selected.map(item=>item.id), ['system-1']);
});

test('offline system fixtures: no career club means all due league matches can progress', () => {
  const selected = collectDueSystemFixtures({ fixtures:[fixture('one','alpha','beta'),fixture('two','beta','gamma')], clubs, now:Date.parse('2026-12-04T10:00:00.000Z') });
  assert.equal(selected.length, 2);
});

test('offline system fixtures: score is deterministic and bounded', () => {
  const match = fixture('stable-fixture','alpha','beta');
  const first = simulateSystemFixtureScore(match, clubs[0], clubs[1]);
  const second = simulateSystemFixtureScore(match, clubs[0], clubs[1]);
  assert.deepEqual(first, second);
  assert.ok(Number.isInteger(first.home) && first.home >= 0 && first.home <= 6);
  assert.ok(Number.isInteger(first.away) && first.away >= 0 && first.away <= 6);
  assert.throws(() => simulateSystemFixtureScore(match, clubs[0], clubs[0]), /INVALID_SYSTEM_FIXTURE/);
});

test('offline system fixtures: invalid clock or collections are rejected', () => {
  assert.throws(() => collectDueSystemFixtures({ fixtures:null }), /INVALID_SYSTEM_FIXTURE_INPUT/);
  assert.throws(() => collectDueSystemFixtures({ fixtures:[], clubs, now:NaN }), /INVALID_SYSTEM_FIXTURE_INPUT/);
});
test('offline system fixtures: competition screen applies results locally and preserves the career fixture', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(main.includes('collectDueSystemFixtures({'));
  assert.ok(main.includes('simulateSystemFixtureScore(fixture, home, away)'));
  assert.ok(main.includes('clubs.resolveAttendance(fixture.id, 5, 5)'));
  assert.ok(main.includes('clubs.recordResult(fixture.id, score.home, score.away)'));
  assert.ok(main.includes('playerClubId: activePlayerContract ? playerClubId : null'));
});


test('offline system fixtures: resolves due system-only league matches and updates local standings once', () => {
  const localFixtures = [fixture('system-match','alpha','beta'), fixture('player-match','alpha','gamma')];
  const localClubs = new Map(clubs.map(club => [club.id, { ...club }]));
  const manager = {
    fixtures: localFixtures,
    listClubs: () => [...localClubs.values()],
    getClub: id => localClubs.get(id),
    resolveAttendance(id, home, away) {
      const item = this.fixtures.find(match => match.id === id);
      if (!item || item.status !== 'scheduled' || home !== 5 || away !== 5) return { ok:false };
      item.status = 'ready';
      item.result = { outcome:'ready', format:'5v5' };
      return { ok:true, result:item.result };
    },
    recordResult(id, home, away) {
      const item = this.fixtures.find(match => match.id === id);
      if (!item || item.status !== 'ready') return { ok:false };
      item.status = 'completed';
      item.result = { home, away };
      return { ok:true };
    }
  };
  const result = simulateDueSystemFixtures({
    clubManager: manager,
    playerClubId:'alpha',
    now:Date.parse('2026-12-04T10:00:00.000Z')
  });
  assert.equal(result.considered, 1);
  assert.equal(result.completedCount, 1);
  assert.equal(manager.fixtures[0].status, 'completed');
  assert.equal(manager.fixtures[1].status, 'scheduled');
  assert.equal(simulateDueSystemFixtures({ clubManager:manager, playerClubId:'alpha', now:Date.parse('2026-12-04T10:00:00.000Z') }).completedCount, 0);
});

test('offline system fixtures: rejects a malformed local club manager', () => {
  assert.throws(() => simulateDueSystemFixtures({ clubManager:{} }), /INVALID_LOCAL_CLUB_MANAGER/);
});
