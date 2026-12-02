-- Keep the original enrollment periods and the existing registration audit as the source of truth.
ALTER TABLE school.registration_commands DROP CONSTRAINT registration_commands_kind_check,
  ADD CHECK (kind IN ('register','end-guardian','enrollment-change','family-change'));
GRANT UPDATE(ends_on) ON school.enrollments TO staff_app;
CREATE POLICY enrollment_operator_update ON school.enrollments AS RESTRICTIVE FOR UPDATE TO staff_app
  USING (current_setting('school.role',true)='operator');

CREATE TABLE school.enrollment_changes (
  org text NOT NULL DEFAULT current_setting('school.org'), actor text NOT NULL DEFAULT current_setting('school.actor'),
  command uuid NOT NULL, student text NOT NULL, class_id text NOT NULL, starts_on date NOT NULL,
  version integer NOT NULL CHECK(version>0), action text NOT NULL CHECK(action IN
    ('pause','withdraw','resume','readmit','renew','transfer','end','unanswered','plan-return')),
  effective date NOT NULL, planned_return date, target_class text, target_start date,
  reason text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,actor,command), UNIQUE(org,student,class_id,starts_on,version),
  FOREIGN KEY(org,actor,command) REFERENCES school.registration_commands,
  FOREIGN KEY(org,student,class_id,starts_on) REFERENCES school.enrollments,
  FOREIGN KEY(org,student,target_class,target_start) REFERENCES school.enrollments,
  CHECK ((target_class IS NULL)=(target_start IS NULL))
);
CREATE UNIQUE INDEX enrollment_one_successor ON school.enrollment_changes(org,student,class_id,starts_on)
  WHERE target_start IS NOT NULL;
-- A transfer / renewal / return from leave retains the course. Readmission starts a new course.
CREATE TABLE school.enrollment_lineages (
  org text NOT NULL DEFAULT current_setting('school.org'), student text NOT NULL, class_id text NOT NULL, starts_on date NOT NULL,
  origin_class text NOT NULL, origin_start date NOT NULL,
  PRIMARY KEY(org,student,class_id,starts_on),
  FOREIGN KEY(org,student,class_id,starts_on) REFERENCES school.enrollments,
  FOREIGN KEY(org,student,origin_class,origin_start) REFERENCES school.enrollments
);
CREATE TABLE school.enrollment_followups (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
  actor text NOT NULL DEFAULT current_setting('school.actor'), command uuid NOT NULL, payload jsonb NOT NULL,
  student text NOT NULL, origin_class text NOT NULL, origin_start date NOT NULL, basis text NOT NULL
    CHECK(basis IN ('manual','two-lessons','return')), due date NOT NULL,
  owner text NOT NULL, status text NOT NULL CHECK(status IN ('assigned','contacted','done')),
  reason text NOT NULL, consultation uuid, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id,version), UNIQUE(org,actor,command),
  FOREIGN KEY(org,student,origin_class,origin_start) REFERENCES school.enrollments,
  FOREIGN KEY(org,owner) REFERENCES school.memberships, FOREIGN KEY(org,actor) REFERENCES school.memberships,
  FOREIGN KEY(org,student,consultation) REFERENCES school.consultations(org,student,id)
);
CREATE UNIQUE INDEX enrollment_single_review ON school.enrollment_followups(org,student,origin_class,origin_start,basis,due)
  WHERE version=1;
CREATE INDEX enrollment_student_tasks ON school.enrollment_followups(org,student,id,version DESC);
CREATE TABLE school.sibling_changes (
  org text NOT NULL DEFAULT current_setting('school.org'), first_student text NOT NULL, second_student text NOT NULL,
  version integer NOT NULL CHECK(version>0), linked boolean NOT NULL, reason text NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), command uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(org,first_student,second_student,version),
  UNIQUE(org,actor,command), CHECK(first_student<second_student),
  FOREIGN KEY(org,first_student) REFERENCES school.students, FOREIGN KEY(org,second_student) REFERENCES school.students,
  FOREIGN KEY(org,actor,command) REFERENCES school.registration_commands
);
DO $policies$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['enrollment_changes','enrollment_lineages','enrollment_followups','sibling_changes'] LOOP
    EXECUTE format('ALTER TABLE school.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY operator ON school.%I TO staff_app USING
       (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'')',t);
    EXECUTE format('GRANT SELECT,INSERT ON school.%I TO staff_app',t);
  END LOOP;
END $policies$;
