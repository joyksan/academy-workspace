CREATE TABLE school.inquiries (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL, contact text NOT NULL, contact_key text NOT NULL, course text NOT NULL,
  source text NOT NULL, owner text NOT NULL, next_on date, exam_on date, exam_result text NOT NULL DEFAULT '',
  stage text NOT NULL DEFAULT 'inquiry' CHECK(stage IN ('inquiry','scheduled','tested','consult','pending','hold','registered')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  student text, conversion jsonb,
  PRIMARY KEY(org,id), FOREIGN KEY(org,owner) REFERENCES school.memberships,
  FOREIGN KEY(org,student) REFERENCES school.students,
  CHECK((stage='registered')=(student IS NOT NULL) AND (student IS NULL)=(conversion IS NULL))
);
CREATE INDEX inquiry_contact ON school.inquiries(org,contact_key);
CREATE INDEX inquiry_name ON school.inquiries(org,name);
CREATE TABLE school.inquiry_events (
  org text NOT NULL DEFAULT current_setting('school.org'), inquiry uuid NOT NULL, version integer NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), happened timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid, kind text NOT NULL,
  note text NOT NULL, changes jsonb NOT NULL, PRIMARY KEY(org,inquiry,version),
  FOREIGN KEY(org,inquiry) REFERENCES school.inquiries, FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.inquiry_commands (
  org text NOT NULL DEFAULT current_setting('school.org'), actor text NOT NULL DEFAULT current_setting('school.actor'),
  key uuid NOT NULL, payload jsonb NOT NULL, inquiry uuid NOT NULL, PRIMARY KEY(org,actor,key),
  FOREIGN KEY(org,inquiry) REFERENCES school.inquiries DEFERRABLE INITIALLY DEFERRED
);
DO $policies$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inquiries','inquiry_events','inquiry_commands'] LOOP
    EXECUTE format('ALTER TABLE school.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY operator ON school.%I TO staff_app USING
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'')',t);
  END LOOP;
END $policies$;
CREATE POLICY own_command ON school.inquiry_commands AS RESTRICTIVE TO staff_app USING(actor=current_setting('school.actor',true));
GRANT SELECT,INSERT ON school.inquiries,school.inquiry_commands,school.inquiry_events TO staff_app;
GRANT UPDATE(owner,next_on,exam_on,exam_result,stage,version,student,conversion) ON school.inquiries TO staff_app;
