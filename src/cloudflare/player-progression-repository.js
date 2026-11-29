const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ATTRIBUTES = Object.freeze({ pace: 55, shooting: 50, passing: 50, defense: 45, stamina: 55, control: 50 });
const clampInt = (value, min, max, fallback = min) => Number.isFinite(Number(value))
  ? Math.max(min, Math.min(max, Math.round(Number(value)))) : fallback;
const emptyProgression = () => ({ level: 1, experience: 0, coins: 250, trainingPoints: 0, attributes: { ...ATTRIBUTES }, processedMatchIds: [] });

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function normalize(row, processedMatchIds = []) {
  let attrs = {};
  try { attrs = JSON.parse(row?.attributes_json || "{}"); } catch { throw new Error("PROGRESSION_STORE_CORRUPT"); }
  const level = clampInt(row?.level, 1, 99, 1);
  return {
    level,
    experience: level >= 99 ? 0 : clampInt(row?.experience, 0, 1_000_000_000),
    coins: clampInt(row?.coins, 0, 1_000_000_000, 250),
    trainingPoints: clampInt(row?.training_points, 0, 100_000),
    attributes: Object.fromEntries(Object.keys(ATTRIBUTES).map(key => [key, clampInt(attrs[key], 1, 99, ATTRIBUTES[key])])),
    processedMatchIds,
  };
}

function addExperience(state, amount) {
  state.experience = Math.min(1_000_000_000, state.experience + amount);
  while (state.level < 99 && state.experience >= state.level * 100) {
    state.experience -= state.level * 100;
    state.level++;
    state.trainingPoints += 2;
    state.coins = Math.min(1_000_000_000, state.coins + 50);
  }
  if (state.level >= 99) state.experience = 0;
}

function accountIdOrThrow(value) {
  if (typeof value !== "string" || !UUID_RE.test(value)) throw new Error("INVALID_ACCOUNT_ID");
  return value;
}

/** D1 progression repository. Match rewards are idempotent and must be called only by trusted match authority. */
export class D1PlayerProgressionRepository {
  constructor(db, { now = () => Date.now() } = {}) {
    if (!db || typeof db.prepare !== "function" || typeof db.batch !== "function") throw new Error("D1_DATABASE_BINDING_REQUIRED");
    this.db = db;
    this.now = now;
  }

  async ensure(accountId) {
    accountIdOrThrow(accountId);
    await this.db.prepare(
      "INSERT INTO p27_player_progression (account_id, attributes_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO NOTHING"
    ).bind(accountId, JSON.stringify(ATTRIBUTES), new Date(this.now()).toISOString()).run();
  }

  async getMatchEvent(accountId, matchId) {
    return this.db.prepare(
      "SELECT experience_awarded, coins_awarded FROM p27_progression_match_events WHERE account_id = ? AND match_id = ?"
    ).bind(accountId, matchId).first();
  }

  async hasMatchEvent(accountId, matchId) {
    return Boolean(await this.getMatchEvent(accountId, matchId));
  }

  matchRewardDuplicate(event, experience, coins) {
    if (!event) return false;
    if (Number(event.experience_awarded) !== experience || Number(event.coins_awarded) !== coins) {
      throw new Error("MATCH_REWARD_ID_CONFLICT");
    }
    return true;
  }

  async get(accountId) {
    accountIdOrThrow(accountId);
    const row = await this.db.prepare(
      "SELECT level, experience, coins, training_points, attributes_json, revision FROM p27_player_progression WHERE account_id = ?"
    ).bind(accountId).first();
    if (!row) return { progression: emptyProgression(), revision: 0 };
    const events = await this.db.prepare(
      "SELECT match_id FROM p27_progression_match_events WHERE account_id = ? ORDER BY applied_at DESC LIMIT 2000"
    ).bind(accountId).all();
    const ids = (events?.results || []).map(item => item.match_id).reverse();
    return { progression: normalize(row, ids), revision: Number(row.revision) };
  }

