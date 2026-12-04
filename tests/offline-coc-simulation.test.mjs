import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCupOfChampion, qualifyCocTeams, createCocKnockout, auditCupOfChampion } from '../src/cup-of-champion.js';
import { simulateOfflineCocProgress, recordOfflineCocMatchResult } from '../src/offline-coc-simulation.js';
import { readJsonWithBackup, writeJsonWithBackup } from '../src/persistent-json.js';

function makeClubs() {
  const divisions = [['D1',16],['D2',20],['D3',24],['D4',32],['D5',64]];
  const clubs = []; let index = 0;
  for (const [division,count] of divisions) for (let n=0;n<count;n++) {
    clubs.push({ id:`${division.toLowerCase()}-${n+1}`, name:`${division} Club ${n+1}`, division, rating:45+(index*17%45) });
    index++;
  }
  return clubs;
}

test('offline COC: system-only tournament resolves all 390 group matches and 63 knockouts locally', () => {
  const clubs = makeClubs();
  const competition = createCupOfChampion({ seasonId:'offline-season', clubs, drawSeed:'stable-offline-draw' });
  const result = simulateOfflineCocProgress(competition, clubs);
  assert.equal(result.groupResults,390);
  assert.equal(result.knockoutResults,63);
  assert.equal(result.stage,'completed');
  assert.ok(result.championClubId);
  assert.equal(auditCupOfChampion(competition).ok,true);
});

test('offline COC: career club fixtures stay playable while system fixtures progress', () => {
  const clubs = makeClubs();
  const playerClubId = clubs[0].id;
  const competition = createCupOfChampion({ seasonId:'career-season', clubs, drawSeed:'career-draw' });
  const first = simulateOfflineCocProgress(competition, clubs, { playerClubId });
  const pending = competition.fixtures.filter(match => match.stage==='group' && match.status==='scheduled');
  assert.equal(first.groupResults,385);
  assert.equal(pending.length,5);
  assert.ok(pending.every(match => match.homeClubId===playerClubId || match.awayClubId===playerClubId));
  for (const match of pending) {
    const playerWasHome = match.homeClubId === playerClubId;
    const recorded = recordOfflineCocMatchResult(competition, match.id, playerWasHome ? 4 : 0, playerWasHome ? 0 : 4);
    assert.equal(recorded.ok,true);
  }
  const next = simulateOfflineCocProgress(competition, clubs, { playerClubId });
  assert.ok(['knockout','completed'].includes(next.stage));
  if (next.stage === 'knockout') {
    const playerKnockout = competition.fixtures.find(match => match.stage==='knockout' && match.status==='scheduled' &&
      (match.homeClubId===playerClubId || match.awayClubId===playerClubId));
    if (playerKnockout) {
      const tied = recordOfflineCocMatchResult(competition, playerKnockout.id, 1, 1, playerClubId);
      assert.equal(tied.ok,true);
      assert.ok(playerKnockout.result.penalties);
    }
  }
  assert.equal(auditCupOfChampion(competition).ok,true);
});
test('offline COC: actual local shootout score is persisted and must match the winner', () => {
  const clubs = makeClubs();
  const competition = createCupOfChampion({ seasonId:'offline-penalty-score', clubs, drawSeed:'offline-penalty-score' });
  createCocKnockout(competition, qualifyCocTeams(competition));
  const match = competition.fixtures.find(item => item.stage === 'knockout' && item.round === 1);
  const valid = recordOfflineCocMatchResult(competition, match.id, 1, 1, match.homeClubId, { home:6, away:5 });
  assert.equal(valid.ok, true);
  assert.deepEqual(match.result.penalties, { home:6, away:5 });
  assert.equal(auditCupOfChampion(competition).ok, true);

  const second = createCupOfChampion({ seasonId:'offline-penalty-score-invalid', clubs, drawSeed:'offline-penalty-score-invalid' });
  createCocKnockout(second, qualifyCocTeams(second));
  const pending = second.fixtures.find(item => item.stage === 'knockout' && item.round === 1);
  const invalid = recordOfflineCocMatchResult(second, pending.id, 1, 1, pending.homeClubId, { home:4, away:4 });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, 'invalid-knockout-penalty-score');
  assert.equal(pending.status, 'scheduled');
});

test('offline COC: competition screen persists the draw and exposes playable career fixtures', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(main.includes("OFFLINE_COC_STORAGE_KEY = 'p27.offline-coc-season.v1'"));
  assert.ok(main.includes('readJsonWithBackup(globalThis.localStorage, OFFLINE_COC_STORAGE_KEY, normalizeOfflineCocSeason)'));
  assert.ok(main.includes('writeJsonWithBackup(globalThis.localStorage, OFFLINE_COC_STORAGE_KEY, competition, normalizeOfflineCocSeason)'));
  assert.ok(main.includes('function saveOfflineCocSeason() {\n  return writeJsonWithBackup'));
  assert.ok(main.includes('createCupOfChampion({'));
  assert.ok(main.includes('progressOfflineCocSeason()'));
  assert.ok(main.includes('data-competition-tab="coc"'));
  assert.ok(main.includes('data-action="play-coc-fixture"'));
  assert.ok(main.includes("action === 'play-coc-fixture'"));
  assert.ok(main.includes('recordOfflineCocMatchResult(coc, fixture.id'));
  assert.ok(main.includes('extraTimeEnabled: Boolean(pendingCompetitionFixture?.type === \'coc\''));
  assert.ok(main.includes('const penalties = result.penalties'));
  assert.ok(main.includes('recordOfflineCocMatchResult(coc, fixture.id'));
  const game = readFileSync(new URL('../src/game.js', import.meta.url), 'utf8');
  assert.ok(game.includes('beginOfflinePenaltyShootout()'));
});

test('offline COC: an undecided knockout result cannot corrupt a scheduled fixture', () => {
  const clubs = makeClubs();
  const competition = createCupOfChampion({ seasonId:'tie-validation', clubs, drawSeed:'tie-validation' });
  createCocKnockout(competition, qualifyCocTeams(competition));
  const match = competition.fixtures.find(item=>item.stage==='knockout' && item.round===1);
  const result = recordOfflineCocMatchResult(competition, match.id, 1, 1);
  assert.equal(result.ok,false);
  assert.equal(match.status,'scheduled');
  assert.equal(match.result,null);
});

test('offline COC: tournament waits for the player to sign a club contract', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(main.includes("groupResults:0, knockoutResults:0, stage:competition.stage"));
  assert.ok(main.includes('Signe un contrat avec un club pour participer au COC'));
});

test('offline COC : récupère la dernière sauvegarde valide si la saison courante est corrompue', () => {
  const clubs = makeClubs();
  const key = 'p27.offline-coc-recovery.test';
  const values = new Map();
  const storage = { getItem: name => values.has(name) ? values.get(name) : null, setItem: (name, value) => values.set(name, String(value)) };
  const normalize = value => value && auditCupOfChampion(value).ok ? value : null;
  const competition = createCupOfChampion({ seasonId: 'coc-recovery', clubs, drawSeed: 'coc-recovery' });
  assert.equal(writeJsonWithBackup(storage, key, competition, normalize), true);
  simulateOfflineCocProgress(competition, clubs, { playerClubId: clubs[0].id });
  assert.equal(writeJsonWithBackup(storage, key, competition, normalize), true);
  storage.setItem(key, '{corrupt');
  const restored = readJsonWithBackup(storage, key, normalize);
  assert.ok(restored);
  assert.equal(restored.fixtures.filter(item => item.status === 'completed').length, 0);
  assert.equal(auditCupOfChampion(restored).ok, true);
});
