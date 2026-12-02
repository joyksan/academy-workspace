ALTER TABLE school.textbook_commands DROP CONSTRAINT textbook_commands_kind_check,
  DROP CONSTRAINT textbook_distribution_origin;
ALTER TABLE school.textbook_commands
  ADD COLUMN recovery_reference text,
  ADD CONSTRAINT textbook_commands_kind_check CHECK (kind IN ('receive','transfer','issue','student-return','supplier-return','supplier-return-receive','count')),
  ADD CONSTRAINT textbook_distribution_origin CHECK(
    (kind='issue' AND lesson IS NOT NULL AND student IS NOT NULL AND original IS NULL AND count_id IS NULL) OR
    (kind IN ('student-return','supplier-return','supplier-return-receive') AND original IS NOT NULL AND lesson IS NULL AND student IS NULL AND count_id IS NULL) OR
    (kind IN ('receive','transfer') AND lesson IS NULL AND student IS NULL AND original IS NULL AND count_id IS NULL) OR
    (kind='count' AND count_id IS NOT NULL AND lesson IS NULL AND student IS NULL AND effective_at IS NULL)
  ),
  ADD CHECK ((kind='supplier-return-receive' AND recovery_reference IS NOT NULL AND length(recovery_reference) BETWEEN 1 AND 100)
    OR (kind<>'supplier-return-receive' AND recovery_reference IS NULL));
CREATE UNIQUE INDEX textbook_supplier_recovery_once ON school.textbook_commands(org,original)
  WHERE kind='supplier-return-receive';
CREATE UNIQUE INDEX textbook_supplier_recovery_reference ON school.textbook_commands(org,recovery_reference)
  WHERE kind='supplier-return-receive';
