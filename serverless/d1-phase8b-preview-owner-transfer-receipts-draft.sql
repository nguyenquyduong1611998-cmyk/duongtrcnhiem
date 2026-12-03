-- PR85: DRAFT ONLY; never apply automatically or to a live database.
-- Additive receipt schema, no seed and no authority update.
CREATE TABLE preview_owner_transfer_receipts (
 operation_id TEXT PRIMARY KEY NOT NULL CHECK(length(operation_id)=32 AND operation_id NOT GLOB '*[^a-f0-9]*'),
 nomination_id TEXT UNIQUE NOT NULL REFERENCES preview_owner_nominations(nomination_id),
 old_uid TEXT NOT NULL CHECK(length(old_uid) BETWEEN 1 AND 128 AND old_uid NOT GLOB '*[^A-Za-z0-9_-]*' AND substr(old_uid,1,8)<>'student_'),
 new_uid TEXT NOT NULL CHECK(length(new_uid) BETWEEN 1 AND 128 AND new_uid NOT GLOB '*[^A-Za-z0-9_-]*' AND substr(new_uid,1,8)<>'student_' AND old_uid<>new_uid),
 old_epoch INTEGER UNIQUE NOT NULL CHECK(typeof(old_epoch)='integer' AND old_epoch BETWEEN 1 AND 9007199254740990),
 new_epoch INTEGER UNIQUE NOT NULL CHECK(typeof(new_epoch)='integer' AND new_epoch=old_epoch+1),
 old_changed_at INTEGER NOT NULL CHECK(typeof(old_changed_at)='integer' AND old_changed_at>0),
 transferred_at INTEGER NOT NULL CHECK(typeof(transferred_at)='integer' AND transferred_at>old_changed_at),
 allowed INTEGER NOT NULL CHECK(allowed=1)
);
