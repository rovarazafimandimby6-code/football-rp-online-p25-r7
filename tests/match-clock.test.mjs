import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DISPLAY_MINUTES_PER_MATCH,
  REGULATION_REAL_MS,
  REAL_MS_PER_DISPLAY_MINUTE,
  EXTRA_TIME_PERIOD_REAL_MS,
  PERIOD_IDS,
  realMsToDisplayMs,
  displayMsToRealMs,
  createPeriodStoppageLedger,
  recordPeriodStoppage,
  closePeriodStoppage,
  getPeriodStoppage,
} from '../server/match-clock.js';

test('P27 match clock: 90 displayed minutes equal exactly four real minutes', () => {
  assert.equal(DISPLAY_MINUTES_PER_MATCH, 90);
  assert.equal(REGULATION_REAL_MS, 240_000);
  assert.equal(REAL_MS_PER_DISPLAY_MINUTE, 240_000 / 90);
  assert.equal(realMsToDisplayMs(240_000), 5_400_000);
  assert.equal(displayMsToRealMs(5_400_000), 240_000);
});

test('P27 match clock: each 15-minute extra-time period is 40 real seconds', () => {
  assert.equal(EXTRA_TIME_PERIOD_REAL_MS, 40_000);
  assert.equal(realMsToDisplayMs(EXTRA_TIME_PERIOD_REAL_MS), 900_000);
});

test('P27 stoppage: lost time is converted with the fixed ratio and rounded up', () => {
  const ledger = createPeriodStoppageLedger();
  const result = recordPeriodStoppage(ledger, 'first-half', 12_000);
  assert.equal(result.lostRealMs, 12_000);
  assert.equal(result.addedDisplayMinutes, 5);
  assert.equal(result.allowanceRealMs, 5 * REAL_MS_PER_DISPLAY_MINUTE);
  assert.ok(result.allowanceRealMs >= result.lostRealMs);
});

test('P27 stoppage: the four periods have independent ledgers and no carry-over', () => {
  const ledger = createPeriodStoppageLedger();
  assert.deepEqual(Object.keys(ledger), PERIOD_IDS);
  recordPeriodStoppage(ledger, 'first-half', 8_000);
  recordPeriodStoppage(ledger, 'second-half', 2_700);
  recordPeriodStoppage(ledger, 'extra-time-first', 5_500);
  assert.equal(getPeriodStoppage(ledger, 'first-half').addedDisplayMinutes, 3);
  assert.equal(getPeriodStoppage(ledger, 'second-half').addedDisplayMinutes, 2);
  assert.equal(getPeriodStoppage(ledger, 'extra-time-first').addedDisplayMinutes, 3);
  assert.equal(getPeriodStoppage(ledger, 'extra-time-second').lostRealMs, 0);
});

test('P27 stoppage: closed periods reject additional interruption time', () => {
  const ledger = createPeriodStoppageLedger();
  closePeriodStoppage(ledger, 'second-half');
  assert.throws(() => recordPeriodStoppage(ledger, 'second-half', 1_000), /PERIOD_CLOCK_CLOSED/);
});

test('P27 stoppage: invalid period and negative duration are rejected', () => {
  const ledger = createPeriodStoppageLedger();
  assert.throws(() => recordPeriodStoppage(ledger, 'third-half', 1_000), /INVALID_MATCH_PERIOD/);
  assert.throws(() => recordPeriodStoppage(ledger, 'first-half', -1), /INVALID_STOPPAGE_DURATION/);
});
