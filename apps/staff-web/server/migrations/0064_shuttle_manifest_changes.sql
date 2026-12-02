CREATE TABLE school.shuttle_manifest_changes (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL,
  run uuid NOT NULL,
  student text NOT NULL,
  route_version uuid NOT NULL,
  revision int NOT NULL CHECK(revision>0),
  stop uuid,
  reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 200),
  recorded_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,id), UNIQUE(org,run,student,revision),
  FOREIGN KEY(org,run,student) REFERENCES school.shuttle_manifest(org,run,student),
  FOREIGN KEY(org,run,route_version) REFERENCES school.shuttle_runs(org,id,route_version),
  FOREIGN KEY(org,route_version,stop) REFERENCES school.shuttle_stops,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
ALTER TABLE school.shuttle_manifest_changes ENABLE ROW LEVEL SECURITY;
CREATE POLICY operator_read ON school.shuttle_manifest_changes FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY operator_append ON school.shuttle_manifest_changes FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
   AND actor=current_setting('school.actor',true));
CREATE POLICY driver_read ON school.shuttle_manifest_changes FOR SELECT TO staff_app USING
  (school.is_assigned_shuttle_driver(org,run));
GRANT SELECT, INSERT ON school.shuttle_manifest_changes TO staff_app;

CREATE VIEW school.shuttle_current_manifest WITH (security_invoker=true) AS
  SELECT m.org,m.id,m.run,m.route_version,m.student,
    CASE WHEN c.revision IS NULL THEN m.stop ELSE c.stop END AS stop,
    coalesce(c.reason,m.reason) AS reason, coalesce(c.revision,0) AS revision
  FROM school.shuttle_manifest m
  LEFT JOIN LATERAL (SELECT revision,stop,reason FROM school.shuttle_manifest_changes c
    WHERE (c.org,c.run,c.student)=(m.org,m.run,m.student) ORDER BY c.revision DESC LIMIT 1) c ON true;
GRANT SELECT ON school.shuttle_current_manifest TO staff_app;

CREATE OR REPLACE FUNCTION school.portal_shuttle(p_account text,p_org text,p_student text,p_day date)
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
      ) AS entry FROM school.shuttle_current_manifest m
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
