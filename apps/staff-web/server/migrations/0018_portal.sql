CREATE TABLE school.guardian_accounts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org text NOT NULL, guardian text NOT NULL, account text NOT NULL REFERENCES staff_auth."user"(id),
  linked_by text NOT NULL DEFAULT current_setting('school.actor'), linked_at timestamptz NOT NULL DEFAULT now(),
  ended_by text, ended_at timestamptz,
  FOREIGN KEY(org,guardian) REFERENCES school.guardians(org,id),
  FOREIGN KEY(org,linked_by) REFERENCES school.memberships(org,actor),
  FOREIGN KEY(org,ended_by) REFERENCES school.memberships(org,actor),
  CHECK ((ended_by IS NULL)=(ended_at IS NULL))
);
CREATE UNIQUE INDEX guardian_account_active ON school.guardian_accounts(org,account) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX guardian_profile_active ON school.guardian_accounts(org,guardian) WHERE ended_at IS NULL;
ALTER TABLE school.guardian_accounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY operator_link ON school.guardian_accounts TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
GRANT SELECT, INSERT(org,guardian,account), UPDATE(ended_at,ended_by) ON school.guardian_accounts TO staff_app;

-- These functions accept only the account obtained from the current authenticated session.
-- No tenant-wide staff context is established for a guardian.
CREATE FUNCTION school.portal_children(p_account text)
RETURNS TABLE(org text, academy text, student text, name text, learning boolean, billing boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT a.org,o.name,s.id,s.name,bool_or(g.learning),bool_or(g.billing)
    FROM school.guardian_accounts a JOIN school.organizations o ON o.id=a.org AND o.active
    JOIN school.guardian_links g ON (g.org,g.guardian)=(a.org,a.guardian)
    JOIN school.students s ON (s.org,s.id)=(g.org,g.student)
    WHERE a.account=p_account AND a.ended_at IS NULL
      AND g.starts_on <= (now() AT TIME ZONE 'Asia/Seoul')::date
      AND (g.ends_on IS NULL OR g.ends_on > (now() AT TIME ZONE 'Asia/Seoul')::date)
      AND (g.learning OR g.billing)
    GROUP BY a.org,o.name,s.id,s.name
$fn$;

CREATE FUNCTION school.portal_reports(p_account text,p_org text,p_child text,p_report uuid)
RETURNS TABLE(id uuid,version int,period text,start text,"publishedAt" timestamptz,snapshot jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT r.id,r.version,r.period,r.starts_on::text,r.published_at,
    CASE WHEN p_report IS NOT NULL THEN r.snapshot END
  FROM school.learning_reports r
  WHERE (r.org,r.student)=(p_org,p_child) AND (p_report IS NULL OR r.id=p_report)
    AND EXISTS (SELECT FROM school.portal_children(p_account) c WHERE (c.org,c.student)=(p_org,p_child) AND c.learning)
    AND NOT EXISTS (SELECT FROM school.learning_withdrawals w WHERE (w.org,w.report)=(r.org,r.id))
  ORDER BY r.starts_on DESC,r.published_at DESC
$fn$;

CREATE FUNCTION billing.portal_invoices(p_account text,p_org text,p_child text,p_invoice uuid)
RETURNS TABLE(id uuid,title text,amount int,"dueDay" text,settled boolean,merchant text,deposit jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT i.id,i.title,i.amount,i.due_day::text,paid.received,i.merchant_mid,
    CASE WHEN p_invoice IS NOT NULL AND i.provider='manual' AND 'bank'=ANY(p.methods) AND NOT paid.received
      THEN jsonb_build_object('bank',p.deposit->>'bank','number',p.deposit->>'number','holder',p.deposit->>'holder') END
  FROM billing.invoices i
  JOIN school.guardian_accounts a ON (a.org,a.guardian)=(i.org,i.guardian) AND a.account=p_account AND a.ended_at IS NULL
  LEFT JOIN LATERAL (SELECT methods,deposit FROM billing.collection_settings WHERE org=i.org ORDER BY version DESC LIMIT 1) p ON p.deposit IS NOT NULL
  CROSS JOIN LATERAL (SELECT EXISTS(SELECT FROM billing.entries e WHERE e.invoice=i.id AND e.kind='receipt') AS received) paid
  WHERE (i.org,i.student)=(p_org,p_child) AND (p_invoice IS NULL OR i.id=p_invoice)
    AND EXISTS (SELECT FROM school.portal_children(p_account) c WHERE (c.org,c.student)=(p_org,p_child) AND c.billing)
    AND NOT EXISTS (SELECT FROM billing.inactive_invoices x WHERE x.id=i.id)
  ORDER BY i.issued_at DESC,i.id
$fn$;

-- Hold organization, identity mapping and exact recipient relation through provider confirmation and ledger reconciliation.
CREATE FUNCTION billing.lock_portal_recipient(p_account text,p_org text,p_child text,p_invoice uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT EXISTS (SELECT FROM billing.invoices i
    JOIN school.organizations o ON o.id=i.org AND o.active
    JOIN school.guardian_accounts a ON (a.org,a.guardian)=(i.org,i.guardian) AND a.account=p_account AND a.ended_at IS NULL
    JOIN school.guardian_links g ON (g.org,g.student,g.guardian)=(i.org,i.student,i.guardian)
    WHERE (i.org,i.student,i.id)=(p_org,p_child,p_invoice) AND i.merchant_mid IS NOT NULL
      AND g.billing AND g.starts_on<=(now() AT TIME ZONE 'Asia/Seoul')::date
      AND (g.ends_on IS NULL OR (now() AT TIME ZONE 'Asia/Seoul')::date<g.ends_on)
      AND NOT EXISTS (SELECT FROM billing.inactive_invoices x WHERE x.id=i.id)
    FOR SHARE OF o,a,g)
$fn$;

CREATE FUNCTION billing.portal_payment_target() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT id FROM billing.portal_invoices(current_setting('portal.account',true),current_setting('portal.org',true),
    current_setting('portal.child',true),nullif(current_setting('portal.invoice',true),'')::uuid)
  WHERE current_setting('billing.channel',true)='guardian' AND id::text=current_setting('portal.invoice',true) AND merchant IS NOT NULL
$fn$;
REVOKE ALL ON FUNCTION school.portal_children(text),school.portal_reports(text,text,text,uuid),
  billing.portal_invoices(text,text,text,uuid),billing.lock_portal_recipient(text,text,text,uuid),billing.portal_payment_target() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.portal_children(text),school.portal_reports(text,text,text,uuid),
  billing.portal_invoices(text,text,text,uuid),billing.lock_portal_recipient(text,text,text,uuid),billing.portal_payment_target() TO staff_app;

CREATE POLICY guardian_read ON billing.invoices FOR SELECT TO staff_app USING (id=(SELECT billing.portal_payment_target()));
CREATE POLICY guardian_read ON billing.entries FOR SELECT TO staff_app USING (invoice=(SELECT billing.portal_payment_target()));
CREATE POLICY guardian_read ON billing.operations FOR SELECT TO staff_app USING (invoice=(SELECT billing.portal_payment_target()));
CREATE POLICY guardian_reconciles ON billing.entries FOR INSERT TO staff_app
  WITH CHECK (invoice=(SELECT billing.portal_payment_target()) AND kind IN ('receipt','refund'));
CREATE POLICY guardian_completes ON billing.operations FOR UPDATE TO staff_app USING
  (invoice=(SELECT billing.portal_payment_target()) AND state='pending')
  WITH CHECK (invoice=(SELECT billing.portal_payment_target()) AND state='done');
