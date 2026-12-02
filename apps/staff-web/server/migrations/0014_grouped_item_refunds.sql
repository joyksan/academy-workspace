ALTER TABLE billing.operations ADD COLUMN IF NOT EXISTS target_invoice uuid;
DO $fk$ BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_constraint
    WHERE conrelid = 'billing.operations'::regclass AND conname = 'operations_target_invoice_fkey'
  ) THEN
    ALTER TABLE billing.operations
      ADD CONSTRAINT operations_target_invoice_fkey
      FOREIGN KEY (org, target_invoice) REFERENCES billing.invoices(org, id);
  END IF;
  IF NOT EXISTS (
    SELECT FROM pg_constraint
    WHERE conrelid = 'billing.operations'::regclass AND conname = 'operations_group_item_fkey'
  ) THEN
    ALTER TABLE billing.operations
      ADD CONSTRAINT operations_group_item_fkey
      FOREIGN KEY (invoice, target_invoice) REFERENCES billing.invoice_group_items(group_id, invoice);
  END IF;
  IF NOT EXISTS (
    SELECT FROM pg_constraint
    WHERE conrelid = 'billing.operations'::regclass AND conname = 'operations_target_invoice_refund_only'
  ) THEN
    ALTER TABLE billing.operations
      ADD CONSTRAINT operations_target_invoice_refund_only
      CHECK (target_invoice IS NULL OR (kind = 'refund' AND target_invoice <> invoice));
  END IF;
END $fk$;
CREATE INDEX IF NOT EXISTS operations_invoice_target
  ON billing.operations(org, invoice, target_invoice)
  WHERE target_invoice IS NOT NULL;
GRANT INSERT(target_invoice) ON billing.operations TO staff_app;