  async grantMatchReward(accountId, { matchId, result, minutesPlayedMs = 0, rating = null } = {}) {
    accountIdOrThrow(accountId);
    const id = typeof matchId === "string" ? matchId : "";
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(id) || !["win", "draw", "loss"].includes(result)) {
      throw new Error("INVALID_MATCH_REWARD");
    }
    if (!Number.isSafeInteger(minutesPlayedMs) || minutesPlayedMs < 0 || minutesPlayedMs > 600_000) {
      throw new Error("INVALID_MATCH_REWARD");
    }
    const numericRating = rating === null || rating === undefined ? 5 : rating;
    if (typeof numericRating !== "number" || !Number.isFinite(numericRating) || numericRating < 1 || numericRating > 10) {
      throw new Error("INVALID_MATCH_REWARD");
    }
    const minutes = minutesPlayedMs / 60_000;
    const score = numericRating;
    const experience = Math.round(20 + minutes * 12 + score * 3);
    const coins = Math.round(8 + (result === "win" ? 18 : result === "draw" ? 10 : 4) + score * 2);
    await this.ensure(accountId);
    const identity = await this.db.prepare(
      "SELECT player_id FROM p27_player_identities WHERE account_id = ?"
    ).bind(accountId).first();
    if (!identity?.player_id) throw new Error("PLAYER_IDENTITY_NOT_FOUND");
    const operationId = `match-${identity.player_id}-${id}`;
    const payloadHash = await sha256Hex(JSON.stringify({
      accountId, matchId: id, experience, coins, direction: "credit",
      ownerType: "player", ownerId: identity.player_id, category: "match-reward"
    }));

