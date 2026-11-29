import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const game = await readFile(new URL('../src/game.js', import.meta.url), 'utf8');
const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');

test('P27 fin de match : une promesse de résultat en attente bloque les appels concurrents', () => {
  const report = game.match(/reportMatchEnd\(\) \{([\s\S]*?)\n  handleOverlayAction/)?.[1] || '';
  assert.match(report, /this\.matchResultReportPending/);
  assert.match(report, /Promise\.resolve\(report\)\.then/);
});

test('P27 fin de match : un échec asynchrone réarme une tentative avec délai', () => {
  const report = game.match(/reportMatchEnd\(\) \{([\s\S]*?)\n  handleOverlayAction/)?.[1] || '';
  assert.match(report, /this\.matchResultReportPending = false;/);
  assert.match(report, /this\.matchResultRetryAt = Date\.now\(\) \+ 5_000/);
  assert.match(report, /this\.matchResultReported = true;/);
});

test('P27 fin de match en ligne : la synchronisation retourne et propage les erreurs', () => {
  const callback = main.match(/onMatchEnd: \(result\) => \{([\s\S]*?)\n      \}\n    \}\);/)?.[1] || '';
  assert.match(callback, /return \(async \(\) => \{/);
  assert.match(callback, /throw error;/);
  assert.doesNotMatch(callback, /void \(async \(\) =>/);
});
