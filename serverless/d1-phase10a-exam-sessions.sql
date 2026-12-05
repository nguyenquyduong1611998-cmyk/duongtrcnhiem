-- PR101: additive Preview-only migration; no existing tables changed.
CREATE TABLE phase10_exam_sessions (
 session_id TEXT PRIMARY KEY NOT NULL CHECK(length(session_id)=44 AND substr(session_id,1,11)='p10_session' AND substr(session_id,12,1)='_' AND substr(session_id,13) NOT GLOB '*[^0-9a-f]*' AND length(substr(session_id,13))=32),
 student_uid TEXT NOT NULL CHECK(length(student_uid)=40 AND substr(student_uid,1,8)='student_' AND substr(student_uid,9) NOT GLOB '*[^0-9a-f]*'),
 publication_id TEXT NOT NULL REFERENCES phase9_exam_publications(publication_id),
 question_count INTEGER NOT NULL CHECK(typeof(question_count)='integer' AND question_count BETWEEN 1 AND 500),
 started_at INTEGER NOT NULL CHECK(typeof(started_at)='integer' AND started_at>0),
 expires_at INTEGER NOT NULL CHECK(typeof(expires_at)='integer' AND expires_at-started_at BETWEEN 60 AND 14400 AND (expires_at-started_at)%60=0),
 mapping_json TEXT NOT NULL CHECK(length(mapping_json)<=20000 AND json_valid(mapping_json) AND json_type(mapping_json)='array' AND json_array_length(mapping_json)=question_count),
 answers_json TEXT NOT NULL CHECK(length(answers_json)<=3000 AND json_valid(answers_json) AND json_type(answers_json)='array' AND json_array_length(answers_json)=question_count),
 progress_revision INTEGER NOT NULL DEFAULT 1 CHECK(typeof(progress_revision)='integer' AND progress_revision BETWEEN 1 AND 2147483647),
 UNIQUE(student_uid,publication_id)
);
CREATE TRIGGER phase10_session_immutable BEFORE UPDATE ON phase10_exam_sessions
WHEN NEW.session_id IS NOT OLD.session_id OR NEW.student_uid IS NOT OLD.student_uid OR
 NEW.publication_id IS NOT OLD.publication_id OR NEW.question_count IS NOT OLD.question_count OR
 NEW.started_at IS NOT OLD.started_at OR NEW.expires_at IS NOT OLD.expires_at OR
 NEW.mapping_json IS NOT OLD.mapping_json OR NEW.progress_revision!=OLD.progress_revision+1 OR
 unixepoch()>=OLD.expires_at OR unixepoch()<OLD.started_at
BEGIN
 SELECT RAISE(ABORT,'SESSION_IMMUTABLE_OR_EXPIRED');
END;
CREATE TRIGGER phase10_session_no_delete BEFORE DELETE ON phase10_exam_sessions
BEGIN
 SELECT RAISE(ABORT,'SESSION_IMMUTABLE');
END;
