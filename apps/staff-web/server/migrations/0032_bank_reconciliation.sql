CREATE TABLE billing.bank_receipts (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, account text NOT NULL,
  reference text NOT NULL, day date NOT NULL, payer text NOT NULL, purpose text NOT NULL DEFAULT 'tuition' CHECK(purpose IN ('tuition','settlement')),
  amount int NOT NULL CHECK(amount BETWEEN -999999999 AND 999999999 AND amount<>0), CHECK(purpose='settlement' OR amount>0),
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), UNIQUE(org,account,reference), FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE billing.bank_allocations (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, receipt uuid NOT NULL, invoice uuid NOT NULL,
  day date NOT NULL, amount int NOT NULL, reason text NOT NULL, reverses uuid,
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), UNIQUE(org,receipt,invoice,id), UNIQUE(org,reverses),
  CHECK ((reverses IS NULL AND amount>0) OR (reverses IS NOT NULL AND amount<0)),
  FOREIGN KEY(org,receipt,invoice,reverses) REFERENCES billing.bank_allocations(org,receipt,invoice,id),
  FOREIGN KEY(org,receipt) REFERENCES billing.bank_receipts, FOREIGN KEY(org,invoice) REFERENCES billing.invoices(org,id),
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE billing.bank_dispositions (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, receipt uuid NOT NULL, day date NOT NULL,
  kind text NOT NULL CHECK(kind IN ('return','credit')), student text, amount int NOT NULL CHECK(amount>0), reason text NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), FOREIGN KEY(org,receipt) REFERENCES billing.bank_receipts, FOREIGN KEY(org,student) REFERENCES school.students,
  FOREIGN KEY(org,actor) REFERENCES school.memberships, CHECK(kind<>'credit' OR student IS NOT NULL)
);
CREATE TABLE billing.settlement_lines (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, channel text NOT NULL CHECK(channel IN ('pg','terminal')),
  merchant text NOT NULL, reference text NOT NULL, issuer text NOT NULL, payment_key text, order_id uuid, cancel_key text,
  trade_day date NOT NULL, due_day date NOT NULL, gross int NOT NULL CHECK(gross<>0), fee int NOT NULL, net int NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), UNIQUE(org,channel,merchant,reference), CHECK(net=gross-fee), CHECK(cancel_key IS NULL OR gross<0), FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE billing.settlement_matches (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, line uuid NOT NULL, invoice uuid NOT NULL,
  entry text NOT NULL, day date NOT NULL, bank_reference text NOT NULL, bank_receipt uuid, actual int NOT NULL, confirmed boolean NOT NULL, reason text NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), FOREIGN KEY(org,line) REFERENCES billing.settlement_lines, FOREIGN KEY(org,bank_receipt) REFERENCES billing.bank_receipts,
  FOREIGN KEY(org,invoice) REFERENCES billing.invoices(org,id), FOREIGN KEY(invoice,entry) REFERENCES billing.entries(invoice,reference),
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE UNIQUE INDEX settlement_matched_line ON billing.settlement_matches(org,line) WHERE confirmed;
CREATE UNIQUE INDEX settlement_matched_entry ON billing.settlement_matches(org,invoice,entry) WHERE confirmed;
CREATE TABLE billing.refund_policies (
  org text NOT NULL DEFAULT current_setting('school.org'), version int NOT NULL, threshold int NOT NULL CHECK(threshold>=0),
  approver text, delegate text, starts_on date, ends_on date, allow_credit boolean NOT NULL DEFAULT true, allow_return boolean NOT NULL DEFAULT true,
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,version), FOREIGN KEY(org,approver) REFERENCES school.memberships, FOREIGN KEY(org,delegate) REFERENCES school.memberships,
  FOREIGN KEY(org,actor) REFERENCES school.memberships,
  CHECK((delegate IS NULL AND starts_on IS NULL AND ends_on IS NULL) OR
    (delegate IS NOT NULL AND approver IS NOT NULL AND starts_on IS NOT NULL AND ends_on IS NOT NULL AND ends_on>=starts_on))
);
CREATE TABLE billing.refund_requests (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, invoice uuid NOT NULL, approver text NOT NULL,
  payment jsonb NOT NULL, snapshot jsonb NOT NULL, actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), FOREIGN KEY(org,invoice) REFERENCES billing.invoices(org,id), FOREIGN KEY(org,approver) REFERENCES school.memberships,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE billing.refund_decisions (
  org text NOT NULL DEFAULT current_setting('school.org'), request uuid NOT NULL, allowed boolean NOT NULL, reason text NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,request), FOREIGN KEY(org,request) REFERENCES billing.refund_requests, FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE billing.bank_commands (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, input jsonb NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), FOREIGN KEY(org,actor) REFERENCES school.memberships
);
DO $policies$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['bank_receipts','bank_allocations','bank_dispositions','settlement_lines','settlement_matches',
    'refund_policies','refund_requests','refund_decisions','bank_commands'] LOOP
    EXECUTE format('ALTER TABLE billing.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY desk ON billing.%I TO staff_app USING(org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'') WITH CHECK(org=current_setting(''school.org'',true) AND actor=current_setting(''school.actor'') AND current_setting(''school.role'',true)=''operator'')',t);
    EXECUTE format('GRANT SELECT,INSERT ON billing.%I TO staff_app',t);
  END LOOP;
END $policies$;
ALTER TABLE billing.entries DROP CONSTRAINT entries_amount_check,
  ADD CHECK(amount>0 OR (kind='receipt' AND method IS NOT DISTINCT FROM 'bank' AND reference LIKE 'bank/%' AND amount<0));
