import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const worker = readFileSync(new URL('../service-worker.js', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
const appIcon = readFileSync(new URL('../assets/p27-app-icon.svg', import.meta.url), 'utf8');

test('P27 home hub: a visible offline hub exists before the application module finishes booting', () => {
  assert.match(html, /id="menu-content">\s*<section class="home-hub-grid boot-home-fallback"/);
  for (const label of ['CARRIÈRE', 'MATCH AMICAL', 'COMPÉTITIONS', 'MON JOUEUR', 'MERCATO', 'CLASSEMENTS', 'CLUBS', 'RÉSULTATS']) {
    assert.ok(html.includes(label), 'accès de secours manquant: ' + label);
  }
  assert.match(main, /try\s*\{\s*renderPage\(hasSavedPlayerProfile \? 'home' : 'onboarding'\)/);
  assert.match(main, /Initialisation de l’accueil impossible/);
});

test('P27 offline shell: updated startup assets invalidate the previous cache-first shell', () => {
  assert.match(worker, /offline-v5/);
});

test('P27 home hub: all eight primary destinations are present and actionable', () => {
  for (const key of ['online-menu', 'choose-match', 'player', 'competitions', 'mercato', 'rankings', 'clubs', 'results']) {
    assert.ok(main.includes(key), `destination manquante: ${key}`);
  }
  assert.match(main, /home-hub-grid/);
  assert.match(main, /action === 'online-menu'[\s\S]*?renderPage\('player'\)/);
  assert.doesNotMatch(main, /action === 'online-menu'[\s\S]*?renderPage\('mercato'\)/);
  assert.match(main, /data-hub-stars/);
  assert.match(main, /data-hub-coins/);
});

test('P27 home hub: landscape grid renders three visual columns with two hero tiles', () => {
  assert.match(css, /@media \(orientation: landscape\)[\s\S]*?\.home-hub-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(6,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /grid-template-rows:\s*1\.12fr \.94fr \.94fr/);
  assert.match(css, /\.hub-tile-primary \{ grid-column: span 3; \}/);
  assert.match(css, /\.hub-tile:not\(\.hub-tile-primary\) \{ grid-column: span 2; \}/);
  assert.match(css, /\.menu-sidebar\s*\{\s*display:\s*none\s*!important/);
});
test('P27 home hub: menu remains readable with touch targets and keyboard focus', () => {
  assert.match(css, /#main-menu \.hub-settings\s*\{\s*min-width:\s*40px;\s*min-height:\s*40px/);
  assert.match(css, /\.hub-tile:focus-visible/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.ok(main.includes("setAttribute('aria-label', `Progression ${hubStarCount} étoiles sur 5`)"));
});

test('P27 install: web manifest launches fullscreen in landscape', () => {
  assert.match(html, /rel="manifest" href="manifest\.webmanifest"/);
  assert.equal(manifest.display, 'fullscreen');
  assert.equal(manifest.orientation, 'landscape');
  assert.equal(manifest.start_url, './');
  assert.ok(manifest.icons.some(icon => icon.src === 'assets/p27-app-icon.svg'));
  assert.match(appIcon, /<svg[\s\S]*viewBox="0 0 512 512"/);
});


test('P27 mobile shell: no visible fullscreen exit controls are injected into the game UI', () => {
  assert.match(html, /id="menu-fullscreen"[^>]*hidden/);
  assert.match(html, /id="match-fullscreen"[^>]*hidden/);
  assert.match(css, /#menu-fullscreen\[hidden\], #match-fullscreen\[hidden\] \{ display:none !important; \}/);
  assert.match(html, /rel="manifest"/);
});

test('P27 terminology: player page uses Mon joueur and currency uses pièces', () => {
  assert.match(main, /title\.textContent = 'Mon joueur'/);
  assert.match(main, /<small>PIÈCES<\/small>/);
});

test('P27 hub: tactile visual hierarchy remains available in landscape', () => {
  assert.match(css, /P27 LOT 19 — hub tactile renforcé/);
  assert.match(css, /hub-tile-primary \.hub-tile-ribbon/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});


test('P27 offline mode: friendly match starts locally without matchmaking or network selection', () => {
  const offline = readFileSync(new URL('../src/offline-runtime.js', import.meta.url), 'utf8');
  const friendly = readFileSync(new URL('../src/friendly-match-selection.js', import.meta.url), 'utf8');
  assert.match(offline, /P27_OFFLINE_ONLY = true/);
  assert.match(friendly, /Select two distinct system clubs for an instant friendly match/);
  assert.ok(main.includes('async function startAutomaticFriendlyMatch()'));
  assert.ok(main.includes('selectAutomaticFriendlyMatchup(availableClubs, preferredClubId)'));
  assert.ok(main.includes('await startMatch(null)'));
  assert.ok(main.includes('if (OFFLINE_ONLY) online = null'));
  assert.ok(main.includes("action === 'choose-match'"));
  assert.ok(main.includes('void startAutomaticFriendlyMatch()'));
});
