-- Persistent CAPITAL ONEIR savings balances for player and club owners.
-- Savings movements are always paired with an existing current-account balance.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS p27_bank_savings_accounts (
  owner_type TEXT NOT NULL CHECK (owner_type IN ('player','club')),
  owner_id TEXT NOT NULL CHECK (length(owner_id) BETWEEN 1 AND 96),
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance BETWEEN 0 AND 1000000000000),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_type, owner_id)
);

CREATE INDEX IF NOT EXISTS p27_bank_savings_by_owner
  ON p27_bank_savings_accounts(owner_type, owner_id);
