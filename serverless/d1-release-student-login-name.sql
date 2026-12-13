-- Add an optional login name without changing the immutable internal username or UID.
ALTER TABLE demo_students ADD COLUMN login_name TEXT CHECK(login_name IS NULL OR (
 typeof(login_name)='text' AND length(login_name) BETWEEN 3 AND 40
 AND login_name=lower(login_name) AND substr(login_name,1,1) GLOB '[a-z]'
 AND login_name NOT GLOB '*[^a-z0-9_]*'
 AND substr(login_name,1,8)<>'test_hv_' AND substr(login_name,1,10)<>'test_unit_'
 AND login_name NOT IN ('owner','admin','observer')
 AND managed_email IS NOT NULL
));
CREATE UNIQUE INDEX phase4_student_login_name_unique ON demo_students(login_name) WHERE login_name IS NOT NULL;
CREATE TRIGGER phase4_student_login_name_version BEFORE UPDATE ON demo_students
WHEN NEW.login_name IS NOT OLD.login_name AND NEW.credential_version<=OLD.credential_version
BEGIN SELECT RAISE(ABORT,'LOGIN_NAME_VERSION_REQUIRED'); END;

-- Block unlock/rename during an externally verified password reset.
ALTER TABLE demo_students ADD COLUMN password_reset_pending INTEGER NOT NULL DEFAULT 0
CHECK(password_reset_pending IN (0,1) AND (password_reset_pending=0 OR (active=0 AND managed_email IS NOT NULL)));
