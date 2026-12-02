CREATE TABLE school.personnel_commands (
  org text NOT NULL DEFAULT current_setting('school.org'), actor text NOT NULL DEFAULT current_setting('school.actor'),
  id uuid NOT NULL, digest text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,actor,id), FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.personnel_clocks (
  org text NOT NULL DEFAULT current_setting('school.org'), employee text NOT NULL DEFAULT current_setting('school.actor'),
  id uuid NOT NULL, direction text NOT NULL CHECK(direction IN ('in','out')),
  at timestamptz NOT NULL DEFAULT clock_timestamp(), source text NOT NULL, external_id text, issuer text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,employee,id), UNIQUE(org,source,external_id), FOREIGN KEY(org,employee) REFERENCES school.memberships,
  FOREIGN KEY(org,issuer,id) REFERENCES school.personnel_commands
);
CREATE TABLE school.personnel_delegations (
  org text NOT NULL DEFAULT current_setting('school.org'), reviewer text NOT NULL DEFAULT current_setting('school.actor'),
  delegate text NOT NULL, starts date NOT NULL, ends date NOT NULL CHECK(ends>=starts),
  revision int NOT NULL CHECK(revision>0), active boolean NOT NULL, reason text NOT NULL,
  PRIMARY KEY(org,reviewer,revision), FOREIGN KEY(org,reviewer) REFERENCES school.memberships,
  FOREIGN KEY(org,delegate) REFERENCES school.memberships, CHECK(reviewer<>delegate)
);
CREATE TABLE school.personnel_leave_grants (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, employee text NOT NULL,
  starts date NOT NULL, ends date NOT NULL CHECK(ends>=starts), days int NOT NULL CHECK(days>0),
  reason text NOT NULL, issuer text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,id), FOREIGN KEY(org,employee) REFERENCES school.memberships,
  FOREIGN KEY(org,issuer,id) REFERENCES school.personnel_commands,
  EXCLUDE USING gist(org WITH =, employee WITH =, daterange(starts,ends,'[]') WITH &&)
);
CREATE TABLE school.personnel_requests (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, employee text NOT NULL DEFAULT current_setting('school.actor'),
  reviewer text NOT NULL, kind text NOT NULL CHECK(kind IN ('attendance','leave','expense')), day date NOT NULL, ends date NOT NULL,
  reason text NOT NULL, detail jsonb NOT NULL, grant_id uuid,
  evidence text, format text, file_bytes bytea, file_hash text,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','withdrawn')),
  version int NOT NULL DEFAULT 1 CHECK(version>0), decided_by text, decided_at timestamptz, decision jsonb,
  PRIMARY KEY(org,id), FOREIGN KEY(org,employee,id) REFERENCES school.personnel_commands,
  FOREIGN KEY(org,reviewer) REFERENCES school.memberships, FOREIGN KEY(org,grant_id) REFERENCES school.personnel_leave_grants,
  FOREIGN KEY(org,decided_by) REFERENCES school.memberships, CHECK(ends>=day), CHECK((kind='expense')=(file_bytes IS NOT NULL))
);
CREATE UNIQUE INDEX personnel_receipt_once ON school.personnel_requests(org,employee,file_hash)
  WHERE kind='expense' AND status IN ('pending','approved');
CREATE INDEX personnel_inbox ON school.personnel_requests(org,reviewer,status,day);
CREATE TABLE school.personnel_expense_postings (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, employee text NOT NULL, day date NOT NULL,
  approved_day date NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date,
  amount int NOT NULL CHECK(amount>=0), category text NOT NULL, evidence text NOT NULL, reason text NOT NULL,
  PRIMARY KEY(org,id), FOREIGN KEY(org,id) REFERENCES school.personnel_requests
);
CREATE VIEW school.personnel_approved_expenses WITH (security_invoker=true) AS
  SELECT org,id,employee,day,approved_day,amount,category,evidence,reason FROM school.personnel_expense_postings;
