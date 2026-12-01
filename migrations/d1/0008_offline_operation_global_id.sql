-- Operation IDs are generated once per queued result and are used by the
-- internal reviewer endpoint; enforce global uniqueness, not only per account.
CREATE UNIQUE INDEX IF NOT EXISTS p27_offline_submission_operation_global
  ON p27_offline_match_submissions(operation_id);
