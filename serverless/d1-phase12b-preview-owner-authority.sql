-- PR124: synthetic AUTH_DB_PREVIEW only; apply once after separate approval.
-- Require fresh backup and independently retained bootstrap reservation.
-- No runtime activation. Existing draft files remain unchanged.
CREATE TABLE preview_owner_authority (
  singleton_id INTEGER PRIMARY KEY NOT NULL CHECK(singleton_id=1),
  owner_uid TEXT NOT NULL CHECK(typeof(owner_uid)='text' AND length(owner_uid) BETWEEN 1 AND 128
    AND owner_uid NOT GLOB '*[^A-Za-z0-9_-]*' AND substr(owner_uid,1,8)<>'student_'),
  authority_epoch INTEGER NOT NULL CHECK(typeof(authority_epoch)='integer' AND authority_epoch BETWEEN 1 AND 9007199254740991),
  changed_at INTEGER NOT NULL CHECK(typeof(changed_at)='integer' AND changed_at>0)
);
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
CREATE TRIGGER phase12_owner_singleton_insert_guard BEFORE INSERT ON preview_owner_authority
WHEN EXISTS(SELECT 1 FROM preview_owner_authority) OR NEW.singleton_id<>1
 OR NEW.owner_uid<>'aV2S9WYo4tg8XZQSE9snzjeBU203' OR NEW.authority_epoch<>1
 OR NEW.changed_at<>unixepoch()
 OR EXISTS(SELECT 1 FROM preview_owner_transfer_receipts)
BEGIN SELECT RAISE(ABORT,'OWNER_BOOTSTRAP_DENIED'); END;
CREATE TRIGGER phase12_owner_singleton_no_delete BEFORE DELETE ON preview_owner_authority
BEGIN SELECT RAISE(ABORT,'OWNER_DELETE_DENIED'); END;
CREATE TRIGGER phase12_owner_singleton_update_guard BEFORE UPDATE ON preview_owner_authority
WHEN NEW.singleton_id<>OLD.singleton_id OR NEW.owner_uid=OLD.owner_uid
 OR NEW.authority_epoch<>OLD.authority_epoch+1 OR NEW.changed_at<=OLD.changed_at
 OR NOT EXISTS(SELECT 1 FROM preview_owner_transfer_receipts r
 WHERE r.old_uid=OLD.owner_uid AND r.old_epoch=OLD.authority_epoch
 AND r.old_changed_at=OLD.changed_at AND r.new_uid=NEW.owner_uid
 AND r.new_epoch=NEW.authority_epoch AND r.transferred_at=NEW.changed_at AND r.allowed=1)
BEGIN SELECT RAISE(ABORT,'OWNER_RECEIPT_REQUIRED'); END;
-- Match existing cutover policy; this is a structural gate, NOT authentication.
CREATE TRIGGER phase12_owner_receipt_insert_guard BEFORE INSERT ON preview_owner_transfer_receipts
WHEN NEW.new_epoch>100 OR NEW.new_uid='aV2S9WYo4tg8XZQSE9snzjeBU203'
 OR NEW.transferred_at<>unixepoch()
 OR EXISTS(SELECT 1 FROM preview_owner_transfer_receipts r WHERE
 r.operation_id=NEW.operation_id OR r.nomination_id=NEW.nomination_id
 OR r.old_epoch=NEW.old_epoch OR r.new_epoch=NEW.new_epoch)
 OR NOT EXISTS(SELECT 1 FROM preview_owner_authority a
 JOIN preview_owner_nominations n ON n.nomination_id=NEW.nomination_id
 WHERE a.singleton_id=1 AND a.owner_uid=NEW.old_uid AND a.authority_epoch=NEW.old_epoch
 AND a.changed_at=NEW.old_changed_at AND n.nominated_by=a.owner_uid
 AND n.candidate_uid=NEW.new_uid AND n.state='accepted'
 AND n.created_at>a.changed_at AND n.accepted_at>=n.created_at
 AND n.accepted_at<=NEW.transferred_at AND n.expires_at>NEW.transferred_at)
BEGIN SELECT RAISE(ABORT,'OWNER_TRANSFER_DENIED'); END;
-- A receipt INSERT and owner CAS succeed or fail in the same SQL statement.
CREATE TRIGGER phase12_owner_receipt_apply AFTER INSERT ON preview_owner_transfer_receipts
BEGIN
 UPDATE preview_owner_authority SET owner_uid=NEW.new_uid,authority_epoch=NEW.new_epoch,changed_at=NEW.transferred_at
 WHERE singleton_id=1 AND owner_uid=NEW.old_uid AND authority_epoch=NEW.old_epoch AND changed_at=NEW.old_changed_at;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'OWNER_TRANSFER_CAS_FAILED') END;
END;
CREATE TRIGGER phase12_owner_receipt_no_update BEFORE UPDATE ON preview_owner_transfer_receipts
BEGIN SELECT RAISE(ABORT,'OWNER_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER phase12_owner_receipt_no_delete BEFORE DELETE ON preview_owner_transfer_receipts
BEGIN SELECT RAISE(ABORT,'OWNER_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER phase12_owner_consumed_nomination_no_update BEFORE UPDATE ON preview_owner_nominations
WHEN EXISTS(SELECT 1 FROM preview_owner_transfer_receipts r JOIN preview_owner_nominations n
 ON n.nomination_id=r.nomination_id WHERE n.nomination_id=OLD.nomination_id OR n.nomination_id=NEW.nomination_id OR n.code_hash=NEW.code_hash)
BEGIN SELECT RAISE(ABORT,'OWNER_NOMINATION_CONSUMED'); END;
CREATE TRIGGER phase12_owner_consumed_nomination_no_delete BEFORE DELETE ON preview_owner_nominations
WHEN EXISTS(SELECT 1 FROM preview_owner_transfer_receipts WHERE nomination_id=OLD.nomination_id)
BEGIN SELECT RAISE(ABORT,'OWNER_NOMINATION_CONSUMED'); END;
CREATE TRIGGER phase12_owner_consumed_nomination_no_replace BEFORE INSERT ON preview_owner_nominations
WHEN EXISTS(SELECT 1 FROM preview_owner_transfer_receipts r JOIN preview_owner_nominations n
 ON n.nomination_id=r.nomination_id WHERE n.nomination_id=NEW.nomination_id OR n.code_hash=NEW.code_hash)
BEGIN SELECT RAISE(ABORT,'OWNER_NOMINATION_CONSUMED'); END;
INSERT INTO preview_owner_authority(singleton_id,owner_uid,authority_epoch,changed_at)
VALUES (1,'aV2S9WYo4tg8XZQSE9snzjeBU203',1,unixepoch());
