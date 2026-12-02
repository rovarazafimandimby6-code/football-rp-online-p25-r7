const DEFAULTS = Object.freeze({ effects: 0.72, commentary: 0.82, commentaryEnabled: true, effectsEnabled: true, language: 'fr-FR' });

function clamp(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : fallback;
}

export class AudioDirector {
  constructor(options = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.context = null;
    this.master = null;
    this.lastSpeechAt = 0;
    this.unlocked = false;
    this._unlock = () => { void this.unlock(); };
    if (typeof document !== 'undefined') {
      document.addEventListener('pointerdown', this._unlock, { passive: true });
      document.addEventListener('touchstart', this._unlock, { passive: true });
      document.addEventListener('keydown', this._unlock);
    }
    this.loadSettings();
  }

  loadSettings() {
    try {
      const saved = JSON.parse(globalThis.localStorage?.getItem('football-rp-online.audio.v1') || 'null');
      if (saved && typeof saved === 'object') {
        this.options.effects = clamp(saved.effects, DEFAULTS.effects);
        this.options.commentary = clamp(saved.commentary, DEFAULTS.commentary);
        this.options.effectsEnabled = saved.effectsEnabled !== false;
        this.options.commentaryEnabled = saved.commentaryEnabled !== false;
        this.options.language = saved.language === 'en-US' ? 'en-US' : 'fr-FR';
      }
    } catch (_) { /* Audio settings are optional. */ }
  }

  saveSettings() {
    try { globalThis.localStorage?.setItem('football-rp-online.audio.v1', JSON.stringify(this.options)); } catch (_) {}
  }

  setSettings(patch = {}) {
    if ('effects' in patch) this.options.effects = clamp(patch.effects, this.options.effects);
    if ('commentary' in patch) this.options.commentary = clamp(patch.commentary, this.options.commentary);
    if ('effectsEnabled' in patch) this.options.effectsEnabled = Boolean(patch.effectsEnabled);
    if ('commentaryEnabled' in patch) this.options.commentaryEnabled = Boolean(patch.commentaryEnabled);
    if (patch.language === 'fr-FR' || patch.language === 'en-US') this.options.language = patch.language;
    this.saveSettings();
    return this.getSettings();
  }

  getSettings() {
    return { effects: this.options.effects, commentary: this.options.commentary,
      effectsEnabled: this.options.effectsEnabled, commentaryEnabled: this.options.commentaryEnabled,
      language: this.options.language };
  }

  async unlock() {
    try {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (AC && !this.context) {
        this.context = new AC();
        this.master = this.context.createGain();
        this.master.gain.value = 1;
        this.master.connect(this.context.destination);
      }
      if (this.context?.state === 'suspended') await this.context.resume();
      this.unlocked = !this.context || this.context.state === 'running';
      return this.unlocked;
    } catch (_) { return false; }
  }

  tone(frequency, duration = 0.1, volume = 0.08, type = 'triangle', endFrequency = null) {
    if (!this.options.effectsEnabled || this.options.effects <= 0) return false;
    void this.unlock();
    if (!this.context || this.context.state !== 'running') {
      void this.unlock().then(ready => { if (ready) this.tone(frequency, duration, volume, type, endFrequency); });
      return Boolean(globalThis.AudioContext || globalThis.webkitAudioContext);
    }
    const now = this.context.currentTime;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(Math.max(35, frequency), now);
    if (endFrequency) oscillator.frequency.exponentialRampToValueAtTime(Math.max(35, endFrequency), now + duration);
    gain.gain.setValueAtTime(Math.max(0.0001, volume * this.options.effects), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + Math.max(0.035, duration));
    oscillator.connect(gain);
    gain.connect(this.master || this.context.destination);
    oscillator.start(now);
    oscillator.stop(now + Math.max(0.04, duration));
    return true;
  }

  noise(duration = 0.12, volume = 0.05, filterFrequency = 1500) {
    if (!this.options.effectsEnabled || this.options.effects <= 0) return false;
    void this.unlock();
    if (!this.context || this.context.state !== 'running') {
      void this.unlock().then(ready => { if (ready) this.noise(duration, volume, filterFrequency); });
      return Boolean(globalThis.AudioContext || globalThis.webkitAudioContext);
    }
    const length = Math.max(1, Math.floor(this.context.sampleRate * duration));
    const buffer = this.context.createBuffer(1, length, this.context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length);
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const gain = this.context.createGain();
    source.buffer = buffer;
    filter.type = 'lowpass';
    filter.frequency.value = filterFrequency;
    gain.gain.value = volume * this.options.effects;
    source.connect(filter); filter.connect(gain); gain.connect(this.master || this.context.destination);
    source.start();
    return true;
  }

