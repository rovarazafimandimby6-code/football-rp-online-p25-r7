const DEFAULT_KEYS = Object.freeze({
  profile: 'football-rp-online.player-profile.v1',
  career: 'football-rp-online.career.v1',
  season: 'football-rp-online.player-season-stats.v1',
  localIdentity: 'fpro.local-player-profile.v1',
  clubSeason: 'football-rp-online.competition-season.v1',
  coc: 'p27.offline-coc-season.v1',
  finance: 'football-rp-online.p27-finance.v1',
  preferences: 'fpro-menu-preferences'
});
const FORMAT = 'football-rp-player-backup';
const VERSION = 1;

function canonicalPayload(files) {
  return JSON.stringify({ format: FORMAT, version: VERSION, files });
}
function bytesToHex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}
function validStoredValue(name, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (name === 'profile') return Boolean(value.identity && typeof value.identity === 'object' && value.progression && typeof value.progression === 'object');
  if (name === 'career') return Number.isFinite(Number(value.wallet)) && Array.isArray(value.history);
  if (name === 'season') return Boolean(value.totals && typeof value.totals === 'object' && Array.isArray(value.matches));
  if (name === 'localIdentity') return value.version === 1 && Boolean(value.profile && /^FRP-\d{6}$/.test(value.profile.id || '') && typeof value.profile.displayName === 'string');
  if (name === 'clubSeason') return Number.isSafeInteger(value.version) && value.version >= 1 && Array.isArray(value.clubs) && Array.isArray(value.fixtures);
  if (name === 'coc') return value.type === 'cup' && value.name === 'CUP OF CHAMPION (COC)' && Array.isArray(value.members) && value.members.length === 156 && Array.isArray(value.groups) && value.groups.length === 26 && Array.isArray(value.fixtures);
  if (name === 'finance') return value.version === 1 && Array.isArray(value.accounts);
  if (name === 'preferences') return typeof value === 'object' && !Array.isArray(value);
  return false;
}
function resolveKeys(keys = {}) {
  return Object.fromEntries(Object.keys(DEFAULT_KEYS).map(name => [name, keys[name] || DEFAULT_KEYS[name]]));
}

export class LocalPlayerBackup {
  constructor({ storage = globalThis.localStorage, cryptoImpl = globalThis.crypto, keys = {} } = {}) {
    this.storage = storage || null;
    this.crypto = cryptoImpl || null;
    this.keys = resolveKeys(keys);
  }

  async digest(files) {
    if (!this.crypto?.subtle || !this.crypto?.getRandomValues) throw new Error('LOCAL_BACKUP_CRYPTO_UNAVAILABLE');
    const hash = await this.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalPayload(files)));
    return bytesToHex(hash);
  }

  async export() {
    if (!this.storage?.getItem) throw new Error('LOCAL_BACKUP_STORAGE_UNAVAILABLE');
    const files = {};
    for (const [name, key] of Object.entries(this.keys)) {
      const raw = this.storage.getItem(key);
      if (raw === null) continue;
      let parsed;
      try { parsed = JSON.parse(raw); } catch { throw new Error(`LOCAL_BACKUP_SOURCE_CORRUPT:${name}`); }
      if (!validStoredValue(name, parsed)) throw new Error(`LOCAL_BACKUP_SOURCE_INVALID:${name}`);
      files[name] = raw;
    }
    if (!Object.keys(files).length) throw new Error('LOCAL_BACKUP_NO_PLAYER_DATA');
    const checksum = await this.digest(files);
    return { format: FORMAT, version: VERSION, createdAt: new Date().toISOString(), checksum, files };
  }

  async verify(backup) {
    if (!backup || backup.format !== FORMAT || backup.version !== VERSION
      || !backup.files || typeof backup.files !== 'object' || Array.isArray(backup.files)
      || !/^[a-f0-9]{64}$/i.test(backup.checksum || '')) return { ok: false, reason: 'BACKUP_FORMAT_INVALID' };
    const names = Object.keys(backup.files);
    if (!names.length || names.some(name => !Object.hasOwn(this.keys, name))) return { ok: false, reason: 'BACKUP_CONTENT_INVALID' };
    for (const name of names) {
      const raw = backup.files[name];
      if (typeof raw !== 'string') return { ok: false, reason: `BACKUP_FILE_INVALID:${name}` };
      let parsed;
      try { parsed = JSON.parse(raw); } catch { return { ok: false, reason: `BACKUP_FILE_INVALID:${name}` }; }
      if (!validStoredValue(name, parsed)) return { ok: false, reason: `BACKUP_FILE_INVALID:${name}` };
    }
    const checksum = await this.digest(backup.files);
    if (checksum !== backup.checksum.toLowerCase()) return { ok: false, reason: 'BACKUP_CHECKSUM_INVALID' };
    return { ok: true, files: names };
  }

  async restore(backup) {
    if (!this.storage?.getItem || !this.storage?.setItem || !this.storage?.removeItem) {
      throw new Error('LOCAL_BACKUP_STORAGE_UNAVAILABLE');
    }
    const verification = await this.verify(backup);
    if (!verification.ok) throw new Error(verification.reason);
    const previous = new Map();
    for (const name of verification.files) previous.set(name, this.storage.getItem(this.keys[name]));
    try {
      for (const name of verification.files) this.storage.setItem(this.keys[name], backup.files[name]);
    } catch (error) {
      for (const [name, raw] of previous) {
        try {
          if (raw === null) this.storage.removeItem(this.keys[name]);
          else this.storage.setItem(this.keys[name], raw);
        } catch {}
      }
      throw new Error('LOCAL_BACKUP_RESTORE_FAILED', { cause: error });
    }
    return { ok: true, restored: verification.files };
  }
}

export { DEFAULT_KEYS as LOCAL_PLAYER_BACKUP_KEYS };
