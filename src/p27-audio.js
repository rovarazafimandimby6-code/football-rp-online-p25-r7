const DEFAULTS = Object.freeze({
  enabled: true,
  effects: 0.72,
  ambience: 0.48,
  commentary: 0.82,
  commentaryLanguage: 'fr'
});

const MATCH_EFFECTS = Object.freeze({
  pass: [{ frequency: 145, duration: 0.055, gain: 0.055, type: 'triangle' }],
  shot: [{ frequency: 92, duration: 0.105, gain: 0.095, type: 'sawtooth' }, { frequency: 310, duration: 0.045, gain: 0.025, type: 'triangle', delay: 0.012 }],
  goal: [{ frequency: 520, duration: 0.16, gain: 0.06, type: 'triangle' }, { frequency: 780, duration: 0.22, gain: 0.055, type: 'triangle', delay: 0.12 }],
  save: [{ frequency: 250, duration: 0.075, gain: 0.06, type: 'square' }],
  tackle: [{ frequency: 105, duration: 0.07, gain: 0.075, type: 'sawtooth' }],
  foul: [{ frequency: 1150, duration: 0.22, gain: 0.045, type: 'sine' }, { frequency: 980, duration: 0.2, gain: 0.04, type: 'sine', delay: 0.24 }],
  bounce: [{ frequency: 125, duration: 0.035, gain: 0.025, type: 'triangle' }],
  post: [{ frequency: 690, duration: 0.13, gain: 0.055, type: 'square' }, { frequency: 920, duration: 0.08, gain: 0.025, type: 'sine', delay: 0.035 }],
  kickoff: [{ frequency: 1350, duration: 0.24, gain: 0.04, type: 'sine' }]
});

function clampVolume(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : fallback;
}

export function normalizeP27AudioSettings(value = {}) {
  return Object.freeze({
    enabled: value.enabled !== false,
    effects: clampVolume(value.effects, DEFAULTS.effects),
    ambience: clampVolume(value.ambience, DEFAULTS.ambience),
    commentary: clampVolume(value.commentary, DEFAULTS.commentary),
    commentaryLanguage: ['fr', 'en', 'off'].includes(value.commentaryLanguage) ? value.commentaryLanguage : 'fr'
  });
}

export class P27AudioManager {
  constructor(settings = {}, { audioFactory = null, contextFactory = null } = {}) {
    this.settings = normalizeP27AudioSettings(settings);
    this.audioFactory = audioFactory || (typeof Audio === 'function' ? source => new Audio(source) : null);
    this.contextFactory = contextFactory || (() => {
      const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
      return Context ? new Context() : null;
    });
    this.context = null;
    this.lastUiClickAt = 0;
    this.lastEffectAt = new Map();
    this.ambienceAudio = null;
  }

  configure(settings = {}) {
    this.settings = normalizeP27AudioSettings({ ...this.settings, ...settings });
    if (!this.settings.enabled) this.stopAmbience();
    return this.settings;
  }

  getContext() {
    try {
      this.context ||= this.contextFactory?.();
      if (this.context?.state === 'suspended') void this.context.resume();
      return this.context;
    } catch (_) {
      return null;
    }
  }

  playTone({ frequency, duration, gain, type = 'sine', delay = 0 }, channel = 'effects') {
    if (!this.settings.enabled || this.settings[channel] <= 0) return false;
    const context = this.getContext();
    if (!context) return false;
    try {
      const start = context.currentTime + delay;
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, start);
      envelope.gain.setValueAtTime(Math.max(0.0001, gain * this.settings[channel]), start);
      envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(envelope);
      envelope.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.01);
      return true;
    } catch (_) {
      return false;
    }
  }

  playUiClick(now = Date.now()) {
    if (!this.settings.enabled || this.settings.effects <= 0 || now - this.lastUiClickAt < 45) return false;
    this.lastUiClickAt = now;
    return this.playTone({ frequency: 680, duration: 0.035, gain: 0.035, type: 'sine' });
  }

  playMatchEffect(eventKey, now = Date.now()) {
    if (!this.settings.enabled || this.settings.effects <= 0) return false;
    const tones = MATCH_EFFECTS[eventKey];
    if (!tones) return false;
    const previous = this.lastEffectAt.get(eventKey) || 0;
    const cooldown = eventKey === 'bounce' ? 110 : eventKey === 'pass' ? 85 : 160;
    if (now - previous < cooldown) return false;
    this.lastEffectAt.set(eventKey, now);
    let played = false;
    for (const tone of tones) played = this.playTone(tone) || played;
    return played;
  }

  playAsset(source, channel = 'effects', { loop = channel === 'ambience' } = {}) {
    if (!this.settings.enabled || !this.audioFactory || typeof source !== 'string' || !source.trim()) return false;
    const volume = this.settings[channel] ?? this.settings.effects;
    if (volume <= 0 || (channel === 'commentary' && this.settings.commentaryLanguage === 'off')) return false;
    try {
      const audio = this.audioFactory(source);
      audio.volume = volume;
      audio.loop = loop;
      const result = audio.play();
      if (result?.catch) result.catch(() => {});
      if (channel === 'ambience') this.ambienceAudio = audio;
      return true;
    } catch (_) {
      return false;
    }
  }

  startAmbience(source) {
    if (!this.settings.enabled || this.settings.ambience <= 0) return false;
    if (this.ambienceAudio) return true;
    return this.playAsset(source, 'ambience', { loop: true });
  }

  stopAmbience() {
    try { this.ambienceAudio?.pause?.(); this.ambienceAudio.currentTime = 0; } catch (_) {}
    this.ambienceAudio = null;
  }

  playCommentaryClip(clips = {}, eventKey) {
    const language = this.settings.commentaryLanguage;
    if (language === 'off') return false;
    const source = clips?.[language]?.[eventKey];
    return source ? this.playAsset(source, 'commentary', { loop: false }) : false;
  }

  stop() {
    this.stopAmbience();
    try { this.context?.close?.(); } catch (_) {}
    this.context = null;
    this.lastEffectAt.clear();
  }
}

export const P27_AUDIO_DEFAULTS = DEFAULTS;
