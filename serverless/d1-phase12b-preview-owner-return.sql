-- PR132 AUTH_DB_PREVIEW only; require separate approval and backup.
-- Install replacement before dropping predecessor; never leave an unguarded INSERT.
-- Preserve all rows, tables, other triggers, immutable receipt and CAS policy.
CREATE TRIGGER phase12_owner_receipt_insert_guard_v2 BEFORE INSERT ON preview_owner_transfer_receipts
WHEN NEW.new_epoch>100
 OR (NEW.new_uid='aV2S9WYo4tg8XZQSE9snzjeBU203' AND (NEW.old_epoch<2 OR NOT EXISTS(
   SELECT 1 FROM preview_owner_transfer_receipts r WHERE r.old_epoch=1 AND r.old_uid=NEW.new_uid)))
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
DROP TRIGGER phase12_owner_receipt_insert_guard;
