-- PR147: additive Preview index only; apply after backup and explicit operator approval.
CREATE INDEX phase12c_publication_history_idx ON phase9_exam_publications(published_at DESC,publication_id ASC);
