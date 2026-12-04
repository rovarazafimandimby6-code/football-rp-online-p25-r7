import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('P27 app boot has no remote Three.js CDN dependency', () => {
  const html = read('index.html');
  assert.match(html, /"three": "\.\/vendor\/three\/build\/three\.module\.js"/);
  assert.match(html, /"three\/addons\/": "\.\/vendor\/three\/examples\/jsm\//);
  assert.doesNotMatch(html, /https?:\/\//);
});

test('P27 Android preparation bundles the local Three.js package before WebView startup', () => {
  const workflow = read('.github/workflows/p27-android-apk.yml');
  const prepare = read('scripts/prepare-android-web.mjs');
  const vendor = read('scripts/prepare-three.mjs');
  assert.ok(workflow.indexOf('npm install') < workflow.indexOf('node scripts/prepare-android-web.mjs'));
  assert.match(prepare, /vendor/);
  assert.match(vendor, /node_modules\/three/);
  assert.match(vendor, /examples\/jsm/);
});

test('P27 match startup and account runtime remain offline-only', () => {
  const main = read('src/main.js');
  assert.match(main, /const OFFLINE_ONLY = P27_OFFLINE_ONLY/);
  assert.match(main, /if \(OFFLINE_ONLY\) online = null/);
  assert.match(main, /await startMatch\(null\)/);
  assert.match(main, /if \(OFFLINE_ONLY\) return \{ uploaded: 0, skipped: true \}/);
});

test('P27 offline shootouts are connected to the local match and persisted as the actual COC result', () => {
  const game = read('src/game.js');
  const main = read('src/main.js');
  const coc = read('src/offline-coc-simulation.js');
  assert.match(game, /createOfflinePenaltyShootout/);
  assert.match(game, /resolveOfflinePenaltyAttempt/);
  assert.match(game, /showPenaltyShootout/);
  assert.match(main, /recordOfflineCocMatchResult\(coc, fixture\.id,[^;]+penalties\)/);
  assert.match(coc, /knockout-penalty-score-mismatch/);
});

test('P27 service worker precaches app modules and local Three.js, then uses cache-first assets', () => {
  const worker = read('service-worker.js');
  assert.match(worker, /'\.\/src\/offline-runtime\.js'/);
  assert.match(worker, /'\.\/src\/offline-coc-simulation\.js'/);
  assert.match(worker, /'\.\/src\/offline-fixture-simulation\.js'/);
  assert.match(worker, /'\.\/src\/offline-penalty-shootout\.js'/);
  assert.match(worker, /'\.\/vendor\/three\/build\/three\.module\.js'/);
  assert.match(worker, /const cached = await cache\.match\(request\)/);
  assert.match(worker, /if \(cached\) return cached/);
  assert.match(worker, /glb\|gltf\|bin/);
});