ALTER TABLE school.personnel_commands ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_command ON school.personnel_commands TO staff_app USING
  (org=current_setting('school.org',true) AND actor=current_setting('school.actor',true));
ALTER TABLE school.personnel_clocks ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_clock ON school.personnel_clocks TO staff_app USING
  (org=current_setting('school.org',true) AND employee=current_setting('school.actor',true));
CREATE POLICY device_clock ON school.personnel_clocks FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator' AND issuer=current_setting('school.actor',true));
CREATE POLICY imported_clock ON school.personnel_clocks FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator' AND external_id IS NOT NULL);
ALTER TABLE school.personnel_delegations ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_delegation ON school.personnel_delegations FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY own_delegation ON school.personnel_delegations FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator' AND reviewer=current_setting('school.actor',true));
CREATE FUNCTION school.personnel_can_review(p_org text,p_reviewer text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT p_org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
    AND EXISTS(SELECT FROM school.memberships m WHERE m.org=p_org AND m.actor=p_reviewer AND m.active AND m.role='operator')
    AND (p_reviewer=current_setting('school.actor',true) OR EXISTS(
      SELECT FROM (SELECT * FROM school.personnel_delegations d WHERE d.org=p_org AND d.reviewer=p_reviewer
        ORDER BY revision DESC LIMIT 1) d WHERE d.active AND d.delegate=current_setting('school.actor',true)
        AND (statement_timestamp() AT TIME ZONE 'Asia/Seoul')::date BETWEEN d.starts AND d.ends))
$$;
ALTER TABLE school.personnel_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_request ON school.personnel_requests TO staff_app USING
  (org=current_setting('school.org',true) AND (employee=current_setting('school.actor',true) OR school.personnel_can_review(org,reviewer)))
  WITH CHECK (org=current_setting('school.org',true) AND (employee=current_setting('school.actor',true) OR school.personnel_can_review(org,reviewer)));
CREATE POLICY review_clock ON school.personnel_clocks FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND EXISTS(SELECT FROM school.personnel_requests r WHERE
    (r.org,r.employee,r.day)=(personnel_clocks.org,personnel_clocks.employee,(personnel_clocks.at AT TIME ZONE 'Asia/Seoul')::date)
    AND r.kind='attendance' AND school.personnel_can_review(r.org,r.reviewer)));
