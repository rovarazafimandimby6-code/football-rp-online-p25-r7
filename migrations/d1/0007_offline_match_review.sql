-- Offline match results are evidence submitted by a signed-in account.
-- They remain review-pending and never touch official career totals/rankings.
CREATE TABLE IF NOT EXISTS p27_offline_match_submissions (
  account_id TEXT NOT NULL REFERENCES p27_accounts(id) ON DELETE RESTRICT,
  player_id TEXT NOT NULL REFERENCES p27_player_identities(player_id) ON DELETE RESTRICT,
  operation_id TEXT NOT NULL CHECK (length(operation_id) BETWEEN 16 AND 128),
  match_id TEXT NOT NULL CHECK (length(match_id) BETWEEN 1 AND 64),
  submitted_at INTEGER NOT NULL CHECK (submitted_at >= 0),
  review_status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (review_status IN ('pending_review', 'accepted', 'rejected')),
  evidence_json TEXT NOT NULL CHECK (length(evidence_json) <= 8192),
  reviewed_at INTEGER,
  review_note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (account_id, operation_id),
  UNIQUE (player_id, match_id)
);
CREATE INDEX IF NOT EXISTS p27_offline_submissions_review
  ON p27_offline_match_submissions(review_status, submitted_at);
