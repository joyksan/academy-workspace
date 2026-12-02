-- One original for each vendor document. Revisions and posted cash movements are append-only.
CREATE TABLE billing.supplier_bills (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, supplier text NOT NULL,
  document text NOT NULL, day date NOT NULL, due date NOT NULL, campus text NOT NULL, subject text NOT NULL,
  terms text NOT NULL CHECK(terms IN ('received','advance')), actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,id), UNIQUE(org,supplier,document), FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE billing.supplier_events (
  org text NOT NULL DEFAULT current_setting('school.org'), bill uuid NOT NULL, version int NOT NULL CHECK(version>0),
  command uuid NOT NULL, actor text NOT NULL DEFAULT current_setting('school.actor'),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  day date NOT NULL, kind text NOT NULL, reason text NOT NULL, reference text NOT NULL,
  input jsonb NOT NULL, state jsonb NOT NULL, cash int NOT NULL DEFAULT 0,
  PRIMARY KEY(org,bill,version), UNIQUE(org,command), FOREIGN KEY(org,bill) REFERENCES billing.supplier_bills,
  FOREIGN KEY(org,actor) REFERENCES school.memberships,
  CHECK((kind IN ('pay','confirm-payment') AND cash<0) OR (kind='refund' AND cash>0) OR
    (kind NOT IN ('pay','confirm-payment','refund') AND cash=0))
);
CREATE UNIQUE INDEX supplier_transfer_reference ON billing.supplier_events(org,reference) WHERE cash<>0;
CREATE TABLE billing.cash_expenses (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, day date NOT NULL, campus text NOT NULL,
  subject text NOT NULL, label text NOT NULL, evidence text NOT NULL, amount int NOT NULL CHECK(amount<>0),
  reversed uuid, claim uuid, actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(), request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,id), UNIQUE(org,reversed), FOREIGN KEY(org,claim) REFERENCES school.personnel_expense_postings,
  FOREIGN KEY(org,reversed) REFERENCES billing.cash_expenses,
  FOREIGN KEY(org,actor) REFERENCES school.memberships, CHECK((amount<0)=(reversed IS NOT NULL))
);
CREATE UNIQUE INDEX cash_expense_evidence ON billing.cash_expenses(org,evidence) WHERE reversed IS NULL;
DO $rls$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['supplier_bills','supplier_events','cash_expenses'] LOOP
    EXECUTE format('ALTER TABLE billing.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY finance_staff ON billing.%I TO staff_app USING
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'')
      WITH CHECK(org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator''
      AND actor=current_setting(''school.actor'',true))',t);
    EXECUTE format('GRANT SELECT,INSERT ON billing.%I TO staff_app',t);
  END LOOP;
END $rls$;
CREATE VIEW billing.charge_movements WITH(security_invoker=true) AS
  SELECT org,invoice,coalesce(business_day,(occurred_at AT TIME ZONE 'Asia/Seoul')::date) AS day,amount,'issue'::text AS source
  FROM billing.entries WHERE kind='charge'
  UNION ALL SELECT x.org,x.invoice,(x.at AT TIME ZONE 'Asia/Seoul')::date,-i.amount,'change/'||x.command
    FROM billing.invoice_changes x JOIN billing.invoices i ON (i.org,i.id)=(x.org,x.invoice)
  UNION ALL SELECT x.org,o.invoice,(x.at AT TIME ZONE 'Asia/Seoul')::date,-i.amount,'void/'||x.command
    FROM billing.fee_voids x JOIN billing.fee_occurrences o ON (o.org,o.id)=(x.org,x.occurrence)
    JOIN billing.invoices i ON (i.org,i.id)=(o.org,o.invoice)
  UNION ALL SELECT x.org,x.previous_invoice,(x.at AT TIME ZONE 'Asia/Seoul')::date,-i.amount,'adjust/'||x.command
    FROM billing.fee_adjustments x JOIN billing.invoices i ON (i.org,i.id)=(x.org,x.previous_invoice) WHERE x.replaced;
GRANT SELECT ON billing.charge_movements TO staff_app;
