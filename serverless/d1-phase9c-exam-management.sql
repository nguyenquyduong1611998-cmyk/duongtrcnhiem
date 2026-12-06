-- PR99: one-time additive Preview migration, operator approval required.
-- Execute as one transactional D1 migration. Never rerun ALTER on a migrated DB.
ALTER TABLE phase9_exam_drafts ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK(typeof(revision)='integer' AND revision BETWEEN 1 AND 2147483647);
CREATE TABLE phase9_exam_retired_ids (
 exam_id TEXT PRIMARY KEY NOT NULL CHECK(typeof(exam_id)='text' AND length(exam_id)=40 AND substr(exam_id,1,8)='p9_exam_' AND substr(exam_id,9) NOT GLOB '*[^0-9a-f]*')
);
CREATE TRIGGER phase9_exam_retire_after_delete AFTER DELETE ON phase9_exam_drafts
BEGIN
 INSERT INTO phase9_exam_retired_ids(exam_id) VALUES(OLD.exam_id);
END;
CREATE TRIGGER phase9_exam_reject_retired_insert BEFORE INSERT ON phase9_exam_drafts
WHEN EXISTS(SELECT 1 FROM phase9_exam_retired_ids WHERE exam_id=NEW.exam_id)
BEGIN
 SELECT RAISE(ABORT,'EXAM_ID_RETIRED');
END;
