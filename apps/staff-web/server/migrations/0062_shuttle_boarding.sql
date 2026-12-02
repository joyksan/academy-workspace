CREATE TABLE school.shuttle_run_driver_versions (
  org text NOT NULL DEFAULT current_setting('school.org'),
  run uuid NOT NULL,
  id uuid NOT NULL,
  revision int NOT NULL CHECK(revision>0),
  driver text,
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,id), UNIQUE(org,run,revision),
  FOREIGN KEY(org,run) REFERENCES school.shuttle_runs,
  FOREIGN KEY(org,driver) REFERENCES school.memberships,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.shuttle_run_closures (
  org text NOT NULL DEFAULT current_setting('school.org'),
  run uuid NOT NULL,
  id uuid NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,run), UNIQUE(org,id),
  FOREIGN KEY(org,run) REFERENCES school.shuttle_runs,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.shuttle_boardings (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL,
  run uuid NOT NULL,
  student text NOT NULL,
  route_version uuid NOT NULL,
  stop uuid NOT NULL,
  action text NOT NULL CHECK(action IN ('board','alight')),
  received_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,id), UNIQUE(org,run,student,action),
  FOREIGN KEY(org,run,student) REFERENCES school.shuttle_manifest(org,run,student),
  FOREIGN KEY(org,run,route_version) REFERENCES school.shuttle_runs(org,id,route_version),
  FOREIGN KEY(org,route_version,stop) REFERENCES school.shuttle_stops,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
DO $policy$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['shuttle_run_driver_versions','shuttle_run_closures','shuttle_boardings'] LOOP
    EXECUTE format('ALTER TABLE school.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY operator_read ON school.%I FOR SELECT TO staff_app USING
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'')',t);
    EXECUTE format('CREATE POLICY operator_append ON school.%I FOR INSERT TO staff_app WITH CHECK
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator''
       AND actor=current_setting(''school.actor'',true))',t);
    EXECUTE format('GRANT SELECT, INSERT ON school.%I TO staff_app',t);
  END LOOP;
END $policy$;

CREATE FUNCTION school.is_assigned_shuttle_driver(p_org text,p_run uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT COALESCE(p_org=current_setting('school.org',true) AND
    (SELECT a.driver FROM school.shuttle_run_driver_versions a WHERE (a.org,a.run)=(p_org,p_run)
      ORDER BY a.revision DESC LIMIT 1)=current_setting('school.actor',true)
    AND NOT EXISTS(SELECT FROM school.shuttle_run_closures c WHERE (c.org,c.run)=(p_org,p_run)),false)
$$;
REVOKE ALL ON FUNCTION school.is_assigned_shuttle_driver(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.is_assigned_shuttle_driver(text,uuid) TO staff_app;

CREATE POLICY driver_read ON school.shuttle_runs FOR SELECT TO staff_app USING (school.is_assigned_shuttle_driver(org,id));
CREATE POLICY driver_read ON school.shuttle_manifest FOR SELECT TO staff_app USING (school.is_assigned_shuttle_driver(org,run));
CREATE POLICY driver_read ON school.shuttle_boardings FOR SELECT TO staff_app USING (school.is_assigned_shuttle_driver(org,run));
CREATE POLICY driver_append ON school.shuttle_boardings FOR INSERT TO staff_app WITH CHECK
  (school.is_assigned_shuttle_driver(org,run) AND actor=current_setting('school.actor',true));
CREATE POLICY driver_read ON school.shuttle_stops FOR SELECT TO staff_app USING
  (EXISTS(SELECT FROM school.shuttle_runs r WHERE (r.org,r.route_version)=(shuttle_stops.org,shuttle_stops.route_version)
    AND school.is_assigned_shuttle_driver(r.org,r.id)));
