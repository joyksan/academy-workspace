-- Link a physical order to a specific immutable revision of a supplier statement line.
-- The link records evidence; it does not create, revise or authorize a payable.
CREATE TABLE school.textbook_bill_links (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, order_id uuid NOT NULL, bill uuid NOT NULL, bill_version int NOT NULL,
  line_number int NOT NULL CHECK(line_number BETWEEN 1 AND 100),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,id), UNIQUE(org,order_id,bill,bill_version),
  FOREIGN KEY(org,order_id) REFERENCES school.textbook_orders,
  FOREIGN KEY(org,bill,bill_version) REFERENCES billing.supplier_events(org,bill,version),
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE INDEX textbook_bill_links_reverse ON school.textbook_bill_links(org,bill,bill_version,line_number,order_id);
CREATE INDEX textbook_bill_links_latest ON school.textbook_bill_links(org,order_id,at DESC,id DESC);
ALTER TABLE school.textbook_bill_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY textbook_bill_links_read ON school.textbook_bill_links FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY textbook_bill_links_append ON school.textbook_bill_links FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
   AND actor=current_setting('school.actor',true));
GRANT SELECT, INSERT ON school.textbook_bill_links TO staff_app;
