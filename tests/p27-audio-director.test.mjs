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
  const previousAudioContext = globalThis.AudioContext;
  const previousWebkitAudioContext = globalThis.webkitAudioContext;
  const previousSpeech = globalThis.speechSynthesis;
  const previousUtterance = globalThis.SpeechSynthesisUtterance;
  try {
    delete globalThis.AudioContext;
    delete globalThis.webkitAudioContext;
    delete globalThis.speechSynthesis;
    delete globalThis.SpeechSynthesisUtterance;
    const audio = new AudioDirector();
    assert.doesNotThrow(() => audio.playFx('goal'));
    assert.doesNotThrow(() => audio.speak('Test vocal'));
    assert.doesNotThrow(() => audio.announce('goal', { team: 'blue' }));
    assert.equal(audio.playFx('unknown-event'), false);
    audio.dispose();
  } finally {
    if (previousAudioContext === undefined) delete globalThis.AudioContext; else globalThis.AudioContext = previousAudioContext;
    if (previousWebkitAudioContext === undefined) delete globalThis.webkitAudioContext; else globalThis.webkitAudioContext = previousWebkitAudioContext;
    if (previousSpeech === undefined) delete globalThis.speechSynthesis; else globalThis.speechSynthesis = previousSpeech;
    if (previousUtterance === undefined) delete globalThis.SpeechSynthesisUtterance; else globalThis.SpeechSynthesisUtterance = previousUtterance;
  }
});

test('P27 audio director rejects unsupported commentary languages and keeps supported selection', () => {
  const audio = new AudioDirector();
  assert.equal(audio.setSettings({ language: 'mg-MG' }).language, 'fr-FR');
  assert.equal(audio.setSettings({ language: 'en-US' }).language, 'en-US');
  audio.dispose();
});

test('P27 audio director speaks match commentary through the browser speech engine', () => {
  const previousSpeech = globalThis.speechSynthesis;
  const previousUtterance = globalThis.SpeechSynthesisUtterance;
  const spoken = [];
  globalThis.SpeechSynthesisUtterance = class {
    constructor(text) { this.text = text; }
  };
  globalThis.speechSynthesis = {
    cancel() {},
    getVoices: () => [{ lang: 'fr-FR', name: 'French test voice' }],
    speak: utterance => spoken.push(utterance)
  };
  try {
    const audio = new AudioDirector();
    assert.equal(audio.announce('goal', { team: 'blue', teamName: 'les bleus', score: { blue: 2, red: 1 } }), true);
    assert.match(spoken[0].text, /prend l’avantage|prend l'avantage/);
    assert.equal(spoken[0].lang, 'fr-FR');
    audio.dispose();
  } finally {
    if (previousSpeech === undefined) delete globalThis.speechSynthesis;
    else globalThis.speechSynthesis = previousSpeech;
    if (previousUtterance === undefined) delete globalThis.SpeechSynthesisUtterance;
    else globalThis.SpeechSynthesisUtterance = previousUtterance;
  }
});
