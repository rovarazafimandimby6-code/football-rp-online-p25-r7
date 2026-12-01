import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const worker = readFileSync(new URL('../service-worker.js', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');

test('P27 offline shell: pre-caches only the app shell and its local icon', () => {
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
