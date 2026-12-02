CREATE TABLE IF NOT EXISTS billing.payer_links (
  org text NOT NULL, invoice uuid NOT NULL, version integer NOT NULL CHECK(version > 0),
  token_hash bytea UNIQUE CHECK(octet_length(token_hash)=32), share_version integer NOT NULL,
  recipient_since date, expires timestamptz,
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org,invoice,version), FOREIGN KEY(org,invoice) REFERENCES billing.invoices(org,id),
  FOREIGN KEY(org,actor) REFERENCES school.memberships(org,actor),
  CHECK ((token_hash IS NULL AND expires IS NULL AND recipient_since IS NULL) OR
         (token_hash IS NOT NULL AND expires IS NOT NULL AND recipient_since IS NOT NULL))
);
ALTER TABLE billing.payer_links ADD COLUMN IF NOT EXISTS command_id uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS payer_link_command ON billing.payer_links(org,command_id);
ALTER TABLE billing.payer_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS operator_link ON billing.payer_links;
CREATE POLICY operator_link ON billing.payer_links TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
GRANT SELECT,INSERT(org,invoice,version,token_hash,share_version,recipient_since,expires,command_id) ON billing.payer_links TO staff_app;

-- The public read exposes one invoice and never grants table or staff access to its bearer.
CREATE OR REPLACE FUNCTION billing.payer_invoice_target(p_hash bytea)
RETURNS TABLE(org text,invoice uuid,merchant text,academy text,student text,amount integer,"dueDay" text,settled boolean,deposit jsonb)
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT i.org,i.id,i.merchant_mid,p.deposit->>'academy', CASE WHEN char_length(s.name)>1 THEN left(s.name,1)||'○' ELSE '학생' END,
    i.amount,i.due_day::text,paid.received,CASE WHEN i.provider='manual' AND NOT paid.received THEN
      jsonb_build_object('bank',p.deposit->>'bank','number',p.deposit->>'number','holder',p.deposit->>'holder') END
  FROM billing.payer_links l
  JOIN billing.invoices i ON (i.org,i.id)=(l.org,l.invoice)
  JOIN school.students s ON (s.org,s.id)=(i.org,i.student)
  JOIN LATERAL (SELECT allow_invoice_share,share_version,methods,deposit FROM billing.collection_settings
    WHERE org=i.org ORDER BY version DESC LIMIT 1) p ON p.allow_invoice_share AND p.share_version=l.share_version
      AND ((i.provider='manual' AND 'bank'=ANY(p.methods) AND p.deposit IS NOT NULL) OR (i.provider='toss-test' AND i.merchant_mid IS NOT NULL))
  CROSS JOIN LATERAL (SELECT EXISTS(SELECT FROM billing.entries WHERE invoice=i.id AND kind='receipt') AS received) paid
  WHERE l.token_hash=p_hash AND l.expires>now()
    AND NOT EXISTS (SELECT FROM billing.payer_links newer WHERE (newer.org,newer.invoice)=(l.org,l.invoice) AND newer.version>l.version)
    AND EXISTS (SELECT FROM school.guardian_links g WHERE (g.org,g.student,g.guardian)=(i.org,i.student,i.guardian)
      AND g.billing AND g.starts_on=l.recipient_since AND g.starts_on<=(now() AT TIME ZONE 'Asia/Seoul')::date
      AND (g.ends_on IS NULL OR (now() AT TIME ZONE 'Asia/Seoul')::date<g.ends_on));
$fn$;
REVOKE ALL ON FUNCTION billing.payer_invoice_target(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.payer_invoice_target(bytea) TO staff_app;

CREATE OR REPLACE FUNCTION billing.read_payer_invoice(p_hash bytea)
RETURNS TABLE(academy text,student text,amount integer,"dueDay" text,settled boolean,deposit jsonb)
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $fn$
  SELECT t.academy,t.student,t.amount,t."dueDay",t.settled,t.deposit FROM billing.payer_invoice_target(p_hash) t
$fn$;
REVOKE ALL ON FUNCTION billing.read_payer_invoice(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.read_payer_invoice(bytea) TO staff_app;

-- Payer confirmation can read and reconcile only the invoice named by the active bearer link.
DO $policies$
DECLARE pair text[];
BEGIN
  FOREACH pair SLICE 1 IN ARRAY ARRAY[['invoices','id'],['operations','invoice'],['entries','invoice']] LOOP
    EXECUTE format('DROP POLICY IF EXISTS payer_confirmation ON billing.%I',pair[1]);
    EXECUTE format('CREATE POLICY payer_confirmation ON billing.%I FOR SELECT TO staff_app USING (
      current_setting(''billing.channel'',true)=''payer'' AND %I IN
      (SELECT t.invoice FROM billing.payer_invoice_target(decode(current_setting(''billing.payer_hash'',true),''hex'')) t))',
      pair[1],pair[2]);
  END LOOP;
END
$policies$;

DROP POLICY IF EXISTS payer_reconciles_entry ON billing.entries;
CREATE POLICY payer_reconciles_entry ON billing.entries FOR INSERT TO staff_app WITH CHECK (
  current_setting('billing.channel',true)='payer' AND kind IN ('receipt','refund') AND invoice IN
  (SELECT t.invoice FROM billing.payer_invoice_target(decode(current_setting('billing.payer_hash',true),'hex')) t));

DROP POLICY IF EXISTS payer_completes_operation ON billing.operations;
CREATE POLICY payer_completes_operation ON billing.operations FOR UPDATE TO staff_app USING (
  current_setting('billing.channel',true)='payer' AND state='pending' AND invoice IN
  (SELECT t.invoice FROM billing.payer_invoice_target(decode(current_setting('billing.payer_hash',true),'hex')) t))
WITH CHECK (state='done' AND current_setting('billing.channel',true)='payer' AND invoice IN
  (SELECT t.invoice FROM billing.payer_invoice_target(decode(current_setting('billing.payer_hash',true),'hex')) t));

CREATE OR REPLACE FUNCTION billing.lock_payer_recipient(p_hash bytea) RETURNS boolean
LANGUAGE sql VOLATILE STRICT SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT EXISTS (
    SELECT FROM billing.payer_invoice_target(p_hash) target
    JOIN billing.invoices i ON i.id=target.invoice
    JOIN billing.payer_links l ON l.token_hash=p_hash
    JOIN school.guardian_links g ON (g.org,g.student,g.guardian,g.starts_on)=(i.org,i.student,i.guardian,l.recipient_since)
    WHERE g.billing AND (g.ends_on IS NULL OR (now() AT TIME ZONE 'Asia/Seoul')::date<g.ends_on)
    FOR SHARE OF g);
$fn$;
REVOKE ALL ON FUNCTION billing.lock_payer_recipient(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.lock_payer_recipient(bytea) TO staff_app;
