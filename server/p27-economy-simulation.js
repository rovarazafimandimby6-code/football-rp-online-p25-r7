import { LEAGUE_DIVISIONS, CONFERENCE_NAMES, TOTAL_LEAGUE_CLUBS } from '../src/league-structure.js';
import { splitP27SponsorBudget } from './p27-sponsorship-rules.js';

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * Audits the current 156-club opening-capital baseline without inventing
 * salaries, rewards, sponsor prices or other unapproved economic parameters.
 * This is the first deterministic input layer for the wider season simulator.
 */
export function simulateP27EconomyBaseline({ clubs, sponsorBudget = 0 } = {}) {
  if (!Array.isArray(clubs) || clubs.length !== TOTAL_LEAGUE_CLUBS) {
    return { ok: false, reason: 'invalid-club-count', expected: TOTAL_LEAGUE_CLUBS, actual: Array.isArray(clubs) ? clubs.length : null };
  }
  if (!Number.isSafeInteger(sponsorBudget) || sponsorBudget < 0) {
    return { ok: false, reason: 'invalid-sponsor-budget' };
  }

  const ids = new Set();
  const divisions = {};
  for (const division of LEAGUE_DIVISIONS) {
    divisions[division.id] = { id: division.id, name: division.name, targetClubs: division.targetClubs, clubs: 0, openingCapital: 0, minOpeningCapital: null, maxOpeningCapital: null, medianOpeningCapital: null };
  }
  const conferences = Object.fromEntries(Object.entries(CONFERENCE_NAMES).map(([division, names]) => [
    division, Object.fromEntries(names.map(name => [name, { clubs: 0, openingCapital: 0 }]))
  ]));

  for (const club of clubs) {
    if (!club || typeof club.id !== 'string' || !club.id.trim() || ids.has(club.id) ||
        !Object.hasOwn(divisions, club.division) ||
        !Number.isSafeInteger(club.budget) || club.budget < 0) {
      return { ok: false, reason: 'invalid-club-record', clubId: club?.id ?? null };
    }
    ids.add(club.id);
    const group = divisions[club.division];
    group.clubs++;
    group.openingCapital += club.budget;
    group.minOpeningCapital = group.minOpeningCapital === null ? club.budget : Math.min(group.minOpeningCapital, club.budget);
    group.maxOpeningCapital = group.maxOpeningCapital === null ? club.budget : Math.max(group.maxOpeningCapital, club.budget);
    if (conferences[club.division]) {
      const conference = String(club.conference || '').toUpperCase();
      if (!Object.hasOwn(conferences[club.division], conference)) {
        return { ok: false, reason: 'invalid-club-conference', clubId: club.id, division: club.division };
      }
      conferences[club.division][conference].clubs++;
      conferences[club.division][conference].openingCapital += club.budget;
    }
  }

  for (const division of LEAGUE_DIVISIONS) {
    const group = divisions[division.id];
    if (group.clubs !== division.targetClubs) {
      return { ok: false, reason: 'division-club-count-mismatch', division: division.id, expected: division.targetClubs, actual: group.clubs };
    }
    group.medianOpeningCapital = median(clubs.filter(club => club.division === division.id).map(club => club.budget));
  }
  for (const [division, groups] of Object.entries(conferences)) {
    for (const [conference, group] of Object.entries(groups)) {
      if (group.clubs !== 16) {
        return { ok: false, reason: 'conference-club-count-mismatch', division, conference, expected: 16, actual: group.clubs };
      }
    }
  }

  const allocation = splitP27SponsorBudget(sponsorBudget);
  if (!allocation.ok) return allocation;
  const totalOpeningCapital = Object.values(divisions).reduce((sum, item) => sum + item.openingCapital, 0);
  if (!Number.isSafeInteger(totalOpeningCapital)) return { ok: false, reason: 'opening-capital-overflow' };

  return {
    ok: true,
    clubCount: clubs.length,
    totalOpeningCapital,
    divisions,
    conferences,
    sponsorBudget: {
      total: allocation.total,
      clubs: allocation.clubs,
      players: allocation.players,
      competitionsAndEvents: allocation.competitionsAndEvents
    },
    scope: {
      included: ['catalogue-integrity', 'opening-club-capital', 'approved-sponsor-budget-allocation'],
      excluded: ['player-and-staff-payroll', 'match-and-competition-rewards', 'transfer-market-cashflow', 'sponsor-contract-pricing', 'savings-interest', 'credit'],
      note: 'Opening capital reflects the current club catalogue budget field; it is not a final approved P27 starting-balance schedule.'
    }
  };
}
