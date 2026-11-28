/**
 * P27 V1 sponsorship rules.
 *
 * This module contains only validated catalogue and allocation rules.
 * Contract prices, sponsor capacities, term lengths and market budgets remain
 * deliberately configurable until the 156-club multi-season economy simulation
 * has been completed.
 */
export const P27_SPONSOR_BUDGET_SPLIT = Object.freeze({
  clubs: 60,
  players: 25,
  competitionsAndEvents: 15
});

export const P27_SPONSOR_PAYMENT_MILESTONES = Object.freeze([
  Object.freeze({ milestone: 'activation', percentage: 30 }),
  Object.freeze({ milestone: 'mid-season', percentage: 40 }),
  Object.freeze({ milestone: 'end-season', percentage: 30 })
]);

const accessible = Object.freeze(['D1', 'D2', 'D3', 'D4', 'D5']);
const rare = Object.freeze(['D1', 'D2']);

const sponsors = [
  ['orange', 'Orange', 'accessible', 'telecommunications'],
  ['airtel', 'Airtel', 'accessible', 'telecommunications'],
  ['decathlon', 'Decathlon', 'accessible', 'sports-retail'],
  ['puma', 'Puma', 'accessible', 'sports-equipment'],
  ['ford', 'Ford', 'accessible', 'automotive'],
  ['coca-cola', 'Coca-Cola', 'accessible', 'beverages'],
  ['mavoka', 'MAVOKA', 'accessible', 'fictional-multisector'],
  ['teloza', 'TELOZA', 'accessible', 'fictional-technology'],
  ['kavero', 'KAVERO', 'accessible', 'fictional-lifestyle'],
  ['axion', 'AXION', 'accessible', 'fictional-energy'],
  ['nike', 'Nike', 'rare', 'sports-equipment'],
  ['adidas', 'Adidas', 'rare', 'sports-equipment'],
  ['samsung', 'Samsung', 'rare', 'technology'],
  ['emirates', 'Emirates', 'rare', 'airline'],
  ['red-bull', 'Red Bull', 'rare', 'beverages']
];

export const P27_SPONSOR_CATALOGUE = Object.freeze(sponsors.map(([id, name, tier, specialty]) =>
  Object.freeze({
    id,
    name,
    tier,
    specialty,
    eligibleDivisions: tier === 'rare' ? rare : accessible
  })
));

export const P27_SPONSOR_TYPES = Object.freeze([
  'club-main',
  'club-secondary',
  'player-personal',
  'competition-event'
]);

export function getP27Sponsor(sponsorId) {
  return P27_SPONSOR_CATALOGUE.find(item => item.id === String(sponsorId || '').trim()) || null;
}

export function isP27SponsorEligible({ sponsorId, division, contractType } = {}) {
  const sponsor = getP27Sponsor(sponsorId);
  if (!sponsor || !P27_SPONSOR_TYPES.includes(contractType)) return false;
  if (contractType.startsWith('club-') && !sponsor.eligibleDivisions.includes(String(division || '').toUpperCase())) return false;
  if (contractType === 'player-personal' && sponsor.tier === 'rare' && !['D1', 'D2'].includes(String(division || '').toUpperCase())) return false;
  return true;
}

/**
 * Split a sponsor programme budget without rounding loss.
 * Any remainder is assigned deterministically to clubs so the full budget is
 * always accounted for.
 */
export function splitP27SponsorBudget(totalBudget) {
  if (!Number.isSafeInteger(totalBudget) || totalBudget < 0) {
    return { ok: false, reason: 'invalid-sponsor-budget' };
  }
  const players = Math.floor(totalBudget * P27_SPONSOR_BUDGET_SPLIT.players / 100);
  const competitionsAndEvents = Math.floor(totalBudget * P27_SPONSOR_BUDGET_SPLIT.competitionsAndEvents / 100);
  const clubs = totalBudget - players - competitionsAndEvents;
  return {
    ok: true,
    total: totalBudget,
    clubs,
    players,
    competitionsAndEvents
  };
}

/**
 * Calculate the three approved fixed-payment milestones for a contract.
 * Variable bonuses are intentionally excluded and must be settled separately
 * after server-side objective validation.
 */
export function calculateP27SponsorMilestones(fixedAmount) {
  if (!Number.isSafeInteger(fixedAmount) || fixedAmount <= 0) {
    return { ok: false, reason: 'invalid-fixed-sponsor-amount' };
  }
  const activation = Math.floor(fixedAmount * 30 / 100);
  const midSeason = Math.floor(fixedAmount * 40 / 100);
  const endSeason = fixedAmount - activation - midSeason;
  return {
    ok: true,
    total: fixedAmount,
    payments: [
      { milestone: 'activation', amount: activation },
      { milestone: 'mid-season', amount: midSeason },
      { milestone: 'end-season', amount: endSeason }
    ]
  };
}
