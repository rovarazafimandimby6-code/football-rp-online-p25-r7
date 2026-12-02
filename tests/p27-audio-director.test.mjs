import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioDirector } from '../src/audio-director.js';

test('P27 audio settings are clamped and returned safely', () => {
  const audio = new AudioDirector();
  const settings = audio.setSettings({
    effects: 1.7,
    commentary: -0.4,
    language: 'en-US',
    commentaryEnabled: false,
    effectsEnabled: true
  });
  assert.equal(settings.effects, 1);
  assert.equal(settings.commentary, 0);
  assert.equal(settings.language, 'en-US');
  assert.equal(settings.commentaryEnabled, false);
  assert.equal(settings.effectsEnabled, true);
  audio.dispose();
});

test('P27 audio director degrades safely when browser audio and speech APIs are unavailable', () => {
  const audio = new AudioDirector();
  assert.equal(audio.playFx('goal'), false);
  assert.equal(audio.speak('Test vocal'), false);
  assert.equal(audio.announce('goal', { team: 'blue' }), false);
  assert.equal(audio.playFx('unknown-event'), false);
  audio.dispose();
});

test('P27 audio director rejects unsupported commentary languages and keeps supported selection', () => {
  const audio = new AudioDirector();
  assert.equal(audio.setSettings({ language: 'mg-MG' }).language, 'fr-FR');
  assert.equal(audio.setSettings({ language: 'en-US' }).language, 'en-US');
  audio.dispose();
});
