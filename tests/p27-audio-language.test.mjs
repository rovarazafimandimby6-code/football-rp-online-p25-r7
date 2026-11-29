import test from 'node:test';
import assert from 'node:assert/strict';
import { applyP27Language, normalizeCommentaryLanguage, normalizeGameLanguage, p27Text } from '../src/p27-language.js';
import { normalizeP27AudioSettings, P27AudioManager } from '../src/p27-audio.js';

test('P27 language settings accept Malagasy and French with English as an optional locale', () => {
  assert.equal(normalizeGameLanguage('mg'), 'mg');
  assert.equal(normalizeGameLanguage('fr'), 'fr');
  assert.equal(normalizeGameLanguage('en'), 'en');
  assert.equal(normalizeGameLanguage('xx'), 'fr');
  assert.equal(p27Text('settings', 'mg'), 'Fikirana');
  assert.equal(p27Text('settings', 'fr'), 'Paramètres');
  assert.equal(p27Text('settings', 'en'), 'Settings');
});

test('P27 commentary is restricted to French, English or off in V1', () => {
  assert.equal(normalizeCommentaryLanguage('fr'), 'fr');
  assert.equal(normalizeCommentaryLanguage('en'), 'en');
  assert.equal(normalizeCommentaryLanguage('off'), 'off');
  assert.equal(normalizeCommentaryLanguage('mg'), 'fr');
  assert.match(p27Text('audioHint', 'mg'), /français et anglais/);
});

test('P27 language application updates the root language and marked labels', () => {
  const label = { textContent: '', getAttribute: key => key === 'data-p27-i18n' ? 'settings' : null };
  const root = { lang: 'fr', querySelectorAll: selector => selector === '[data-p27-i18n]' ? [label] : [] };
  applyP27Language(root, 'mg');
  assert.equal(root.lang, 'mg');
  assert.equal(label.textContent, 'Fikirana');
});

test('P27 audio settings clamp volumes and reject unsupported commentary languages', () => {
  const settings = normalizeP27AudioSettings({ effects: 2, ambience: -1, commentary: 'bad', commentaryLanguage: 'mg', enabled: false });
  assert.equal(settings.effects, 1);
  assert.equal(settings.ambience, 0);
  assert.equal(settings.commentary, 0.82);
  assert.equal(settings.commentaryLanguage, 'fr');
  assert.equal(settings.enabled, false);
});

test('P27 audio manager uses an optional asset factory and respects mute and channel volume', () => {
  const played = [];
  const manager = new P27AudioManager({ effects: 0.4, commentaryLanguage: 'en' }, {
    audioFactory: source => ({ volume: 1, loop: false, play: () => { played.push(source); return Promise.resolve(); } }),
    contextFactory: () => null
  });
  assert.equal(manager.playAsset('/assets/audio/kick.ogg'), true);
  assert.equal(manager.playCommentaryClip({ en: { goal: '/assets/audio/commentary/en-goal.ogg' } }, 'goal'), true);
  assert.deepEqual(played, ['/assets/audio/kick.ogg', '/assets/audio/commentary/en-goal.ogg']);
  manager.configure({ enabled: false });
  assert.equal(manager.playAsset('/assets/audio/goal.ogg'), false);
  assert.equal(played.length, 2);
});
