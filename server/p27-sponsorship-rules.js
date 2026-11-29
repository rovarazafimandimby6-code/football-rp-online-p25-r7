/**
 * P27 V1 sponsorship catalogue and validated payment/allocation rules.
 *
 * The catalogue is fixed at 25 brands across five commercial levels.
 * Reputation thresholds for progressively unlocking offers are deliberately
 * not invented here; they require a separate calibration pass.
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

const allDivisions = Object.freeze(['D1', 'D2', 'D3', 'D4', 'D5']);
const levelNames = Object.freeze({
  1: 'local',
  2: 'regional',
  3: 'national',
  4: 'international',
  5: 'global'
});

// [id, name, brandType, specialty]
const sponsorLevels = [
  [
    ['orange', 'Orange', 'real', 'telecommunications'],
    ['airtel', 'Airtel', 'real', 'telecommunications'],
    ['decathlon', 'Decathlon', 'real', 'sports-retail'],
    ['mavoka', 'MAVOKA', 'fictional', 'commerce-distribution'],
    ['teloza', 'TELOZA', 'fictional', 'water-beverages']
  ],
  [
    ['puma', 'Puma', 'real', 'sports-equipment'],
    ['ford', 'Ford', 'real', 'automotive'],
    ['coca-cola', 'Coca-Cola', 'real', 'beverages'],
    ['pepsi', 'Pepsi', 'real', 'beverages'],
    ['kavero', 'KAVERO', 'fictional', 'hotels-tourism']
  ],
  [
    ['nike', 'Nike', 'real', 'sports-equipment'],
    ['adidas', 'Adidas', 'real', 'sports-equipment'],
    ['samsung', 'Samsung', 'real', 'technology'],
    ['visa', 'Visa', 'real', 'payment-services'],
    ['axion', 'AXION', 'fictional', 'automotive-mobility']
  ],
  [
    ['spotify', 'Spotify', 'real', 'music-entertainment'],
    ['sony', 'Sony', 'real', 'technology-entertainment'],
    ['dhl', 'DHL', 'real', 'logistics'],
    ['emirates', 'Emirates', 'real', 'airline'],
    ['veyra', 'VEYRA', 'fictional', 'financial-services']
  ],
  [
    ['mastercard', 'Mastercard', 'real', 'financial-services-payments'],
    ['toyota', 'Toyota', 'real', 'automotive'],
    ['red-bull', 'Red Bull', 'real', 'beverages-sports-events'],
    ['aureon', 'AUREON', 'fictional', 'global-technology'],
    ['strivex', 'STRIVEX', 'fictional', 'premium-sports-equipment']
  ]
];

export const P27_SPONSOR_LEVELS = Object.freeze(
  Object.entries(levelNames).map(([level, name]) =>
    Object.freeze({ level: Number(level), name, sponsorCount: 5 })
  )
);

export const P27_SPONSOR_CATALOGUE = Object.freeze(sponsorLevels.flatMap((items, index) =>
  items.map(([id, name, brandType, specialty]) => Object.freeze({
    id,
    name,
    brandType,
    level: index + 1,
    tier: levelNames[index + 1],
    specialty,
    eligibleDivisions: allDivisions
  }))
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
  if (!sponsor.eligibleDivisions.includes(String(division || '').toUpperCase())) return false;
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
  const total = BigInt(totalBudget);
  const players = Number(total * 25n / 100n);
  const competitionsAndEvents = Number(total * 15n / 100n);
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
  const total = BigInt(fixedAmount);
  const activation = Number(total * 30n / 100n);
  const midSeason = Number(total * 40n / 100n);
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
