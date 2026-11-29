const CATEGORIES = new Set([
  'salary', 'player-bonus', 'match-reward', 'competition-prize', 'ticketing',
  'transfer-fee', 'sponsorship', 'bank-deposit', 'bank-withdrawal',
  'shop-purchase', 'shop-resale', 'operating-cost', 'other'
]);
const OWNERS = new Set(['player', 'club']);
const DIRECTIONS = new Set(['debit', 'credit']);
const MAX_TRANSACTION_BYTES = 16 * 1024;
const clone = value => structuredClone(value);
const validId = (value, max = 96) => typeof value === 'string'
  && value.length > 0 && value.length <= max && value.trim() === value
  && !/[<>\u0000-\u001f\u007f]/.test(value);
const validVersion = value => Number.isSafeInteger(value) && value >= 0;

function invalidState() {
  return new Error('ECONOMIC_OUTBOX_STATE_CORRUPT');
}

function validateOperation(row) {
  if (!row || !validId(row.operationId) || !validId(row.accountId)
    || !OWNERS.has(row.ownerType) || !validId(row.ownerId)
    || !validId(row.type, 48) || !Number.isSafeInteger(row.sequence) || row.sequence < 1
    || typeof row.createdAt !== 'string' || !Number.isFinite(Date.parse(row.createdAt))
    || !Array.isArray(row.entries) || row.entries.length < 1 || row.entries.length > 2
    || !row.metadata || typeof row.metadata !== 'object' || Array.isArray(row.metadata)
    || !Number.isSafeInteger(row.attempts) || row.attempts < 0) throw invalidState();

  for (const entry of row.entries) {
    if (!entry || !OWNERS.has(entry.ownerType) || !validId(entry.ownerId)
      || !DIRECTIONS.has(entry.direction) || !CATEGORIES.has(entry.category)
      || !Number.isSafeInteger(entry.amount) || entry.amount <= 0
      || entry.amount > 1_000_000_000 || entry.currency !== 'coins') throw invalidState();
  }
  if (row.entries.length === 2) {
    const [a, b] = row.entries;
    if (a.direction === b.direction || a.amount !== b.amount
      || (a.ownerType === b.ownerType && a.ownerId === b.ownerId)) throw invalidState();
  }
  return row;
}

function emptyState() {
  return { version: 1, nextSequence: 1, serverVersion: 0, operations: [] };
}

function validateState(value, maxEntries) {
  if (!value || value.version !== 1 || !Array.isArray(value.operations)
    || !Number.isSafeInteger(value.nextSequence) || value.nextSequence < 1
    || !validVersion(value.serverVersion) || value.operations.length > maxEntries) throw invalidState();

  const ids = new Set();
  const sequences = new Set();
  let maxSequence = 0;
  for (const row of value.operations) {
    validateOperation(row);
    if (ids.has(row.operationId) || sequences.has(row.sequence)) throw invalidState();
    ids.add(row.operationId);
    sequences.add(row.sequence);
    maxSequence = Math.max(maxSequence, row.sequence);
  }
  if (value.nextSequence <= maxSequence) throw invalidState();
  return {
    version: 1,
    nextSequence: value.nextSequence,
    serverVersion: value.serverVersion,
    operations: [...value.operations].sort((a, b) => a.sequence - b.sequence)
  };
}

/** Durable queue of economic facts, never balance snapshots. Server application must be atomic and idempotent by operationId. */
export class EconomicSyncOutbox {
  constructor({
    storage = globalThis.localStorage,
    key = 'fpro.economic-sync-outbox.v1',
    now = () => new Date().toISOString(),
    operationIdFactory,
    maxEntries = 500
  } = {}) {
    this.storage = storage || null;
    this.key = key;
    this.now = now;
    this.operationIdFactory = operationIdFactory || (() => globalThis.crypto.randomUUID());
    this.maxEntries = Math.max(10, Math.min(2000, Number(maxEntries) || 500));
    this.flushPromise = null;
  }

  read() {
    if (!this.storage) return emptyState();
    const raw = this.storage.getItem(this.key);
    if (raw === null) return emptyState();
    let parsed;
    try { parsed = JSON.parse(raw); } catch { throw invalidState(); }
    return validateState(parsed, this.maxEntries);
  }

  write(state) {
    if (!this.storage) throw Error('ECONOMIC_OUTBOX_STORAGE_UNAVAILABLE');
    this.storage.setItem(this.key, JSON.stringify(state));
    return state;
  }

