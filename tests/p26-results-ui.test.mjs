import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [html, main, css] = await Promise.all([
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../src/main.js', import.meta.url), 'utf8'),
  readFile(new URL('../style.css', import.meta.url), 'utf8'),
]);

test('P27 offline : le menu expose un historique de résultats local', () => {
  assert.match(main, /data-page="results"/);
  assert.match(main, /page === 'results'/);
  assert.match(main, /seasonStats\.snapshot\(\)\.matches/);
  assert.match(main, /SAUVEGARDE LOCALE/);
  assert.doesNotMatch(main, /fetch\(`\/api\/results\?limit=10&offset=/);
});

test('P27 offline : la liste des résultats utilise une pagination locale', () => {
  assert.match(main, /matches\.slice\(start, start \+ limit\)/);
  assert.match(main, /data-offset=/);
  assert.match(main, /data-action="results-page"/);
});

test('P27 offline : l’historique affiche les statistiques individuelles locales', () => {
  for (const field of ['goals','assists','shots','passes','tackles','interceptions','saves']) assert.ok(main.includes(`match.${field}`), `champ ${field} absent`);
  assert.match(main, /result-player-table/);
  assert.match(css, /\.result-detail-card/);
});