ALTER TABLE school.personnel_leave_grants ENABLE ROW LEVEL SECURITY;
CREATE POLICY grant_access ON school.personnel_leave_grants TO staff_app USING
  (org=current_setting('school.org',true) AND (current_setting('school.role',true)='operator' OR employee=current_setting('school.actor',true)))
  WITH CHECK (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
ALTER TABLE school.personnel_expense_postings ENABLE ROW LEVEL SECURITY;
CREATE POLICY finance ON school.personnel_expense_postings TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
GRANT SELECT,INSERT ON school.personnel_commands,school.personnel_clocks,school.personnel_delegations,
  school.personnel_leave_grants,school.personnel_requests,school.personnel_expense_postings TO staff_app;
GRANT UPDATE(status,version,decided_by,decided_at,decision) ON school.personnel_requests TO staff_app;
GRANT SELECT ON school.personnel_approved_expenses TO staff_app;

-- These totals are evaluated even when the current approver sees only part of an employee's requests.
CREATE FUNCTION school.personnel_leave_used(p_grant uuid) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT coalesce(sum(r.ends-r.day+1),0)::int FROM school.personnel_requests r
  WHERE r.org=current_setting('school.org',true) AND r.grant_id=p_grant AND r.status='approved'
    AND (r.employee=current_setting('school.actor',true) OR current_setting('school.role',true)='operator')
$$;
CREATE FUNCTION school.personnel_overlap(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS(SELECT FROM school.personnel_requests target JOIN school.personnel_requests other
    ON (other.org,other.employee,other.kind)=(target.org,target.employee,target.kind)
    WHERE target.org=current_setting('school.org',true) AND target.id=p_id AND other.id<>target.id
      AND (target.employee=current_setting('school.actor',true) OR school.personnel_can_review(target.org,target.reviewer))
      AND other.status='approved' AND daterange(other.day,other.ends,'[]') && daterange(target.day,target.ends,'[]'))
$$;
REVOKE ALL ON FUNCTION school.personnel_leave_used(uuid),school.personnel_overlap(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.personnel_leave_used(uuid),school.personnel_overlap(uuid) TO staff_app;

CREATE FUNCTION school.personnel_effective_hours(p_employee text,p_day date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object('start',detail->>'start','end',detail->>'end','id',id) FROM school.personnel_requests r
  WHERE r.org=current_setting('school.org',true) AND r.employee=p_employee AND day=p_day AND kind='attendance' AND status='approved'
    AND (p_employee=current_setting('school.actor',true) OR EXISTS(SELECT FROM school.personnel_requests target
      WHERE (target.org,target.employee,target.day)=(r.org,r.employee,r.day) AND target.kind='attendance'
        AND school.personnel_can_review(target.org,target.reviewer)))
  ORDER BY decided_at DESC,id DESC LIMIT 1
$$;
CREATE FUNCTION school.personnel_lock_member(p_actor text,p_operator boolean) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS(SELECT FROM school.memberships m WHERE m.org=current_setting('school.org',true) AND m.actor=p_actor AND m.active
    AND (NOT p_operator OR m.role='operator') FOR SHARE)
$$;
REVOKE ALL ON FUNCTION school.personnel_effective_hours(text,date),school.personnel_lock_member(text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.personnel_effective_hours(text,date),school.personnel_lock_member(text,boolean) TO staff_app;

ALTER TABLE billing.settlement_contracts ADD COLUMN per_student int NOT NULL DEFAULT 0 CHECK(per_student>=0),
  ADD COLUMN per_makeup int NOT NULL DEFAULT 0 CHECK(per_makeup>=0),
  ADD COLUMN per_renewal int NOT NULL DEFAULT 0 CHECK(per_renewal>=0);
CREATE TABLE billing.settlement_contract_classes (org text NOT NULL DEFAULT current_setting('school.org'), contract uuid NOT NULL, class_id text NOT NULL,
  PRIMARY KEY(org,contract,class_id), FOREIGN KEY(org,contract) REFERENCES billing.settlement_contracts, FOREIGN KEY(org,class_id) REFERENCES school.classes);
ALTER TABLE billing.settlement_contract_classes ENABLE ROW LEVEL SECURITY;
CREATE POLICY contract_classes ON billing.settlement_contract_classes TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
GRANT SELECT,INSERT ON billing.settlement_contract_classes TO staff_app;
ALTER TABLE billing.settlement_statements ADD COLUMN issued_at timestamptz;
UPDATE billing.settlement_statements s SET issued_at=c.at FROM billing.settlement_closings c WHERE (s.org,s.month)=(c.org,c.month);
ALTER TABLE billing.settlement_statements ALTER COLUMN issued_at SET DEFAULT now(), ALTER COLUMN issued_at SET NOT NULL;
ALTER TABLE billing.settlement_extras ADD COLUMN personnel_request uuid,
  ADD COLUMN original_day date, ADD UNIQUE(org,personnel_request), ADD FOREIGN KEY(org,personnel_request) REFERENCES school.personnel_requests;
CREATE TABLE billing.settlement_estimates (
  org text NOT NULL DEFAULT current_setting('school.org'), month date NOT NULL, teacher text NOT NULL,
  digest text NOT NULL, statement jsonb NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,month,teacher,digest), FOREIGN KEY(org,teacher) REFERENCES school.memberships
);
ALTER TABLE billing.settlement_estimates ENABLE ROW LEVEL SECURITY;
CREATE POLICY estimate_ops ON billing.settlement_estimates TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY estimate_self ON billing.settlement_estimates FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='teacher' AND teacher=current_setting('school.actor',true));
GRANT SELECT,INSERT ON billing.settlement_estimates TO staff_app;
