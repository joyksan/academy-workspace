CREATE TABLE IF NOT EXISTS school.consultations (
  org text NOT NULL, student text NOT NULL, id uuid NOT NULL, version integer NOT NULL CHECK (version>0),
  created_by text NOT NULL DEFAULT current_setting('school.actor'), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org,student,id), UNIQUE (org,id),
  FOREIGN KEY (org,student) REFERENCES school.students, FOREIGN KEY (org,created_by) REFERENCES school.memberships
);
CREATE TABLE IF NOT EXISTS school.consultation_versions (
  org text NOT NULL, student text NOT NULL, consultation uuid NOT NULL, version integer NOT NULL CHECK (version>0),
  day date NOT NULL, counselor text NOT NULL, body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 4000),
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org,student,consultation,version), FOREIGN KEY (org,student,consultation) REFERENCES school.consultations,
  FOREIGN KEY (org,counselor) REFERENCES school.memberships, FOREIGN KEY (org,actor) REFERENCES school.memberships
);
DO $head$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='school.consultations'::regclass AND conname='consultation_current') THEN
    ALTER TABLE school.consultations ADD CONSTRAINT consultation_current FOREIGN KEY (org,student,id,version)
      REFERENCES school.consultation_versions DEFERRABLE INITIALLY DEFERRED;
  END IF;
END
$head$;
ALTER TABLE school.consultation_versions
  ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '' CHECK(length(title)<=120),
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'unclassified' CHECK(category IN ('unclassified','general','learning','attendance','guidance')),
  ADD COLUMN IF NOT EXISTS followups jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(followups)='array' AND jsonb_array_length(followups)<=2),
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS consultation_days ON school.consultation_versions(org,day,student);
CREATE TABLE IF NOT EXISTS school.consultation_commands (
  org text NOT NULL, actor text NOT NULL, key uuid NOT NULL, student text NOT NULL, consultation uuid NOT NULL,
  fingerprint text NOT NULL, result_version integer, PRIMARY KEY (org,actor,key),
  FOREIGN KEY (org,actor) REFERENCES school.memberships, FOREIGN KEY (org,student) REFERENCES school.students
);
CREATE TABLE IF NOT EXISTS school.consultation_audit (
  org text NOT NULL, student text NOT NULL, consultation uuid NOT NULL, version integer NOT NULL,
  actor text NOT NULL, at timestamptz NOT NULL, request_id uuid NOT NULL, command_id uuid NOT NULL,
  PRIMARY KEY (org,student,consultation,version),
  FOREIGN KEY (org,student,consultation,version) REFERENCES school.consultation_versions,
  FOREIGN KEY (org,actor,command_id) REFERENCES school.consultation_commands
);