  enqueue({ accountId, ownerType, ownerId, type, entries, metadata = {} } = {}) {
    if (!validId(accountId) || !OWNERS.has(ownerType) || !validId(ownerId)
      || !validId(type, 48) || !Array.isArray(entries) || entries.length < 1
      || entries.length > 2 || !metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
      throw Error('ECONOMIC_OUTBOX_OPERATION_INVALID');
    }
    const state = this.read();
    if (state.operations.length >= this.maxEntries) throw Error('ECONOMIC_OUTBOX_FULL');
    const operationId = this.operationIdFactory();
    if (!validId(operationId) || state.operations.some(row => row.operationId === operationId)) {
      throw Error('ECONOMIC_OUTBOX_OPERATION_ID_INVALID');
    }
    const operation = {
      operationId, accountId, ownerType, ownerId, type,
      sequence: state.nextSequence, entries: clone(entries),
      metadata: clone(metadata), createdAt: this.now(), attempts: 0
    };
    try { validateOperation(operation); } catch { throw Error('ECONOMIC_OUTBOX_OPERATION_INVALID'); }
    if (new TextEncoder().encode(JSON.stringify(operation)).length > MAX_TRANSACTION_BYTES) {
      throw Error('ECONOMIC_OUTBOX_OPERATION_TOO_LARGE');
    }
    state.operations.push(operation);
    state.nextSequence += 1;
    this.write(state);
    return clone(operation);
  }

  pending(limit = 50) {
    return clone(this.read().operations.slice(0, Math.max(1, Math.min(200, Number(limit) || 50))));
  }

  markAttempt(operationId) {
    const state = this.read();
    const row = state.operations.find(item => item.operationId === operationId);
    if (!row) return false;
    row.attempts = Math.min(1_000_000, row.attempts + 1);
    this.write(state);
    return true;
  }

  acknowledge({ operationId, serverVersion } = {}) {
    if (!validId(operationId) || !validVersion(serverVersion)) return false;
    const state = this.read();
    if (state.operations[0]?.operationId !== operationId || serverVersion <= state.serverVersion) return false;
    state.operations.shift();
    state.serverVersion = serverVersion;
    this.write(state);
    return true;
  }

  reconcileRemote({ serverVersion } = {}) {
    if (!validVersion(serverVersion)) {
      return { action: 'reject-invalid-version', serverVersion: this.read().serverVersion };
    }
    const state = this.read();
    if (state.operations.length) {
      return { action: 'keep-local-pending', pending: state.operations.length, serverVersion: state.serverVersion };
    }
    if (serverVersion < state.serverVersion) {
      return { action: 'reject-stale-remote', serverVersion: state.serverVersion };
    }
    return { action: 'remote-may-be-applied', serverVersion };
  }

  flush(options = {}) {
    if (this.flushPromise) return this.flushPromise;
    this.flushPromise = this.flushOnce(options);
    return this.flushPromise.finally(() => { this.flushPromise = null; });
  }

  async flushOnce({ accountId, send, limit = 50 } = {}) {
    if (!validId(accountId) || typeof send !== 'function') {
      return { ok: false, uploaded: 0, remaining: this.read().operations.length, reason: 'ECONOMIC_OUTBOX_FLUSH_CONFIG_INVALID' };
    }
    let uploaded = 0;
    for (const operation of this.pending(limit)) {
      if (operation.accountId !== accountId) {
        return { ok: false, uploaded, remaining: this.read().operations.length, blocked: true, reason: 'ECONOMIC_OUTBOX_ACCOUNT_MISMATCH' };
      }
      this.markAttempt(operation.operationId);
      let response;
      try {
        response = await send(clone(operation), { serverVersion: this.read().serverVersion });
      } catch (error) {
        return { ok: false, uploaded, remaining: this.read().operations.length, retryable: true, reason: String(error?.message || 'ECONOMIC_OUTBOX_SEND_FAILED') };
      }
      if (!response || response.ok !== true || response.operationId !== operation.operationId
        || !validVersion(response.serverVersion)) {
        return { ok: false, uploaded, remaining: this.read().operations.length, retryable: true, reason: response?.reason || 'ECONOMIC_OUTBOX_ACK_INVALID' };
      }
      if (!this.acknowledge(response)) {
        return { ok: false, uploaded, remaining: this.read().operations.length, retryable: true, reason: 'ECONOMIC_OUTBOX_ACK_REJECTED' };
      }
      uploaded += 1;
    }
    return { ok: true, uploaded, remaining: this.read().operations.length };
  }

  status() {
    const state = this.read();
    return {
      state: state.operations.length ? 'pending' : 'synced',
      pending: state.operations.length,
      serverVersion: state.serverVersion,
      nextSequence: state.nextSequence
    };
  }
}
