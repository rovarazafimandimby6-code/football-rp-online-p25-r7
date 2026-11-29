-- D1-authoritative sponsorship commitments and settlement checkpoints.
-- Pools start at zero: no sponsor funds are created by client requests.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS p27_sponsor_program_pools (
  pool_id TEXT PRIMARY KEY CHECK (pool_id IN ('clubs','players','competitionsAndEvents')),
  allocation INTEGER NOT NULL DEFAULT 0 CHECK (allocation BETWEEN 0 AND 1000000000000),
  available INTEGER NOT NULL DEFAULT 0 CHECK (available BETWEEN 0 AND 1000000000000),
  reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved BETWEEN 0 AND 1000000000000),
  spent INTEGER NOT NULL DEFAULT 0 CHECK (spent BETWEEN 0 AND 1000000000000),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_at TEXT NOT NULL,
  CHECK (available + reserved + spent = allocation)
);

INSERT OR IGNORE INTO p27_sponsor_program_pools
  (pool_id,allocation,available,reserved,spent,revision,updated_at)
VALUES
  ('clubs',0,0,0,0,0,'1970-01-01T00:00:00.000Z'),
  ('players',0,0,0,0,0,'1970-01-01T00:00:00.000Z'),
  ('competitionsAndEvents',0,0,0,0,0,'1970-01-01T00:00:00.000Z');

CREATE TABLE IF NOT EXISTS p27_sponsor_contracts (
  contract_id TEXT PRIMARY KEY CHECK (length(contract_id) BETWEEN 1 AND 48),
  sponsor_id TEXT NOT NULL CHECK (length(sponsor_id) BETWEEN 1 AND 48),
  sponsor_name TEXT NOT NULL CHECK (length(sponsor_name) BETWEEN 1 AND 80),
  sponsor_tier TEXT NOT NULL CHECK (length(sponsor_tier) BETWEEN 1 AND 24),
  division TEXT NOT NULL CHECK (division IN ('D1','D2','D3','D4','D5')),
  contract_type TEXT NOT NULL CHECK (contract_type IN ('club-main','club-secondary','player-personal','competition-event')),
  pool_id TEXT NOT NULL REFERENCES p27_sponsor_program_pools(pool_id),
  recipient_type TEXT NOT NULL CHECK (recipient_type IN ('player','club','event')),
  recipient_id TEXT NOT NULL CHECK (length(recipient_id) BETWEEN 1 AND 96),
  recipient_account_id TEXT REFERENCES p27_accounts(id) ON DELETE RESTRICT,
  fixed_amount INTEGER NOT NULL CHECK (fixed_amount BETWEEN 1 AND 1000000000),
  bonus_budget INTEGER NOT NULL CHECK (bonus_budget BETWEEN 0 AND 1000000000),
  bonus_remaining INTEGER NOT NULL CHECK (bonus_remaining BETWEEN 0 AND bonus_budget),
  signed_at INTEGER NOT NULL CHECK (signed_at >= 0),
  mid_season_at INTEGER NOT NULL CHECK (mid_season_at > signed_at),
  ends_at INTEGER NOT NULL CHECK (ends_at > mid_season_at),
  status TEXT NOT NULL CHECK (status IN ('active','completed','cancelled')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (recipient_type='player' AND contract_type='player-personal' AND recipient_account_id IS NOT NULL)
    OR (recipient_type='club' AND contract_type IN ('club-main','club-secondary') AND recipient_account_id IS NOT NULL)
    OR (recipient_type='event' AND contract_type='competition-event')
  )
);

CREATE INDEX IF NOT EXISTS p27_sponsor_contracts_recipient
  ON p27_sponsor_contracts(recipient_type,recipient_id,status);

CREATE TABLE IF NOT EXISTS p27_sponsor_installments (
  contract_id TEXT NOT NULL REFERENCES p27_sponsor_contracts(contract_id) ON DELETE RESTRICT,
  milestone TEXT NOT NULL CHECK (milestone IN ('activation','mid-season','end-season')),
  amount INTEGER NOT NULL CHECK (amount BETWEEN 0 AND 1000000000),
  due_at INTEGER NOT NULL CHECK (due_at >= 0),
  status TEXT NOT NULL CHECK (status IN ('pending','paid')),
  paid_at INTEGER,
  operation_id TEXT UNIQUE,
  PRIMARY KEY (contract_id,milestone),
  CHECK ((status='pending' AND paid_at IS NULL AND operation_id IS NULL)
      OR (status='paid' AND paid_at IS NOT NULL AND paid_at >= due_at AND operation_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS p27_sponsor_bonus_claims (
  contract_id TEXT NOT NULL REFERENCES p27_sponsor_contracts(contract_id) ON DELETE RESTRICT,
  bonus_id TEXT NOT NULL CHECK (length(bonus_id) BETWEEN 1 AND 24),
  event_id TEXT NOT NULL CHECK (length(event_id) BETWEEN 1 AND 96),
  amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 1000000000),
  evidence_hash TEXT NOT NULL CHECK (length(evidence_hash)=64 AND evidence_hash NOT GLOB '*[^0-9a-f]*'),
  validated_by TEXT NOT NULL CHECK (length(validated_by) BETWEEN 1 AND 64),
  validated_at INTEGER NOT NULL CHECK (validated_at >= 0),
  status TEXT NOT NULL CHECK (status IN ('validated','paid')),
  paid_at INTEGER,
  operation_id TEXT UNIQUE,
  PRIMARY KEY (contract_id,bonus_id),
  UNIQUE (event_id),
  CHECK ((status='validated' AND paid_at IS NULL AND operation_id IS NULL)
      OR (status='paid' AND paid_at IS NOT NULL AND paid_at >= validated_at AND operation_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS p27_sponsor_settlement_receipts (
  operation_id TEXT PRIMARY KEY CHECK (length(operation_id) BETWEEN 16 AND 96),
  contract_id TEXT NOT NULL REFERENCES p27_sponsor_contracts(contract_id) ON DELETE RESTRICT,
  checkpoint_type TEXT NOT NULL CHECK (checkpoint_type IN ('installment','bonus')),
  checkpoint_id TEXT NOT NULL CHECK (length(checkpoint_id) BETWEEN 1 AND 48),
  payload_hash TEXT NOT NULL CHECK (length(payload_hash)=64 AND payload_hash NOT GLOB '*[^0-9a-f]*'),
  amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 1000000000),
  recipient_type TEXT NOT NULL CHECK (recipient_type IN ('player','club')),
  recipient_id TEXT NOT NULL,
  paid_at INTEGER NOT NULL CHECK (paid_at >= 0),
  UNIQUE(contract_id,checkpoint_type,checkpoint_id)
);

CREATE INDEX IF NOT EXISTS p27_sponsor_receipts_by_contract
  ON p27_sponsor_settlement_receipts(contract_id,paid_at);

CREATE TRIGGER IF NOT EXISTS p27_sponsor_receipt_immutable_update
BEFORE UPDATE ON p27_sponsor_settlement_receipts
BEGIN SELECT RAISE(ABORT,'SPONSOR_RECEIPT_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS p27_sponsor_receipt_immutable_delete
BEFORE DELETE ON p27_sponsor_settlement_receipts
BEGIN SELECT RAISE(ABORT,'SPONSOR_RECEIPT_IMMUTABLE'); END;
