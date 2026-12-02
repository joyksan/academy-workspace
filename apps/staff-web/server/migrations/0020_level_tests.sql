CREATE TABLE school.level_test_sessions (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
  day date NOT NULL, starts_at time NOT NULL, capacity integer NOT NULL CHECK(capacity > 0),
  sections jsonb NOT NULL CHECK(jsonb_typeof(sections)='array' AND jsonb_array_length(sections)>0),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), FOREIGN KEY(org,actor) REFERENCES school.memberships
);

CREATE TABLE school.level_test_entries (
  org text NOT NULL DEFAULT current_setting('school.org'),
  session_id uuid NOT NULL, inquiry uuid NOT NULL, version integer NOT NULL CHECK(version > 0),
  status text NOT NULL CHECK(status IN ('reserved','cancelled','attended','absent','graded')),
  scores jsonb NOT NULL CHECK(jsonb_typeof(scores)='object' AND (status='graded')=(scores<>'{}'::jsonb)),
  note text NOT NULL CHECK(length(note)<=2000),
  actor text NOT NULL DEFAULT current_setting('school.actor'), command uuid NOT NULL,
  happened timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,session_id,inquiry,version), UNIQUE(org,actor,command),
  FOREIGN KEY(org,session_id) REFERENCES school.level_test_sessions,
  FOREIGN KEY(org,inquiry) REFERENCES school.inquiries, FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE INDEX level_test_by_inquiry ON school.level_test_entries(org,inquiry,session_id,version DESC);

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['level_test_sessions','level_test_entries'] LOOP
    EXECUTE format('ALTER TABLE school.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY operator ON school.%I TO staff_app USING
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'')
      WITH CHECK (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator''
        AND actor=current_setting(''school.actor'',true))',t);
  END LOOP;
END $$;
GRANT SELECT,INSERT ON school.level_test_sessions,school.level_test_entries TO staff_app;
-- PostgreSQL requires an UPDATE privilege on the session for SELECT FOR UPDATE.
GRANT UPDATE(id) ON school.level_test_sessions TO staff_app;
CREATE VIEW school.current_level_test_entries WITH (security_invoker=true) AS
  SELECT DISTINCT ON (org,session_id,inquiry) * FROM school.level_test_entries
  ORDER BY org,session_id,inquiry,version DESC;
GRANT SELECT ON school.current_level_test_entries TO staff_app;
