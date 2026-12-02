CREATE TABLE billing.supplier_return_credit_evidence (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, sent uuid NOT NULL, bill uuid NOT NULL, bill_version int NOT NULL,
  line_number int NOT NULL CHECK(line_number BETWEEN 1 AND 100),
  document text NOT NULL CHECK(length(document) BETWEEN 1 AND 100),
  day date NOT NULL, amount bigint NOT NULL CHECK(amount BETWEEN 1 AND 999999999),
  note text NOT NULL CHECK(length(note) BETWEEN 1 AND 200),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,id), UNIQUE(org,sent), UNIQUE(org,bill,document),
  FOREIGN KEY(org,sent) REFERENCES school.textbook_supplier_return_results(org,sent),
  FOREIGN KEY(org,bill,bill_version) REFERENCES billing.supplier_events(org,bill,version),
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
ALTER TABLE billing.supplier_return_credit_evidence ENABLE ROW LEVEL SECURITY;
CREATE POLICY supplier_return_credit_read ON billing.supplier_return_credit_evidence FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY supplier_return_credit_append ON billing.supplier_return_credit_evidence FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
    AND actor=current_setting('school.actor',true));
GRANT SELECT, INSERT ON billing.supplier_return_credit_evidence TO staff_app;
