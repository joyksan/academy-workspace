CREATE TABLE school.exam_assignments(
  org text NOT NULL DEFAULT current_setting('school.org'), session_id uuid NOT NULL, actor text NOT NULL, allowed boolean NOT NULL,
  version int NOT NULL, PRIMARY KEY(org,session_id,actor), FOREIGN KEY(org,session_id) REFERENCES school.level_test_sessions,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE FUNCTION school.exam_assigned(p_session uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS(SELECT FROM school.exam_assignments a WHERE a.org=current_setting('school.org',true) AND a.session_id=p_session
   AND a.actor=current_setting('school.actor',true) AND a.allowed AND current_setting('school.role',true) IN ('teacher','assistant'))
$$;
CREATE FUNCTION school.exam_candidate(p_session uuid,p_inquiry uuid) RETURNS TABLE(name text,stage text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT i.name,i.stage FROM school.inquiries i WHERE i.org=current_setting('school.org',true) AND i.id=p_inquiry
    AND (current_setting('school.role',true)='operator' OR (school.exam_assigned(p_session) AND EXISTS
     (SELECT FROM school.level_test_entries e WHERE (e.org,e.inquiry,e.session_id)=(i.org,i.id,p_session))))
$$;
REVOKE ALL ON FUNCTION school.exam_assigned(uuid),school.exam_candidate(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.exam_assigned(uuid),school.exam_candidate(uuid,uuid) TO staff_app;
ALTER TABLE school.exam_assignments ENABLE ROW LEVEL SECURITY;
CREATE POLICY desk ON school.exam_assignments TO staff_app USING(org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY self ON school.exam_assignments FOR SELECT TO staff_app USING(org=current_setting('school.org',true) AND actor=current_setting('school.actor',true));
GRANT SELECT,INSERT,UPDATE(allowed,version) ON school.exam_assignments TO staff_app;
CREATE POLICY examiner ON school.level_test_sessions TO staff_app USING(org=current_setting('school.org',true) AND school.exam_assigned(id)) WITH CHECK(false);
CREATE POLICY examiner ON school.level_test_entries TO staff_app USING(org=current_setting('school.org',true) AND school.exam_assigned(session_id))
 WITH CHECK(org=current_setting('school.org',true) AND school.exam_assigned(session_id) AND actor=current_setting('school.actor',true) AND status IN ('graded','attended','absent'));
CREATE TABLE school.exam_releases (
  org text NOT NULL DEFAULT current_setting('school.org'), session_id uuid NOT NULL, inquiry uuid NOT NULL,
  version int NOT NULL, source int NOT NULL, account text NOT NULL REFERENCES staff_auth."user",
  role text NOT NULL CHECK(role IN ('student','guardian','candidate')), allowed boolean NOT NULL, scores jsonb NOT NULL, identity_key text NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(), command uuid NOT NULL,
  PRIMARY KEY(org,session_id,inquiry,account,role,version), UNIQUE(org,actor,command),
  FOREIGN KEY(org,session_id,inquiry,source) REFERENCES school.level_test_entries, FOREIGN KEY(org,actor) REFERENCES school.memberships
);
ALTER TABLE school.exam_releases ENABLE ROW LEVEL SECURITY;
CREATE POLICY desk ON school.exam_releases TO staff_app USING(org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
GRANT SELECT,INSERT ON school.exam_releases TO staff_app;
CREATE FUNCTION school.portal_exam_releases(p_account text,p_role text,p_org text)
RETURNS TABLE(org text,academy text,session uuid,inquiry uuid,title text,day text,student text,name text,version int,source int,scores jsonb)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
  WITH latest AS (
    SELECT DISTINCT ON(r.org,r.session_id,r.inquiry) r.* FROM school.exam_releases r
    WHERE r.account=p_account AND r.role=p_role AND (p_org IS NULL OR r.org=p_org)
    ORDER BY r.org,r.session_id,r.inquiry,r.version DESC
  ) SELECT r.org,o.name,r.session_id,r.inquiry,s.name,s.day::text,i.student,i.name,r.version,r.source,r.scores FROM latest r
    JOIN school.level_test_sessions s ON(s.org,s.id)=(r.org,r.session_id)
    JOIN school.organizations o ON o.id=r.org AND o.active JOIN school.inquiries i ON(i.org,i.id)=(r.org,r.inquiry)
    WHERE r.allowed AND r.identity_key=school.lock_admission_identity(p_account,r.org,i.student,p_role)
    ORDER BY s.day DESC,s.name,i.name
$$;
REVOKE ALL ON FUNCTION school.portal_exam_releases(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.portal_exam_releases(text,text,text) TO staff_app;
CREATE FUNCTION school.lock_exam_assignment(p_session uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  PERFORM 1 FROM school.exam_assignments WHERE org=current_setting('school.org',true) AND session_id=p_session
    AND actor=current_setting('school.actor',true) AND allowed AND current_setting('school.role',true) IN ('teacher','assistant') FOR SHARE;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION school.lock_exam_assignment(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.lock_exam_assignment(uuid) TO staff_app;
CREATE FUNCTION school.exam_release_target(p_inquiry uuid,p_account text,p_role text) RETURNS text LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT school.lock_admission_identity(p_account,i.org,i.student,p_role) FROM school.inquiries i WHERE i.org=current_setting('school.org',true) AND i.id=p_inquiry
   AND current_setting('school.role',true)='operator'
$$;
REVOKE ALL ON FUNCTION school.exam_release_target(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.exam_release_target(uuid,text,text) TO staff_app;
