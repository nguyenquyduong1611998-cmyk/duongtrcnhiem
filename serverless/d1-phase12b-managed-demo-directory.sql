-- Preview synthetic-only, apply once after backup and exact binding approval.
-- Existing rows remain unchanged; NULL is not a directory identity.
ALTER TABLE demo_students ADD COLUMN managed_email TEXT CHECK(
 managed_email IS NULL OR (
 typeof(managed_email)='text' AND length(managed_email) BETWEEN 3 AND 254
 AND managed_email=lower(trim(managed_email))
 AND instr(managed_email,'@')>1
 AND password_salt='firebase-password-v1' AND password_hash='firebase-password-v1'
 AND credential_version BETWEEN 1 AND 2147483647
 AND length(username)=20 AND username GLOB 'test_hv_*' AND substr(username,9) NOT GLOB '*[^a-f0-9]*'
 AND length(firebase_uid)=40 AND firebase_uid GLOB 'student_*' AND substr(firebase_uid,9) NOT GLOB '*[^a-f0-9]*'
 ));
CREATE UNIQUE INDEX phase12_managed_demo_email_unique ON demo_students(managed_email COLLATE NOCASE) WHERE managed_email IS NOT NULL;
-- A new mapping cannot be active until separately provisioned and verified.
CREATE TRIGGER phase12_managed_demo_insert_guard BEFORE INSERT ON demo_students
WHEN NEW.managed_email IS NOT NULL AND NEW.active<>0
BEGIN SELECT RAISE(ABORT,'MANAGED_INSERT_MUST_BE_INACTIVE'); END;
-- Directory mappings cannot be removed or changed on an active row.
-- Bind/replace only while inactive, with version advancement.
-- Freeze active rows with version advancement to prevent stale reactivation.
CREATE TRIGGER phase12_managed_demo_update_guard BEFORE UPDATE ON demo_students
WHEN (NEW.managed_email IS NOT OLD.managed_email AND (
 NEW.managed_email IS NULL OR OLD.active<>0 OR NEW.active<>0 OR NEW.credential_version<=OLD.credential_version
 )) OR (OLD.managed_email IS NOT NULL AND (
 NEW.username<>OLD.username OR NEW.firebase_uid<>OLD.firebase_uid
 OR NEW.credential_version<OLD.credential_version
 OR (OLD.active=1 AND NEW.active=0 AND NEW.credential_version<=OLD.credential_version)
 ))
BEGIN SELECT RAISE(ABORT,'MANAGED_MAPPING_OR_VERSION_GUARD'); END;
