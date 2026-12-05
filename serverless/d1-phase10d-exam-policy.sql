-- PR104: additive column only, no new table or existing row updates.
-- NULL preserves legacy full question/option shuffle.
ALTER TABLE phase9_exam_publications ADD COLUMN session_policy_json TEXT
 CHECK(session_policy_json IS NULL OR (
 length(session_policy_json)<=100 AND json_valid(session_policy_json)
 AND json_type(session_policy_json)='object'
 AND json_type(session_policy_json,'$.count')='integer'
 AND json_extract(session_policy_json,'$.count') BETWEEN 1 AND json_array_length(questions_json)
 AND json_type(session_policy_json,'$.shuffleQuestions') IN ('true','false')
 AND json_type(session_policy_json,'$.shuffleOptions') IN ('true','false')
 AND session_policy_json=json_object('count',json_extract(session_policy_json,'$.count'),'shuffleQuestions',json(session_policy_json->'$.shuffleQuestions'),'shuffleOptions',json(session_policy_json->'$.shuffleOptions'))
 ));
CREATE TRIGGER phase10_policy_immutable BEFORE UPDATE ON phase9_exam_publications
WHEN NEW.session_policy_json IS NOT OLD.session_policy_json
BEGIN
 SELECT RAISE(ABORT,'POLICY_IMMUTABLE');
END;
-- Reject incompatible writes from old binaries, including full-count starts for a subset.
CREATE TRIGGER phase10_policy_session_guard BEFORE INSERT ON phase10_exam_sessions
WHEN EXISTS(SELECT 1 FROM phase9_exam_publications p WHERE p.publication_id=NEW.publication_id AND p.session_policy_json IS NOT NULL AND (
 NEW.question_count!=json_extract(p.session_policy_json,'$.count')
 OR EXISTS(SELECT 1 FROM json_each(NEW.mapping_json) m WHERE
 json_type(m.value) IS NOT 'array' OR json_array_length(m.value)!=5
 OR json_type(m.value,'$[0]') IS NOT 'integer'
 OR json_extract(m.value,'$[0]') NOT BETWEEN 0 AND json_array_length(p.questions_json)-1
 OR (SELECT COUNT(DISTINCT v.value) FROM json_each(m.value) v WHERE v.key>=1 AND v.type='integer' AND v.value BETWEEN 0 AND 3)!=4
 OR (json_extract(p.session_policy_json,'$.shuffleOptions')=0 AND json_array(json_extract(m.value,'$[1]'),json_extract(m.value,'$[2]'),json_extract(m.value,'$[3]'),json_extract(m.value,'$[4]'))!='[0,1,2,3]')
 OR (json_extract(p.session_policy_json,'$.shuffleQuestions')=0 AND m.key>0 AND json_extract(m.value,'$[0]')<=json_extract(NEW.mapping_json,'$['||(m.key-1)||'][0]'))
 )
 OR (SELECT COUNT(DISTINCT json_extract(m.value,'$[0]')) FROM json_each(NEW.mapping_json) m)!=NEW.question_count
))
BEGIN
 SELECT RAISE(ABORT,'SESSION_POLICY_INVALID');
END;
