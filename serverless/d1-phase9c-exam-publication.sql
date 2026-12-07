-- PR100: additive, one-time Preview migration; explicit operator approval.
-- Independent snapshot, no foreign key to mutable/deletable draft.
CREATE TABLE phase9_exam_publications (
 publication_id TEXT PRIMARY KEY NOT NULL,
 exam_id TEXT NOT NULL CHECK(length(exam_id)=40 AND substr(exam_id,1,8)='p9_exam_' AND substr(exam_id,9) NOT GLOB '*[^0-9a-f]*'),
 draft_revision INTEGER NOT NULL CHECK(typeof(draft_revision)='integer' AND draft_revision BETWEEN 1 AND 2147483647),
 source_version INTEGER NOT NULL CHECK(typeof(source_version)='integer' AND source_version BETWEEN 1 AND 2147483647),
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
 minutes INTEGER NOT NULL CHECK(typeof(minutes)='integer' AND minutes BETWEEN 1 AND 240),
 selection_mode TEXT NOT NULL CHECK(selection_mode IN ('manual','random')),
 indices_json TEXT NOT NULL CHECK(json_valid(indices_json) AND json_type(indices_json)='array' AND json_array_length(indices_json) BETWEEN 1 AND 500),
 questions_json TEXT NOT NULL CHECK(length(CAST(questions_json AS BLOB)) BETWEEN 2 AND 524288 AND json_valid(questions_json) AND json_type(questions_json)='array' AND json_array_length(questions_json)=json_array_length(indices_json)),
 created_at INTEGER NOT NULL CHECK(typeof(created_at)='integer' AND created_at>0),
 published_at INTEGER NOT NULL CHECK(typeof(published_at)='integer' AND published_at>0),
 withdrawn_at INTEGER CHECK(withdrawn_at IS NULL OR (typeof(withdrawn_at)='integer' AND withdrawn_at>=published_at)),
 UNIQUE(exam_id,draft_revision),
 CHECK(publication_id=exam_id||':'||draft_revision)
);
CREATE TRIGGER phase9_publication_immutable BEFORE UPDATE ON phase9_exam_publications
WHEN OLD.withdrawn_at IS NOT NULL OR NEW.withdrawn_at IS NULL OR
 NEW.publication_id IS NOT OLD.publication_id OR NEW.exam_id IS NOT OLD.exam_id OR NEW.draft_revision IS NOT OLD.draft_revision OR
 NEW.source_version IS NOT OLD.source_version OR NEW.title IS NOT OLD.title OR NEW.minutes IS NOT OLD.minutes OR
 NEW.selection_mode IS NOT OLD.selection_mode OR NEW.indices_json IS NOT OLD.indices_json OR NEW.questions_json IS NOT OLD.questions_json OR
 NEW.created_at IS NOT OLD.created_at OR NEW.published_at IS NOT OLD.published_at
BEGIN
 SELECT RAISE(ABORT,'PUBLICATION_IMMUTABLE');
END;
CREATE TRIGGER phase9_publication_no_delete BEFORE DELETE ON phase9_exam_publications
BEGIN
 SELECT RAISE(ABORT,'PUBLICATION_IMMUTABLE');
END;
