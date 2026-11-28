import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_CLUBS } from '../src/club-manager.js';
import { simulateP27SeasonCashflow } from '../server/p27-season-cashflow-simulator.js';

const eventsArgument = process.argv.find(argument => argument.startsWith('--events='));
let events = [];
if (eventsArgument) {
  const file = path.resolve(process.cwd(), eventsArgument.slice('--events='.length));
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(parsed)) throw new Error('The scenario file must contain a JSON array.');
    events = parsed;
  } catch (error) {
    process.stderr.write(`Unable to read cashflow scenario: ${error.message}\n`);
    process.exitCode = 1;
  }
}
if (!process.exitCode) {
  const report = simulateP27SeasonCashflow({ clubs: DEFAULT_CLUBS, events });
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
}
