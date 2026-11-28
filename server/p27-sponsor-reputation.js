/**
 * Raw, server-derived evidence for future P27 player sponsorship decisions.
 *
 * This deliberately does not calculate a reputation score or unlock tier:
 * sponsor weights and thresholds have not been approved.
 */
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const ratio = (numerator, denominator) => denominator > 0
  ? Math.round((numerator / denominator) * 10000) / 10000
  : null;
const rating = value => Number.isFinite(value) && value >= 1 && value <= 10
  ? Math.round(value * 10) / 10
  : null;

export function buildP27PlayerSponsorEvidence(career) {
  if (!career || typeof career !== 'object' || Array.isArray(career))
    return { ok: false, reason: 'player-career-required' };

  const totals = career.totals && typeof career.totals === 'object' ? career.totals : {};
  const matches = Array.isArray(career.matches) ? career.matches.filter(match =>
    match && typeof match === 'object' && ['win', 'draw', 'loss'].includes(match.result)
  ) : [];
  const matchesPlayed = count(totals.matches);
  const wins = count(totals.wins);
  const draws = count(totals.draws);
  const losses = count(totals.losses);
  const ratedMatches = matches.map(match => rating(match.rating)).filter(value => value !== null);
  const recent = matches.slice(-5).map(match => ({
    result: match.result,
    rating: rating(match.rating),
    finalizedAt: Number.isSafeInteger(match.finalizedAt) && match.finalizedAt >= 0
      ? match.finalizedAt : null,
    goals: count(match.stats?.goals),
    assists: count(match.stats?.assists),
    playerOfMatch: match.playerOfMatch === true
  }));
  const recentRatings = recent.map(match => match.rating).filter(value => value !== null);

  return {
    ok: true,
    source: 'server-finalized-player-career',
    player: career.player ? {
      name: typeof career.player.name === 'string' ? career.player.name : '',
      role: ['GK', 'DEF', 'MID', 'FWD'].includes(career.player.role) ? career.player.role : 'MID',
      clubName: typeof career.player.clubName === 'string' ? career.player.clubName : ''
    } : null,
    metrics: {
      matches: matchesPlayed,
      wins, draws, losses,
      winRate: ratio(wins, matchesPlayed),
      goals: count(totals.goals),
      assists: count(totals.assists),
      goalsPerMatch: ratio(count(totals.goals), matchesPlayed),
      assistsPerMatch: ratio(count(totals.assists), matchesPlayed),
      minutesPlayedMs: count(totals.minutesPlayedMs),
      playerOfMatch: count(totals.playerOfMatch),
      cleanSheets: count(totals.cleanSheets),
      averageRating: ratedMatches.length
        ? Math.round(ratedMatches.reduce((sum, value) => sum + value, 0) / ratedMatches.length * 10) / 10
        : null,
      ratingSampleSize: ratedMatches.length,
      recentForm: {
        matches: recent,
        averageRating: recentRatings.length
          ? Math.round(recentRatings.reduce((sum, value) => sum + value, 0) / recentRatings.length * 10) / 10
          : null
      }
    },
    dataCoverage: {
      retainedMatchCount: matches.length,
      careerMatchCount: matchesPlayed,
      historyTruncated: matches.length < matchesPlayed
    }
  };
}
