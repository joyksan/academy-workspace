-- These records capture the operator's evidence and never change the payments ledger.
CREATE TABLE billing.settlement_contracts (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL,
  teacher text NOT NULL, starts_on date NOT NULL, ends_on date NOT NULL CHECK(ends_on >= starts_on),
  base_day integer NOT NULL CHECK(base_day BETWEEN 1 AND 31),
  base_amount integer NOT NULL CHECK(base_amount BETWEEN 0 AND 999999999),
  rate_bp integer NOT NULL CHECK(rate_bp BETWEEN 0 AND 10000),
  reason text NOT NULL, actor text NOT NULL DEFAULT current_setting('school.actor'),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid, at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org,id), FOREIGN KEY(org,teacher) REFERENCES school.memberships(org,actor),
  FOREIGN KEY(org,actor) REFERENCES school.memberships(org,actor)
);
CREATE TABLE billing.settlement_allocations (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, invoice uuid NOT NULL,
  version integer NOT NULL CHECK(version > 0), student text NOT NULL, class_id text NOT NULL,
  enrollment_start date NOT NULL, service_from date NOT NULL, service_to date NOT NULL CHECK(service_to >= service_from),
  contract uuid NOT NULL, face_amount integer NOT NULL CHECK(face_amount > 0), reason text NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(org,id), UNIQUE(org,invoice,version),
  FOREIGN KEY(org,invoice) REFERENCES billing.invoices(org,id),
  FOREIGN KEY(org,contract) REFERENCES billing.settlement_contracts(org,id),
  FOREIGN KEY(org,student,class_id,enrollment_start) REFERENCES school.enrollments(org,student,class_id,starts_on)
);
CREATE TABLE billing.settlement_extras (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, teacher text NOT NULL,
  month date NOT NULL CHECK(extract(day from month)=1), amount integer NOT NULL CHECK(amount<>0),
  label text NOT NULL, reason text NOT NULL, actor text NOT NULL DEFAULT current_setting('school.actor'),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid, at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org,id), FOREIGN KEY(org,teacher) REFERENCES school.memberships(org,actor)
);
CREATE TABLE billing.settlement_closings (
  org text NOT NULL DEFAULT current_setting('school.org'), month date NOT NULL CHECK(extract(day from month)=1),
  digest text NOT NULL, report jsonb NOT NULL, actor text NOT NULL DEFAULT current_setting('school.actor'),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid, at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org,month), FOREIGN KEY(org,actor) REFERENCES school.memberships(org,actor)
);
CREATE TABLE billing.settlement_statements (
  org text NOT NULL DEFAULT current_setting('school.org'), month date NOT NULL, teacher text NOT NULL,
  statement jsonb NOT NULL, PRIMARY KEY(org,month,teacher),
  FOREIGN KEY(org,month) REFERENCES billing.settlement_closings(org,month),
  FOREIGN KEY(org,teacher) REFERENCES school.memberships(org,actor)
);
CREATE TABLE billing.settlement_postings (
  org text NOT NULL DEFAULT current_setting('school.org'), invoice uuid NOT NULL, reference text NOT NULL,
  item uuid NOT NULL, month date NOT NULL, allocation uuid NOT NULL, kind text NOT NULL,
  PRIMARY KEY(org,invoice,reference,item), FOREIGN KEY(invoice,reference) REFERENCES billing.entries(invoice,reference),
  FOREIGN KEY(org,month) REFERENCES billing.settlement_closings(org,month),
  FOREIGN KEY(org,allocation) REFERENCES billing.settlement_allocations(org,id)
);
CREATE INDEX settlement_posted_item ON billing.settlement_postings(org,item,kind);
CREATE TABLE billing.settlement_carries (
  org text NOT NULL DEFAULT current_setting('school.org'), invoice uuid NOT NULL, reference text NOT NULL,
  item uuid NOT NULL, source_month date NOT NULL, month date NOT NULL CHECK(month > source_month),
  reason text NOT NULL, actor text NOT NULL DEFAULT current_setting('school.actor'),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid, at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org,invoice,reference,item), FOREIGN KEY(invoice,reference) REFERENCES billing.entries(invoice,reference),
  FOREIGN KEY(org,source_month) REFERENCES billing.settlement_closings(org,month)
);

DO $policies$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['settlement_contracts','settlement_allocations','settlement_extras','settlement_closings',
    'settlement_statements','settlement_postings','settlement_carries'] LOOP
    EXECUTE format('ALTER TABLE billing.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY operator_scope ON billing.%I TO staff_app USING
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'')',t);
    EXECUTE format('GRANT SELECT,INSERT ON billing.%I TO staff_app',t);
  END LOOP;
END $policies$;
CREATE POLICY own_statement ON billing.settlement_statements FOR SELECT TO staff_app
  USING(org=current_setting('school.org',true) AND current_setting('school.role',true)='teacher'
    AND teacher=current_setting('school.actor',true));

-- A grouped receipt pays the original items. An older grouped refund without an item stays unresolved.
CREATE VIEW billing.settlement_movements WITH (security_invoker=true) AS
  SELECT e.org,e.invoice,e.reference,e.kind,coalesce(a.at,e.occurred_at) AS recorded_at,
    coalesce(e.business_day,(e.occurred_at AT TIME ZONE 'Asia/Seoul')::date) AS day,
    CASE WHEN doc.group_mode IS NULL THEN doc.id WHEN e.kind='receipt' THEN parts.invoice ELSE o.target_invoice END AS item,
    CASE WHEN e.kind='refund' THEN -e.amount WHEN parts.invoice IS NOT NULL THEN src.amount ELSE e.amount END AS net
  FROM billing.entries e JOIN billing.invoices doc ON doc.org=e.org AND doc.id=e.invoice
  LEFT JOIN billing.audit a ON a.org=e.org AND a.invoice=e.invoice AND a.reference=e.reference
  LEFT JOIN billing.operations o ON o.org=e.org AND o.id=e.operation
  LEFT JOIN billing.invoice_group_items parts ON parts.org=e.org AND parts.group_id=e.invoice
    AND parts.mode=doc.group_mode AND e.kind='receipt'
  LEFT JOIN billing.invoices src ON src.org=e.org AND src.id=parts.invoice
  WHERE e.kind IN ('receipt','refund');
GRANT SELECT ON billing.settlement_movements TO staff_app;

CREATE TABLE billing.settlement_commands (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  input jsonb NOT NULL, PRIMARY KEY(org,id), FOREIGN KEY(org,actor) REFERENCES school.memberships(org,actor)
);
ALTER TABLE billing.settlement_commands ENABLE ROW LEVEL SECURITY;
CREATE POLICY operator_scope ON billing.settlement_commands TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
GRANT SELECT,INSERT ON billing.settlement_commands TO staff_app;
