import test from "node:test";
import assert from "node:assert/strict";
import { D1PlayerProgressionRepository } from "../src/cloudflare/player-progression-repository.js";

const accountId = "123e4567-e89b-42d3-a456-426614174000";

class ProgressionD1 {
  constructor() { this.rows = new Map(); this.events = new Map(); this.economicOperations = new Map(); this.economicEntries = []; }
  prepare(sql) {
    const db = this;
    return {
      values: [], bind(...values) { this.values = values; return this; },
      async first() {
        if (sql.startsWith("SELECT player_id")) return { player_id: "FRP-000001" };
        if (sql.startsWith("SELECT payload_hash FROM p27_economic_operations")) {
          const row = db.economicOperations.get(this.values[0]);
          return row && row.account_id === this.values[1] ? { payload_hash: row.payload_hash } : null;
        }
        if (sql.startsWith("SELECT experience_awarded")) return db.events.get(this.values[0] + ":" + this.values[1]) || null;
        if (sql.startsWith("SELECT 1 AS applied")) return db.events.has(this.values[0] + ":" + this.values[1]) ? { applied: 1 } : null;
        if (sql.startsWith("SELECT level")) return db.rows.get(this.values[0]) || null;
        if (sql.startsWith("SELECT match_id")) return { results: [...db.events.values()].filter(x => x.account_id === this.values[0]).sort((a,b) => a.applied_at.localeCompare(b.applied_at)).map(x => ({ match_id: x.match_id })) };
        throw new Error("UNEXPECTED_FIRST_QUERY");
      },
      async all() {
        if (sql.startsWith("SELECT match_id")) return { results: [...db.events.values()].filter(x => x.account_id === this.values[0]).sort((a,b) => a.applied_at.localeCompare(b.applied_at)).map(x => ({ match_id: x.match_id })) };
        throw new Error("UNEXPECTED_ALL_QUERY");
      },
      async run() {
        if (sql.startsWith("INSERT INTO p27_player_progression")) {
          if (!db.rows.has(this.values[0])) db.rows.set(this.values[0], { level:1, experience:0, coins:250, training_points:0, attributes_json:this.values[1], revision:1 });
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("UPDATE p27_player_progression")) {
          const [level, experience, coins, training, attrs, updatedAt, id, revision, guardId, matchId] = this.values;
          const row = db.rows.get(id);
          if (!row || row.revision !== revision || (guardId && db.events.has(guardId + ":" + matchId))) return { meta: { changes: 0 } };
          db.rows.set(id, { level, experience, coins, training_points:training, attributes_json:attrs, revision:revision+1, updated_at:updatedAt });
          return { meta: { changes: 1 } };
        }
        throw new Error("UNEXPECTED_RUN_QUERY");
      },
    };
  }
  async batch(statements) {
    const first = await statements[0].run();
    if (first.meta.changes === 1 && statements.length === 4) {
      const [account_id, match_id, experience_awarded, coins_awarded, applied_at] = statements[1].values;
      this.events.set(account_id + ":" + match_id, { account_id, match_id, experience_awarded, coins_awarded, applied_at });
      const [operation_id, operationAccountId, owner_id, payload_hash, created_at] = statements[2].values;
      this.economicOperations.set(operation_id, { operation_id, account_id: operationAccountId, owner_type: "player", owner_id, operation_type: "match-reward", payload_hash, created_at });
      const [entryOperationId, entryOwnerId, amount, entryCreatedAt] = statements[3].values;
      this.economicEntries.push({ operation_id: entryOperationId, entry_index: 0, owner_type: "player", owner_id: entryOwnerId, direction: "credit", category: "match-reward", amount, currency: "coins", created_at: entryCreatedAt });
    } else if (first.meta.changes === 1 && statements.length === 3) {
      const [operation_id, operationAccountId, owner_id, payload_hash, created_at] = statements[1].values;
      this.economicOperations.set(operation_id, { operation_id, account_id: operationAccountId, owner_type: "player", owner_id, operation_type: "progression-spend", payload_hash, created_at });
      const [entryOperationId, entryOwnerId, amount, entryCreatedAt] = statements[2].values;
      this.economicEntries.push({ operation_id: entryOperationId, entry_index: 0, owner_type: "player", owner_id: entryOwnerId, direction: "debit", category: "other", amount, currency: "coins", created_at: entryCreatedAt });
    }
    return statements.map(() => ({ meta: { changes: first.meta.changes } }));
  }
}

