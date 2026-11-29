import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isMatchReplayActive } from '../src/match-replay-guard.js';

test('P27 match integration : un replay local obligatoire bloque les interactions de pause', () => {
  assert.equal(isMatchReplayActive({ active: {} }, null), true);
});

test('P27 match integration : un replay en ligne obligatoire bloque les interactions de pause', () => {
  assert.equal(isMatchReplayActive(null, { activeReplay: {} }), true);
});

test('P27 match integration : la pause reste disponible hors replay', () => {
  assert.equal(isMatchReplayActive({ active: null }, { activeReplay: null }), false);
});

test('P27 match integration : Game applique le verrou aux deux chemins de pause', async () => {
  const source = await readFile(new URL('../src/game.js', import.meta.url), 'utf8');
  const togglePause = source.match(/togglePause\(\) \{([\s\S]*?)\n  \}/)?.[1] || '';
  const overlayAction = source.match(/handleOverlayAction\(\) \{([\s\S]*?)\n  \}/)?.[1] || '';
  assert.match(togglePause, /isMatchReplayActive\(this\.localReplay, this\.onlineBridge\)/);
  assert.match(overlayAction, /isMatchReplayActive\(this\.localReplay, this\.onlineBridge\)/);
});
