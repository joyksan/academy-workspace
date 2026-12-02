-- A release of an individual document or result adds its own purpose grant at the call site.
-- Admission applicants do not inherit access after a pre-registration inquiry becomes a student.
CREATE FUNCTION school.lock_admission_identity(p_account text,p_org text,p_student text,p_role text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE identity_key text; BEGIN
  PERFORM 1 FROM school.organizations WHERE id=p_org AND active FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_student IS NULL THEN RETURN CASE WHEN p_role='candidate' THEN p_account END; END IF;
  IF p_role='student' THEN
    SELECT id::text INTO identity_key FROM school.student_portal_links WHERE org=p_org AND student=p_student AND account=p_account
      AND claimed_at IS NOT NULL AND revoked_at IS NULL FOR SHARE;
  ELSIF p_role='guardian' THEN
    SELECT jsonb_build_array(a.id,l.guardian,l.starts_on)::text INTO identity_key FROM school.guardian_accounts a JOIN school.guardian_links l ON (l.org,l.guardian)=(a.org,a.guardian)
    WHERE a.org=p_org AND a.account=p_account AND a.ended_at IS NULL AND l.student=p_student AND
      l.starts_on<=(now() AT TIME ZONE 'Asia/Seoul')::date AND (l.ends_on IS NULL OR l.ends_on>(now() AT TIME ZONE 'Asia/Seoul')::date)
    ORDER BY l.starts_on DESC LIMIT 1 FOR SHARE OF a,l;
  ELSE RETURN NULL;
  END IF;
  RETURN identity_key;
END $$;
REVOKE ALL ON FUNCTION school.lock_admission_identity(text,text,text,text) FROM PUBLIC;

CREATE TABLE school.evidence_cases (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('admission','scholarship')),
  inquiry uuid, student text, title text NOT NULL, required_form text NOT NULL, channel text NOT NULL CHECK(channel IN ('online','onsite','either')),
  initial_due date, keep_until date, creator text NOT NULL DEFAULT current_setting('school.actor'), custodian text NOT NULL DEFAULT current_setting('school.actor'), reviewer text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org,id), FOREIGN KEY(org,inquiry) REFERENCES school.inquiries, FOREIGN KEY(org,student) REFERENCES school.students,
  FOREIGN KEY(org,creator) REFERENCES school.memberships, FOREIGN KEY(org,custodian) REFERENCES school.memberships, FOREIGN KEY(org,reviewer) REFERENCES school.memberships,
  CHECK(num_nonnulls(inquiry,student)=1)
);
CREATE TABLE school.evidence_accounts (
  org text NOT NULL, case_id uuid NOT NULL, account text NOT NULL REFERENCES staff_auth."user",
  role text NOT NULL CHECK(role IN ('candidate','student','guardian')), allowed boolean NOT NULL, version int NOT NULL, identity_key text NOT NULL,
  PRIMARY KEY(org,case_id,account,role), FOREIGN KEY(org,case_id) REFERENCES school.evidence_cases
);
CREATE TABLE school.evidence_files (
  org text NOT NULL, case_id uuid NOT NULL, file uuid NOT NULL, name text NOT NULL, format text NOT NULL,
  digest text NOT NULL CHECK(length(digest)=64), bytes bytea CHECK(octet_length(bytes) BETWEEN 1 AND 524288),
  purged_at timestamptz, purged_by text, CHECK((bytes IS NULL)=(purged_at IS NOT NULL) AND (purged_at IS NULL)=(purged_by IS NULL)),
  FOREIGN KEY(org,purged_by) REFERENCES school.memberships,
  PRIMARY KEY(org,case_id,file), FOREIGN KEY(org,case_id) REFERENCES school.evidence_cases
);
CREATE TABLE school.evidence_revisions (
  org text NOT NULL, case_id uuid NOT NULL, version int NOT NULL CHECK(version>0), action text NOT NULL CHECK(action IN ('upload','onsite','supplement','verify')),
  state text NOT NULL CHECK(state IN ('submitted','supplement','verified')), file uuid, note text NOT NULL, due date, actor text NOT NULL,
  command uuid NOT NULL, signature text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,case_id,version), UNIQUE(org,case_id,actor,command), FOREIGN KEY(org,case_id) REFERENCES school.evidence_cases,
  FOREIGN KEY(org,case_id,file) REFERENCES school.evidence_files
);
CREATE TABLE school.evidence_decisions (
  org text NOT NULL, decision uuid NOT NULL, version int NOT NULL, kind text NOT NULL CHECK(kind IN ('admission','scholarship')),
  case_id uuid NOT NULL, basis int NOT NULL, student text, invoice uuid, class_id text, enrollment_start date,
  policy text NOT NULL, starts_on date NOT NULL, ends_on date NOT NULL CHECK(ends_on>=starts_on), note text NOT NULL,
  state text NOT NULL CHECK(state IN ('approved','withdrawn')), actor text NOT NULL DEFAULT current_setting('school.actor'),
  command uuid NOT NULL, signature text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,decision,version), UNIQUE(org,actor,command), FOREIGN KEY(org,case_id,basis) REFERENCES school.evidence_revisions,
  FOREIGN KEY(org,student,class_id,enrollment_start) REFERENCES school.enrollments, FOREIGN KEY(org,invoice) REFERENCES billing.invoices(org,id),
  FOREIGN KEY(org,actor) REFERENCES school.memberships,
  CHECK((class_id IS NULL)=(enrollment_start IS NULL))
);
CREATE FUNCTION school.lock_evidence_target(p_account text,p_org text,p_case uuid,p_role text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE target school.evidence_cases; subject text; granted_key text;
BEGIN
  SELECT c.* INTO target FROM school.evidence_cases c JOIN school.evidence_accounts g ON (c.org,c.id)=(g.org,g.case_id)
  WHERE (c.org,c.id)=(p_org,p_case) AND g.account=p_account AND g.role=p_role AND g.allowed FOR SHARE OF c,g;
  IF NOT FOUND THEN RETURN false; END IF;
  IF target.inquiry IS NOT NULL THEN SELECT i.student INTO subject FROM school.inquiries i WHERE (i.org,i.id)=(p_org,target.inquiry) FOR SHARE;
  ELSE subject:=target.student; END IF;
  SELECT g.identity_key INTO granted_key FROM school.evidence_accounts g WHERE (g.org,g.case_id,g.account,g.role)=(p_org,p_case,p_account,p_role);
  RETURN coalesce(granted_key=school.lock_admission_identity(p_account,p_org,subject,p_role),false);
END $$;
CREATE FUNCTION school.evidence_targets(p_account text,p_role text,p_org text)
RETURNS TABLE(org text,id uuid) LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT a.org,a.case_id FROM school.evidence_accounts a WHERE a.account=p_account AND a.role=p_role AND a.allowed
    AND (p_org IS NULL OR a.org=p_org) AND school.lock_evidence_target(p_account,a.org,a.case_id,p_role)
  ORDER BY a.org,a.case_id
$$;
REVOKE ALL ON FUNCTION school.lock_evidence_target(text,text,uuid,text),school.evidence_targets(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.lock_evidence_target(text,text,uuid,text),school.evidence_targets(text,text,text) TO staff_app;
DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['evidence_cases','evidence_accounts','evidence_files','evidence_revisions','evidence_decisions'] LOOP
    EXECUTE format('ALTER TABLE school.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY operating ON school.%I TO staff_app USING
       (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'')',t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['evidence_files','evidence_revisions'] LOOP
    EXECUTE format('CREATE POLICY applicant ON school.%I TO staff_app USING
       (org=current_setting(''evidence.org'',true) AND case_id::text=current_setting(''evidence.case'',true))',t);
  END LOOP;
END $$;
CREATE POLICY applicant ON school.evidence_cases TO staff_app USING(org=current_setting('evidence.org',true) AND id::text=current_setting('evidence.case',true));
CREATE POLICY custody ON school.evidence_files AS RESTRICTIVE TO staff_app USING (
  org=current_setting('evidence.org',true) AND case_id::text=current_setting('evidence.case',true)
  OR EXISTS(SELECT FROM school.evidence_cases c WHERE (c.org,c.id)=(evidence_files.org,evidence_files.case_id)
    AND current_setting('school.actor',true) IN(c.custodian,c.reviewer))
);
GRANT SELECT,INSERT ON school.evidence_cases,school.evidence_files,school.evidence_revisions,school.evidence_decisions TO staff_app;
GRANT SELECT,INSERT,UPDATE(allowed,version,identity_key) ON school.evidence_accounts TO staff_app;
GRANT UPDATE(id) ON school.evidence_cases TO staff_app;
CREATE FUNCTION school.evidence_recipient(p_case uuid,p_account text,p_role text) RETURNS text LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT school.lock_admission_identity(p_account,c.org,coalesce(c.student,i.student),p_role) FROM school.evidence_cases c LEFT JOIN school.inquiries i ON (i.org,i.id)=(c.org,c.inquiry)
 WHERE c.org=current_setting('school.org',true) AND c.id=p_case AND c.custodian=current_setting('school.actor',true)
 AND current_setting('school.role',true)='operator'
$$;
REVOKE ALL ON FUNCTION school.evidence_recipient(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.evidence_recipient(uuid,text,text) TO staff_app;

-- Purge file content only on the custodian's explicit request after the configured Seoul date.
CREATE FUNCTION school.purge_expired_evidence(p_case uuid) RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE target school.evidence_cases; count_files int;
BEGIN
  SELECT c.* INTO target FROM school.evidence_cases c WHERE c.org=current_setting('school.org',true) AND c.id=p_case
    AND current_setting('school.role',true)='operator' AND c.custodian=current_setting('school.actor',true) FOR UPDATE;
  IF NOT FOUND OR target.keep_until IS NULL OR target.keep_until>=(now() AT TIME ZONE 'Asia/Seoul')::date THEN RETURN -1; END IF;
  UPDATE school.evidence_files SET bytes=NULL, purged_at=clock_timestamp(),purged_by=current_setting('school.actor')
    WHERE (org,case_id)=(target.org,p_case) AND bytes IS NOT NULL;
  GET DIAGNOSTICS count_files=ROW_COUNT; RETURN count_files;
END $$;
REVOKE ALL ON FUNCTION school.purge_expired_evidence(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.purge_expired_evidence(uuid) TO staff_app;
CREATE FUNCTION school.evidence_subjects(p_account text,p_role text,p_org text)
RETURNS TABLE(org text,id uuid,subject text,name text,academy text) LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT c.org,c.id,coalesce(c.student,i.student,i.id::text),coalesce(s.name,i.name),o.name
 FROM school.evidence_targets(p_account,p_role,p_org) t JOIN school.evidence_cases c ON(c.org,c.id)=(t.org,t.id)
 JOIN school.organizations o ON o.id=c.org LEFT JOIN school.inquiries i ON(i.org,i.id)=(c.org,c.inquiry)
 LEFT JOIN school.students s ON(s.org,s.id)=(c.org,coalesce(c.student,i.student))
$$;
REVOKE ALL ON FUNCTION school.evidence_subjects(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.evidence_subjects(text,text,text) TO staff_app;

CREATE TABLE school.evidence_transfers (
 org text NOT NULL,case_id uuid NOT NULL,command uuid NOT NULL,previous text NOT NULL,successor text NOT NULL,reason text NOT NULL,
 at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(org,case_id,command),FOREIGN KEY(org,case_id) REFERENCES school.evidence_cases,
 FOREIGN KEY(org,previous) REFERENCES school.memberships,FOREIGN KEY(org,successor) REFERENCES school.memberships
);
ALTER TABLE school.evidence_transfers ENABLE ROW LEVEL SECURITY;
CREATE POLICY desk ON school.evidence_transfers FOR SELECT TO staff_app USING(org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
GRANT SELECT ON school.evidence_transfers TO staff_app;
CREATE FUNCTION school.take_evidence_custody(p_case uuid,p_previous text,p_reason text,p_command uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tenant text:=current_setting('school.org',true); actor_id text:=current_setting('school.actor',true); target school.evidence_cases; receipt school.evidence_transfers;
BEGIN
 IF current_setting('school.role',true)<>'operator' OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 THEN RETURN false; END IF;
 SELECT * INTO target FROM school.evidence_cases WHERE (org,id)=(tenant,p_case) FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO receipt FROM school.evidence_transfers WHERE (org,case_id,command)=(tenant,p_case,p_command);
 IF FOUND THEN RETURN (receipt.previous,receipt.successor,receipt.reason)=(p_previous,actor_id,p_reason); END IF;
 IF target.custodian<>p_previous OR target.custodian=actor_id THEN RETURN false; END IF;
 PERFORM 1 FROM school.memberships WHERE (org,actor)=(tenant,p_previous) FOR SHARE;
 IF EXISTS(SELECT FROM school.memberships WHERE (org,actor)=(tenant,p_previous) AND active AND role='operator') THEN RETURN false; END IF;
 UPDATE school.evidence_cases SET custodian=actor_id,reviewer=CASE WHEN reviewer=p_previous THEN actor_id ELSE reviewer END WHERE (org,id)=(tenant,p_case);
 INSERT INTO school.evidence_transfers(org,case_id,command,previous,successor,reason) VALUES(tenant,p_case,p_command,p_previous,actor_id,p_reason);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION school.take_evidence_custody(uuid,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.take_evidence_custody(uuid,text,text,uuid) TO staff_app;
