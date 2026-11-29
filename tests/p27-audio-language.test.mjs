import test from 'node:test';
import assert from 'node:assert/strict';
import { applyP27Language, normalizeCommentaryLanguage, normalizeGameLanguage, p27Text } from '../src/p27-language.js';
import { normalizeP27AudioSettings, P27AudioManager, P27CommentaryDirector } from '../src/p27-audio.js';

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


test('P27 contextual commentator speaks in the selected language and includes match context', () => {

  const spoken = [];
  const speech = { speak: utterance => spoken.push(utterance), cancel() {} };
  let clock = 20000;
  const director = new P27CommentaryDirector(
    { settings: { enabled: true, commentary: 0.8, commentaryLanguage: 'fr' } },
    { speech, utteranceFactory: text => ({ text }), now: () => clock }
  );
  assert.equal(director.commentate('shot', { minute: 27, team: 'blue', playerName: 'Rova', power: 0.9 }), true);
  assert.equal(spoken[0].lang, 'fr-FR');
  assert.match(spoken[0].text, /27e minute/);
  assert.match(spoken[0].text, /Rova/);
  clock += 1000;
  assert.equal(director.commentate('pass', { minute: 28, team: 'blue' }), false);
  clock += 4000;
  assert.equal(director.commentate('goal', { minute: 32, score: { blue: 1, red: 0 } }), true);
  assert.match(spoken[1].text, /1-0/);
  assert.equal(spoken[1].lang, 'fr-FR');
});

test('P27 commentator respects English selection, mute and event cooldowns', () => {

  const spoken = [];
  const speech = { speak: utterance => spoken.push(utterance), cancel() {} };
  let clock = 50000;
  const audio = { settings: { enabled: true, commentary: 0.7, commentaryLanguage: 'en' } };
  const director = new P27CommentaryDirector(audio, {
    speech, utteranceFactory: text => ({ text }), now: () => clock
  });
  assert.equal(director.commentate('save', { playerName: 'Keeper', minute: 64 }), true);
  assert.equal(spoken[0].lang, 'en-GB');
  assert.match(spoken[0].text, /Keeper/);
  assert.equal(director.commentate('save', { playerName: 'Keeper', minute: 64 }), false);
  audio.settings.commentaryLanguage = 'off';
  clock += 10000;
  assert.equal(director.commentate('goal', { score: { blue: 2, red: 1 } }), false);
  director.stop();
});


test('P27 commentary recognizes a multi-pass attacking move in both languages', () => {
  const director = new P27CommentaryDirector(
    { settings: { enabled: true, commentary: 0.8, commentaryLanguage: 'fr' } },
    { speech: { speak() {}, cancel() {} }, utteranceFactory: text => ({ text }), now: () => 90000 }
  );
  assert.match(director.buildLine('pass', { teamName: 'FC Horizon', passStreak: 3 }, 'fr'), /séquence collective/);
  assert.match(director.buildLine('shot', { playerName: 'Rova', buildupPasses: 4 }, 'fr'), /combinaison collective/);
  assert.match(director.buildLine('pass', { teamName: 'FC Horizon', passStreak: 3 }, 'en'), /passing move/);
  assert.match(director.buildLine('shot', { playerName: 'Rova', buildupPasses: 4 }, 'en'), /team move/);
});


test('P27 goal commentary adapts to equalizers and a growing lead', () => {
  const director = new P27CommentaryDirector(
    { settings: { enabled: true, commentary: 1, commentaryLanguage: 'fr' } },
    { speech: { speak() {}, cancel() {} }, utteranceFactory: text => ({ text }), now: () => 100000 }
  );
  assert.match(director.buildLine('goal', { teamName: 'FC Horizon', minute: 67, score: { blue: 1, red: 1 } }, 'fr'), /67e minute.*Égalisation/);
  assert.match(director.buildLine('goal', { teamName: 'FC Horizon', score: { blue: 3, red: 1 } }, 'fr'), /écart se creuse/);
  assert.match(director.buildLine('goal', { team: 'blue', teamName: 'FC Horizon', score: { blue: 2, red: 1 } }, 'en'), /move in front/);
});


test('P27 goal commentary distinguishes taking the lead, extending it and reducing a deficit', () => {
  const director = new P27CommentaryDirector(
    { settings: { enabled: true, commentary: 1, commentaryLanguage: 'fr' } },
    { speech: { speak() {}, cancel() {} }, utteranceFactory: text => ({ text }), now: () => 105000 }
  );
  assert.match(director.buildLine('goal', {
    team: 'blue', score: { blue: 1, red: 0 }
  }, 'fr'), /prend l’avantage/);
  assert.match(director.buildLine('goal', {
    team: 'blue', score: { blue: 3, red: 1 }
  }, 'fr'), /creuse son avance/);
  assert.match(director.buildLine('goal', {
    team: 'red', score: { blue: 2, red: 1 }
  }, 'fr'), /réduit son retard/);
  assert.match(director.buildLine('goal', {
    score: { blue: 3, red: 1 }
  }, 'fr'), /écart se creuse/);
});

