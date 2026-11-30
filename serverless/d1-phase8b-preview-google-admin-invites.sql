-- Preview only, additive, not automatically applied. No seed or grants.
CREATE TABLE IF NOT EXISTS preview_google_admin_invites (
  invite_id TEXT NOT NULL PRIMARY KEY CHECK(length(invite_id)=32),
  code_hash TEXT NOT NULL UNIQUE CHECK(length(code_hash)=64),
  email_hash TEXT NOT NULL CHECK(length(email_hash)=64),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','approved','cancelled')),
  candidate_uid TEXT CHECK(candidate_uid IS NULL OR
    (length(candidate_uid) BETWEEN 1 AND 128 AND candidate_uid NOT GLOB '*[^A-Za-z0-9_-]*'
      AND substr(candidate_uid,1,8)<>'student_' AND candidate_uid<>created_by)),
  approval_nonce TEXT UNIQUE,
  approved_at INTEGER,
  CHECK(state NOT IN ('accepted','approved') OR candidate_uid IS NOT NULL),
  CHECK((state='approved' AND approval_nonce IS NOT NULL AND approved_at IS NOT NULL)
    OR (state<>'approved' AND approval_nonce IS NULL AND approved_at IS NULL))
);
