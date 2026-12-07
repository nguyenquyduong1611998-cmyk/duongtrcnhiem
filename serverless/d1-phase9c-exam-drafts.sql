-- PR97: OFFLINE DRAFT. Explicit Preview migration approval required.
-- Additive, no changes to bank or existing exams; no student/publication path.
CREATE TABLE IF NOT EXISTS phase9_exam_drafts (
  exam_id TEXT PRIMARY KEY NOT NULL CHECK(typeof(exam_id)='text' AND length(exam_id)=40 AND substr(exam_id,1,8)='p9_exam_' AND substr(exam_id,9) NOT GLOB '*[^0-9a-f]*'),
  source_version INTEGER NOT NULL CHECK(typeof(source_version)='integer' AND source_version BETWEEN 1 AND 2147483647),
  title TEXT NOT NULL CHECK(typeof(title)='text' AND length(title) BETWEEN 1 AND 120),
  minutes INTEGER NOT NULL CHECK(typeof(minutes)='integer' AND minutes BETWEEN 1 AND 240),
  selection_mode TEXT NOT NULL CHECK(selection_mode IN ('manual','random')),
  indices_json TEXT NOT NULL CHECK(typeof(indices_json)='text' AND length(indices_json) BETWEEN 3 AND 2001 AND json_valid(indices_json) AND json_type(indices_json)='array' AND json_array_length(indices_json) BETWEEN 1 AND 500),
  questions_json TEXT NOT NULL CHECK(typeof(questions_json)='text' AND length(CAST(questions_json AS BLOB)) BETWEEN 2 AND 524288 AND json_valid(questions_json) AND json_type(questions_json)='array' AND json_array_length(questions_json)=json_array_length(indices_json)),
  created_at INTEGER NOT NULL CHECK(typeof(created_at)='integer' AND created_at>0)
);
