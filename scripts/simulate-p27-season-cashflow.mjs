import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_CLUBS } from '../src/club-manager.js';
import { ClubFinanceStore } from '../src/p27-club-finance.js';
import {
  simulateP27SeasonCashflow,
  simulateP27ClubFinanceLedger
} from '../server/p27-season-cashflow-simulator.js';

const eventsArgument = process.argv.find(argument => argument.startsWith('--events='));
const financeArgument = process.argv.find(argument => argument.startsWith('--finance-store='));
let report = null;
try {
  if (eventsArgument && financeArgument) throw new Error('Choose either --events or --finance-store, not both.');
  if (financeArgument) {
    const file = path.resolve(process.cwd(), financeArgument.slice('--finance-store='.length));
    const source = JSON.parse(readFileSync(file, 'utf8'));
    const financeStore = new ClubFinanceStore({
      getItem: () => JSON.stringify(source),
      setItem: () => {}
    }, 'p27-cashflow-read-only');
    report = simulateP27ClubFinanceLedger({ clubs: DEFAULT_CLUBS, financeStore });
  } else {
    let events = [];
    if (eventsArgument) {
      const file = path.resolve(process.cwd(), eventsArgument.slice('--events='.length));
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (!Array.isArray(parsed)) throw new Error('The scenario file must contain a JSON array.');
      events = parsed;
    }
    report = simulateP27SeasonCashflow({ clubs: DEFAULT_CLUBS, events });
  }
} catch (error) {
  process.stderr.write(`Unable to run cashflow simulation: ${error.message}\n`);
  process.exitCode = 1;
}
if (report) {
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
}
