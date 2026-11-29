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
    if (!this.settings.enabled || this.settings.ambience <= 0) this.stopAmbience();
    else if (this.ambienceAudio) this.ambienceAudio.volume = this.settings.ambience;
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
      if (channel === 'ambience') this.ambienceAudio = audio;
      if (result?.catch) result.catch(() => {
        // A rejected mobile playback must not leave a dead ambience handle behind.
        if (channel === 'ambience' && this.ambienceAudio === audio) this.ambienceAudio = null;
      });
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


const COMMENTARY_LINES = Object.freeze({
  fr: {
    kickoff: ['Le match reprend, les deux équipes se replacent.'],
    halftime: ['C’est la mi-temps. Les équipes vont pouvoir souffler et ajuster leur jeu.'],
    fulltime: ['C’est terminé ! Le coup de sifflet final confirme le résultat de cette rencontre.'],
    pass: ['Le ballon circule, l’équipe cherche une ouverture.', 'Une nouvelle combinaison se met en place.'],
    shot: ['La frappe part ! Le gardien doit rester vigilant.', 'Il tente sa chance, le ballon file vers le but.'],
    save: ['Quelle parade du gardien ! Il maintient son équipe dans le match.', 'Bien joué par le gardien, la tentative est repoussée.'],
    foul: ['Faute sifflée. Le jeu va pouvoir repartir sur coup de pied arrêté.', 'L’arbitre intervient, le contact était irrégulier.'],
    tackle: ['Intervention propre, le ballon est récupéré.', 'Excellent retour défensif, possession récupérée.'],
    goal: ['BUUUT ! Le ballon finit au fond des filets !', 'C’est dedans ! Une action conclue avec efficacité.'],
    post: ['Le poteau ! Il s’en est fallu de très peu.', 'La tentative heurte le montant, quelle occasion !']
  },
  en: {
    kickoff: ['We are back underway, both teams are getting into shape.'],
    halftime: ['That is half-time. Both teams can regroup and adjust their approach.'],
    fulltime: ['That is the final whistle! The result is now confirmed.'],
    pass: ['The ball is moving, the team is looking for an opening.', 'Another passing move is taking shape.'],
    shot: ['The shot is away! The goalkeeper has to stay alert.', 'He takes the chance, driving the ball towards goal.'],
    save: ['What a save! The goalkeeper keeps his team in the game.', 'Well handled by the keeper, the effort is turned away.'],
    foul: ['The whistle goes. Play will restart from a set piece.', 'The referee steps in, that challenge was a foul.'],
    tackle: ['A clean challenge, possession is won back.', 'Great defensive recovery, the ball is back.'],
    goal: ['GOAL! The ball finds the back of the net!', 'It is in! A clinical finish to the move.'],
    post: ['Off the post! That was incredibly close.', 'The effort hits the woodwork, what a chance!']
  }
});

const COMMENTARY_PRIORITY = Object.freeze({ goal: 100, fulltime: 92, halftime: 82, save: 75, post: 72, foul: 55, shot: 48, tackle: 35, kickoff: 30, pass: 10 });

export class P27CommentaryDirector {
  constructor(audioManager, { speech = globalThis.speechSynthesis, utteranceFactory = null, now = () => Date.now() } = {}) {
    this.audio = audioManager;
    this.speech = speech;
    this.utteranceFactory = utteranceFactory || (typeof SpeechSynthesisUtterance === 'function' ? text => new SpeechSynthesisUtterance(text) : null);
    this.now = now;
    this.lastSpokenAt = 0;
    this.lastEventAt = new Map();
    this.lastLineByEvent = new Map();
    this.lastPhraseByEvent = new Map();
    this.disposed = false;
  }

