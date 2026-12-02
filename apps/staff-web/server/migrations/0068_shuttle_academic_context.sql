ALTER TABLE school.shuttle_manifest ADD COLUMN academic_basis jsonb NOT NULL DEFAULT '[]'::jsonb
  CHECK(jsonb_typeof(academic_basis)='array');
ALTER TABLE school.shuttle_manifest_changes ADD COLUMN academic_basis jsonb NOT NULL DEFAULT '[]'::jsonb
  CHECK(jsonb_typeof(academic_basis)='array'), ADD COLUMN academic_token text CHECK(academic_token ~ '^[0-9a-f]{32}$');

CREATE FUNCTION school.shuttle_academic_basis(p_org text,p_student text,p_day date)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('kind',x.kind,'key',x.key,'version',x.version)
    ORDER BY x.kind,x.key),'[]'::jsonb)
  FROM (
    SELECT 'absence'::text AS kind,a.id::text AS key,a.version
      FROM school.academic_requests a WHERE (a.org,a.student,a.day)=(p_org,p_student,p_day)
      AND a.kind='absence' AND a.state IN ('accepted','completed')
    UNION ALL
    SELECT 'makeup'::text,m.source_lesson,m.version FROM school.makeup_cases m
      JOIN school.lessons l ON (m.org,m.target_lesson)=(l.org,l.id)
      WHERE (m.org,m.student,l.day)=(p_org,p_student,p_day) AND m.mode='session'
      AND m.status IN ('planned','completed') AND l.cancelled_at IS NULL
  ) x
  WHERE p_org=current_setting('school.org',true) AND current_setting('school.role',true)='operator';
$$;
REVOKE ALL ON FUNCTION school.shuttle_academic_basis(text,text,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.shuttle_academic_basis(text,text,date) TO staff_app;

CREATE OR REPLACE VIEW school.shuttle_current_manifest WITH (security_invoker=true) AS
  SELECT m.org,m.id,m.run,m.route_version,m.student,
    CASE WHEN c.revision IS NULL THEN m.stop ELSE c.stop END AS stop,
    coalesce(c.reason,m.reason) AS reason, coalesce(c.revision,0) AS revision,
    coalesce(c.academic_basis,m.academic_basis) AS academic_basis
  FROM school.shuttle_manifest m
  LEFT JOIN LATERAL (SELECT revision,stop,reason,academic_basis FROM school.shuttle_manifest_changes c
    WHERE (c.org,c.run,c.student)=(m.org,m.run,m.student) ORDER BY c.revision DESC LIMIT 1) c ON true;
