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
  assert.match(p27Text('audioHint', 'mg'), /frantsay sy anglisy/);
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

import { readFileSync } from 'node:fs';

test('P27 V1 settings expose independent game and commentary languages plus audio controls', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /id="pref-language"/);
  assert.match(main, /id="pref-commentary-language"/);
  assert.match(main, /value="mg"/);
  assert.match(main, /value="fr"/);
  assert.match(main, /value="en"/);
  assert.match(main, /id="pref-audio-effects"/);
  assert.match(main, /id="pref-audio-ambience"/);
  assert.match(main, /id="pref-audio-commentary"/);
  assert.match(main, /preferences\.language = normalizeGameLanguage/);
  assert.match(main, /commentaryLanguage: normalizeCommentaryLanguage/);
  assert.match(main, /fpro-menu-preferences/);
});

test('P27 match effects synthesize event-specific sounds and enforce cooldowns', () => {
  const started = [];
  const makeParam = () => ({ setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const context = {
    currentTime: 1,
    state: 'running',
    destination: {},
    resume() {},
    createOscillator() {
      return {
        type: 'sine',
        frequency: makeParam(),
        connect() {},
        start(at) { started.push(at); },
        stop() {}
      };
    },
    createGain() {
      return { gain: makeParam(), connect() {} };
    }
  };
  const manager = new P27AudioManager({}, { contextFactory: () => context });
  assert.equal(manager.playMatchEffect('pass', 1000), true);
  assert.equal(manager.playMatchEffect('pass', 1020), false);
  assert.equal(manager.playMatchEffect('goal', 1200), true);
  assert.equal(manager.playMatchEffect('unknown-event', 1500), false);
  assert.equal(started.length, 3);
  manager.configure({ effects: 0 });
  assert.equal(manager.playMatchEffect('shot', 1800), false);
});

test('P27 game forwards only confirmed gameplay events to the audio manager', () => {
  const game = readFileSync(new URL('../src/game.js', import.meta.url), 'utf8');
  for (const event of ['pass', 'shot', 'goal', 'save', 'foul', 'tackle', 'bounce', 'post', 'kickoff']) {
    assert.match(game, new RegExp(`emitAudioEvent\\('${event}'`));
  }
});

test('P27 stadium ambience assets loop and stop independently', () => {
  const created = [];
  const manager = new P27AudioManager({ ambience: 0.35 }, {
    audioFactory: source => {
      const audio = { source, volume: 1, loop: false, currentTime: 0, paused: false, play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; } };
      created.push(audio);
      return audio;
    },
    contextFactory: () => null
  });
  assert.equal(manager.startAmbience('/assets/audio/stadium-ambience.ogg'), true);
  assert.equal(created[0].loop, true);
  assert.equal(created[0].volume, 0.35);
  manager.stopAmbience();
  assert.equal(created[0].paused, true);
  assert.equal(created[0].currentTime, 0);
});
