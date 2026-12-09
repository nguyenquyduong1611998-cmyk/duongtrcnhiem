-- PR142: additive only. Apply separately to backed-up Preview D1 after explicit approval.
CREATE INDEX IF NOT EXISTS phase12c_admin_history_idx ON phase10_exam_sessions(started_at DESC,session_id ASC);
CREATE INDEX IF NOT EXISTS phase12c_student_history_idx ON phase10_exam_sessions(student_uid,started_at DESC,session_id ASC);
