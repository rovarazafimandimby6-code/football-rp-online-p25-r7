-- Durable idempotency receipts and immutable entries for future offline economic sync.
-- This migration defines storage only; no client or Worker route writes to it yet.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS p27_economic_operations (
  server_version INTEGER PRIMARY KEY AUTOINCREMENT,
  operation_id TEXT NOT NULL UNIQUE
    CHECK (length(operation_id) BETWEEN 16 AND 96),
  account_id TEXT NOT NULL
    REFERENCES p27_player_identities(account_id) ON DELETE RESTRICT,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('player','club')),
  owner_id TEXT NOT NULL CHECK (length(owner_id) BETWEEN 1 AND 96),
  operation_type TEXT NOT NULL CHECK (length(operation_type) BETWEEN 1 AND 48),
  payload_hash TEXT NOT NULL CHECK (
    length(payload_hash) = 64 AND payload_hash NOT GLOB '*[^0-9a-f]*'
  ),
  created_at TEXT NOT NULL,
  CHECK (server_version > 0)
);

CREATE INDEX IF NOT EXISTS p27_economic_operations_by_account
  ON p27_economic_operations(account_id, server_version);

CREATE INDEX IF NOT EXISTS p27_economic_operations_by_owner
  ON p27_economic_operations(owner_type, owner_id, server_version);

CREATE TABLE IF NOT EXISTS p27_economic_entries (
  operation_id TEXT NOT NULL
    REFERENCES p27_economic_operations(operation_id) ON DELETE RESTRICT,
  entry_index INTEGER NOT NULL CHECK (entry_index IN (0,1)),
  owner_type TEXT NOT NULL CHECK (owner_type IN ('player','club')),
  owner_id TEXT NOT NULL CHECK (length(owner_id) BETWEEN 1 AND 96),
  direction TEXT NOT NULL CHECK (direction IN ('debit','credit')),
  category TEXT NOT NULL CHECK (category IN (
    'salary','player-bonus','match-reward','competition-prize','ticketing',
    'transfer-fee','sponsorship','bank-deposit','bank-withdrawal',
    'shop-purchase','shop-resale','operating-cost','other'
  )),
  amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 1000000000),
  currency TEXT NOT NULL DEFAULT 'coins' CHECK (currency = 'coins'),
  created_at TEXT NOT NULL,
  PRIMARY KEY (operation_id, entry_index)
);

CREATE INDEX IF NOT EXISTS p27_economic_entries_by_owner
  ON p27_economic_entries(owner_type, owner_id, created_at DESC);

CREATE TRIGGER IF NOT EXISTS p27_economic_entry_immutable_update
BEFORE UPDATE ON p27_economic_entries
BEGIN
  SELECT RAISE(ABORT, 'ECONOMIC_ENTRY_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS p27_economic_entry_immutable_delete
BEFORE DELETE ON p27_economic_entries
BEGIN
  SELECT RAISE(ABORT, 'ECONOMIC_ENTRY_IMMUTABLE');
END;
