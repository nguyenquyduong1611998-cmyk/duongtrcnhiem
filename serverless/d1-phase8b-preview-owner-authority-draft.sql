-- PR58 OFFLINE DRAFT ONLY. Do not execute on any live database.
-- A later, separately approved migration must review the full authority cutover.
CREATE TABLE IF NOT EXISTS preview_owner_authority (
  singleton_id INTEGER PRIMARY KEY NOT NULL CHECK(singleton_id=1),
  owner_uid TEXT NOT NULL CHECK(typeof(owner_uid)='text' AND length(owner_uid) BETWEEN 1 AND 128
    AND owner_uid NOT GLOB '*[^A-Za-z0-9_-]*' AND substr(owner_uid,1,8)<>'student_'),
  authority_epoch INTEGER NOT NULL CHECK(typeof(authority_epoch)='integer' AND authority_epoch BETWEEN 1 AND 9007199254740991),
  changed_at INTEGER NOT NULL CHECK(typeof(changed_at)='integer' AND changed_at>0)
);
-- Never replace/reset an existing row. This bootstrap UID is the same public
-- identifier already in staging auth.mjs and staging Firestore rules.
INSERT INTO preview_owner_authority(singleton_id,owner_uid,authority_epoch,changed_at)
SELECT 1,'aV2S9WYo4tg8XZQSE9snzjeBU203',1,unixepoch()
WHERE NOT EXISTS(SELECT 1 FROM preview_owner_authority WHERE singleton_id=1);