    for (let attempt = 0; attempt < 4; attempt++) {
      const current = await this.get(accountId);
      const priorEvent = await this.getMatchEvent(accountId, id);
      if (current.progression.processedMatchIds.includes(id) || priorEvent) {
        if (priorEvent) this.matchRewardDuplicate(priorEvent, experience, coins);
        return { duplicate: true, progression: current.progression, reward: { experience: 0, coins: 0 }, revision: current.revision };
      }
      const next = structuredClone(current.progression);
      addExperience(next, experience);
      next.coins = Math.min(1_000_000_000, next.coins + coins);
      const now = new Date(this.now()).toISOString();
      const results = await this.db.batch([
        this.db.prepare(
          "UPDATE p27_player_progression SET level = ?, experience = ?, coins = ?, training_points = ?, attributes_json = ?, revision = revision + 1, updated_at = ? " +
          "WHERE account_id = ? AND revision = ? AND NOT EXISTS (SELECT 1 FROM p27_progression_match_events WHERE account_id = ? AND match_id = ?)"
        ).bind(next.level, next.experience, next.coins, next.trainingPoints, JSON.stringify(next.attributes), now, accountId, current.revision, accountId, id),
        this.db.prepare(
          "INSERT OR IGNORE INTO p27_progression_match_events (account_id, match_id, experience_awarded, coins_awarded, applied_at) " +
          "SELECT ?, ?, ?, ?, ? WHERE changes() = 1"
        ).bind(accountId, id, experience, coins, now),
        this.db.prepare(
          "INSERT INTO p27_economic_operations (operation_id,account_id,owner_type,owner_id,operation_type,payload_hash,created_at) " +
          "SELECT ?,?,'player',?,'match-reward',?,? WHERE changes() = 1"
        ).bind(operationId, accountId, identity.player_id, payloadHash, now),
        this.db.prepare(
          "INSERT INTO p27_economic_entries (operation_id,entry_index,owner_type,owner_id,direction,category,amount,currency,created_at) " +
          "SELECT ?,0,'player',?,'credit','match-reward',?,'coins',? WHERE EXISTS " +
          "(SELECT 1 FROM p27_economic_operations WHERE operation_id = ?)"
        ).bind(operationId, identity.player_id, coins, now, operationId),
      ]);
      if (Number(results?.[0]?.meta?.changes) === 1) {
        next.processedMatchIds = [...current.progression.processedMatchIds, id].slice(-2000);
        return { duplicate: false, progression: next, reward: { experience, coins }, revision: current.revision + 1 };
      }
    }
    const latest = await this.get(accountId);
    const priorEvent = await this.getMatchEvent(accountId, id);
    if (latest.progression.processedMatchIds.includes(id) || priorEvent) {
      if (priorEvent) this.matchRewardDuplicate(priorEvent, experience, coins);
      return { duplicate: true, progression: latest.progression, reward: { experience: 0, coins: 0 }, revision: latest.revision };
    }
    throw new Error("PROGRESSION_CONCURRENT_UPDATE");
  }

  async spend(accountId, attribute, amount = 1, mode = "training", requestId = null) {
    accountIdOrThrow(accountId);
    if (!Object.hasOwn(ATTRIBUTES, attribute)) throw new Error("INVALID_ATTRIBUTE");
    if (!(["training", "practice"].includes(mode))) throw new Error("INVALID_PROGRESSION_MODE");
    if (requestId !== null && (typeof requestId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,95}$/.test(requestId))) {
      throw new Error("INVALID_PROGRESSION_REQUEST_ID");
    }
    const maximum = mode === "practice" ? 3 : 5;
    const points = amount === undefined ? 1 : amount;
    if (!Number.isSafeInteger(points) || points < 1 || points > maximum) {
      throw new Error("INVALID_PROGRESSION_AMOUNT");
    }
    await this.ensure(accountId);
    const cost = points * (mode === "practice" ? 80 : 40);
    const identity = await this.db.prepare(
      "SELECT player_id FROM p27_player_identities WHERE account_id = ?"
    ).bind(accountId).first();
    if (!identity?.player_id) throw new Error("PLAYER_IDENTITY_NOT_FOUND");
    const requestKey = requestId === null ? null : await sha256Hex(`${accountId}:${requestId}`);
    const operationIdFor = revision => requestKey
      ? `spend-${requestKey.slice(0, 48)}`
      : `spend-${identity.player_id}-${revision}`;
    for (let attempt = 0; attempt < 4; attempt++) {
      const current = await this.get(accountId);
      const p = current.progression;
      const operationId = operationIdFor(current.revision + 1);
      const payloadHash = await sha256Hex(JSON.stringify({
        accountId, playerId: identity.player_id, attribute, points, mode, cost,
        direction: "debit", category: "other"
      }));
      if (requestKey) {
        const prior = await this.db.prepare(
          "SELECT payload_hash FROM p27_economic_operations WHERE operation_id = ? AND account_id = ?"
        ).bind(operationId, accountId).first();
        if (prior) {
          if (prior.payload_hash !== payloadHash) throw new Error("ECONOMIC_OPERATION_ID_CONFLICT");
          return { ok: true, duplicate: true, attribute, value: p.attributes[attribute], spentCoins: cost, progression: p, revision: current.revision };
        }
      }
      if (p.attributes[attribute] + points > 99) return { ok: false, reason: "ATTRIBUTE_CAP", ...current };
      if (p.coins < cost || (mode === "training" && p.trainingPoints < points)) {
        return { ok: false, reason: mode === "training" ? "INSUFFICIENT_RESOURCES" : "INSUFFICIENT_COINS", ...current };
      }
      const next = structuredClone(p);
      next.attributes[attribute] += points;
      next.coins -= cost;
      if (mode === "training") next.trainingPoints -= points;
      else addExperience(next, points * 25);
      const updatedAt = new Date(this.now()).toISOString();
      const results = await this.db.batch([
        this.db.prepare(
          "UPDATE p27_player_progression SET level = ?, experience = ?, coins = ?, training_points = ?, attributes_json = ?, revision = revision + 1, updated_at = ? WHERE account_id = ? AND revision = ?"
        ).bind(next.level, next.experience, next.coins, next.trainingPoints, JSON.stringify(next.attributes), updatedAt, accountId, current.revision),
        this.db.prepare(
          "INSERT INTO p27_economic_operations (operation_id,account_id,owner_type,owner_id,operation_type,payload_hash,created_at) " +
          "SELECT ?,?,'player',?,'progression-spend',?,? WHERE changes() = 1"
        ).bind(operationId, accountId, identity.player_id, payloadHash, updatedAt),
        this.db.prepare(
          "INSERT INTO p27_economic_entries (operation_id,entry_index,owner_type,owner_id,direction,category,amount,currency,created_at) " +
          "SELECT ?,0,'player',?,'debit','other',?,'coins',? WHERE changes() = 1 AND EXISTS " +
          "(SELECT 1 FROM p27_economic_operations WHERE operation_id = ?)"
        ).bind(operationId, identity.player_id, cost, updatedAt, operationId),
      ]);
      if (Number(results?.[0]?.meta?.changes) === 1) {
        return { ok: true, attribute, value: next.attributes[attribute], spentCoins: cost, progression: next, revision: current.revision + 1 };
      }
    }
    throw new Error("PROGRESSION_CONCURRENT_UPDATE");
  }
}
