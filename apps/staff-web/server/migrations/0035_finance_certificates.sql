-- Portal statements share neither the staff role nor its access to vendor evidence.
CREATE FUNCTION billing.certificate_guardians(p_account text,p_org text,p_child text)
RETURNS SETOF text LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT a.guardian FROM school.organizations o JOIN school.guardian_accounts a ON a.org=o.id
  JOIN school.guardian_links g ON (g.org,g.guardian)=(a.org,a.guardian)
  WHERE o.active AND o.id=p_org AND a.account=p_account AND a.ended_at IS NULL AND g.student=p_child AND g.billing
    AND g.starts_on<=(now() AT TIME ZONE 'Asia/Seoul')::date AND (g.ends_on IS NULL OR g.ends_on>(now() AT TIME ZONE 'Asia/Seoul')::date)
  ORDER BY a.guardian FOR SHARE OF o,a,g
$fn$;
CREATE FUNCTION billing.certificate_items(p_account text,p_org text,p_child text,p_from date,p_to date)
RETURNS TABLE(guardian text,source text,day text,title text,net bigint)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT i.guardian,m.invoice||'/'||m.reference||'/'||coalesce(m.item::text,''),m.day::text,coalesce(item.title,i.title),m.net::bigint
  FROM billing.settlement_movements m JOIN billing.invoices i ON (i.org,i.id)=(m.org,m.invoice)
  LEFT JOIN billing.invoices item ON (item.org,item.id)=(m.org,m.item)
  WHERE (m.org,coalesce(item.student,i.student))=(p_org,p_child) AND m.day BETWEEN p_from AND p_to
    AND i.guardian IN (SELECT billing.certificate_guardians(p_account,p_org,p_child))
  ORDER BY m.day,m.invoice,m.reference,m.item
$fn$;
REVOKE ALL ON FUNCTION billing.certificate_guardians(text,text,text),billing.certificate_items(text,text,text,date,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.certificate_guardians(text,text,text),billing.certificate_items(text,text,text,date,date) TO staff_app;
CREATE TABLE billing.tuition_certificates (
  org text NOT NULL, student text NOT NULL, account text NOT NULL, guardians text[] NOT NULL, id uuid NOT NULL,
  month date NOT NULL, version integer NOT NULL CHECK(version>0), digest text NOT NULL, snapshot jsonb NOT NULL, pdf bytea NOT NULL,
  command uuid NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), UNIQUE(org,student,account,month,version), UNIQUE(org,student,account,command),
  FOREIGN KEY(org,student) REFERENCES school.students
);
ALTER TABLE billing.tuition_certificates ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_certificate ON billing.tuition_certificates TO staff_app USING
  ((org,student,account)=(current_setting('portal.org',true),current_setting('portal.child',true),current_setting('portal.account',true))
   AND guardians <@ ARRAY(SELECT billing.certificate_guardians(current_setting('portal.account',true),current_setting('portal.org',true),current_setting('portal.child',true))));
GRANT SELECT,INSERT ON billing.tuition_certificates TO staff_app;
CREATE FUNCTION billing.next_certificate_version(p_month date) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT coalesce(max(version),0)+1 FROM billing.tuition_certificates
    WHERE (org,student,account,month)=(current_setting('portal.org'),current_setting('portal.child'),current_setting('portal.account'),p_month)
$fn$;
REVOKE ALL ON FUNCTION billing.next_certificate_version(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.next_certificate_version(date) TO staff_app;
CREATE TABLE billing.certificate_commands (
  org text NOT NULL DEFAULT current_setting('portal.org'), account text NOT NULL DEFAULT current_setting('portal.account'),
  student text NOT NULL DEFAULT current_setting('portal.child'), command uuid NOT NULL, issue uuid NOT NULL,
  PRIMARY KEY(org,account,student,command), FOREIGN KEY(org,issue) REFERENCES billing.tuition_certificates
);
ALTER TABLE billing.certificate_commands ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_commands ON billing.certificate_commands TO staff_app USING
  ((org,student,account)=(current_setting('portal.org',true),current_setting('portal.child',true),current_setting('portal.account',true)));
GRANT SELECT,INSERT ON billing.certificate_commands TO staff_app;
CREATE TABLE billing.voucher_history (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, version int NOT NULL CHECK(version>0),
  source text NOT NULL, kind text NOT NULL, state text NOT NULL CHECK(state IN ('requested','issued','failed','cancelled')),
  input jsonb NOT NULL,
  provider text NOT NULL, request_ref text NOT NULL, result_ref text NOT NULL, reason text NOT NULL,
  command uuid NOT NULL, actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id,version), UNIQUE(org,command), FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE UNIQUE INDEX voucher_provider_request ON billing.voucher_history(org,provider,request_ref) WHERE version=1;
ALTER TABLE billing.voucher_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff_vouchers ON billing.voucher_history TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator')
  WITH CHECK(org=current_setting('school.org',true) AND current_setting('school.role',true)='operator' AND actor=current_setting('school.actor',true));
GRANT SELECT,INSERT ON billing.voucher_history TO staff_app;