const fixedNow = () => Date.parse("2026-11-25T12:00:00.000Z");

test("D1 progression starts with the same default attributes and revision zero", async () => {
  const repository = new D1PlayerProgressionRepository(new ProgressionD1(), { now: fixedNow });
  const result = await repository.get(accountId);
  assert.equal(result.revision, 0);
  assert.equal(result.progression.level, 1);
  assert.equal(result.progression.coins, 250);
  assert.equal(result.progression.attributes.pace, 55);
});

test("D1 progression applies a match reward once and records its idempotency key", async () => {
  const db = new ProgressionD1();
  const repository = new D1PlayerProgressionRepository(db, { now: fixedNow });
  const reward = await repository.grantMatchReward(accountId, { matchId: "match-001", result: "win", minutesPlayedMs: 60000, rating: 8 });
  assert.equal(reward.duplicate, false);
  assert.equal(reward.reward.experience, 56);
  assert.equal(reward.reward.coins, 42);
  assert.equal(reward.revision, 2);
  assert.equal(db.economicOperations.size, 1);
  assert.equal(db.economicOperations.get("match-FRP-000001-match-001").payload_hash.length, 64);
  assert.deepEqual(db.economicEntries[0], { operation_id: "match-FRP-000001-match-001", entry_index: 0, owner_type: "player", owner_id: "FRP-000001", direction: "credit", category: "match-reward", amount: 42, currency: "coins", created_at: "2026-11-25T12:00:00.000Z" });
  const duplicate = await repository.grantMatchReward(accountId, { matchId: "match-001", result: "win", minutesPlayedMs: 60000, rating: 8 });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.reward.experience, 0);
  assert.equal(duplicate.progression.coins, 292);
});

test("D1 progression training checks points, coins, and attribute cap", async () => {
  const repository = new D1PlayerProgressionRepository(new ProgressionD1(), { now: fixedNow });
  const result = await repository.spend(accountId, "pace", 1, "training");
  assert.equal(result.ok, false);
  assert.equal(result.reason, "INSUFFICIENT_RESOURCES");
  await assert.rejects(repository.spend(accountId, "unknown", 1), /INVALID_ATTRIBUTE/);
});

test("D1 progression records practice spending as an atomic economic debit", async () => {
  const db = new ProgressionD1();
  const repository = new D1PlayerProgressionRepository(db, { now: fixedNow });
  const result = await repository.spend(accountId, "pace", 2, "practice");
  assert.equal(result.ok, true);
  assert.equal(result.spentCoins, 160);
  assert.equal(result.progression.coins, 90);
  assert.equal(db.economicOperations.size, 1);
  assert.equal(db.economicEntries.length, 1);
  assert.deepEqual(db.economicEntries[0], {
    operation_id: "spend-FRP-000001-2", entry_index: 0, owner_type: "player",
    owner_id: "FRP-000001", direction: "debit", category: "other",
    amount: 160, currency: "coins", created_at: "2026-11-25T12:00:00.000Z"
  });
});

test("D1 progression rejects malformed account IDs and invalid match rewards", async () => {
  const repository = new D1PlayerProgressionRepository(new ProgressionD1(), { now: fixedNow });
  await assert.rejects(repository.get("bad"), /INVALID_ACCOUNT_ID/);
  await assert.rejects(repository.grantMatchReward(accountId, { matchId: "", result: "win" }), /INVALID_MATCH_REWARD/);
});

test("D1 progression concurrent commands use compare-and-swap and never overwrite newer values", async () => {
  const db = new ProgressionD1();
  const repository = new D1PlayerProgressionRepository(db, { now: fixedNow });
  const results = await Promise.all([
    repository.spend(accountId, "pace", 1, "practice"),
    repository.spend(accountId, "pace", 1, "practice"),
    repository.spend(accountId, "pace", 1, "practice"),
  ]);
  assert.equal(results.every(result => result.ok), true);
  const current = await repository.get(accountId);
  assert.equal(current.progression.attributes.pace, 58);
  assert.equal(current.progression.coins, 10);
  assert.equal(current.progression.experience, 75);
  assert.equal(current.revision, 4);
});

