import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';

function gameFixture({ localReplay = false, onlineReplay = false } = {}) {
  const game = Object.create(Game.prototype);
  game.match = { phase: 'playing' };
  game.localReplay = localReplay ? { active: {} } : { active: null };
  game.onlineBridge = onlineReplay ? { activeReplay: {} } : null;
  game.ui = {
    pauseShown: false,
    overlayHidden: false,
    showPauseMenu() { this.pauseShown = true; },
    hideOverlay() { this.overlayHidden = true; },
  };
  return game;
}

test('P27 match integration : le bouton pause ne coupe pas un replay local obligatoire', () => {
  const game = gameFixture({ localReplay: true });
  assert.equal(game.togglePause(), false);
  assert.equal(game.match.phase, 'playing');
  assert.equal(game.ui.pauseShown, false);
});

test('P27 match integration : le bouton pause ne coupe pas un replay en ligne', () => {
  const game = gameFixture({ onlineReplay: true });
  assert.equal(game.togglePause(), false);
  assert.equal(game.match.phase, 'playing');
  assert.equal(game.ui.pauseShown, false);
});

test('P27 match integration : une action de panneau ne ferme pas le replay en cours', () => {
  const game = gameFixture({ localReplay: true });
  assert.equal(game.handleOverlayAction(), false);
  assert.equal(game.match.phase, 'playing');
  assert.equal(game.ui.overlayHidden, false);
});

test('P27 match integration : la pause normale reste disponible hors replay', () => {
  const game = gameFixture();
  assert.equal(game.togglePause(), undefined);
  assert.equal(game.match.phase, 'paused');
  assert.equal(game.ui.pauseShown, true);
});
