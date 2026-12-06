-- Proposed additive migration for AUTH_DB_PREVIEW only.
-- Do NOT execute automatically. No owner row or delegate is seeded.
CREATE TABLE IF NOT EXISTS preview_google_admin_roles (
  firebase_uid TEXT NOT NULL PRIMARY KEY
    CHECK(length(firebase_uid) BETWEEN 1 AND 128 AND firebase_uid NOT GLOB '*[^A-Za-z0-9_-]*' AND substr(firebase_uid,1,8)<>'student_'),
  role TEXT NOT NULL CHECK(role='observer'),
  active INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0,1)),
  granted_by TEXT NOT NULL CHECK(length(granted_by) BETWEEN 1 AND 128 AND granted_by<>firebase_uid),
  granted_at INTEGER NOT NULL CHECK(granted_at>0)
);
