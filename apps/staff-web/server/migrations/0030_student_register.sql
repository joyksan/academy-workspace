CREATE TABLE school.register_profiles (
  org text NOT NULL DEFAULT current_setting('school.org'), student text NOT NULL, version integer NOT NULL CHECK(version>0),
  actor text NOT NULL DEFAULT current_setting('school.actor'), command uuid NOT NULL, reason text NOT NULL,
  profile jsonb NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(), request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,student,version), UNIQUE(org,actor,command),
  FOREIGN KEY(org,student) REFERENCES school.students, FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.register_issues (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, class_id text NOT NULL,
  subject text NOT NULL CHECK(length(subject)>0), day date NOT NULL, version integer NOT NULL CHECK(version>0),
  actor text NOT NULL DEFAULT current_setting('school.actor'), command uuid NOT NULL, reason text NOT NULL,
  snapshot jsonb NOT NULL, digest text NOT NULL, pdf bytea NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid, issuer_name text NOT NULL,
  PRIMARY KEY(org,id), UNIQUE(org,actor,command), UNIQUE(org,class_id,subject,day,version),
  FOREIGN KEY(org,class_id) REFERENCES school.classes, FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.register_access (
  org text NOT NULL DEFAULT current_setting('school.org'), issue uuid, student text, class_id text, day date, subject text, action text NOT NULL CHECK(action IN ('view','download','preview','source')),
  actor text NOT NULL DEFAULT current_setting('school.actor'), request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  at timestamptz NOT NULL DEFAULT clock_timestamp(), FOREIGN KEY(org,issue) REFERENCES school.register_issues,
  FOREIGN KEY(org,student) REFERENCES school.students, FOREIGN KEY(org,class_id) REFERENCES school.classes,
  CHECK ((issue IS NOT NULL)=(action IN ('view','download')) AND (student IS NOT NULL)=(action='source') AND (class_id IS NOT NULL)=(action='preview')),
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE INDEX register_access_issue ON school.register_access(org,issue,at DESC);
CREATE TABLE school.register_print_permissions (
  org text NOT NULL DEFAULT current_setting('school.org'), employee text NOT NULL, version integer NOT NULL CHECK(version>0), allowed boolean NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), reason text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,employee,version), FOREIGN KEY(org,employee) REFERENCES school.memberships, FOREIGN KEY(org,actor) REFERENCES school.memberships,
  CHECK(employee<>actor)
);
DO $policies$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['register_profiles','register_issues','register_access','register_print_permissions'] LOOP
    EXECUTE format('ALTER TABLE school.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY operator ON school.%I TO staff_app USING (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'') WITH CHECK
        (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'' AND actor=current_setting(''school.actor''))',t);
    EXECUTE format('GRANT SELECT,INSERT ON school.%I TO staff_app',t);
  END LOOP;
END $policies$;
