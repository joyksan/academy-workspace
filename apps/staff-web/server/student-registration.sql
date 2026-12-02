CREATE SEQUENCE IF NOT EXISTS school.student_number;
CREATE SEQUENCE IF NOT EXISTS school.guardian_number;
GRANT USAGE ON SEQUENCE school.student_number, school.guardian_number TO staff_app;

-- A relationship withdrawn on its first day has an empty effective period.
DO $period$
DECLARE old_check name;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='school.guardian_links'::regclass AND conname='guardian_period_valid') THEN
    SELECT conname INTO old_check FROM pg_constraint WHERE conrelid='school.guardian_links'::regclass
      AND contype='c' AND pg_get_expr(conbin,conrelid)='(ends_on > starts_on)';
    IF old_check IS NOT NULL THEN EXECUTE format('ALTER TABLE school.guardian_links DROP CONSTRAINT %I',old_check); END IF;
    ALTER TABLE school.guardian_links ADD CONSTRAINT guardian_period_valid CHECK (ends_on >= starts_on);
  END IF;
END $period$;

CREATE TABLE IF NOT EXISTS school.registration_commands (
  org text NOT NULL DEFAULT current_setting('school.org'),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  key uuid NOT NULL, kind text NOT NULL CHECK (kind IN ('register','end-guardian')),
  fingerprint text NOT NULL, student text NOT NULL DEFAULT ('S-' || nextval('school.student_number')),
  PRIMARY KEY(org,actor,key), FOREIGN KEY(org,actor) REFERENCES school.memberships,
  FOREIGN KEY(org,student) REFERENCES school.students DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE IF NOT EXISTS school.registration_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  org text NOT NULL, actor text NOT NULL, command_id uuid NOT NULL, request_id uuid NOT NULL,
  subject text NOT NULL, entity text NOT NULL, before_record jsonb, after_record jsonb NOT NULL,
  FOREIGN KEY(org,actor,command_id) REFERENCES school.registration_commands
);
CREATE INDEX IF NOT EXISTS registration_audit_student ON school.registration_audit(org,subject,id);
ALTER TABLE school.registration_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.registration_audit ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS staff_registration ON school.registration_commands;
CREATE POLICY staff_registration ON school.registration_commands TO staff_app USING
  (org=current_setting('school.org',true) AND actor=current_setting('school.actor',true) AND current_setting('school.role',true)='operator');
DROP POLICY IF EXISTS registration_audit_read ON school.registration_audit;
CREATE POLICY registration_audit_read ON school.registration_audit FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
GRANT SELECT, INSERT ON school.registration_commands TO staff_app;
GRANT SELECT ON school.registration_audit TO staff_app;
GRANT INSERT ON school.students,school.guardians,school.guardian_links,school.enrollments TO staff_app;
GRANT UPDATE(ends_on) ON school.guardian_links TO staff_app;

CREATE OR REPLACE FUNCTION school.audit_registration() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $audit$
DECLARE employee text := current_setting('school.actor'); cmd uuid := current_setting('school.command')::uuid;
BEGIN
  INSERT INTO school.registration_audit(org,actor,command_id,request_id,subject,entity,before_record,after_record)
    SELECT NEW.org,employee,cmd,current_setting('school.request')::uuid,r.student,TG_TABLE_NAME,
      CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD)-'org' END,to_jsonb(NEW)-'org'
    FROM school.registration_commands r WHERE (r.org,r.actor,r.key)=(NEW.org,employee,cmd);
  IF NOT FOUND THEN RAISE EXCEPTION 'missing academic command'; END IF;
  RETURN NULL;
END $audit$;
REVOKE ALL ON FUNCTION school.audit_registration() FROM PUBLIC;
DO $writes$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['students','guardians','guardian_links','enrollments'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS operator_insert ON school.%I',t);
    EXECUTE format('CREATE POLICY operator_insert ON school.%I AS RESTRICTIVE FOR INSERT TO staff_app WITH CHECK (current_setting(''school.role'',true)=''operator'')',t);
    EXECUTE format('CREATE OR REPLACE TRIGGER registration_history AFTER INSERT OR UPDATE ON school.%I FOR EACH ROW WHEN (current_user=''staff_app'') EXECUTE FUNCTION school.audit_registration()',t);
  END LOOP;
END $writes$;
DROP POLICY IF EXISTS operator_update ON school.guardian_links;
CREATE POLICY operator_update ON school.guardian_links AS RESTRICTIVE FOR UPDATE TO staff_app
  USING (current_setting('school.role',true)='operator');