test('P27 goal commentary names the scorer and identifies the second half', () => {
  const director = new P27CommentaryDirector(
    { settings: { enabled: true, commentary: 1, commentaryLanguage: 'en' } },
    { speech: { speak() {}, cancel() {} }, utteranceFactory: text => ({ text }), now: () => 110000 }
  );
  const line = director.buildLine('goal', {
    minute: 72, period: 2, playerName: 'Rova', teamName: 'FC Horizon',
    score: { blue: 2, red: 1 }
  }, 'en');
  assert.match(line, /second half/);
  assert.match(line, /72nd minute/);
  assert.match(line, /Scored by Rova/);
  assert.match(line, /FC Horizon/);
});

test('P27 commentator selects an installed voice matching the chosen language', () => {
  const spoken = [];
  const frenchVoice = { name: 'French voice', lang: 'fr-FR' };
  const speech = { getVoices: () => [frenchVoice, { name: 'English voice', lang: 'en-GB' }], speak: utterance => spoken.push(utterance), cancel() {} };
  const director = new P27CommentaryDirector(
    { settings: { enabled: true, commentary: 0.8, commentaryLanguage: 'fr' } },
    { speech, utteranceFactory: text => ({ text }), now: () => 120000 }
  );
  assert.equal(director.commentate('goal', { score: { blue: 1, red: 0 } }), true);
  assert.equal(spoken[0].voice, frenchVoice);
});


test('P27 commentator recognizes a counter-attack and a close-range shot on target', () => {
  const director = new P27CommentaryDirector(
    { settings: { enabled: true, commentary: 1, commentaryLanguage: 'fr' } },
    { speech: { speak() {}, cancel() {} }, utteranceFactory: text => ({ text }), now: () => 130000 }
  );
  assert.match(director.buildLine('pass', { teamName: 'FC Horizon', counterAttack: true, counterAttackSeconds: 4 }, 'fr'), /part en contre/);
  assert.match(director.buildLine('shot', { playerName: 'Rova', counterAttack: true }, 'fr'), /transition rapide/);
  assert.match(director.buildLine('shot', { playerName: 'Rova', distanceToGoal: 10, onTarget: true }, 'fr'), /Grosse occasion/);
});

