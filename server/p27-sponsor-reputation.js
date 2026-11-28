/**
 * Evidence-based sponsor indicators for P27.
 * Scores and tier thresholds remain intentionally undefined until calibrated.
 */
const nonNegative = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const rate = (n, d) => d > 0 ? Math.round((n / d) * 10000) / 10000 : null;

export function buildP27ClubSponsorEvidence({ club, competitionRecords = [] } = {}) {
  if (!club || typeof club !== 'object' || typeof club.id !== 'string' || !club.id)
    return { ok:false, reason:'club-required' };
  if (!Array.isArray(competitionRecords))
    return { ok:false, reason:'competition-records-required' };

  const leagueRecords = competitionRecords.filter(record =>
    record && record.competitionType === 'league' && Array.isArray(record.clubs)
  );
  const seasons = new Map();
  let matches = 0, wins = 0, draws = 0, losses = 0, goalsFor = 0, goalsAgainst = 0;
  for (const record of leagueRecords) {
    const row = record.clubs.find(item => item?.clubId === club.id);
    if (!row) continue;
    const seasonMatches = nonNegative(row.matches);
    const seasonWins = nonNegative(row.wins);
    const seasonDraws = nonNegative(row.draws);
    const seasonLosses = nonNegative(row.losses);
    const season = {
      seasonId: typeof record.seasonId === 'string' ? record.seasonId : '',
      competitionId: typeof record.competitionId === 'string' ? record.competitionId : '',
      matches:seasonMatches, wins:seasonWins, draws:seasonDraws, losses:seasonLosses,
      goalsFor:nonNegative(row.goalsFor), goalsAgainst:nonNegative(row.goalsAgainst),
      completedFixtures:nonNegative(record.completedFixtures)
    };
    seasons.set(season.seasonId + '|' + season.competitionId, season);
    matches += seasonMatches; wins += seasonWins; draws += seasonDraws; losses += seasonLosses;
    goalsFor += season.goalsFor; goalsAgainst += season.goalsAgainst;
  }
  const seasonRows = [...seasons.values()];
  return {
    ok:true,
    source:'server-finalized-official-league-results',
    club:{ id:club.id, name:typeof club.name === 'string' ? club.name : '', division:typeof club.division === 'string' ? club.division : null },
    metrics:{
      seasons:seasonRows.length, matches, wins, draws, losses,
      winRate:rate(wins,matches), points: wins * 3 + draws,
      goalsFor, goalsAgainst, goalDifference:goalsFor-goalsAgainst,
      goalsForPerMatch:rate(goalsFor,matches),
      goalsAgainstPerMatch:rate(goalsAgainst,matches)
    },
    coverage:{
      competitions:seasonRows.length,
      completedFixtures:seasonRows.reduce((sum,row)=>sum+row.completedFixtures,0),
      sourceScope:'league-only; cup and promotion-playoff records excluded'
    },
    seasonHistory:seasonRows.sort((a,b)=>a.seasonId.localeCompare(b.seasonId))
  };
}
