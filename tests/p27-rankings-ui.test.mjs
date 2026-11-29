import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../style.css', import.meta.url), 'utf8');

test('P27 classements : la tuile ouvre un écran relié au snapshot officiel', () => {
  assert.match(main, /page === 'rankings'/);
  assert.match(main, /loadServerRankings\(\)/);
  assert.match(main, /fetch\('\/api\/competitions'/);
  assert.match(main, /Classements officiels/);
  assert.match(main, /data-rankings-page/);
});

test('P27 classements : filtre les divisions et conférences sans agréger des ligues différentes', () => {
  assert.match(main, /ranking-division/);
  assert.match(main, /ranking-conference/);
  assert.match(main, /Les groupes ne sont pas comparés entre divisions/);
  assert.match(main, /Diff\./);
});

test('P27 classements : un échec serveur est visible et peut être relancé', () => {
  assert.match(main, /Données indisponibles/);
  assert.match(main, /retry-rankings/);
  assert.match(main, /RÉESSAYER/);
});

test('P27 classements : réutilise les composants de tableaux et reste responsive', () => {
  assert.match(main, /standings-table/);
  assert.match(main, /table-scroll/);
  assert.match(css, /\.standings-table/);
});
