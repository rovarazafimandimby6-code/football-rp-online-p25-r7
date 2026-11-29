/**
 * P27 authoritative match-time conversion and per-period stoppage accounting.
 * The fixed match ratio is 90 displayed minutes / 240 real seconds.
 */
export const DISPLAY_MINUTES_PER_MATCH = 90;
export const REGULATION_REAL_MS = 240_000;
export const REAL_MS_PER_DISPLAY_MINUTE = REGULATION_REAL_MS / DISPLAY_MINUTES_PER_MATCH;
export const EXTRA_TIME_PERIOD_DISPLAY_MINUTES = 15;
export const EXTRA_TIME_PERIOD_REAL_MS = EXTRA_TIME_PERIOD_DISPLAY_MINUTES * REAL_MS_PER_DISPLAY_MINUTE;

export const PERIOD_IDS = Object.freeze([
  'first-half',
  'second-half',
  'extra-time-first',
  'extra-time-second',
]);

export function realMsToDisplayMs(realMs) {
  const value = Number(realMs);
  return Number.isFinite(value) ? Math.max(0, value) * DISPLAY_MINUTES_PER_MATCH / REGULATION_REAL_MS * 60_000 : 0;
}

export function displayMsToRealMs(displayMs) {
  const value = Number(displayMs);
  return Number.isFinite(value) ? Math.max(0, value) * REGULATION_REAL_MS / (DISPLAY_MINUTES_PER_MATCH * 60_000) : 0;
}

export function createPeriodStoppageLedger() {
  return Object.fromEntries(PERIOD_IDS.map(id => [id, { lostRealMs: 0, addedDisplayMinutes: 0, allowanceRealMs: 0, closed: false }]));
}

/**
 * Records only a real clock-stopping interval. Call once when that interval
 * ends; callers must not record an interval already excluded from active time.
 */
export function recordPeriodStoppage(ledger, periodId, realMs) {
  if (!ledger || !PERIOD_IDS.includes(periodId)) throw new TypeError('INVALID_MATCH_PERIOD');
  const period = ledger[periodId];
  if (!period || period.closed) throw new Error('PERIOD_CLOCK_CLOSED');
  const duration = Number(realMs);
  if (!Number.isFinite(duration) || duration < 0) throw new TypeError('INVALID_STOPPAGE_DURATION');
  period.lostRealMs += duration;
  period.addedDisplayMinutes = Math.ceil((period.lostRealMs - 1e-9) / REAL_MS_PER_DISPLAY_MINUTE);
  // Round up to a whole displayed minute, then convert back with the same
  // match ratio. This guarantees interruptions are never under-compensated.
  period.allowanceRealMs = period.addedDisplayMinutes * REAL_MS_PER_DISPLAY_MINUTE;
  return { ...period };
}

export function closePeriodStoppage(ledger, periodId) {
  if (!ledger || !PERIOD_IDS.includes(periodId)) throw new TypeError('INVALID_MATCH_PERIOD');
  const period = ledger[periodId];
  if (!period) throw new TypeError('INVALID_MATCH_PERIOD');
  period.closed = true;
  return { ...period };
}

export function getPeriodStoppage(ledger, periodId) {
  if (!ledger || !PERIOD_IDS.includes(periodId) || !ledger[periodId]) throw new TypeError('INVALID_MATCH_PERIOD');
  return { ...ledger[periodId] };
}
