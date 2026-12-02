-- A group records the decision and its sources. Only original invoices book a charge.
CREATE TABLE IF NOT EXISTS billing.invoice_groups (
  id uuid PRIMARY KEY, org text NOT NULL, mode text NOT NULL CHECK (mode IN ('combined','statement','reissue')),
  title text NOT NULL, reason text NOT NULL, due_day date, with_links boolean NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org,id,mode), FOREIGN KEY (org,actor) REFERENCES school.memberships(org,actor)
);
CREATE TABLE IF NOT EXISTS billing.invoice_group_items (
  org text NOT NULL, group_id uuid NOT NULL, mode text NOT NULL, invoice uuid NOT NULL,
  PRIMARY KEY (group_id,invoice), FOREIGN KEY (org,group_id,mode) REFERENCES billing.invoice_groups(org,id,mode),
  FOREIGN KEY (org,invoice) REFERENCES billing.invoices(org,id), CHECK (invoice<>group_id)
);
ALTER TABLE billing.invoice_group_items ADD COLUMN IF NOT EXISTS released boolean NOT NULL DEFAULT false;
ALTER TABLE billing.invoice_group_items ADD COLUMN IF NOT EXISTS statement_link integer;
-- Before link versions were recorded on the items, the statement and its links shared a transaction timestamp.
UPDATE billing.invoice_group_items k SET statement_link=l.version
FROM billing.invoice_groups g JOIN billing.payer_links l ON l.org=g.org AND l.at=g.created_at AND l.actor=g.actor
WHERE g.id=k.group_id AND g.with_links AND k.mode='statement' AND l.invoice=k.invoice
  AND l.token_hash IS NOT NULL AND k.statement_link IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS active_payable_group ON billing.invoice_group_items(invoice)
  WHERE mode<>'statement' AND NOT released;
DROP INDEX IF EXISTS billing.one_payable_group;
GRANT UPDATE(released) ON billing.invoice_group_items TO staff_app;
ALTER TABLE billing.invoice_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.invoice_group_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS operator_groups ON billing.invoice_groups;
CREATE POLICY operator_groups ON billing.invoice_groups TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
DROP POLICY IF EXISTS operator_items ON billing.invoice_group_items;
CREATE POLICY operator_items ON billing.invoice_group_items TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
DROP POLICY IF EXISTS webhook_item ON billing.invoice_group_items;
CREATE POLICY webhook_item ON billing.invoice_group_items FOR SELECT TO staff_app USING
  (current_setting('billing.channel',true)='webhook' AND invoice::text=current_setting('billing.target',true));
GRANT SELECT,INSERT(id,org,mode,title,reason,due_day,with_links) ON billing.invoice_groups TO staff_app;
GRANT SELECT,INSERT(org,group_id,mode,invoice,statement_link) ON billing.invoice_group_items TO staff_app;

ALTER TABLE billing.invoices ADD COLUMN IF NOT EXISTS group_mode text CHECK(group_mode IN ('combined','reissue'));
DO $fk$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='billing.invoices'::regclass AND conname='invoice_group_origin') THEN
   ALTER TABLE billing.invoices ADD CONSTRAINT invoice_group_origin FOREIGN KEY(org,id,group_mode) REFERENCES billing.invoice_groups(org,id,mode);
 END IF;
END $fk$;
GRANT INSERT(group_mode) ON billing.invoices TO staff_app;
CREATE OR REPLACE TRIGGER invoice_charge AFTER INSERT ON billing.invoices FOR EACH ROW
  WHEN (NEW.group_mode IS NULL) EXECUTE FUNCTION billing.record_charge();

-- Immutable corrective events. The old invoice and every group item remain inspectable.
CREATE TABLE IF NOT EXISTS billing.invoice_changes (
  command uuid PRIMARY KEY, org text NOT NULL, invoice uuid UNIQUE, replacement uuid UNIQUE,
  group_id uuid UNIQUE, group_mode text, reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 120),
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(org,invoice) REFERENCES billing.invoices(org,id),
  FOREIGN KEY(org,replacement) REFERENCES billing.invoices(org,id),
  FOREIGN KEY(org,group_id,group_mode) REFERENCES billing.invoice_groups(org,id,mode),
  FOREIGN KEY(org,actor) REFERENCES school.memberships(org,actor),
  CHECK ((invoice IS NOT NULL AND replacement IS NOT NULL AND replacement=command AND invoice<>replacement AND group_id IS NULL AND group_mode IS NULL)
      OR (invoice IS NULL AND replacement IS NULL AND group_id IS NOT NULL AND group_mode IS NOT NULL))
);
ALTER TABLE billing.invoice_changes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS operator_changes ON billing.invoice_changes;
CREATE POLICY operator_changes ON billing.invoice_changes TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
DROP POLICY IF EXISTS webhook_changes ON billing.invoice_changes;
CREATE POLICY webhook_changes ON billing.invoice_changes FOR SELECT TO staff_app USING
  (current_setting('billing.channel',true)='webhook' AND coalesce(invoice,group_id)::text=current_setting('billing.target',true));
GRANT SELECT,INSERT(command,org,invoice,replacement,group_id,group_mode,reason) ON billing.invoice_changes TO staff_app;

CREATE OR REPLACE VIEW billing.inactive_invoices WITH (security_invoker=true) AS
  SELECT invoice AS id FROM billing.invoice_group_items WHERE mode<>'statement' AND NOT released
  UNION ALL SELECT invoice FROM billing.invoice_changes WHERE invoice IS NOT NULL
  UNION ALL SELECT group_id FROM billing.invoice_changes WHERE group_mode<>'statement';
GRANT SELECT ON billing.inactive_invoices TO staff_app;
