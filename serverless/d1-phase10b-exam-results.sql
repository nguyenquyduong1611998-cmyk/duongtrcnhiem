-- PR102: additive Preview-only migration; no existing rows changed.
CREATE TABLE phase10_exam_results (
 session_id TEXT PRIMARY KEY NOT NULL REFERENCES phase10_exam_sessions(session_id),
 progress_revision INTEGER NOT NULL CHECK(typeof(progress_revision)='integer' AND progress_revision BETWEEN 1 AND 2147483647),
 answers_json TEXT NOT NULL CHECK(length(answers_json)<=3000 AND json_valid(answers_json) AND json_type(answers_json)='array'),
 question_count INTEGER NOT NULL CHECK(typeof(question_count)='integer' AND question_count BETWEEN 1 AND 500 AND json_array_length(answers_json)=question_count),
 answered_count INTEGER NOT NULL CHECK(typeof(answered_count)='integer' AND answered_count BETWEEN 0 AND question_count),
 correct_count INTEGER NOT NULL CHECK(typeof(correct_count)='integer' AND correct_count BETWEEN 0 AND answered_count),
 score_tenths INTEGER NOT NULL CHECK(typeof(score_tenths)='integer' AND score_tenths=CAST((correct_count*100.0/question_count)+0.5 AS INTEGER)),
 reason TEXT NOT NULL CHECK(reason IN ('manual','expired')),
 submitted_at INTEGER NOT NULL CHECK(typeof(submitted_at)='integer' AND submitted_at>0)
);
CREATE TRIGGER phase10_result_guard BEFORE INSERT ON phase10_exam_results
WHEN NOT EXISTS(SELECT 1 FROM phase10_exam_sessions s WHERE s.session_id=NEW.session_id AND s.progress_revision=NEW.progress_revision AND s.question_count=NEW.question_count AND ((NEW.reason='manual' AND NEW.submitted_at=unixepoch() AND NEW.submitted_at>=s.started_at AND NEW.submitted_at<s.expires_at) OR (NEW.reason='expired' AND unixepoch()>=s.expires_at AND NEW.submitted_at=s.expires_at AND NEW.answers_json=s.answers_json)))
 OR EXISTS(SELECT 1 FROM json_each(NEW.answers_json) WHERE type NOT IN ('null','integer') OR (type='integer' AND value NOT BETWEEN 0 AND 3))
 OR NEW.answered_count!=(SELECT COUNT(*) FROM json_each(NEW.answers_json) WHERE type!='null')
BEGIN
 SELECT RAISE(ABORT,'RESULT_INVALID');
END;
CREATE TRIGGER phase10_result_no_update BEFORE UPDATE ON phase10_exam_results
BEGIN
 SELECT RAISE(ABORT,'RESULT_IMMUTABLE');
END;
CREATE TRIGGER phase10_result_no_delete BEFORE DELETE ON phase10_exam_results
BEGIN
 SELECT RAISE(ABORT,'RESULT_IMMUTABLE');
END;
CREATE TRIGGER phase10_session_result_lock BEFORE UPDATE ON phase10_exam_sessions
WHEN EXISTS(SELECT 1 FROM phase10_exam_results r WHERE r.session_id=OLD.session_id)
BEGIN
 SELECT RAISE(ABORT,'SESSION_SUBMITTED');
END;
