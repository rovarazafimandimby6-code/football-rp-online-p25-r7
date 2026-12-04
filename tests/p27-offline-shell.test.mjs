import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const worker = readFileSync(new URL('../service-worker.js', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');

test('P27 offline shell: pre-caches app shell and local 3D engine modules', () => {
  assert.match(worker, /SHELL_FILES\s*=\s*\[/);
  for (const path of ['./', './index.html', './style.css', './manifest.webmanifest', './assets/p27-app-icon.svg']) {
    assert.ok(worker.includes(path), 'missing offline shell resource: ' + path);
  }
});

test('P27 offline shell: account, API and health endpoints are never cached', () => {
  assert.match(worker, /function isDynamicEndpoint/);
  assert.match(worker, /api\|auth\|oauth\|health\|ready\|metrics/);
  assert.match(worker, /if \(url\.origin !== self\.location\.origin \|\| isDynamicEndpoint\(url\)\) return/);
});

test('P27 offline shell: navigation falls back to cached app shell', () => {
  assert.match(worker, /request\.mode === 'navigate'/);
  assert.match(worker, /cache\.match\(new URL\('\.\/index\.html'/);
  assert.match(main, /navigator\.serviceWorker\.register/);
});

test('P27 offline UX: connection state is announced accessibly outside the main header', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  assert.match(html, /id="network-status"[^>]*role="status"[^>]*aria-live="polite"[^>]*hidden/);
  assert.match(main, /addEventListener\('offline', updateNetworkStatus\)/);
  assert.match(main, /addEventListener\('online', updateNetworkStatus\)/);
  assert.match(main, /HORS LIGNE · progression locale/);
  assert.match(css, /\.network-status\[hidden\] \{ display:none !important; \}/);
});

test('P27 offline 3D: Three.js browser modules are generated locally during install and cached', () => {
  const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const prepareThree = readFileSync(new URL('../scripts/prepare-three.mjs', import.meta.url), 'utf8');
  assert.equal(packageJson.scripts.postinstall, 'node scripts/prepare-three.mjs');
  assert.match(prepareThree, /node_modules\\/three/);
  for (const path of [
    './vendor/three/build/three.module.js',
    './vendor/three/examples/jsm/loaders/GLTFLoader.js',
    './vendor/three/examples/jsm/utils/SkeletonUtils.js',
    './vendor/three/examples/jsm/utils/BufferGeometryUtils.js'
  ]) assert.ok(worker.includes(path), 'missing offline 3D resource: ' + path);
});
