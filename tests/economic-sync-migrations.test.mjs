import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const accountId = "123e4567-e89b-42d3-a456-426614174000";

function database() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  for (const file of [
    "migrations/d1/0001_identity.sql",
    "migrations/d1/0014_economic_sync_receipts.sql",
    "migrations/d1/0015_economic_receipt_integrity.sql",
  ]) {
    db.exec(readFileSync(new URL("../" + file, import.meta.url), "utf8"));
  }
  db.prepare(
    "INSERT INTO p27_player_identities (account_id,player_id,created_at) VALUES (?,?,?)"
  ).run(accountId, "FRP-123456", "2026-11-29T00:00:00.000Z");
  return db;
}

function operation(db, operationId) {
  db.prepare(
    "INSERT INTO p27_economic_operations " +
    "(operation_id,account_id,owner_type,owner_id,operation_type,payload_hash,created_at) " +
    "VALUES (?,?,?,?,?,?,?)"
  ).run(
    operationId, accountId, "player", "FRP-123456", "bank-deposit",
    "a".repeat(64), "2026-11-29T00:00:00.000Z"
  );
}

function entry(db, operationId, index, {
  ownerType = "player", ownerId = index === 0 ? "FRP-123456" : "club-alpha",
  direction = index === 0 ? "debit" : "credit", amount = 100,
} = {}) {
  db.prepare(
    "INSERT INTO p27_economic_entries " +
    "(operation_id,entry_index,owner_type,owner_id,direction,category,amount,currency,created_at) " +
    "VALUES (?,?,?,?,?,'bank-deposit',?,'coins',?)"
  ).run(operationId, index, ownerType, ownerId, direction, amount, "2026-11-29T00:00:00.000Z");
}

test("economic receipt accepts one entry and a balanced debit-credit pair", () => {
  const db = database();
  try {
    operation(db, "economic-operation-0001");
    entry(db, "economic-operation-0001", 0, { direction: "credit", ownerId: "FRP-123456" });
    operation(db, "economic-operation-0002");
    entry(db, "economic-operation-0002", 0);
    entry(db, "economic-operation-0002", 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM p27_economic_entries").get().n, 3);
  } finally { db.close(); }
});

test("economic receipt rejects a second entry without a first entry", () => {
  const db = database();
  try {
    operation(db, "economic-operation-0003");
    assert.throws(() => entry(db, "economic-operation-0003", 1), /ECONOMIC_ENTRY_PAIR_FIRST_MISSING/);
  } finally { db.close(); }
});

test("economic receipt rejects unequal amounts, same directions and same owners", () => {
  for (const invalid of [
    { amount: 99 },
    { direction: "debit" },
    { ownerType: "player", ownerId: "FRP-123456" },
  ]) {
    const db = database();
    try {
      const id = "economic-operation-invalid-" + Math.random().toString(36).slice(2, 10);
      operation(db, id);
      entry(db, id, 0);
      assert.throws(() => entry(db, id, 1, invalid), /ECONOMIC_ENTRY_PAIR_UNBALANCED/);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM p27_economic_entries WHERE operation_id=?").get(id).n, 1);
    } finally { db.close(); }
  }
});

test("economic receipts and entries are immutable after insertion", () => {
  const db = database();
  try {
    operation(db, "economic-operation-0004");
    entry(db, "economic-operation-0004", 0);
    assert.throws(
      () => db.prepare("UPDATE p27_economic_operations SET operation_type='other' WHERE operation_id=?").run("economic-operation-0004"),
      /ECONOMIC_OPERATION_IMMUTABLE/
    );
    assert.throws(
      () => db.prepare("DELETE FROM p27_economic_operations WHERE operation_id=?").run("economic-operation-0004"),
      /ECONOMIC_OPERATION_IMMUTABLE/
    );
    assert.throws(
      () => db.prepare("UPDATE p27_economic_entries SET amount=1 WHERE operation_id=?").run("economic-operation-0004"),
      /ECONOMIC_ENTRY_IMMUTABLE/
    );
    assert.throws(
      () => db.prepare("DELETE FROM p27_economic_entries WHERE operation_id=?").run("economic-operation-0004"),
      /ECONOMIC_ENTRY_IMMUTABLE/
    );
  } finally { db.close(); }
});

test("economic receipt rejects an unknown identity and duplicate operation id", () => {
  const db = database();
  try {
    operation(db, "economic-operation-0005");
    assert.throws(() => db.prepare(
      "INSERT INTO p27_economic_operations " +
      "(operation_id,account_id,owner_type,owner_id,operation_type,payload_hash,created_at) " +
      "VALUES (?,?,?,?,?,?,?)"
    ).run("economic-operation-0006", "123e4567-e89b-42d3-a456-426614174099",
      "player", "FRP-999999", "bank-deposit", "b".repeat(64), "2026-11-29T00:00:00.000Z"), /FOREIGN KEY constraint failed/);
    assert.throws(() => operation(db, "economic-operation-0005"), /UNIQUE constraint failed/);
  } finally { db.close(); }
});
