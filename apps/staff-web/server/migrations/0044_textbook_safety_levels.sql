CREATE TABLE school.textbook_safety_levels (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, book uuid NOT NULL, warehouse uuid NOT NULL,
  minimum int NOT NULL CHECK(minimum BETWEEN 0 AND 999999),
  target int NOT NULL CHECK(target BETWEEN minimum AND 999999),
  prior uuid, revision int NOT NULL CHECK(revision>0),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,id), FOREIGN KEY(org,book) REFERENCES school.textbook_catalog,
  FOREIGN KEY(org,warehouse) REFERENCES school.textbook_warehouses,
  FOREIGN KEY(org,actor) REFERENCES school.memberships,
  UNIQUE(org,warehouse,book,revision),
  UNIQUE(org,warehouse,book,id),
  FOREIGN KEY(org,warehouse,book,prior) REFERENCES school.textbook_safety_levels(org,warehouse,book,id),
  CHECK ((prior IS NULL) = (revision=1))
);
ALTER TABLE school.textbook_safety_levels ENABLE ROW LEVEL SECURITY;
CREATE POLICY textbook_safety_read ON school.textbook_safety_levels FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY textbook_safety_append ON school.textbook_safety_levels FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
   AND actor=current_setting('school.actor',true));
GRANT SELECT, INSERT ON school.textbook_safety_levels TO staff_app;
