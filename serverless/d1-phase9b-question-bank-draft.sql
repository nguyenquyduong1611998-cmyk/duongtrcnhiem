-- PR93: OFFLINE DRAFT. Separate explicit Preview migration approval required.
-- One shared synthetic draft, no changes to existing tables, no student projection.
CREATE TABLE IF NOT EXISTS phase9_question_bank_draft (
  singleton_id INTEGER PRIMARY KEY NOT NULL CHECK(singleton_id=1),
  version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version BETWEEN 1 AND 2147483647),
  questions_json TEXT NOT NULL CHECK(typeof(questions_json)='text'
    AND length(CAST(questions_json AS BLOB)) BETWEEN 2 AND 524288
    AND json_valid(questions_json) AND json_type(questions_json)='array'
    AND json_array_length(questions_json) BETWEEN 0 AND 500),
  updated_at INTEGER NOT NULL CHECK(typeof(updated_at)='integer' AND updated_at>0)
);
