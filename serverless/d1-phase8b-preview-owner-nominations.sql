-- Additive migration, AUTH_DB_PREVIEW only. No authority is granted by this table.
CREATE TABLE IF NOT EXISTS preview_owner_nominations (
 nomination_id TEXT PRIMARY KEY NOT NULL CHECK(length(nomination_id)=32 AND nomination_id NOT GLOB '*[^a-f0-9]*'),
 code_hash TEXT NOT NULL UNIQUE CHECK(length(code_hash)=64 AND code_hash NOT GLOB '*[^a-f0-9]*'),
 email_hash TEXT NOT NULL CHECK(length(email_hash)=64 AND email_hash NOT GLOB '*[^a-f0-9]*'),
 nominated_by TEXT NOT NULL CHECK(length(nominated_by) BETWEEN 1 AND 128),
 created_at INTEGER NOT NULL CHECK(created_at>0),
 expires_at INTEGER NOT NULL CHECK(expires_at=created_at+1800),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','cancelled')),
 candidate_uid TEXT CHECK(candidate_uid IS NULL OR (length(candidate_uid) BETWEEN 1 AND 128 AND candidate_uid NOT GLOB '*[^A-Za-z0-9_-]*' AND substr(candidate_uid,1,8)<>'student_' AND candidate_uid<>nominated_by)),
 accepted_at INTEGER,
 CHECK((candidate_uid IS NULL AND accepted_at IS NULL) OR (candidate_uid IS NOT NULL AND accepted_at>=created_at AND accepted_at<expires_at)),
 CHECK((state='pending' AND candidate_uid IS NULL) OR (state='accepted' AND candidate_uid IS NOT NULL) OR state='cancelled')
);
