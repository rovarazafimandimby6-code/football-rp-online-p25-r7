-- Auditable, administrator-authorized funding of sponsor program pools.
-- This records an external allocation; it does not credit any player or club wallet.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS p27_sponsor_pool_funding (
  allocation_id TEXT PRIMARY KEY CHECK (length(allocation_id) BETWEEN 1 AND 48),
  pool_id TEXT NOT NULL REFERENCES p27_sponsor_program_pools(pool_id) ON DELETE RESTRICT,
  sponsor_id TEXT NOT NULL CHECK (length(sponsor_id) BETWEEN 1 AND 48),
  amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 1000000000),
  funded_by TEXT NOT NULL CHECK (length(funded_by) BETWEEN 1 AND 48),
  payload_hash TEXT NOT NULL CHECK (length(payload_hash)=64 AND payload_hash NOT GLOB '*[^0-9a-f]*'),
  funded_at INTEGER NOT NULL CHECK (funded_at >= 0),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS p27_sponsor_pool_funding_by_pool
  ON p27_sponsor_pool_funding(pool_id,funded_at DESC);

CREATE TRIGGER IF NOT EXISTS p27_sponsor_pool_funding_immutable_update
BEFORE UPDATE ON p27_sponsor_pool_funding
BEGIN SELECT RAISE(ABORT,'SPONSOR_POOL_FUNDING_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS p27_sponsor_pool_funding_immutable_delete
BEFORE DELETE ON p27_sponsor_pool_funding
BEGIN SELECT RAISE(ABORT,'SPONSOR_POOL_FUNDING_IMMUTABLE'); END;
