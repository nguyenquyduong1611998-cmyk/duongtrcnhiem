-- Additive migration: existing sessions retain NULL (unknown) identity; no backfill.
ALTER TABLE phase10_exam_sessions ADD COLUMN candidate_name TEXT CHECK(candidate_name IS NULL OR (typeof(candidate_name)='text' AND length(candidate_name) BETWEEN 1 AND 120 AND candidate_name=trim(candidate_name)));
ALTER TABLE phase10_exam_sessions ADD COLUMN unit_name TEXT CHECK(unit_name IS NULL OR (typeof(unit_name)='text' AND length(unit_name) BETWEEN 1 AND 120 AND unit_name=trim(unit_name)));
CREATE TRIGGER phase10_candidate_identity_pair BEFORE INSERT ON phase10_exam_sessions
WHEN (NEW.candidate_name IS NULL)!=(NEW.unit_name IS NULL)
BEGIN SELECT RAISE(ABORT,'CANDIDATE_IDENTITY_PAIR'); END;
CREATE TRIGGER phase10_candidate_identity_immutable BEFORE UPDATE ON phase10_exam_sessions
WHEN NEW.candidate_name IS NOT OLD.candidate_name OR NEW.unit_name IS NOT OLD.unit_name
BEGIN SELECT RAISE(ABORT,'CANDIDATE_IDENTITY_IMMUTABLE'); END;