-- Hold one valid assignment and its enrollment until the request transaction finishes.
CREATE OR REPLACE FUNCTION school.consultation_access(p_student text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,school AS $f$
DECLARE tenant text := current_setting('school.org',true);
        day_here date := (now() AT TIME ZONE 'Asia/Seoul')::date;
BEGIN
  CASE current_setting('school.role',true)
    WHEN 'operator' THEN RETURN EXISTS (SELECT FROM school.students WHERE org=tenant AND id=p_student);
    WHEN 'teacher' THEN
      PERFORM 1 FROM school.enrollments e JOIN school.assignments a USING(org,class_id)
        WHERE e.org=tenant AND e.student=p_student AND e.starts_on<=day_here AND (e.ends_on IS NULL OR day_here<e.ends_on)
        AND a.active AND a.actor=current_setting('school.actor',true) ORDER BY e.class_id LIMIT 1 FOR SHARE OF e,a;
      RETURN FOUND;
    ELSE RETURN false;
  END CASE;
END
$f$;
REVOKE ALL ON FUNCTION school.consultation_access(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.consultation_access(text) TO staff_app;

CREATE OR REPLACE FUNCTION school.active_counselor(p_actor text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,school AS $f$
  SELECT EXISTS (SELECT FROM school.memberships WHERE org=current_setting('school.org') AND actor=p_actor
    AND active AND role IN ('operator','teacher') FOR SHARE);
$f$;
REVOKE ALL ON FUNCTION school.active_counselor(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.active_counselor(text) TO staff_app;

ALTER TABLE school.consultations ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.consultation_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.consultation_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.consultation_audit ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS consultation_student ON school.consultations;
CREATE POLICY consultation_student ON school.consultations TO staff_app USING
  (org=current_setting('school.org',true) AND school.consultation_access(student));
DROP POLICY IF EXISTS visible_version ON school.consultation_versions;
CREATE POLICY visible_version ON school.consultation_versions FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND EXISTS (
    SELECT FROM school.consultations h WHERE (h.org,h.student,h.id)=(consultation_versions.org,consultation_versions.student,consultation)
    AND (h.version=consultation_versions.version OR current_setting('school.role',true)='operator')));
DROP POLICY IF EXISTS record_current ON school.consultation_versions;
CREATE POLICY record_current ON school.consultation_versions FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND actor=current_setting('school.actor',true) AND EXISTS (
    SELECT FROM school.consultations h WHERE (h.org,h.student,h.id,h.version)=
      (consultation_versions.org,consultation_versions.student,consultation,consultation_versions.version)));
DROP POLICY IF EXISTS own_command ON school.consultation_commands;
CREATE POLICY own_command ON school.consultation_commands TO staff_app USING
  (org=current_setting('school.org',true) AND actor=current_setting('school.actor',true) AND school.consultation_access(student));
DROP POLICY IF EXISTS audit_reader ON school.consultation_audit;
CREATE POLICY audit_reader ON school.consultation_audit FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');

GRANT SELECT ON school.consultations, school.consultation_versions, school.consultation_commands, school.consultation_audit TO staff_app;
GRANT INSERT(org,student,id,version), UPDATE(version) ON school.consultations TO staff_app;
GRANT INSERT(org,student,consultation,version,day,counselor,body,title,category,followups,tags) ON school.consultation_versions TO staff_app;
GRANT INSERT(org,actor,key,student,consultation,fingerprint), UPDATE(result_version) ON school.consultation_commands TO staff_app;

CREATE OR REPLACE FUNCTION school.audit_consultation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,school AS $f$
BEGIN
  INSERT INTO school.consultation_audit(org,student,consultation,version,actor,at,request_id,command_id)
    VALUES (NEW.org,NEW.student,NEW.consultation,NEW.version,NEW.actor,NEW.at,
      current_setting('school.request')::uuid,current_setting('school.command')::uuid);
  RETURN NULL;
END
$f$;
REVOKE ALL ON FUNCTION school.audit_consultation() FROM PUBLIC;
CREATE OR REPLACE TRIGGER consultation_change AFTER INSERT ON school.consultation_versions
  FOR EACH ROW EXECUTE FUNCTION school.audit_consultation();

CREATE TABLE IF NOT EXISTS school.consultation_batches(
  org text NOT NULL, actor text NOT NULL, key uuid NOT NULL, fingerprint text NOT NULL,
  PRIMARY KEY(org,actor,key), FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE IF NOT EXISTS school.consultation_exports(
  request_id uuid PRIMARY KEY, org text NOT NULL, actor text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  view_name text NOT NULL CHECK(view_name IN ('missing','records')), row_count integer NOT NULL CHECK(row_count>=0),
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
ALTER TABLE school.consultation_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.consultation_exports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own_batch ON school.consultation_batches;
CREATE POLICY own_batch ON school.consultation_batches TO staff_app USING(org=current_setting('school.org',true)
  AND actor=current_setting('school.actor',true) AND current_setting('school.role',true) IN ('operator','teacher'));
DROP POLICY IF EXISTS export_writer ON school.consultation_exports;
CREATE POLICY export_writer ON school.consultation_exports FOR INSERT TO staff_app WITH CHECK(org=current_setting('school.org',true)
  AND actor=current_setting('school.actor',true) AND request_id=current_setting('school.request')::uuid
  AND current_setting('school.role',true) IN ('operator','teacher'));
GRANT SELECT,INSERT ON school.consultation_batches TO staff_app;
GRANT INSERT(org,actor,request_id,view_name,row_count) ON school.consultation_exports TO staff_app;