  buildLine(eventKey, detail = {}, language = 'fr') {
    const choices = COMMENTARY_LINES[language]?.[eventKey];
    if (!choices?.length) return '';
    const previousLine = this.lastPhraseByEvent.get(eventKey);
    const baseLine = choices.length > 1 && previousLine === choices[0] ? choices[1] : choices[0];
    const player = detail.playerName ? String(detail.playerName).slice(0, 22) : '';
    const team = detail.teamName || (detail.team === 'red'
      ? (language === 'fr' ? 'l’équipe adverse' : 'the opposition')
      : (language === 'fr' ? 'son équipe' : 'his team'));

    if (eventKey === 'goal') {
      const score = detail.score ? `${detail.score.blue}-${detail.score.red}` : '';
      const blue = Number(detail.score?.blue || 0);
      const red = Number(detail.score?.red || 0);
      const tied = blue === red;
      const margin = Math.abs(blue - red);
      const scoringScore = detail.team === 'blue' ? blue : detail.team === 'red' ? red : null;
      const opponentScore = detail.team === 'blue' ? red : detail.team === 'red' ? blue : null;
      const scoreContext = tied
        ? (language === 'fr' ? 'Égalisation !' : 'That is the equaliser!')
        : scoringScore === null
          ? (margin > 1
            ? (language === 'fr' ? 'L’écart est désormais de plusieurs buts !' : 'There is now a multi-goal gap!')
            : (language === 'fr' ? 'Le score évolue !' : 'The score changes!'))
          : scoringScore > opponentScore
            ? (scoringScore - 1 <= opponentScore
              ? (language === 'fr' ? 'Cette équipe prend l’avantage !' : 'They move in front!')
              : (language === 'fr' ? 'L’équipe creuse son avance !' : 'The team extends its lead!'))
            : (language === 'fr' ? 'Cette équipe réduit son retard !' : 'They pull one back!');
      const minute = Number.isFinite(detail.minute) && detail.minute > 0 ? Math.floor(detail.minute) : 0;
      const ordinal = minute % 100 >= 11 && minute % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[minute % 10] || 'th');
      const timePrefix = minute ? (language === 'fr' ? `À la ${minute}e minute, ` : `In the ${minute}${ordinal} minute, `) : '';
      const scorerSuffix = player ? (language === 'fr' ? ` But de ${player}.` : ` Scored by ${player}.`) : '';
      const teamSuffix = detail.teamName ? (language === 'fr' ? ` Pour ${detail.teamName}.` : ` For ${detail.teamName}.`) : '';
      const periodPrefix = Number(detail.period) === 2 ? (language === 'fr' ? 'En seconde période, ' : 'In the second half, ') : '';
      return `${periodPrefix}${timePrefix}${baseLine}${scorerSuffix}${teamSuffix} ${scoreContext} ${score ? (language === 'fr' ? 'Le score est de ' : 'The score is ') + score + '.' : ''}`;
    }
    if (eventKey === 'save') {
      const blue = Number(detail.score?.blue || 0);
      const red = Number(detail.score?.red || 0);
      const keeperLeads = detail.team === 'blue' ? blue - red : red - blue;
      const minute = Number(detail.minute || 0);
      const suffix = player ? (language === 'fr' ? ` ${player} !` : ` ${player}!`) : '';
      if (keeperLeads === 1 && minute >= 75) return language === 'fr'
        ? `Arrêt capital${player ? ` de ${player}` : ''} dans cette fin de match ! Le gardien préserve l’avantage.`
        : `A vital late save${player ? ` from ${player}` : ''}! The goalkeeper protects the one-goal lead.`;
      if (Number(detail.distanceToGoal) <= 14) return language === 'fr'
        ? `Quel arrêt réflexe${player ? ` de ${player}` : ''} à proximité du but !`
        : `A sharp close-range save${player ? ` from ${player}` : ''}!`;
      return `${baseLine}${suffix}`;
    }
    if (eventKey === 'foul' && player) return language === 'fr' ? `${baseLine} Faute de ${player}.` : `${baseLine} Foul by ${player}.`;
    if (eventKey === 'shot' && detail.counterAttack) return language === 'fr'
      ? `Quelle transition rapide ! ${player || 'Un joueur'} emmène le ballon vers le but.`
      : `A quick counter-attack! ${player || 'A player'} drives towards goal.`;
    if (eventKey === 'shot' && Number(detail.distanceToGoal) <= 14 && detail.onTarget) return language === 'fr'
      ? `Grosse occasion ! ${player || 'Le joueur'} trouve le cadre de près.`
      : `A huge chance! ${player || 'The player'} hits the target from close range.`;
    if (eventKey === 'shot' && Number(detail.buildupPasses) >= 3) return language === 'fr' ? `Belle combinaison collective, ${player || 'un joueur'} conclut l’action par une frappe !` : `A great team move, finished with a shot by ${player || 'a player'}!`;
    if (eventKey === 'shot' && player && Number(detail.power) >= 0.75) return language === 'fr' ? `${player} déclenche une frappe puissante !` : `${player} unleashes a powerful shot!`;
    if (eventKey === 'pass' && detail.lofted) return language === 'fr' ? 'Une longue balle aérienne pour renverser le jeu.' : 'A long ball over the top to switch play.';
    if (eventKey === 'pass' && detail.counterAttack && Number(detail.counterAttackSeconds) <= 8) return language === 'fr'
      ? `La récupération est rapide, ${team} part en contre !`
      : `${team} break quickly after winning the ball!`;
    if (eventKey === 'pass' && Number(detail.passStreak) >= 3) return language === 'fr' ? `Belle séquence collective de ${team}, le jeu se construit patiemment.` : `A patient passing move from ${team}, building the attack nicely.`;
    if (eventKey === 'pass') return language === 'fr' ? `Le jeu se construit pour ${team}.` : `The move is building for ${team}.`;
    if (eventKey === 'tackle' && player) return language === 'fr' ? `Récupération propre de ${player}.` : `Clean ball recovery by ${player}.`;
    return baseLine;
  }

  commentate(eventKey, detail = {}) {
    if (this.disposed || !this.audio?.settings?.enabled || this.audio.settings.commentary <= 0) return false;
    const language = this.audio.settings.commentaryLanguage;
    if (language !== 'fr' && language !== 'en') return false;
    const priority = COMMENTARY_PRIORITY[eventKey] ?? 0;
    if (!priority) return false;
    const now = this.now();
    const previousEvent = this.lastEventAt.get(eventKey) ?? -Infinity;
    const eventCooldown = eventKey === 'pass' ? 12000 : eventKey === 'tackle' ? 6500 : eventKey === 'shot' ? 5000 : 3500;
    if (now - previousEvent < eventCooldown) return false;
    const minGap = ['goal', 'halftime', 'fulltime'].includes(eventKey) ? 0 : priority >= 60 ? 2200 : 4200;
    if (now - this.lastSpokenAt < minGap) return false;
    if (eventKey === 'pass' && !detail.lofted && now - this.lastSpokenAt < 9000) return false;
    const phrase = this.buildLine(eventKey, detail, language);
    let line = phrase;
    if (!line) return false;
    if (Number.isFinite(detail.minute) && detail.minute > 0 && !['goal', 'kickoff'].includes(eventKey)) {
      line = language === 'fr' ? `${detail.minute}e minute. ${line}` : `${detail.minute} minutes. ${line}`;
    }
    if (this.lastLineByEvent.get(eventKey) === line && now - previousEvent < eventCooldown * 2) return false;
    if (!this.speech || !this.utteranceFactory || typeof this.speech.speak !== 'function') return false;
    try {
      const utterance = this.utteranceFactory(line);
      const locale = language === 'fr' ? 'fr-FR' : 'en-GB';
      utterance.lang = locale;
      const voices = typeof this.speech.getVoices === 'function' ? this.speech.getVoices() : [];
      const languagePrefix = language === 'fr' ? 'fr' : 'en';
      const matchingVoice = voices.find(voice => String(voice.lang || '').toLowerCase().startsWith(languagePrefix));
      // If the device reports its installed voices, never speak selected-language text with a known mismatched voice.
      if (voices.length > 0 && !matchingVoice) return false;
      if (matchingVoice) utterance.voice = matchingVoice;
      utterance.volume = Math.max(0, Math.min(1, this.audio.settings.commentary));
      utterance.rate = 1.02;
      utterance.pitch = 1;
      if (priority >= 70) this.speech.cancel?.();
      this.speech.speak(utterance);
      this.lastSpokenAt = now;
      this.lastEventAt.set(eventKey, now);
      this.lastLineByEvent.set(eventKey, line);
      this.lastPhraseByEvent.set(eventKey, phrase);
      return true;
    } catch (_) {
      return false;
    }
  }

  cancel() {
    try { this.speech?.cancel?.(); } catch (_) {}
  }

  stop() {
    this.disposed = true;
    this.cancel();
  }
}

export const P27_AUDIO_DEFAULTS = DEFAULTS;