test('P27 game only marks counter-attacks after a successful recovery from an opponent carrier', () => {
  const game = readFileSync(new URL('../src/game.js', import.meta.url), 'utf8');
  assert.match(game, /if \(opponentCarrier\) \{\s*this\.commentaryTransition = \{/);
  assert.match(game, /counterAttack: Boolean\(this\.commentaryTransition/);
  assert.match(game, /onTarget: shotOnTarget/);
  assert.match(game, /distanceToGoal: Math\.abs\(targetX - shooter\.pos\.x\)/);
});

test('P27 save commentary distinguishes a late one-goal lead and close-range reflex saves', () => {
  const director = new P27CommentaryDirector(
    { settings: { enabled: true, commentary: 1, commentaryLanguage: 'fr' } },
    { speech: { speak() {}, cancel() {} }, utteranceFactory: text => ({ text }), now: () => 140000 }
  );
  assert.match(director.buildLine('save', {
    team: 'blue', playerName: 'Keeper', minute: 82, score: { blue: 2, red: 1 }
  }, 'fr'), /Arrêt capital de Keeper.*préserve l’avantage/);
  assert.match(director.buildLine('save', {
    team: 'red', playerName: 'Keeper', minute: 41, distanceToGoal: 9, score: { blue: 1, red: 0 }
  }, 'fr'), /arrêt réflexe de Keeper/);
  assert.match(director.buildLine('save', {
    team: 'blue', playerName: 'Keeper', minute: 50, distanceToGoal: 22
  }, 'en'), /What a save.*Keeper/);
});

test('P27 goalkeeper saves forward the measured distance to their own goal line', () => {
  const game = readFileSync(new URL('../src/game.js', import.meta.url), 'utf8');
  assert.match(game, /emitAudioEvent\('save', \{ team: player\.team, playerName: player\.name, distanceToGoal: Math\.abs\(defendedGoalX - this\.ball\.pos\.x\) \}\)/);
  assert.match(game, /emitAudioEvent\('save', \{ team: gk\.team, playerName: gk\.name, distanceToGoal: Math\.abs\(defendedGoalX - this\.ball\.pos\.x\) \}\)/);
});

test('P27 successful tackle commentary explicitly reports clean possession recovery', () => {
  const director = new P27CommentaryDirector(
    { settings: { enabled: true, commentary: 1, commentaryLanguage: 'fr' } },
    { speech: { speak() {}, cancel() {} }, utteranceFactory: text => ({ text }), now: () => 155000 }
  );
  assert.match(director.buildLine('tackle', { team: 'blue', playerName: 'Rova' }, 'fr'), /Récupération propre de Rova/);
  assert.match(director.buildLine('tackle', { team: 'red', playerName: 'Alex' }, 'en'), /Clean ball recovery by Alex/);
});


test('P27 commentary can cancel queued speech without disposing the director', () => {
  let cancelled = 0;
  const director = new P27CommentaryDirector(
    { settings: { enabled: true, commentary: 1, commentaryLanguage: 'fr' } },
    { speech: { speak() {}, cancel() { cancelled += 1; } }, utteranceFactory: text => ({ text }), now: () => 160000 }
  );
  director.cancel();
  assert.equal(cancelled, 1);
  assert.equal(director.commentate('goal', { score: { blue: 1, red: 0 } }), true);
  director.stop();
  assert.equal(cancelled, 3); // explicit cancel + high-priority goal + final stop
  assert.equal(director.commentate('goal', { score: { blue: 2, red: 0 } }), false);
});


test('P27 commentator does not use a known mismatched installed voice', () => {
  const spoken = [];
  const speech = { getVoices: () => [{ name: 'English voice', lang: 'en-GB' }], speak: utterance => spoken.push(utterance), cancel() {} };
  const director = new P27CommentaryDirector(
    { settings: { enabled: true, commentary: 0.8, commentaryLanguage: 'fr' } },
    { speech, utteranceFactory: text => ({ text }), now: () => 170000 }
  );
  assert.equal(director.commentate('goal', { score: { blue: 1, red: 0 } }), false);
  assert.equal(spoken.length, 0);
});


test('P27 gameplay tones are delegated to the audio manager instead of bypassing master settings', () => {
  const game = readFileSync(new URL('../src/game.js', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(game.includes("this.onAudioTone = typeof callbacks.onAudioTone === 'function'"));
  assert.ok(game.includes('if (this.onAudioTone) {'));
  assert.ok(main.includes('onAudioTone: (tone) => { p27Audio.playTone(tone); }'));
  assert.ok(main.includes('onAudioEvent: (eventKey, detail) => { p27Audio.playMatchEffect(eventKey); p27Commentary.commentate(eventKey, detail); }'));
  assert.ok(!game.includes('this.playTone(420, 0.09)'));
});


test('P27 ambience releases a failed playback handle so a later start can retry', async () => {
  let attempts = 0;
  const manager = new P27AudioManager({ ambience: 0.4 }, {
    audioFactory: source => ({
      source, volume: 1, loop: false, currentTime: 0,
      play() { attempts += 1; return Promise.reject(new Error('autoplay blocked')); },
      pause() {}
    }),
    contextFactory: () => null
  });
  assert.equal(manager.startAmbience('/assets/audio/stadium-ambience.ogg'), true);
  await Promise.resolve();
  assert.equal(manager.ambienceAudio, null);
  assert.equal(manager.startAmbience('/assets/audio/stadium-ambience.ogg'), true);
  assert.equal(attempts, 2);
});


test('gameplay event sounds are not duplicated by legacy direct tones', () => {
  const game = readFileSync(new URL('../src/game.js', import.meta.url), 'utf8');
  for (const legacyTone of [
    'this.playTone(230, 0.07)',
    'this.playTone(170, 0.11, 0.08)',
    'this.playTone(540, 0.16)',
    'this.playTone(300, 0.07)',
    'this.playTone(880, 0.28, 0.08)',
    "this.emitAudioEvent('bounce'); this.playTone(120, 0.04, 0.025)",
    "this.emitAudioEvent('post'); this.playTone(520, 0.14)"
  ]) assert.ok(!game.includes(legacyTone), `duplicate legacy sound remains: ${legacyTone}`);
});


test('P27 game emits halftime, fulltime and second-half kickoff events', () => {
  const game = readFileSync(new URL('../src/game.js', import.meta.url), 'utf8');
  for (const event of ['halftime', 'fulltime', 'kickoff']) assert.ok(game.includes(`emitAudioEvent('${event}')`));
});

test('P27 commentator announces halftime and fulltime in French and English', () => {
  const manager = new P27AudioManager({ commentaryLanguage: 'fr' });
  const director = new P27CommentaryDirector(manager, { speech: null, utteranceFactory: null });
  assert.match(director.buildLine('halftime', {}, 'fr'), /mi-temps/i);
  assert.match(director.buildLine('fulltime', {}, 'fr'), /terminé|final/i);
  assert.match(director.buildLine('halftime', {}, 'en'), /half-time/i);
  assert.match(director.buildLine('fulltime', {}, 'en'), /final whistle/i);
  director.stop();
});
