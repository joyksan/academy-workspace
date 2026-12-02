ALTER TABLE school.textbook_commands DROP CONSTRAINT textbook_commands_kind_check,
  DROP CONSTRAINT textbook_distribution_origin;
ALTER TABLE school.textbook_commands
  ADD COLUMN return_reference text,
  ADD CONSTRAINT textbook_commands_kind_check CHECK (kind IN ('receive','transfer','issue','student-return','supplier-return','count')),
  ADD CONSTRAINT textbook_distribution_origin CHECK(
    (kind='issue' AND lesson IS NOT NULL AND student IS NOT NULL AND original IS NULL AND count_id IS NULL) OR
    (kind IN ('student-return','supplier-return') AND original IS NOT NULL AND lesson IS NULL AND student IS NULL AND count_id IS NULL) OR
    (kind IN ('receive','transfer') AND lesson IS NULL AND student IS NULL AND original IS NULL AND count_id IS NULL) OR
    (kind='count' AND count_id IS NOT NULL AND lesson IS NULL AND student IS NULL AND original IS NULL AND effective_at IS NULL)
  ),
  ADD CHECK ((kind='supplier-return' AND return_reference IS NOT NULL AND length(return_reference) BETWEEN 1 AND 100)
    OR (kind<>'supplier-return' AND return_reference IS NULL));
CREATE UNIQUE INDEX textbook_supplier_return_once ON school.textbook_commands(org,original,return_reference)
  WHERE kind='supplier-return';

CREATE TABLE school.textbook_supplier_return_results (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, sent uuid NOT NULL, status text NOT NULL CHECK(status IN ('accepted','rejected')),
  note text NOT NULL CHECK(length(note) BETWEEN 1 AND 200),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,id), UNIQUE(org,sent),
  FOREIGN KEY(org,sent) REFERENCES school.textbook_commands,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
ALTER TABLE school.textbook_supplier_return_results ENABLE ROW LEVEL SECURITY;
CREATE POLICY textbook_supplier_return_results_read ON school.textbook_supplier_return_results FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY textbook_supplier_return_results_append ON school.textbook_supplier_return_results FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
   AND actor=current_setting('school.actor',true));
GRANT SELECT, INSERT ON school.textbook_supplier_return_results TO staff_app;
