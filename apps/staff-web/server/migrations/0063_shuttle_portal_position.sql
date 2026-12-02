CREATE TABLE school.shuttle_latest_position (
  org text NOT NULL DEFAULT current_setting('school.org'),
  run uuid NOT NULL,
  measured_at timestamptz(3) NOT NULL,
  received_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  latitude numeric(9,6) NOT NULL CHECK(latitude BETWEEN -90 AND 90),
  longitude numeric(9,6) NOT NULL CHECK(longitude BETWEEN -180 AND 180),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,run),
  FOREIGN KEY(org,run) REFERENCES school.shuttle_runs,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
ALTER TABLE school.shuttle_latest_position ENABLE ROW LEVEL SECURITY;
CREATE POLICY driver_read ON school.shuttle_latest_position FOR SELECT TO staff_app USING
  (school.is_assigned_shuttle_driver(org,run));
CREATE POLICY driver_append ON school.shuttle_latest_position FOR INSERT TO staff_app WITH CHECK
  (school.is_assigned_shuttle_driver(org,run) AND actor=current_setting('school.actor',true));
CREATE POLICY driver_replace ON school.shuttle_latest_position FOR UPDATE TO staff_app USING
  (school.is_assigned_shuttle_driver(org,run)) WITH CHECK
  (school.is_assigned_shuttle_driver(org,run) AND actor=current_setting('school.actor',true));
GRANT SELECT, INSERT, UPDATE ON school.shuttle_latest_position TO staff_app;

CREATE FUNCTION school.portal_shuttle(p_account text,p_org text,p_student text,p_day date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN EXISTS (SELECT FROM school.portal_children(p_account) a
    WHERE (a.org,a.student)=(p_org,p_student) AND a.learning)
  THEN (
    SELECT jsonb_build_object('rows',coalesce(jsonb_agg(q.entry ORDER BY q.departure,q.run),'[]'::jsonb))
    FROM (
      SELECT r.departure,r.id AS run,jsonb_build_object(
        'route',v.label,'departure',to_char(r.departure,'HH24:MI'),'stop',s.label,
        'state',CASE WHEN c.run IS NOT NULL THEN 'closed' WHEN p.run IS NULL THEN 'unavailable'
          WHEN p.measured_at < statement_timestamp()-interval '120 seconds' THEN 'stale' ELSE 'fresh' END,
        'measuredAt',CASE WHEN c.run IS NULL THEN p.measured_at END,
        'position',CASE WHEN c.run IS NULL AND p.measured_at >= statement_timestamp()-interval '120 seconds'
          THEN jsonb_build_object('latitude',p.latitude,'longitude',p.longitude) END
      ) AS entry FROM school.shuttle_manifest m
      JOIN school.shuttle_runs r ON (r.org,r.id)=(m.org,m.run)
      JOIN school.shuttle_route_versions v ON (v.org,v.id)=(r.org,r.route_version)
      JOIN school.shuttle_stops s ON (s.org,s.route_version,s.id)=(m.org,m.route_version,m.stop)
      LEFT JOIN school.shuttle_latest_position p ON (p.org,p.run)=(r.org,r.id)
      LEFT JOIN school.shuttle_run_closures c ON (c.org,c.run)=(r.org,r.id)
      WHERE (m.org,m.student,r.day)=(p_org,p_student,p_day)
      ORDER BY r.departure,r.id LIMIT 50
    ) q
  ) END
$$;
REVOKE ALL ON FUNCTION school.portal_shuttle(text,text,text,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.portal_shuttle(text,text,text,date) TO staff_app;