test("D1 progression grants the same match reward only once under concurrent retries", async () => {
  const db = new ProgressionD1();
  const repository = new D1PlayerProgressionRepository(db, { now: fixedNow });
  const attempts = await Promise.all([
    repository.grantMatchReward(accountId, { matchId: "match-concurrent", result: "win", minutesPlayedMs: 90_000, rating: 7 }),
    repository.grantMatchReward(accountId, { matchId: "match-concurrent", result: "win", minutesPlayedMs: 90_000, rating: 7 }),
  ]);
  assert.equal(attempts.filter(item => item.duplicate === false).length, 1);
  assert.equal(attempts.filter(item => item.duplicate === true).length, 1);
  const current = await repository.get(accountId);
  assert.equal(current.progression.coins, 290);
  assert.equal(current.progression.experience, 59);
  assert.equal(current.revision, 2);
  assert.equal(db.events.size, 1);
});

test("D1 progression rejects overlong match IDs instead of truncating idempotency keys", async () => {
  const repository = new D1PlayerProgressionRepository(new ProgressionD1(), { now: fixedNow });
  await assert.rejects(
    repository.grantMatchReward(accountId, { matchId: "x".repeat(65), result: "win" }),
    /INVALID_MATCH_REWARD/,
  );
});

test("D1 progression treats an omitted rating as neutral instead of the minimum score", async () => {
  const repository = new D1PlayerProgressionRepository(new ProgressionD1(), { now: fixedNow });
  const result = await repository.grantMatchReward(accountId, { matchId: "match-neutral-rating", result: "draw" });
  assert.equal(result.reward.experience, 35);
  assert.equal(result.reward.coins, 28);
});


test("D1 progression rejects reused match IDs when the reward payload differs", async () => {
  const repository = new D1PlayerProgressionRepository(new ProgressionD1(), { now: fixedNow });
  await repository.grantMatchReward(accountId, { matchId: "match-payload", result: "win", minutesPlayedMs: 60_000, rating: 8 });
  await assert.rejects(
    repository.grantMatchReward(accountId, { matchId: "match-payload", result: "loss", minutesPlayedMs: 60_000, rating: 8 }),
    /MATCH_REWARD_ID_CONFLICT/,
  );
});

test("D1 progression rejects malformed match IDs, durations, and ratings", async () => {
  const repository = new D1PlayerProgressionRepository(new ProgressionD1(), { now: fixedNow });
  for (const input of [
    { matchId: " match-1", result: "win", minutesPlayedMs: 0 },
    { matchId: "match-1", result: "win", minutesPlayedMs: -1 },
    { matchId: "match-1", result: "win", minutesPlayedMs: 600_001 },
    { matchId: "match-1", result: "win", minutesPlayedMs: 0, rating: "9" },
    { matchId: "match-1", result: "win", minutesPlayedMs: 0, rating: 11 },
  ]) await assert.rejects(repository.grantMatchReward(accountId, input), /INVALID_MATCH_REWARD/);
});

test("D1 progression rejects fractional, string, and over-limit spend amounts", async () => {
  const repository = new D1PlayerProgressionRepository(new ProgressionD1(), { now: fixedNow });
  for (const amount of [0, -1, 1.5, "2", 6, NaN]) {
    await assert.rejects(repository.spend(accountId, "pace", amount, "practice"), /INVALID_PROGRESSION_AMOUNT/);
  }
});

test("D1 progression spend request IDs make retries idempotent and reject payload reuse", async () => {
  const db = new ProgressionD1();
  const repository = new D1PlayerProgressionRepository(db, { now: fixedNow });
  const first = await repository.spend(accountId, "pace", 1, "practice", "practice-req-0001");
  const retry = await repository.spend(accountId, "pace", 1, "practice", "practice-req-0001");
  assert.equal(first.ok, true);
  assert.equal(first.duplicate, undefined);
  assert.equal(retry.ok, true);
  assert.equal(retry.duplicate, true);
  assert.equal(retry.progression.coins, 170);
  assert.equal(db.economicOperations.size, 1);
  assert.equal(db.economicEntries.length, 1);
  await assert.rejects(
    repository.spend(accountId, "shooting", 1, "practice", "practice-req-0001"),
    /ECONOMIC_OPERATION_ID_CONFLICT/,
  );
});
