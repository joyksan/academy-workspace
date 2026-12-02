CREATE SCHEMA IF NOT EXISTS school;
REVOKE ALL ON SCHEMA school FROM PUBLIC;
GRANT USAGE ON SCHEMA school TO staff_app;

CREATE TABLE IF NOT EXISTS school.employees (
  actor text PRIMARY KEY, auth_id text UNIQUE NOT NULL REFERENCES staff_auth."user"(id), name text NOT NULL
);
CREATE TABLE IF NOT EXISTS school.memberships (
  org text NOT NULL, actor text NOT NULL REFERENCES school.employees(actor),
  role text NOT NULL CHECK(role IN ('operator','teacher','assistant')), active boolean NOT NULL DEFAULT true,
  PRIMARY KEY(org,actor)
);
DO $roles$
BEGIN
  IF EXISTS (SELECT FROM pg_constraint WHERE conrelid='school.memberships'::regclass
    AND conname='memberships_role_check' AND position('assistant' in pg_get_constraintdef(oid))=0) THEN
    ALTER TABLE school.memberships DROP CONSTRAINT memberships_role_check;
    ALTER TABLE school.memberships ADD CHECK (role IN ('operator','teacher','assistant'));
  END IF;
END
$roles$;
GRANT SELECT ON school.employees, school.memberships TO staff_app;

CREATE TABLE IF NOT EXISTS school.students (
  org text NOT NULL, id text NOT NULL, name text NOT NULL, campus text NOT NULL, PRIMARY KEY(org,id)
);
CREATE TABLE IF NOT EXISTS school.guardians (
  org text NOT NULL, id text NOT NULL, name text NOT NULL, PRIMARY KEY(org,id)
);
CREATE TABLE IF NOT EXISTS school.guardian_links (
  org text NOT NULL, student text NOT NULL, guardian text NOT NULL, learning boolean NOT NULL, billing boolean NOT NULL,
  starts_on date NOT NULL, ends_on date CHECK(ends_on > starts_on),
  PRIMARY KEY(org,student,guardian,starts_on),
  FOREIGN KEY(org,student) REFERENCES school.students(org,id), FOREIGN KEY(org,guardian) REFERENCES school.guardians(org,id)
);
CREATE TABLE IF NOT EXISTS school.classes (
  org text NOT NULL, id text NOT NULL, name text NOT NULL, campus text NOT NULL, PRIMARY KEY(org,id)
);
CREATE TABLE IF NOT EXISTS school.assignments (
  org text NOT NULL, class_id text NOT NULL, actor text NOT NULL, active boolean NOT NULL DEFAULT true,
  PRIMARY KEY(org,class_id,actor), FOREIGN KEY(org,class_id) REFERENCES school.classes(org,id),
  FOREIGN KEY(org,actor) REFERENCES school.memberships(org,actor)
);
CREATE TABLE IF NOT EXISTS school.enrollments (
  org text NOT NULL, student text NOT NULL, class_id text NOT NULL, starts_on date NOT NULL, ends_on date CHECK(ends_on > starts_on),
  PRIMARY KEY(org,student,class_id,starts_on), FOREIGN KEY(org,student) REFERENCES school.students(org,id),
  FOREIGN KEY(org,class_id) REFERENCES school.classes(org,id)
);
CREATE TABLE IF NOT EXISTS school.lessons (
  org text NOT NULL, id text NOT NULL, class_id text NOT NULL, day date NOT NULL, starts_at time NOT NULL,
  kind text NOT NULL CHECK(kind IN ('정규','보강')), PRIMARY KEY(org,id), FOREIGN KEY(org,class_id) REFERENCES school.classes(org,id)
);
CREATE TABLE IF NOT EXISTS school.attendance (
  org text NOT NULL, lesson text NOT NULL, student text NOT NULL,
  status text NOT NULL CHECK(status IN ('present','late','absent')), version integer NOT NULL CHECK(version > 0),
  PRIMARY KEY(org,lesson,student), FOREIGN KEY(org,lesson) REFERENCES school.lessons(org,id),
  FOREIGN KEY(org,student) REFERENCES school.students(org,id)
);
CREATE TABLE IF NOT EXISTS school.commands (
  org text NOT NULL, actor text NOT NULL, key uuid NOT NULL, lesson text NOT NULL, student text NOT NULL,
  status text NOT NULL, expected integer NOT NULL, result_version integer,
  PRIMARY KEY(org,actor,key), FOREIGN KEY(org,actor) REFERENCES school.memberships(org,actor),
  FOREIGN KEY(org,lesson) REFERENCES school.lessons(org,id), FOREIGN KEY(org,student) REFERENCES school.students(org,id)
);
CREATE TABLE IF NOT EXISTS school.attendance_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  org text NOT NULL, lesson text NOT NULL, student text NOT NULL, version integer NOT NULL,
  before_status text, after_status text NOT NULL, actor text NOT NULL, request_id uuid NOT NULL, command_id uuid NOT NULL,
  UNIQUE(org,lesson,student,version), FOREIGN KEY(org,actor,command_id) REFERENCES school.commands(org,actor,key)
);
CREATE INDEX IF NOT EXISTS attendance_student ON school.attendance(org,student);
CREATE INDEX IF NOT EXISTS attendance_history ON school.attendance_audit(org,student,id DESC);
CREATE INDEX IF NOT EXISTS lessons_day ON school.lessons(org,day,starts_at);

