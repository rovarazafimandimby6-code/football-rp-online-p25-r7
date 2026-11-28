import test from 'node:test';
import assert from 'node:assert/strict';
import { buildP27PlayerSponsorEvidence } from '../server/p27-sponsor-reputation.js';

test('P27 sponsoring : expose les indicateurs bruts de carrière sans inventer de score de réputation', () => {
  const result = buildP27PlayerSponsorEvidence({
    player: { name: 'Test Player', role: 'FWD', clubName: 'Club A' },
    totals: {
      matches: 3, wins: 2, draws: 1, losses: 0, goals: 4, assists: 2,
      minutesPlayedMs: 2400000, playerOfMatch: 1, cleanSheets: 0
    },
    matches: [
      { result: 'win', rating: 8.2, finalizedAt: 100, stats: { goals: 2, assists: 0 }, playerOfMatch: true },
      { result: 'draw', rating: 7.4, finalizedAt: 200, stats: { goals: 1, assists: 1 } },
      { result: 'win', rating: 9.1, finalizedAt: 300, stats: { goals: 1, assists: 1 } }
    ]
  });
  assert.equal(result.ok, true);
  assert.equal(result.source, 'server-finalized-player-career');
  assert.equal(result.metrics.matches, 3);
  assert.equal(result.metrics.winRate, 0.6667);
  assert.equal(result.metrics.goalsPerMatch, 1.3333);
  assert.equal(result.metrics.assistsPerMatch, 0.6667);
  assert.equal(result.metrics.averageRating, 8.2);
  assert.equal(result.metrics.ratingSampleSize, 3);
  assert.equal(result.metrics.recentForm.matches.length, 3);
  assert.equal(result.dataCoverage.historyTruncated, false);
  assert.equal(Object.hasOwn(result, 'reputationScore'), false);
  assert.equal(Object.hasOwn(result, 'unlockedSponsorTier'), false);
});

test('P27 sponsoring : signale les historiques partiels sans confondre échantillon et carrière complète', () => {
  const result = buildP27PlayerSponsorEvidence({
    totals: { matches: 520, wins: 260, draws: 130, losses: 130, goals: 80, assists: 40 },
    matches: Array.from({ length: 500 }, (_, index) => ({
      result: 'win', rating: index % 2 ? 8 : 6, finalizedAt: index,
      stats: { goals: 0, assists: 0 }
    }))
  });
  assert.equal(result.metrics.matches, 520);
  assert.equal(result.metrics.ratingSampleSize, 500);
  assert.equal(result.dataCoverage.retainedMatchCount, 500);
  assert.equal(result.dataCoverage.historyTruncated, true);
  assert.equal(result.metrics.averageRating, 7);
});

test('P27 sponsoring : gère une carrière vide et refuse une entrée invalide', () => {
  assert.deepEqual(buildP27PlayerSponsorEvidence(null), {
    ok: false, reason: 'player-career-required'
  });
  const empty = buildP27PlayerSponsorEvidence({ totals: {}, matches: [] });
  assert.equal(empty.ok, true);
  assert.equal(empty.metrics.matches, 0);
  assert.equal(empty.metrics.winRate, null);
  assert.equal(empty.metrics.averageRating, null);
  assert.equal(empty.metrics.recentForm.averageRating, null);
});
