CREATE SCHEMA IF NOT EXISTS billing;
REVOKE ALL ON SCHEMA billing FROM PUBLIC;
GRANT USAGE ON SCHEMA billing TO staff_app;

CREATE TABLE IF NOT EXISTS billing.invoices (
  id uuid PRIMARY KEY, org text NOT NULL, student text NOT NULL, guardian text NOT NULL,
  title text NOT NULL CHECK(length(title) BETWEEN 1 AND 80),
  amount integer NOT NULL CHECK(amount BETWEEN 1 AND 999999999),
  provider text NOT NULL CHECK(provider IN ('local','toss-test')),
  issued_by text NOT NULL DEFAULT current_setting('school.actor'),
  issued_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(org,id), FOREIGN KEY(org,student) REFERENCES school.students(org,id),
  FOREIGN KEY(org,guardian) REFERENCES school.guardians(org,id),
  FOREIGN KEY(org,issued_by) REFERENCES school.memberships(org,actor)
);
CREATE INDEX IF NOT EXISTS invoice_student ON billing.invoices(org,student,issued_at DESC);
ALTER TABLE billing.invoices ADD COLUMN IF NOT EXISTS due_day date;
CREATE TABLE IF NOT EXISTS billing.operations (
  id uuid PRIMARY KEY, org text NOT NULL, invoice uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('receipt','refund')),
  amount integer NOT NULL CHECK(amount>0), reason text NOT NULL, payment_key text NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), created_at timestamptz NOT NULL DEFAULT now(),
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','done','declined')),
  UNIQUE(org,invoice,id), FOREIGN KEY(org,invoice) REFERENCES billing.invoices(org,id),
  FOREIGN KEY(org,actor) REFERENCES school.memberships(org,actor)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_operation ON billing.operations(invoice) WHERE state='pending';
CREATE TABLE IF NOT EXISTS billing.entries (
  org text NOT NULL, invoice uuid NOT NULL, reference text NOT NULL, kind text NOT NULL CHECK(kind IN ('charge','receipt','refund')),
  amount integer NOT NULL CHECK(amount>0), payment_key text, operation uuid, occurred_at timestamptz NOT NULL,
  PRIMARY KEY(invoice,reference), UNIQUE(operation), FOREIGN KEY(org,invoice) REFERENCES billing.invoices(org,id),
  FOREIGN KEY(org,invoice,operation) REFERENCES billing.operations(org,invoice,id)
);
CREATE TABLE IF NOT EXISTS billing.audit (
  invoice uuid NOT NULL, reference text NOT NULL, org text NOT NULL, actor text,
  source text NOT NULL, request_id uuid NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(invoice,reference), FOREIGN KEY(invoice,reference) REFERENCES billing.entries(invoice,reference),
  FOREIGN KEY(org,actor) REFERENCES school.memberships(org,actor)
);
-- The local PG commits independently of the staff ledger, like a remote test merchant.
CREATE TABLE IF NOT EXISTS billing.simulated_transactions (
  invoice uuid NOT NULL REFERENCES billing.invoices(id), command uuid PRIMARY KEY,
  kind text NOT NULL CHECK(kind IN ('receipt','refund')), amount integer NOT NULL CHECK(amount>0),
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS simulated_receipt ON billing.simulated_transactions(invoice) WHERE kind='receipt';

DO $rls$
DECLARE pair text[];
BEGIN
  FOREACH pair SLICE 1 IN ARRAY ARRAY[['invoices','id'],['operations','invoice'],['entries','invoice'],['audit','invoice']] LOOP
    EXECUTE format('ALTER TABLE billing.%I ENABLE ROW LEVEL SECURITY',pair[1]);
    IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='billing' AND tablename=pair[1] AND policyname='billing_scope') THEN
      EXECUTE format('CREATE POLICY billing_scope ON billing.%I TO staff_app USING (
        (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'')
        OR (current_setting(''billing.channel'',true)=''webhook'' AND %I::text=current_setting(''billing.target'',true)))',pair[1],pair[2]);
    END IF;
  END LOOP;
  ALTER TABLE billing.simulated_transactions ENABLE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='billing' AND tablename='simulated_transactions' AND policyname='simulated_order') THEN
    CREATE POLICY simulated_order ON billing.simulated_transactions TO staff_app USING (invoice::text=current_setting('billing.target',true));
  END IF;
END
$rls$;
GRANT SELECT ON billing.invoices,billing.entries,billing.operations,billing.audit,billing.simulated_transactions TO staff_app;
GRANT INSERT(id,org,student,guardian,title,amount,provider,due_day) ON billing.invoices TO staff_app;
GRANT INSERT(id,org,invoice,kind,amount,reason,payment_key), UPDATE(state) ON billing.operations TO staff_app;
GRANT INSERT ON billing.entries,billing.simulated_transactions TO staff_app;

CREATE OR REPLACE FUNCTION billing.lock_recipient(p_student text,p_guardian text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $f$
  SELECT EXISTS(SELECT FROM school.guardian_links WHERE org=current_setting('school.org')
    AND current_setting('school.role')='operator' AND student=p_student AND guardian=p_guardian AND billing
    AND starts_on<=(now() AT TIME ZONE 'Asia/Seoul')::date AND (ends_on IS NULL OR (now() AT TIME ZONE 'Asia/Seoul')::date<ends_on) FOR SHARE);
$f$;
REVOKE ALL ON FUNCTION billing.lock_recipient(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.lock_recipient(text,text) TO staff_app;

CREATE OR REPLACE FUNCTION billing.record_charge() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog AS $f$
BEGIN
  INSERT INTO billing.entries(org,invoice,reference,kind,amount,occurred_at)
    VALUES(NEW.org,NEW.id,'charge','charge',NEW.amount,NEW.issued_at);
  RETURN NULL;
END $f$;
CREATE OR REPLACE FUNCTION billing.audit_entry() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog AS $f$
BEGIN
  INSERT INTO billing.audit(invoice,reference,org,actor,source,request_id)
    VALUES(NEW.invoice,NEW.reference,NEW.org,nullif(current_setting('school.actor',true),''),
      coalesce(nullif(current_setting('billing.channel',true),''),'staff'),current_setting('school.request')::uuid);
  RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION billing.record_charge(), billing.audit_entry() FROM PUBLIC;
CREATE OR REPLACE TRIGGER invoice_charge AFTER INSERT ON billing.invoices FOR EACH ROW EXECUTE FUNCTION billing.record_charge();
CREATE OR REPLACE TRIGGER ledger_audit AFTER INSERT ON billing.entries FOR EACH ROW EXECUTE FUNCTION billing.audit_entry();

CREATE INDEX IF NOT EXISTS billing_period ON billing.entries(org,occurred_at);
CREATE TABLE IF NOT EXISTS billing.exports (
  request_id uuid PRIMARY KEY DEFAULT current_setting('school.request')::uuid,
  org text NOT NULL DEFAULT current_setting('school.org'),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  invoices uuid[] NOT NULL CHECK(cardinality(invoices) BETWEEN 1 AND 30),
  FOREIGN KEY(org,actor) REFERENCES school.memberships(org,actor)
);
ALTER TABLE billing.exports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS export_writer ON billing.exports;
CREATE POLICY export_writer ON billing.exports FOR INSERT TO staff_app WITH CHECK (
  org=current_setting('school.org',true) AND actor=current_setting('school.actor',true)
  AND request_id=current_setting('school.request')::uuid AND current_setting('school.role',true)='operator'
);
REVOKE SELECT ON billing.exports FROM staff_app;
GRANT INSERT(invoices) ON billing.exports TO staff_app;