GRANT SELECT ON ALL TABLES IN SCHEMA school TO staff_app;
GRANT INSERT, UPDATE ON school.attendance, school.commands TO staff_app;

DO $policy$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['students','guardians','guardian_links','classes','assignments','enrollments',
    'lessons','attendance','commands','attendance_audit'] LOOP
    EXECUTE format('ALTER TABLE school.%I ENABLE ROW LEVEL SECURITY',t);
    IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='school' AND tablename=t AND policyname='tenant') THEN
      EXECUTE format('CREATE POLICY tenant ON school.%I USING (org=current_setting(''school.org'',true))',t);
    END IF;
  END LOOP;
END
$policy$;

DO $audit_read$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='school' AND tablename='attendance_audit' AND policyname='operator_read') THEN
    CREATE POLICY operator_read ON school.attendance_audit AS RESTRICTIVE FOR SELECT TO staff_app
      USING (current_setting('school.role',true)='operator');
  END IF;
END
$audit_read$;

-- Hold membership and assignment rows while a write commits, including the first attendance mark.
CREATE OR REPLACE FUNCTION school.membership_for(p_user text,p_org text)
RETURNS TABLE(actor text,role text) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,school AS $f$
  SELECT m.actor,m.role FROM school.memberships m JOIN school.employees e USING(actor)
  WHERE e.auth_id=p_user AND m.org=p_org AND m.active FOR SHARE OF m;
$f$;
CREATE OR REPLACE FUNCTION school.lock_roster_member(p_lesson text,p_student text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,school AS $f$
DECLARE tenant text := current_setting('school.org'); class_key text;
BEGIN
  SELECT l.class_id INTO class_key FROM school.lessons l JOIN school.enrollments e
    ON e.org=l.org AND e.class_id=l.class_id AND e.starts_on<=l.day AND (e.ends_on IS NULL OR l.day<e.ends_on)
    WHERE l.org=tenant AND l.id=p_lesson AND e.student=p_student FOR SHARE OF e,l;
  IF NOT FOUND THEN RETURN false; END IF;
  IF current_setting('school.role')='operator' THEN RETURN true; END IF;
  IF current_setting('school.role')<>'teacher' THEN RETURN false; END IF;
  PERFORM 1 FROM school.assignments WHERE org=tenant AND class_id=class_key
    AND actor=current_setting('school.actor') AND active FOR SHARE;
  RETURN FOUND;
END
$f$;
REVOKE ALL ON FUNCTION school.membership_for(text,text),school.lock_roster_member(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.membership_for(text,text),school.lock_roster_member(text,text) TO staff_app;

CREATE OR REPLACE FUNCTION school.audit_attendance() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,school AS $f$
BEGIN
  INSERT INTO school.attendance_audit(org,lesson,student,version,before_status,after_status,actor,request_id,command_id)
  VALUES (NEW.org,NEW.lesson,NEW.student,NEW.version,OLD.status,NEW.status,current_setting('school.actor'),
    current_setting('school.request')::uuid,current_setting('school.command')::uuid);
  RETURN NULL;
END
$f$;
REVOKE ALL ON FUNCTION school.audit_attendance() FROM PUBLIC;
CREATE OR REPLACE TRIGGER attendance_change AFTER INSERT OR UPDATE OF status ON school.attendance
  FOR EACH ROW EXECUTE FUNCTION school.audit_attendance();
