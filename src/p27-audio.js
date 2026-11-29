const DEFAULTS = Object.freeze({
  enabled: true,
  effects: 0.72,
  ambience: 0.48,
  commentary: 0.82,
  commentaryLanguage: 'fr'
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
  }

  configure(settings = {}) {
    this.settings = normalizeP27AudioSettings({ ...this.settings, ...settings });
    return this.settings;
  }

  playUiClick(now = Date.now()) {
    if (!this.settings.enabled || this.settings.effects <= 0 || now - this.lastUiClickAt < 45) return false;
    this.lastUiClickAt = now;
    try {
      this.context ||= this.contextFactory?.();
      if (!this.context) return false;
      if (this.context.state === 'suspended') void this.context.resume();
      const oscillator = this.context.createOscillator();
      const gain = this.context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(680, this.context.currentTime);
      gain.gain.setValueAtTime(Math.max(0.0001, this.settings.effects * 0.035), this.context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, this.context.currentTime + 0.035);
      oscillator.connect(gain);
      gain.connect(this.context.destination);
      oscillator.start();
      oscillator.stop(this.context.currentTime + 0.04);
      return true;
    } catch (_) {
      return false;
    }
  }

  playAsset(source, channel = 'effects') {
    if (!this.settings.enabled || !this.audioFactory || typeof source !== 'string' || !source.trim()) return false;
    const volume = channel === 'ambience' ? this.settings.ambience : channel === 'commentary' ? this.settings.commentary : this.settings.effects;
    if (volume <= 0 || (channel === 'commentary' && this.settings.commentaryLanguage === 'off')) return false;
    try {
      const audio = this.audioFactory(source);
      audio.volume = volume;
      audio.loop = channel === 'ambience';
      const result = audio.play();
      if (result?.catch) result.catch(() => {});
      return true;
    } catch (_) {
      return false;
    }
  }

  playCommentaryClip(clips = {}, eventKey) {
    const language = this.settings.commentaryLanguage;
    if (language === 'off') return false;
    const source = clips?.[language]?.[eventKey];
    return source ? this.playAsset(source, 'commentary') : false;
  }

  stop() {
    try { this.context?.close?.(); } catch (_) {}
    this.context = null;
  }
}

export const P27_AUDIO_DEFAULTS = DEFAULTS;
