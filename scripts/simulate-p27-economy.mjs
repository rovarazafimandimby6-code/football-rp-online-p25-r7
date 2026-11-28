import { DEFAULT_CLUBS } from '../src/club-manager.js';
import { simulateP27EconomyBaseline } from '../server/p27-economy-simulation.js';

const rawBudget = process.argv.find(argument => argument.startsWith('--sponsor-budget='))?.split('=')[1]
  ?? process.env.P27_SIM_SPONSOR_BUDGET
  ?? '0';
const sponsorBudget = Number(rawBudget);
const report = simulateP27EconomyBaseline({ clubs: DEFAULT_CLUBS, sponsorBudget });
process.stdout.write(JSON.stringify(report, null, 2) + '\n');
if (!report.ok) process.exitCode = 1;
