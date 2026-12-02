CREATE TABLE school.textbook_counts (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, book uuid NOT NULL, warehouse uuid NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  cutoff timestamptz NOT NULL, basis int NOT NULL, basis_lines int NOT NULL,
  cancelled_at timestamptz, cancelled_by text,
  PRIMARY KEY(org,id), UNIQUE(org,id,book),
  FOREIGN KEY(org,book) REFERENCES school.textbook_catalog,
  FOREIGN KEY(org,warehouse) REFERENCES school.textbook_warehouses,
  FOREIGN KEY(org,actor) REFERENCES school.memberships,
  FOREIGN KEY(org,cancelled_by) REFERENCES school.memberships,
  CHECK(basis BETWEEN 0 AND 999999 AND basis_lines>=0),
  CHECK((cancelled_at IS NULL)=(cancelled_by IS NULL))
);
CREATE INDEX textbook_open_count_lookup ON school.textbook_counts(org,book,warehouse,cutoff DESC) WHERE cancelled_at IS NULL;
ALTER TABLE school.textbook_counts ENABLE ROW LEVEL SECURITY;
CREATE POLICY textbook_count_read ON school.textbook_counts FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY textbook_count_append ON school.textbook_counts FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
   AND actor=current_setting('school.actor',true) AND cancelled_at IS NULL);
CREATE POLICY textbook_count_cancel ON school.textbook_counts FOR UPDATE TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator' AND cancelled_at IS NULL)
  WITH CHECK (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
    AND cancelled_at IS NOT NULL AND cancelled_by=current_setting('school.actor',true));
GRANT SELECT, INSERT ON school.textbook_counts TO staff_app;
GRANT UPDATE(cancelled_at,cancelled_by) ON school.textbook_counts TO staff_app;

ALTER TABLE school.textbook_commands DROP CONSTRAINT textbook_commands_kind_check,
  DROP CONSTRAINT textbook_distribution_origin;
ALTER TABLE school.textbook_commands
  ADD COLUMN effective_at timestamptz,
  ADD COLUMN count_id uuid,
  ADD FOREIGN KEY(org,count_id,book) REFERENCES school.textbook_counts(org,id,book),
  ADD CONSTRAINT textbook_commands_kind_check CHECK (kind IN ('receive','transfer','issue','student-return','count')),
  ADD CONSTRAINT textbook_distribution_origin CHECK(
    (kind='issue' AND lesson IS NOT NULL AND student IS NOT NULL AND original IS NULL AND count_id IS NULL) OR
    (kind='student-return' AND original IS NOT NULL AND lesson IS NULL AND student IS NULL AND count_id IS NULL) OR
    (kind IN ('receive','transfer') AND lesson IS NULL AND student IS NULL AND original IS NULL AND count_id IS NULL) OR
    (kind='count' AND count_id IS NOT NULL AND lesson IS NULL AND student IS NULL AND original IS NULL AND effective_at IS NULL)
  );
CREATE UNIQUE INDEX textbook_count_once ON school.textbook_commands(org,count_id) WHERE kind='count';
