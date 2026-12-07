-- Existing Preview D1 ONLY. Backup and verify exact AUTH_DB_PREVIEW target first.
-- Apply once only after checking PRAGMA table_info('demo_students');
-- If credential_version already exists, STOP and inspect; never repeat ALTER.
-- No rows, scores, UIDs or credentials are replaced.
ALTER TABLE demo_students ADD COLUMN credential_version INTEGER NOT NULL DEFAULT 0 CHECK(credential_version BETWEEN 0 AND 2147483647);
