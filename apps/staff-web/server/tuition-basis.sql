ALTER TABLE billing.invoices ADD COLUMN IF NOT EXISTS tuition jsonb;
ALTER TABLE billing.operations ADD COLUMN IF NOT EXISTS refund_basis jsonb;
GRANT INSERT(tuition) ON billing.invoices TO staff_app;
GRANT INSERT(refund_basis) ON billing.operations TO staff_app;
