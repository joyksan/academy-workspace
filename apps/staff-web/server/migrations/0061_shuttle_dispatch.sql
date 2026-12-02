CREATE TABLE school.shuttle_route_versions (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL,
  route_id uuid NOT NULL,
  version int NOT NULL CHECK(version BETWEEN 1 AND 999),
  label text NOT NULL CHECK(length(label) BETWEEN 1 AND 100),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,id), UNIQUE(org,route_id,version),
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.shuttle_stops (
  org text NOT NULL DEFAULT current_setting('school.org'),
  route_version uuid NOT NULL,
  id uuid NOT NULL,
  sequence int NOT NULL CHECK(sequence BETWEEN 1 AND 30),
  label text NOT NULL CHECK(length(label) BETWEEN 1 AND 100),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,route_version,id), UNIQUE(org,route_version,sequence),
  FOREIGN KEY(org,route_version) REFERENCES school.shuttle_route_versions,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.shuttle_runs (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL,
  route_version uuid NOT NULL,
  day date NOT NULL,
  departure time(0) NOT NULL,
  vehicle text NOT NULL CHECK(length(vehicle) BETWEEN 1 AND 80),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,id), UNIQUE(org,id,route_version),
  UNIQUE(org,route_version,day,departure,vehicle),
  FOREIGN KEY(org,route_version) REFERENCES school.shuttle_route_versions,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE INDEX shuttle_runs_by_day ON school.shuttle_runs(org,day,departure,id);
CREATE TABLE school.shuttle_manifest (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL,
  run uuid NOT NULL,
  route_version uuid NOT NULL,
  student text NOT NULL,
  stop uuid NOT NULL,
  reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 200),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,id),
  UNIQUE(org,run,student),
  FOREIGN KEY(org,run,route_version) REFERENCES school.shuttle_runs(org,id,route_version),
  FOREIGN KEY(org,route_version,stop) REFERENCES school.shuttle_stops,
  FOREIGN KEY(org,student) REFERENCES school.students,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
DO $policy$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['shuttle_route_versions','shuttle_stops','shuttle_runs','shuttle_manifest'] LOOP
    EXECUTE format('ALTER TABLE school.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY operator_read ON school.%I FOR SELECT TO staff_app USING
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'')',t);
    EXECUTE format('CREATE POLICY operator_append ON school.%I FOR INSERT TO staff_app WITH CHECK
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator''
       AND actor=current_setting(''school.actor'',true))',t);
    EXECUTE format('GRANT SELECT, INSERT ON school.%I TO staff_app',t);
  END LOOP;
END $policy$;
