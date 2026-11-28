import { readJsonWithBackup, writeJsonWithBackup } from './persistent-json.js';

const STORAGE_KEY = 'football-rp-online.player-profile.v1';
const clamp = (n, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(n)) ? Number(n) : min));
const MATCH_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const validMatchId = value => typeof value === 'string' && MATCH_ID_RE.test(value);
const cleanText = (value, fallback, max = 24) => String(value ?? fallback).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max) || fallback;

export const DEFAULT_ATTRIBUTES = Object.freeze({ pace: 55, shooting: 50, passing: 50, defense: 45, stamina: 55, control: 50 });
export const KIT_PALETTES = Object.freeze({
  emerald: { primary: '#16834a', secondary: '#0b452b' },
  crimson: { primary: '#dc3a32', secondary: '#551b25' },
  gold: { primary: '#d7a928', secondary: '#514018' },
  violet: { primary: '#8054c7', secondary: '#35204f' },
  monochrome: { primary: '#e5e7eb', secondary: '#30343b' }
});

export function createDefaultProfile() {
  return {
    schemaVersion: 1,
    identity: { displayName: 'Nouveau joueur', number: 10, preferredFoot: 'right', role: 'MID' },
    appearance: { kit: 'emerald', skinTone: 'medium', hairStyle: 'short', hairColor: 'dark', bodyBuild: 'athletic', faceShape:'oval', eyeShape:'almond' },
    progression: { level: 1, experience: 0, coins: 250, trainingPoints: 0, attributes: { ...DEFAULT_ATTRIBUTES } },
    appliedMatchIds: [],
    careerWalletImported: false,
    coinTransactions: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

export function validateProfile(input) {
  const base = createDefaultProfile();
  const p = input && typeof input === 'object' ? input : {};
  const identity = p.identity || {};
  const appearance = p.appearance || {};
  const progression = p.progression || {};
  const attrs = progression.attributes || {};
  return {
    schemaVersion: 1,
    identity: {
      displayName: cleanText(identity.displayName, base.identity.displayName, 20),
      number: Math.round(clamp(identity.number, 1, 99)),
      preferredFoot: ['left', 'right', 'both'].includes(identity.preferredFoot) ? identity.preferredFoot : 'right',
      role: ['GK', 'DEF', 'MID', 'FWD'].includes(identity.role) ? identity.role : 'MID'
    },
    appearance: {
      kit: Object.hasOwn(KIT_PALETTES, appearance.kit) ? appearance.kit : 'emerald',
      skinTone: ['light', 'medium', 'dark'].includes(appearance.skinTone) ? appearance.skinTone : 'medium',
      hairStyle: ['short', 'curly', 'shaved', 'fade', 'afro'].includes(appearance.hairStyle) ? appearance.hairStyle : 'short',
      hairColor: ['dark', 'brown', 'blond'].includes(appearance.hairColor) ? appearance.hairColor : 'dark',
      bodyBuild: ['lean', 'athletic', 'strong'].includes(appearance.bodyBuild) ? appearance.bodyBuild : 'athletic',
      faceShape: ['oval','round','angular','long','square'].includes(appearance.faceShape) ? appearance.faceShape : 'oval',
      eyeShape: ['almond','round','hooded'].includes(appearance.eyeShape) ? appearance.eyeShape : 'almond'
    },
    progression: {
      level: Math.round(clamp(progression.level, 1, 99)),
      experience: Math.round(clamp(progression.level >= 99 ? 0 : progression.experience, 0, 1_000_000_000)),
      coins: Math.round(clamp(progression.coins, 0, 1_000_000_000)),
      trainingPoints: Math.round(clamp(progression.trainingPoints, 0, 100_000)),
      attributes: Object.fromEntries(Object.keys(DEFAULT_ATTRIBUTES).map(k => [k, Math.round(clamp(attrs[k] ?? DEFAULT_ATTRIBUTES[k], 1, 99))]))
    },
    appliedMatchIds: Array.isArray(p.appliedMatchIds) ? [...new Set(p.appliedMatchIds.filter(validMatchId))].slice(-2000) : [],
    careerWalletImported: p.careerWalletImported === true,
    coinTransactions: Array.isArray(p.coinTransactions) ? p.coinTransactions.filter(tx => tx && typeof tx.id === 'string' && tx.id.trim() && ['spend','credit'].includes(tx.direction) && Number.isSafeInteger(tx.amount) && tx.amount > 0).slice(-12000).map(tx => ({ id:tx.id.slice(0,100), direction:tx.direction, amount:tx.amount })) : [],
    createdAt: typeof p.createdAt === 'string' ? p.createdAt : base.createdAt,
    updatedAt: new Date().toISOString()
  };
}

const normalizeStoredProfile = value => value && typeof value === 'object' && !Array.isArray(value) && value.identity && value.progression ? validateProfile(value) : null;

export class PlayerProfileStore {
  constructor(storage, key = STORAGE_KEY) {
    if (storage === undefined) {
      try { storage = globalThis.localStorage; } catch (_) { storage = null; }
    }
    this.storage = storage;
    this.key = key;
    this.profile = createDefaultProfile();
    this.load();
  }
  load() {
    this.profile = readJsonWithBackup(this.storage, this.key, normalizeStoredProfile) || createDefaultProfile();
    return this.profile;
  }
  save(profile = this.profile) {
    const nextProfile = validateProfile(profile);
    if (!writeJsonWithBackup(this.storage, this.key, nextProfile, normalizeStoredProfile)) return false;
    this.profile = nextProfile;
    return true;
  }
  updateIdentity(changes = {}) {
    return this.save({ ...this.profile, identity: { ...this.profile.identity, ...changes } });
  }
  updateAppearance(changes = {}) {
    return this.save({ ...this.profile, appearance: { ...this.profile.appearance, ...changes } });
  }
  grantMatchRewards({ experience = 0, coins = 0, matchId = null } = {}) {
    if (matchId !== null && matchId !== undefined && !validMatchId(matchId)) return { ok: false, reason: 'invalid-match-id', progression: this.profile.progression };
    const id = matchId ?? '';
    if (id && this.profile.appliedMatchIds.includes(id)) return { ok: true, duplicate: true, progression: this.profile.progression };
    const p = structuredClone(this.profile);
    p.progression.experience += Math.round(clamp(experience, 0, 100_000));
    const coinReward = Math.round(clamp(coins, 0, 100_000));
    p.progression.coins = Math.min(1_000_000_000, p.progression.coins + coinReward);
    if (id && coinReward > 0) { p.coinTransactions.push({ id:'match-reward:' + id, direction:'credit', amount:coinReward }); p.coinTransactions = p.coinTransactions.slice(-12000); }
    while (p.progression.level < 99 && p.progression.experience >= p.progression.level * 100) {
      p.progression.experience -= p.progression.level * 100;
      p.progression.level++;
      p.progression.trainingPoints += 2;
      p.progression.coins = Math.min(1_000_000_000, p.progression.coins + 50);
    }
    if (p.progression.level >= 99) p.progression.experience = 0;
    if (id) { p.appliedMatchIds.push(id); p.appliedMatchIds = p.appliedMatchIds.slice(-2000); }
    if (!this.save(p)) return { ok:false, reason:'persistence-failed', progression:this.profile.progression };
    return { ok: true, duplicate: false, progression: this.profile.progression };
  }
  importCareerWallet({ amount = 0, coveredMatchRewardAmount = 0 } = {}) {
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > 1_000_000_000 ||
        !Number.isSafeInteger(coveredMatchRewardAmount) || coveredMatchRewardAmount < 0 || coveredMatchRewardAmount > amount) {
      return { ok:false, reason:'invalid-career-wallet-import', progression:this.profile.progression };
    }
    if (this.profile.careerWalletImported) return { ok:true, duplicate:true, imported:0, progression:this.profile.progression };
    const imported = amount - coveredMatchRewardAmount;
    const next = structuredClone(this.profile);
    if (next.progression.coins + imported > 1_000_000_000) return { ok:false, reason:'coin-balance-limit', progression:this.profile.progression };
    next.progression.coins += imported;
    next.careerWalletImported = true;
    if (imported > 0) next.coinTransactions.push({ id:'legacy-career-wallet-import', direction:'credit', amount:imported });
    next.coinTransactions = next.coinTransactions.slice(-12000);
    if (!this.save(next)) return { ok:false, reason:'persistence-failed', progression:this.profile.progression };
    return { ok:true, duplicate:false, imported, progression:this.profile.progression };
  }
  adjustCoins({ transactionId, amount, direction } = {}) {
    const id = typeof transactionId === 'string' ? transactionId.trim() : '';
    if (!id || id.length > 100 || !Number.isSafeInteger(amount) || amount <= 0 || !['spend','credit'].includes(direction))
      return { ok:false, reason:'invalid-coin-transaction', progression:this.profile.progression };
    const prior = this.profile.coinTransactions.find(tx => tx.id === id);
    if (prior) {
      if (prior.direction !== direction || prior.amount !== amount) return { ok:false, reason:'transaction-conflict', progression:this.profile.progression };
      return { ok:true, duplicate:true, progression:this.profile.progression };
    }
    const balance = this.profile.progression.coins + (direction === 'credit' ? amount : -amount);
    if (balance < 0) return { ok:false, reason:'insufficient-coins', progression:this.profile.progression };
    if (balance > 1_000_000_000) return { ok:false, reason:'coin-balance-limit', progression:this.profile.progression };
    const next = structuredClone(this.profile);
    next.progression.coins = balance;
    next.coinTransactions.push({ id, direction, amount });
    next.coinTransactions = next.coinTransactions.slice(-12000);
    if (!this.save(next)) return { ok:false, reason:'persistence-failed', progression:this.profile.progression };
    return { ok:true, duplicate:false, progression:this.profile.progression };
  }
  creditCoins({ transactionId, amount } = {}) {
    return this.adjustCoins({ transactionId, amount, direction:'credit' });
  }
  spendCoins({ transactionId, amount } = {}) {
    return this.adjustCoins({ transactionId, amount, direction:'spend' });
  }
  addExperience(amount) {
    const p = structuredClone(this.profile);
    if (p.progression.level >= 99) {
      p.progression.experience = 0;
      this.save(p);
      return this.profile.progression;
    }
    p.progression.experience += Math.round(clamp(amount, 0, 100_000));
    let needed = p.progression.level * 100;
    while (p.progression.level < 99 && p.progression.experience >= needed) {
      p.progression.experience -= needed;
      p.progression.level++;
      p.progression.trainingPoints += 2;
      p.progression.coins += 50;
      needed = p.progression.level * 100;
    }
    if (p.progression.level >= 99) p.progression.experience = 0;
    this.save(p);
    return this.profile.progression;
  }
  practice(attribute, amount = 1) {
    if (!Object.hasOwn(DEFAULT_ATTRIBUTES, attribute)) return { ok: false, reason: 'invalid-attribute' };
    const p = structuredClone(this.profile);
    const points = Math.round(clamp(amount, 1, 3));
    const current = p.progression.attributes[attribute];
    const cost = points * 80;
    if (current + points > 99) return { ok: false, reason: 'attribute-cap' };
    if (p.progression.coins < cost) return { ok: false, reason: 'insufficient-coins' };
    p.progression.coins -= cost;
    p.progression.attributes[attribute] += points;
    p.progression.experience += points * 25;
    while (p.progression.level < 99 && p.progression.experience >= p.progression.level * 100) {
      p.progression.experience -= p.progression.level * 100;
      p.progression.level++;
      p.progression.trainingPoints += 2;
      p.progression.coins += 50;
    }
    if (!this.save(p)) return { ok:false, reason:'persistence-failed' };
    return { ok: true, attribute, value: this.profile.progression.attributes[attribute], spentCoins: cost, progression: this.profile.progression };
  }
  train(attribute, amount = 1) {
    if (!Object.hasOwn(DEFAULT_ATTRIBUTES, attribute)) return { ok: false, reason: 'invalid-attribute' };
    const p = structuredClone(this.profile);
    const points = Math.round(clamp(amount, 1, 5));
    const current = p.progression.attributes[attribute];
    const cost = points * 40;
    if (current + points > 99) return { ok: false, reason: 'attribute-cap' };
    if (p.progression.trainingPoints < points || p.progression.coins < cost) return { ok: false, reason: 'insufficient-resources' };
    p.progression.trainingPoints -= points;
    p.progression.coins -= cost;
    p.progression.attributes[attribute] += points;
    if (!this.save(p)) return { ok:false, reason:'persistence-failed' };
    return { ok: true, attribute, value: this.profile.progression.attributes[attribute], spentCoins: cost };
  }
  reset() { this.profile = createDefaultProfile(); this.save(); return this.profile; }
}
