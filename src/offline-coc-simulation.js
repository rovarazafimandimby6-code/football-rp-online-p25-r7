import { applyCocGroupResult, qualifyCocTeams, createCocKnockout, advanceCocKnockout, auditCupOfChampion } from './cup-of-champion.js';
import { simulateSystemFixtureScore } from './offline-fixture-simulation.js';

function winnerOf(match) {
  const { home, away, extraTime, penalties } = match.result;
  if (home !== away) return home > away ? match.homeClubId : match.awayClubId;
  const homeAfterExtra = home + extraTime.home, awayAfterExtra = away + extraTime.away;
  if (homeAfterExtra !== awayAfterExtra) return homeAfterExtra > awayAfterExtra ? match.homeClubId : match.awayClubId;
  return penalties.home > penalties.away ? match.homeClubId : match.awayClubId;
}

function completeKnockoutFixture(competition, match, clubsById) {
  const home = clubsById.get(match.homeClubId), away = clubsById.get(match.awayClubId);
  if (!home || !away) throw new Error('COC_SYSTEM_CLUB_NOT_FOUND');
  const regulation = simulateSystemFixtureScore(match, home, away);
  const result = { ...regulation };
  if (regulation.home === regulation.away) {
    const extra = simulateSystemFixtureScore({ ...match, id: `${match.id}-extra-time` },
      { ...home, rating: Math.max(1, home.rating - 8) }, { ...away, rating: Math.max(1, away.rating - 8) });
    result.extraTime = extra;
    if (extra.home === extra.away) {
      const penalty = simulateSystemFixtureScore({ ...match, id: `${match.id}-penalties` },
        { ...home, rating: Math.min(99, home.rating + 3) }, { ...away, rating: Math.max(1, away.rating - 3) });
      result.penalties = penalty.home === penalty.away ? { home: penalty.home + 1, away: penalty.away } : penalty;
    }
  }
  match.result = result;
  match.status = 'completed';
  const award = advanceCocKnockout(competition, match, winnerOf(match));
  return award;
}

/**
 * Progresses all COC fixtures controlled by system clubs. A career club's
 * fixtures are deliberately left scheduled so the player can play them.
 * The supplied competition object is mutated and should be persisted by caller.
 */
export function simulateOfflineCocProgress(competition, clubs, { playerClubId = null } = {}) {
  if (!competition || !Array.isArray(clubs) || clubs.length !== 156)
    throw new TypeError('INVALID_OFFLINE_COC_INPUT');
  const audit = auditCupOfChampion(competition);
  if (!audit.ok) throw new Error(`INVALID_OFFLINE_COC_STATE:${audit.reason}`);
  const clubsById = new Map(clubs.filter(club => club?.id).map(club => [club.id, club]));
  let groupResults = 0, knockoutResults = 0, champion = null;
  if (competition.stage === 'group-stage') {
    for (const match of competition.fixtures.filter(item => item.stage === 'group' && item.status === 'scheduled')) {
      if (playerClubId && (match.homeClubId === playerClubId || match.awayClubId === playerClubId)) continue;
      const home = clubsById.get(match.homeClubId), away = clubsById.get(match.awayClubId);
      if (!home || !away) throw new Error('COC_SYSTEM_CLUB_NOT_FOUND');
      match.result = simulateSystemFixtureScore(match, home, away);
      match.status = 'completed';
      applyCocGroupResult(competition, match);
      groupResults++;
    }
    const groupFixtures = competition.fixtures.filter(item => item.stage === 'group');
    if (groupFixtures.every(item => item.status === 'completed')) {
      const qualifiers = qualifyCocTeams(competition);
      createCocKnockout(competition, qualifiers);
    }
  }
  if (competition.stage === 'knockout') {
    for (let round = 1; round <= 6; round++) {
      const matches = competition.fixtures.filter(item => item.stage === 'knockout' && item.round === round && item.status === 'scheduled');
      for (const match of matches) {
        if (playerClubId && (match.homeClubId === playerClubId || match.awayClubId === playerClubId)) continue;
        champion = completeKnockoutFixture(competition, match, clubsById) || champion;
        knockoutResults++;
      }
    }
  }
  const finalAudit = auditCupOfChampion(competition);
  if (!finalAudit.ok) throw new Error(`OFFLINE_COC_PROGRESS_INVALID:${finalAudit.reason}`);
  return { groupResults, knockoutResults, stage: competition.stage, championClubId: competition.championClubId, audit: finalAudit };
}
/** Records a player-controlled COC fixture, including a decisive knockout shootout. */
export function recordOfflineCocMatchResult(competition, fixtureId, homeGoals, awayGoals, winnerClubId = null, penalties = null) {
  const match = competition?.fixtures?.find(item => item.id === fixtureId && item.status === 'scheduled');
  const home = Number(homeGoals), away = Number(awayGoals);
  if (!match || !Number.isSafeInteger(home) || !Number.isSafeInteger(away) || home < 0 || away < 0 || home > 99 || away > 99)
    return { ok:false, reason:'invalid-coc-player-result' };
  if (match.stage === 'group') {
    match.result = { home, away };
    match.status = 'completed';
    applyCocGroupResult(competition, match);
    return { ok:true, stage:competition.stage, championClubId:competition.championClubId };
  }
  if (match.stage !== 'knockout') return { ok:false, reason:'invalid-coc-stage' };
  const result = { home, away };
  if (home === away) {
    if (![match.homeClubId, match.awayClubId].includes(winnerClubId)) return { ok:false, reason:'knockout-winner-required' };
    let score;
    if (penalties !== null) {
      if (!Number.isSafeInteger(penalties?.home) || !Number.isSafeInteger(penalties?.away)
        || penalties.home < 0 || penalties.away < 0 || penalties.home === penalties.away) {
        return { ok:false, reason:'invalid-knockout-penalty-score' };
      }
      score = { home: penalties.home, away: penalties.away };
    } else {
      score = winnerClubId === match.homeClubId ? { home:5, away:4 } : { home:4, away:5 };
    }
    const penaltiesWinner = score.home > score.away ? match.homeClubId : match.awayClubId;
    if (penaltiesWinner !== winnerClubId) return { ok:false, reason:'knockout-penalty-score-mismatch' };
    result.extraTime = { home:0, away:0 };
    result.penalties = score;
  } else if (winnerClubId && winnerClubId !== (home > away ? match.homeClubId : match.awayClubId)) {
    return { ok:false, reason:'knockout-winner-score-mismatch' };
  }
  match.result = result;
  match.status = 'completed';
  const award = advanceCocKnockout(competition, match, winnerOf(match));
  return { ok:true, award, stage:competition.stage, championClubId:competition.championClubId };
}