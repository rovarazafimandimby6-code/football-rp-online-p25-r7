import { LEAGUE_MATCH_FORMATS } from './league-schedule-audit.js';

const DIVISIONS = Object.freeze(['D1', 'D2', 'D3', 'D4', 'D5']);
const cleanId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{1,79}$/i.test(value) ? value : null;

/**
 * Build a deterministic local league calendar. D1-D3 use home/away legs;
 * D4-D5 use one leg, with D4/D5 conferences kept separate.
 */
export function buildLocalLeagueSchedule(clubs, {
  seasonId = 'p27-local-season',
  startAt = Date.now(),
  matchIntervalHours = 4
} = {}) {
  if (!Array.isArray(clubs) || !cleanId(seasonId) || !Number.isSafeInteger(startAt) || startAt < 0
    || !Number.isFinite(matchIntervalHours) || matchIntervalHours < 1 || matchIntervalHours > 24) {
    throw new TypeError('INVALID_LOCAL_LEAGUE_INPUT');
  }

  const groups = new Map();
  for (const club of clubs) {
    const id = cleanId(club?.id);
    const division = DIVISIONS.includes(club?.division) ? club.division : null;
    if (!id || !division) continue;
    const conference = ['D4', 'D5'].includes(division)
      ? (['A', 'B', 'C', 'D'].includes(club.conference) ? club.conference : 'A')
      : null;
    const competitionId = [seasonId, division, conference || 'N'].join('-');
    if (!groups.has(competitionId)) groups.set(competitionId, { competitionId, division, conference, clubs: [] });
    groups.get(competitionId).clubs.push(id);
  }

  const fixtures = [];
  const roundsByCompetition = {};
  const interval = Math.round(matchIntervalHours * 60 * 60 * 1000);

  for (const group of [...groups.values()].sort((a, b) => a.competitionId.localeCompare(b.competitionId))) {
    const ids = [...new Set(group.clubs)].sort();
    if (ids.length < 2) continue;
    const doubleLeg = LEAGUE_MATCH_FORMATS[group.division] === 'home-away';
    const participants = [...ids];
    if (participants.length % 2) participants.push(null);
    const firstLegRounds = participants.length - 1;
    roundsByCompetition[group.competitionId] = firstLegRounds * (doubleLeg ? 2 : 1);

    const firstLeg = [];
    let rotation = [...participants];
    for (let round = 1; round <= firstLegRounds; round++) {
      for (let pair = 0; pair < rotation.length / 2; pair++) {
        let home = rotation[pair];
        let away = rotation[rotation.length - 1 - pair];
        if (!home || !away) continue;
        if ((round + pair) % 2 === 0) [home, away] = [away, home];
        firstLeg.push({
          id: [group.competitionId, 'r' + round, 'm' + (pair + 1), 'l1'].join('-'),
          competitionId: group.competitionId,
          type: 'league',
          division: group.division,
          conference: group.conference,
          round,
          leg: 1,
          homeClubId: home,
          awayClubId: away,
          scheduledAt: new Date(startAt + (round - 1) * interval).toISOString()
        });
      }
      rotation = [rotation[0], rotation[rotation.length - 1], ...rotation.slice(1, -1)];
    }
    fixtures.push(...firstLeg);
    if (doubleLeg) {
      for (const match of firstLeg) {
        const round = match.round + firstLegRounds;
        fixtures.push({
          ...match,
          id: match.id.replace(/-l1$/, '-l2'),
          round,
          leg: 2,
          homeClubId: match.awayClubId,
          awayClubId: match.homeClubId,
          scheduledAt: new Date(startAt + (round - 1) * interval).toISOString()
        });
      }
    }
  }

  return {
    seasonId,
    groups: [...groups.values()].filter(group => group.clubs.length >= 2).map(group => ({
      competitionId: group.competitionId,
      division: group.division,
      conference: group.conference,
      clubs: [...new Set(group.clubs)].sort(),
      rounds: roundsByCompetition[group.competitionId] || 0
    })),
    fixtures: fixtures.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.competitionId.localeCompare(b.competitionId) || a.id.localeCompare(b.id))
  };
}
