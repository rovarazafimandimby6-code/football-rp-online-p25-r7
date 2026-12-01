const KEY = 'fpro.offline-match-outbox.v1';
const PLAYER_ID = /^FRP-[0-9]{6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RESULTS = new Set(['win', 'draw', 'loss']);
const OPERATION_ID = /^[a-z0-9_-]{16,128}$/i;
const STATS = ['goals', 'assists', 'shots', 'passes', 'completedPasses', 'tackles', 'interceptions', 'saves'];
const count = value => Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 1_000_000) : 0;
const cleanText = (value, max) => typeof value === 'string'
  ? value.replace(/[<>\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';

function normalizeMatch(match) {
  if (!match || typeof match !== 'object' || Array.isArray(match)
    || typeof match.matchId !== 'string' || !match.matchId.trim() || match.matchId.length > 64
    || !RESULTS.has(match.result)) return null;
  return {
    matchId: match.matchId.trim(),
    result: match.result,
    finalizedAt: Number.isSafeInteger(match.finalizedAt) && match.finalizedAt >= 0 ? match.finalizedAt : Date.now(),
    teamName: cleanText(match.teamName, 48),
    opponent: cleanText(match.opponent, 48),
    role: ['GK', 'DEF', 'MID', 'FWD'].includes(match.role) ? match.role : 'MID',
    minutesPlayedMs: count(match.minutesPlayedMs),
    rating: Number.isFinite(match.rating) ? Math.round(Math.max(1, Math.min(10, match.rating)) * 10) / 10 : null,
    cleanSheet: match.cleanSheet === true,
    playerOfMatch: match.playerOfMatch === true,
    stats: Object.fromEntries(STATS.map(field => [field, count(match.stats?.[field])]))
  };
}

export class OfflineMatchOutbox {
  constructor({ storage = globalThis.localStorage, key = KEY, now = () => Date.now(), operationIdFactory, maxEntries = 500 } = {}) {
    this.storage = storage || null;
    this.key = key;
    this.now = now;
    this.operationIdFactory = operationIdFactory || (() => globalThis.crypto.randomUUID());
    this.maxEntries = Math.max(10, Math.min(2000, Number(maxEntries) || 500));
  }

  read() {
    if (!this.storage) return { version: 1, operations: [] };
    let parsed;
    try { parsed = JSON.parse(this.storage.getItem(this.key) || '{"version":1,"operations":[]}'); }
    catch { throw new Error('OFFLINE_MATCH_OUTBOX_CORRUPT'); }
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.operations) || parsed.operations.length > this.maxEntries) {
      throw new Error('OFFLINE_MATCH_OUTBOX_CORRUPT');
    }
    const ids = new Set(), matches = new Set();
    for (const row of parsed.operations) {
      if (!row || typeof row.operationId !== 'string' || !OPERATION_ID.test(row.operationId)
        || !PLAYER_ID.test(row.playerId || '') || !(row.accountId === null || UUID.test(row.accountId || ''))
        || !Number.isSafeInteger(row.createdAt) || !Number.isSafeInteger(row.attempts) || row.attempts < 0
        || !Number.isSafeInteger(row.nextAttemptAt) || row.nextAttemptAt < 0
        || !normalizeMatch(row.match) || ids.has(row.operationId)
        || matches.has(row.playerId + ':' + row.match.matchId)) throw new Error('OFFLINE_MATCH_OUTBOX_CORRUPT');
      ids.add(row.operationId); matches.add(row.playerId + ':' + row.match.matchId);
    }
    return { version: 1, operations: parsed.operations };
  }

  write(state) {
    if (!this.storage) throw new Error('OFFLINE_MATCH_OUTBOX_STORAGE_UNAVAILABLE');
    this.storage.setItem(this.key, JSON.stringify(state));
    return state;
  }

  enqueue({ playerId, accountId = null, match } = {}) {
    if (!PLAYER_ID.test(playerId || '') || !(accountId === null || UUID.test(accountId || ''))) {
      throw new Error('OFFLINE_MATCH_OUTBOX_IDENTITY_INVALID');
    }
    const normalized = normalizeMatch(match);
    if (!normalized) throw new Error('OFFLINE_MATCH_OUTBOX_MATCH_INVALID');
    const state = this.read();
    const existing = state.operations.find(row => row.playerId === playerId && row.match.matchId === normalized.matchId);
    if (existing) {
      if (existing.accountId !== accountId) throw new Error('OFFLINE_MATCH_OUTBOX_IDENTITY_CONFLICT');
      return { queued: false, duplicate: true, operation: structuredClone(existing) };
    }
    if (state.operations.length >= this.maxEntries) throw new Error('OFFLINE_MATCH_OUTBOX_FULL');
    const operationId = this.operationIdFactory();
    if (typeof operationId !== 'string' || !OPERATION_ID.test(operationId) || state.operations.some(row => row.operationId === operationId)) {
      throw new Error('OFFLINE_MATCH_OUTBOX_OPERATION_ID_INVALID');
    }
    const operation = { operationId, playerId, accountId, source: 'offline-unverified', createdAt: this.now(), attempts: 0, nextAttemptAt: 0, match: normalized };
    this.write({ version: 1, operations: [...state.operations, operation] });
    return { queued: true, duplicate: false, operation: structuredClone(operation) };
  }

  pending(limit = 50) {
    const safeLimit = Number.isSafeInteger(limit) ? Math.max(1, Math.min(200, limit)) : 50;
    return structuredClone(this.read().operations.slice(0, safeLimit));
  }

  pendingForIdentity({ playerId, accountId = null, at = this.now(), limit = 50 } = {}) {
    if (!PLAYER_ID.test(playerId || '') || !(accountId === null || UUID.test(accountId || ''))
      || !Number.isSafeInteger(at) || at < 0) throw new Error('OFFLINE_MATCH_OUTBOX_IDENTITY_INVALID');
    const safeLimit = Number.isSafeInteger(limit) ? Math.max(1, Math.min(200, limit)) : 50;
    return structuredClone(this.read().operations
      .filter(row => row.playerId === playerId && row.accountId === accountId && row.nextAttemptAt <= at)
      .slice(0, safeLimit));
  }

  markAttempt(operationId) {
    const state = this.read();
    const operations = state.operations.map(row => {
      if (row.operationId !== operationId) return row;
      const attempts = row.attempts + 1;
      return { ...row, attempts, nextAttemptAt: this.now() + Math.min(6 * 60 * 60_000, 15_000 * (2 ** Math.min(attempts, 10))) };
    });
    if (!operations.some((row, i) => row !== state.operations[i])) return false;
    this.write({ version: 1, operations });
    return true;
  }

  acknowledge(operationId) {
    const state = this.read();
    const operations = state.operations.filter(row => row.operationId !== operationId);
    if (operations.length === state.operations.length) return false;
    this.write({ version: 1, operations });
    return true;
  }

  status() {
    const operations = this.read().operations;
    return { state: operations.length ? 'pending' : 'empty', pending: operations.length };
  }
}
