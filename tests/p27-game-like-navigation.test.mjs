import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

test('P27 navigation joueur : sépare identité, saison, apparence et entraînement en rubriques', () => {
  for (const id of ['player', 'season', 'appearance', 'training']) {
    assert.ok(main.includes(`id: '${id}'`), `rubrique absente : ${id}`);
  }
  assert.match(main, /mountPlayerScreenTabs\(content\)/);
  assert.match(main, /selectPlayerScreenTab\(document\.getElementById\('menu-content'\)/);
});

test('P27 navigation joueur : un seul panneau est visible et les autres restent masqués', () => {
  assert.match(main, /panel\.hidden = true/);
  assert.match(main, /panel\.hidden = panel\.dataset\.playerPanel !== id/);
  assert.match(main, /aria-selected/);
});

test('P27 ergonomie joueur : les rubriques tiennent dans le shell paysage avec défilement local', () => {
  assert.match(css, /#menu-content\.has-player-tabs\s*\{[^}]*overflow:hidden/s);
  assert.match(css, /\.game-screen-panels\s*\{[^}]*min-height:0/s);
  assert.match(css, /\.game-screen-panel\s*\{[^}]*overflow-y:auto/s);
  assert.match(css, /\.game-screen-tab\.active/);
});

test('P27 vocabulaire joueur : le profil parle de pièces et d’effectif, pas de formulaire administratif', () => {
  assert.match(main, /title\.textContent='Effectif'/);
  assert.match(main, /AFFICHER 24 JOUEURS DE PLUS/);
  assert.match(main, /80 pièces \/ point/);
  assert.match(main, /40 pièces \/ point/);
});
