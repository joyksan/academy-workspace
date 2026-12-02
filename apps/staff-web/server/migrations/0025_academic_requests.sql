CREATE TABLE school.student_portal_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL, student text NOT NULL, account text NOT NULL REFERENCES staff_auth."user",
  digest text UNIQUE NOT NULL CHECK(length(digest)=64), expires_at timestamptz NOT NULL,
  issued_by text NOT NULL DEFAULT current_setting('school.actor'), issued_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz, revoked_at timestamptz, revoked_by text,
  FOREIGN KEY(org, student) REFERENCES school.students,
  FOREIGN KEY(org, issued_by) REFERENCES school.memberships,
  FOREIGN KEY(org, revoked_by) REFERENCES school.memberships,
  CHECK ((revoked_at IS NULL)=(revoked_by IS NULL))
);
CREATE UNIQUE INDEX student_portal_binding ON school.student_portal_links(org,student) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX student_portal_identity ON school.student_portal_links(org,account) WHERE claimed_at IS NOT NULL AND revoked_at IS NULL;
CREATE TABLE school.guardian_request_grants (
  org text NOT NULL, student text NOT NULL, guardian text NOT NULL, starts_on date NOT NULL,
  allowed boolean NOT NULL, version int NOT NULL CHECK(version>0), updated_by text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,student,guardian,starts_on),
  FOREIGN KEY(org,student,guardian,starts_on) REFERENCES school.guardian_links,
  FOREIGN KEY(org,updated_by) REFERENCES school.memberships
);
CREATE TABLE school.academic_requests (
  org text NOT NULL, id uuid NOT NULL, student text NOT NULL,
  applicant text NOT NULL, channel text NOT NULL CHECK(channel IN ('student','guardian','phone','visit')),
  kind text NOT NULL CHECK(kind IN ('absence','consultation')), day date NOT NULL,
  lesson text, reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 1000),
  state text NOT NULL CHECK(state IN ('submitted','accepted','completed','declined','cancelled')),
  result text NOT NULL DEFAULT '', consultation uuid, version integer NOT NULL CHECK(version>0),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org,id), FOREIGN KEY(org,student) REFERENCES school.students,
  FOREIGN KEY(org,lesson) REFERENCES school.lessons,
  FOREIGN KEY(org,student,consultation) REFERENCES school.consultations,
  CHECK (kind='absence' OR lesson IS NULL), CHECK (kind='consultation' OR consultation IS NULL)
);
CREATE INDEX academic_request_inbox ON school.academic_requests(org,created_at DESC,id);
CREATE INDEX academic_request_owner ON school.academic_requests(org,student,applicant,id);
CREATE TABLE school.academic_request_changes (
  org text NOT NULL, request uuid NOT NULL, revision int NOT NULL, actor text NOT NULL,
  command uuid NOT NULL, payload jsonb NOT NULL, record jsonb NOT NULL, at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org,request,revision), UNIQUE(org,actor,command),
  FOREIGN KEY(org,request) REFERENCES school.academic_requests
);
ALTER TABLE school.student_portal_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.guardian_request_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.academic_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.academic_request_changes ENABLE ROW LEVEL SECURITY;
CREATE POLICY desk ON school.student_portal_links TO staff_app USING(org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY desk ON school.guardian_request_grants TO staff_app USING(org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY desk ON school.academic_requests TO staff_app USING(org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY desk ON school.academic_request_changes TO staff_app USING(org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
GRANT SELECT,INSERT,UPDATE(revoked_at,revoked_by) ON school.student_portal_links TO staff_app;
GRANT SELECT,INSERT,UPDATE(allowed,version,updated_by) ON school.guardian_request_grants TO staff_app;
GRANT SELECT,INSERT,UPDATE(kind,day,lesson,reason,state,result,consultation,version,updated_at) ON school.academic_requests TO staff_app;
GRANT SELECT,INSERT ON school.academic_request_changes TO staff_app;

CREATE FUNCTION school.student_portal_profiles(p_account text)
RETURNS TABLE(org text,academy text,student text,name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT a.org,o.name,a.student,s.name FROM school.student_portal_links a
  JOIN school.students s ON (s.org,s.id)=(a.org,a.student)
  JOIN school.organizations o ON o.id=a.org AND o.active
  WHERE a.account=p_account AND a.claimed_at IS NOT NULL AND a.revoked_at IS NULL
$$;

CREATE FUNCTION school.claim_student_portal(p_account text,p_digest text,p_limit_org text)
RETURNS TABLE(org text,student text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE target school.student_portal_links; BEGIN
  SELECT a.* INTO target FROM school.student_portal_links a WHERE a.digest=p_digest AND a.account=p_account
    AND (p_limit_org IS NULL OR a.org=p_limit_org);
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(target.org,target.student)::text,453));
  PERFORM 1 FROM school.organizations o WHERE o.id=target.org AND o.active FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY UPDATE school.student_portal_links a SET claimed_at=clock_timestamp()
    WHERE a.id=target.id AND a.claimed_at IS NULL AND a.revoked_at IS NULL AND a.expires_at>clock_timestamp()
    RETURNING a.org,a.student;
END $fn$;

-- Hold the exact account, relationship, purpose grant and organization until this transaction ends.
CREATE FUNCTION school.lock_academic_applicant(p_account text,p_org text,p_student text,p_role text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
  IF p_role='student' THEN
    PERFORM 1 FROM school.student_portal_links a JOIN school.organizations o ON o.id=a.org AND o.active
      WHERE a.org=p_org AND a.student=p_student AND a.account=p_account AND a.claimed_at IS NOT NULL AND a.revoked_at IS NULL FOR SHARE OF a,o;
  ELSIF p_role='guardian' THEN
    PERFORM 1 FROM school.guardian_accounts a JOIN school.organizations o ON o.id=a.org AND o.active
      JOIN school.guardian_links g ON (g.org,g.guardian)=(a.org,a.guardian)
      JOIN school.guardian_request_grants p ON (p.org,p.student,p.guardian,p.starts_on)=(g.org,g.student,g.guardian,g.starts_on)
      WHERE a.org=p_org AND g.student=p_student AND a.account=p_account AND a.ended_at IS NULL AND p.allowed
        AND g.starts_on <= (now() AT TIME ZONE 'Asia/Seoul')::date
        AND (g.ends_on IS NULL OR g.ends_on>(now() AT TIME ZONE 'Asia/Seoul')::date) FOR SHARE OF o,a,g,p;
  ELSE RETURN false;
  END IF;
  RETURN FOUND;
END $fn$;
CREATE POLICY applicant ON school.academic_requests TO staff_app USING (
  org=current_setting('portal.request_org',true) AND student=current_setting('portal.request_student',true)
  AND applicant=current_setting('portal.request_actor',true));
CREATE POLICY applicant ON school.academic_request_changes TO staff_app USING (
  org=current_setting('portal.request_org',true) AND actor=current_setting('portal.request_actor',true)
  AND EXISTS(SELECT FROM school.academic_requests a WHERE (a.org,a.id)=(academic_request_changes.org,academic_request_changes.request)));

CREATE FUNCTION school.applicant_lessons(p_org text,p_student text,p_day date)
RETURNS TABLE(id text,name text,"startsAt" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT l.id,c.name,to_char(l.starts_at,'HH24:MI') FROM school.lessons l
  JOIN school.classes c ON (c.org,c.id)=(l.org,l.class_id)
  WHERE l.org=p_org AND l.day=p_day AND (
    (p_org=current_setting('school.org',true) AND current_setting('school.role',true)='operator')
    OR (p_org=current_setting('portal.request_org',true) AND p_student=current_setting('portal.request_student',true)))
    AND EXISTS(SELECT FROM school.lesson_student_ids(l.org,l.id) m WHERE m.student=p_student)
  ORDER BY l.starts_at,c.name,l.id
$$;
CREATE FUNCTION school.student_portal_reports(p_account text,p_org text,p_student text,p_report uuid)
RETURNS TABLE(id uuid,version int,period text,start text,"publishedAt" timestamptz,snapshot jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT r.id,r.version,r.period,r.starts_on::text,r.published_at,CASE WHEN p_report IS NOT NULL THEN r.snapshot END
  FROM school.learning_reports r
  WHERE (r.org,r.student)=(p_org,p_student) AND (p_report IS NULL OR r.id=p_report)
    AND EXISTS(SELECT FROM school.student_portal_profiles(p_account) p WHERE (p.org,p.student)=(p_org,p_student))
    AND NOT EXISTS(SELECT FROM school.learning_withdrawals w WHERE (w.org,w.report)=(r.org,r.id))
  ORDER BY r.starts_on DESC,r.published_at DESC
$$;
REVOKE ALL ON FUNCTION school.student_portal_profiles(text),school.claim_student_portal(text,text,text),
  school.lock_academic_applicant(text,text,text,text),school.applicant_lessons(text,text,date),school.student_portal_reports(text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.student_portal_profiles(text),school.claim_student_portal(text,text,text),
  school.lock_academic_applicant(text,text,text,text),school.applicant_lessons(text,text,date),school.student_portal_reports(text,text,text,uuid) TO staff_app;

CREATE FUNCTION school.guardian_request_profiles(p_account text)
RETURNS TABLE(org text,academy text,student text,name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT DISTINCT a.org,o.name,g.student,s.name FROM school.guardian_accounts a
  JOIN school.organizations o ON o.id=a.org AND o.active
  JOIN school.guardian_links g ON (g.org,g.guardian)=(a.org,a.guardian)
  JOIN school.students s ON (s.org,s.id)=(g.org,g.student)
  JOIN school.guardian_request_grants p ON (p.org,p.student,p.guardian,p.starts_on)=(g.org,g.student,g.guardian,g.starts_on)
  WHERE a.account=p_account AND a.ended_at IS NULL AND p.allowed
    AND g.starts_on<=(now() AT TIME ZONE 'Asia/Seoul')::date
    AND (g.ends_on IS NULL OR g.ends_on>(now() AT TIME ZONE 'Asia/Seoul')::date)
$$;
REVOKE ALL ON FUNCTION school.guardian_request_profiles(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.guardian_request_profiles(text) TO staff_app;

CREATE FUNCTION school.lock_request_lesson(p_org text,p_student text,p_day date,p_lesson text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT coalesce((p_org=current_setting('school.org',true) AND current_setting('school.role',true)='operator')
    OR (p_org=current_setting('portal.request_org',true) AND p_student=current_setting('portal.request_student',true)),false) THEN RETURN false; END IF;
  PERFORM 1 FROM school.lessons l WHERE (l.org,l.id,l.day)=(p_org,p_lesson,p_day) FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN EXISTS (SELECT FROM school.lesson_student_ids(p_org,p_lesson) r WHERE r.student=p_student);
END $$;
REVOKE ALL ON FUNCTION school.lock_request_lesson(text,text,date,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.lock_request_lesson(text,text,date,text) TO staff_app;
