-- PR149: additive partial index; explicit Preview backup and operator approval required.
CREATE INDEX phase12c_student_catalog_idx ON phase9_exam_publications(published_at DESC,publication_id ASC) WHERE withdrawn_at IS NULL;