CREATE INDEX bank_allocation_receipt ON billing.bank_allocations(org,receipt);
CREATE INDEX bank_disposition_receipt ON billing.bank_dispositions(org,receipt);
CREATE VIEW billing.bank_cash_movements WITH(security_invoker=true) AS
  SELECT org,'bank/receipt/'||id::text AS source,day,'계좌 입금 · '||payer AS label,amount::bigint AS income,0::bigint AS expense FROM billing.bank_receipts WHERE purpose='tuition'
  UNION ALL SELECT org,'bank/return/'||id,day,'미배분 입금 환급',0,amount FROM billing.bank_dispositions WHERE kind='return'
  UNION ALL SELECT m.org,'bank/fee/'||m.id,m.day,'정산 수수료 · '||s.merchant,greatest(-s.fee,0),greatest(s.fee,0)
    FROM billing.settlement_matches m JOIN billing.settlement_lines s ON (s.org,s.id)=(m.org,m.line) WHERE m.confirmed AND s.fee<>0;
GRANT SELECT ON billing.bank_cash_movements TO staff_app;

CREATE OR REPLACE FUNCTION billing.payer_invoice_target(p_hash bytea)
RETURNS TABLE(org text,invoice uuid,merchant text,academy text,student text,amount integer,"dueDay" text,settled boolean,deposit jsonb)
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT i.org,i.id,i.merchant_mid,p.deposit->>'academy', CASE WHEN char_length(s.name)>1 THEN left(s.name,1)||'○' ELSE '학생' END,
    (CASE WHEN paid.received THEN i.amount ELSE i.amount-paid.total END)::int,i.due_day::text,paid.received,CASE WHEN i.provider='manual' AND NOT paid.received THEN
      jsonb_build_object('bank',p.deposit->>'bank','number',p.deposit->>'number','holder',p.deposit->>'holder') END
  FROM billing.payer_links l
  JOIN billing.invoices i ON (i.org,i.id)=(l.org,l.invoice)
  JOIN school.students s ON (s.org,s.id)=(i.org,i.student)
  JOIN LATERAL (SELECT allow_invoice_share,share_version,methods,deposit FROM billing.collection_settings
    WHERE org=i.org ORDER BY version DESC LIMIT 1) p ON p.allow_invoice_share AND p.share_version=l.share_version
      AND ((i.provider='manual' AND 'bank'=ANY(p.methods) AND p.deposit IS NOT NULL) OR (i.provider='toss-test' AND i.merchant_mid IS NOT NULL))
  CROSS JOIN LATERAL (SELECT coalesce(sum(e.amount),0)>=i.amount AS received,coalesce(sum(e.amount),0) AS total FROM billing.entries e WHERE e.invoice=i.id AND e.kind='receipt') paid
  WHERE l.token_hash=p_hash AND l.expires>now()
    AND NOT EXISTS (SELECT FROM billing.payer_links newer WHERE (newer.org,newer.invoice)=(l.org,l.invoice) AND newer.version>l.version)
    AND EXISTS (SELECT FROM school.guardian_links g WHERE (g.org,g.student,g.guardian)=(i.org,i.student,i.guardian)
      AND g.billing AND g.starts_on=l.recipient_since AND g.starts_on<=(now() AT TIME ZONE 'Asia/Seoul')::date
      AND (g.ends_on IS NULL OR (now() AT TIME ZONE 'Asia/Seoul')::date<g.ends_on));
$fn$;

CREATE OR REPLACE FUNCTION billing.portal_invoices(p_account text,p_org text,p_child text,p_invoice uuid)
RETURNS TABLE(id uuid,title text,amount int,"dueDay" text,settled boolean,merchant text,deposit jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT i.id,i.title,i.amount,i.due_day::text,paid.received,i.merchant_mid,
    CASE WHEN p_invoice IS NOT NULL AND i.provider='manual' AND 'bank'=ANY(p.methods) AND NOT paid.received
      THEN jsonb_build_object('bank',p.deposit->>'bank','number',p.deposit->>'number','holder',p.deposit->>'holder') END
  FROM billing.invoices i
  JOIN school.guardian_accounts a ON (a.org,a.guardian)=(i.org,i.guardian) AND a.account=p_account AND a.ended_at IS NULL
  LEFT JOIN LATERAL (SELECT methods,deposit FROM billing.collection_settings WHERE org=i.org ORDER BY version DESC LIMIT 1) p ON p.deposit IS NOT NULL
  CROSS JOIN LATERAL (SELECT coalesce(sum(e.amount),0)>=i.amount AS received FROM billing.entries e WHERE e.invoice=i.id AND e.kind='receipt') paid
  WHERE (i.org,i.student)=(p_org,p_child) AND (p_invoice IS NULL OR i.id=p_invoice)
    AND EXISTS (SELECT FROM school.portal_children(p_account) c WHERE (c.org,c.student)=(p_org,p_child) AND c.billing)
    AND NOT EXISTS (SELECT FROM billing.inactive_invoices x WHERE x.id=i.id)
  ORDER BY i.issued_at DESC,i.id
$fn$;


CREATE FUNCTION billing.portal_allocations(p_account text,p_org text,p_child text,p_invoice uuid)
RETURNS TABLE(invoice uuid,received int) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT p.id,sum(e.amount)::int FROM billing.portal_invoices(p_account,p_org,p_child,p_invoice) p
    JOIN billing.entries e ON (e.org,e.invoice)=(p_org,p.id) AND e.kind='receipt' GROUP BY p.id,p.amount
    HAVING sum(e.amount)>0 AND sum(e.amount)<p.amount
$$;
REVOKE ALL ON FUNCTION billing.portal_allocations(text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.portal_allocations(text,text,text,uuid) TO staff_app;
