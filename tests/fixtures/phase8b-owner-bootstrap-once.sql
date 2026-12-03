-- OFFLINE TEST FIXTURE ONLY. Not a live D1 migration; do not execute on Cloudflare.
-- Both statements must run atomically. No IF NOT EXISTS, no ignore/replace.
CREATE TABLE preview_owner_authority (
  singleton_id INTEGER PRIMARY KEY NOT NULL CHECK(singleton_id=1),
  owner_uid TEXT NOT NULL CHECK(typeof(owner_uid)='text' AND length(owner_uid) BETWEEN 1 AND 128
    AND owner_uid NOT GLOB '*[^A-Za-z0-9_-]*' AND substr(owner_uid,1,8)<>'student_'),
  authority_epoch INTEGER NOT NULL CHECK(typeof(authority_epoch)='integer' AND authority_epoch BETWEEN 1 AND 9007199254740991),
  changed_at INTEGER NOT NULL CHECK(typeof(changed_at)='integer' AND changed_at>0)
);
INSERT INTO preview_owner_authority(singleton_id,owner_uid,authority_epoch,changed_at)
VALUES (1,'aV2S9WYo4tg8XZQSE9snzjeBU203',1,unixepoch());
