CREATE TABLE school.textbook_inspection_holds (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, order_id uuid NOT NULL,
  delivery text NOT NULL, label text NOT NULL, note text NOT NULL,
  quantity int NOT NULL CHECK(quantity BETWEEN 1 AND 999999),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,id), UNIQUE(org,order_id,delivery), UNIQUE(org,order_id,id),
  FOREIGN KEY(org,order_id) REFERENCES school.textbook_orders,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.textbook_inspection_results (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, order_id uuid NOT NULL, hold uuid NOT NULL,
  status text NOT NULL CHECK(status IN ('accept','return')),
  note text NOT NULL, shipment_reference text, receipt uuid,
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,id), UNIQUE(org,hold), UNIQUE(org,receipt), UNIQUE(org,order_id,shipment_reference),
  FOREIGN KEY(org,order_id,hold) REFERENCES school.textbook_inspection_holds(org,order_id,id),
  FOREIGN KEY(org,receipt) REFERENCES school.textbook_commands,
  FOREIGN KEY(org,actor) REFERENCES school.memberships,
  CHECK ((status='accept' AND receipt=id AND receipt IS NOT NULL AND shipment_reference IS NULL)
    OR (status='return' AND receipt IS NULL AND shipment_reference IS NOT NULL))
);
ALTER TABLE school.textbook_inspection_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.textbook_inspection_results ENABLE ROW LEVEL SECURITY;
CREATE POLICY textbook_inspection_hold_read ON school.textbook_inspection_holds FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY textbook_inspection_hold_append ON school.textbook_inspection_holds FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
   AND actor=current_setting('school.actor',true));
CREATE POLICY textbook_inspection_result_read ON school.textbook_inspection_results FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY textbook_inspection_result_append ON school.textbook_inspection_results FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
   AND actor=current_setting('school.actor',true));
GRANT SELECT, INSERT ON school.textbook_inspection_holds, school.textbook_inspection_results TO staff_app;
