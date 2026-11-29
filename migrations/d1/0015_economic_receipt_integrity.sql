-- Tighten economic receipt immutability and enforce balanced paired entries.
-- A one-entry operation is allowed for an issuance/sink; a two-entry operation
-- must be a same-amount debit/credit between distinct owners.
PRAGMA foreign_keys = ON;

CREATE TRIGGER IF NOT EXISTS p27_economic_operation_immutable_update
BEFORE UPDATE ON p27_economic_operations
BEGIN
  SELECT RAISE(ABORT, 'ECONOMIC_OPERATION_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS p27_economic_operation_immutable_delete
BEFORE DELETE ON p27_economic_operations
BEGIN
  SELECT RAISE(ABORT, 'ECONOMIC_OPERATION_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS p27_economic_entry_pair_validate
BEFORE INSERT ON p27_economic_entries
WHEN NEW.entry_index = 1
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM p27_economic_entries
      WHERE operation_id = NEW.operation_id AND entry_index = 0
    )
    THEN RAISE(ABORT, 'ECONOMIC_ENTRY_PAIR_FIRST_MISSING')
  END;

  SELECT CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM p27_economic_entries
      WHERE operation_id = NEW.operation_id
        AND entry_index = 0
        AND amount = NEW.amount
        AND direction <> NEW.direction
        AND (owner_type <> NEW.owner_type OR owner_id <> NEW.owner_id)
    )
    THEN RAISE(ABORT, 'ECONOMIC_ENTRY_PAIR_UNBALANCED')
  END;
END;