  playFx(name) {
    if (!this.options.effectsEnabled) return false;
    switch (name) {
      case 'kick': return this.tone(115, 0.075, 0.14, 'sine', 62) && this.noise(0.045, 0.035, 900);
      case 'pass': return this.tone(185, 0.065, 0.07, 'triangle', 115);
      case 'tackle': return this.noise(0.16, 0.11, 700) && this.tone(92, 0.11, 0.08, 'sine', 48);
      case 'save': return this.tone(430, 0.11, 0.08, 'triangle', 210) && this.noise(0.09, 0.04, 1800);
      case 'woodwork': return this.tone(720, 0.22, 0.12, 'square', 250);
      case 'whistle': this.tone(1850, 0.48, 0.09, 'sine'); return this.tone(1750, 0.42, 0.075, 'sine');
      case 'goal':
        this.tone(520, 0.18, 0.09, 'sawtooth', 760);
        this.tone(780, 0.42, 0.085, 'triangle', 980);
        this.noise(0.34, 0.065, 1100);
        return true;
      case 'halftime': this.tone(780, 0.22, 0.07); return this.tone(620, 0.36, 0.07);
      case 'fulltime': this.playFx('whistle'); return this.tone(520, 0.4, 0.07, 'sine', 380);
      case 'bounce': return this.tone(120, 0.045, 0.035, 'sine', 70);
      default: return false;
    }
  }

  speak(text, language = this.options.language) {
    if (!this.options.commentaryEnabled || this.options.commentary <= 0 || !text ||
        typeof globalThis.speechSynthesis === 'undefined' || typeof globalThis.SpeechSynthesisUtterance === 'undefined') return false;
    const now = Date.now();
    if (now - this.lastSpeechAt < 1200) return false;
    this.lastSpeechAt = now;
    try {
      const Utterance = globalThis.SpeechSynthesisUtterance;
      const utterance = new Utterance(String(text).slice(0, 180));
      utterance.lang = language === 'en-US' ? 'en-US' : 'fr-FR';
      utterance.volume = this.options.commentary;
      utterance.rate = 1.04;
      utterance.pitch = 1;
      const voices = globalThis.speechSynthesis.getVoices?.() || [];
      const voice = voices.find(item => item.lang?.toLowerCase() === utterance.lang.toLowerCase())
        || voices.find(item => item.lang?.toLowerCase().startsWith(utterance.lang.slice(0, 2)));
      if (voice) utterance.voice = voice;
      globalThis.speechSynthesis.cancel();
      globalThis.speechSynthesis.speak(utterance);
      return true;
    } catch (_) { return false; }
  }

  announce(type, data = {}) {
    const language = data.language || this.options.language;
    const team = data.teamName || (data.team === 'red' ? (language === 'en-US' ? 'the red team' : 'les rouges') : (language === 'en-US' ? 'the blue team' : 'les bleus'));
    const minute = Number.isFinite(data.minute) ? data.minute : null;
    const prefix = minute === null ? '' : language === 'en-US' ? `${minute} minutes. ` : `${minute}e minute. `;
    const blueScore = Number(data.score?.blue) || 0;
    const redScore = Number(data.score?.red) || 0;
    const scoringScore = data.team === 'red' ? redScore : blueScore;
    const otherScore = data.team === 'red' ? blueScore : redScore;
    const goalFr = scoringScore === otherScore ? 'Égalisation ! Le match est relancé !'
      : scoringScore - otherScore >= 2 ? `BUT ! ${team}, l’écart se creuse !`
      : scoringScore === 1 ? `BUT ! ${team} ouvre le score !` : `BUT ! ${team} prend l’avantage !`;
    const goalEn = scoringScore === otherScore ? 'An equalizer! This match is alive again!'
      : scoringScore - otherScore >= 2 ? `Goal! ${team} extend their lead!`
      : scoringScore === 1 ? `Goal! ${team} open the scoring!` : `Goal! ${team} take the lead!`;
    const fr = {
      goal: [goalFr],
      halftime: ['C’est la mi-temps. Les deux équipes regagnent les vestiaires.'],
      fulltime: ['C’est terminé ! L’arbitre siffle la fin de la rencontre.'],
      corner: ['Corner à suivre. Le ballon est placé dans le quart de terrain.'],
      freekick: ['Coup franc. L’arbitre fait reculer le mur.'],
      penalty: ['Penalty ! Quelle occasion pour prendre l’avantage !'],
      throwin: ['Touche pour cette équipe.'],
      goalkick: ['Six mètres. Le gardien va relancer.']
    };
    const en = {
      goal: [goalEn],
      halftime: ['Half-time. The teams head back to the dressing rooms.'],
      fulltime: ['Full-time! The referee blows the final whistle.'],
      corner: ['Corner kick. A chance to put the defence under pressure.'],
      freekick: ['Free kick. The referee sets the wall.'],
      penalty: ['Penalty! A huge chance to take the lead!'],
      throwin: ['Throw-in for this side.'],
      goalkick: ['Goal kick. The goalkeeper prepares the restart.']
    };
    const lines = (language === 'en-US' ? en : fr)[type];
    if (!lines?.length) return false;
    const index = 0;
    return this.speak(prefix + lines[index], language);
  }

  dispose() {
    if (typeof document !== 'undefined') {
      document.removeEventListener('pointerdown', this._unlock);
      document.removeEventListener('touchstart', this._unlock);
      document.removeEventListener('keydown', this._unlock);
    }
    try { globalThis.speechSynthesis?.cancel?.(); } catch (_) {}
    if (this.context && this.context.state !== 'closed') void this.context.close();
  }
}
