DO $provider$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='billing.invoices'::regclass AND conname='invoice_collection_provider') THEN
    ALTER TABLE billing.invoices DROP CONSTRAINT invoices_provider_check,
      ADD CONSTRAINT invoice_collection_provider CHECK(provider IN ('manual','local','toss-test'));
  END IF;
END $provider$;

ALTER TABLE billing.entries ADD COLUMN IF NOT EXISTS method text CHECK(method IN ('bank','terminal','cash')),
  ADD COLUMN IF NOT EXISTS business_day date,
  ADD COLUMN IF NOT EXISTS evidence text CHECK(length(evidence) <= 80);
CREATE INDEX IF NOT EXISTS billing_collection_day ON billing.entries
  (org,(coalesce(business_day,(occurred_at AT TIME ZONE 'Asia/Seoul')::date)));

CREATE TABLE IF NOT EXISTS billing.collection_settings (
  org text NOT NULL DEFAULT current_setting('school.org'),
  version integer NOT NULL CHECK(version > 0),
  methods text[] NOT NULL CHECK(methods <@ ARRAY['bank','terminal','cash']::text[]),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,version), FOREIGN KEY(org,actor) REFERENCES school.memberships(org,actor)
);
ALTER TABLE billing.collection_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS collection_operator ON billing.collection_settings;
CREATE POLICY collection_operator ON billing.collection_settings TO staff_app
  USING (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
GRANT SELECT, INSERT(version,methods) ON billing.collection_settings TO staff_app;

ALTER TABLE billing.collection_settings
  ADD COLUMN IF NOT EXISTS allow_invoice_share boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS deposit jsonb CHECK(jsonb_typeof(deposit)='object'),
  ADD COLUMN IF NOT EXISTS share_version integer NOT NULL DEFAULT 0;
GRANT INSERT(allow_invoice_share,deposit,share_version) ON billing.collection_settings TO staff_app;

ALTER TABLE billing.collection_settings ADD COLUMN IF NOT EXISTS merchant_mid text;
ALTER TABLE billing.invoices ADD COLUMN IF NOT EXISTS merchant_mid text CHECK (merchant_mid IS NULL OR provider='toss-test');
GRANT INSERT(merchant_mid) ON billing.collection_settings, billing.invoices TO staff_app;

CREATE TABLE IF NOT EXISTS billing.toss_connections (
  mid text NOT NULL, version integer NOT NULL CHECK(version>0),
  org text NOT NULL DEFAULT current_setting('school.org'), label text NOT NULL,
  client_key text NOT NULL, encrypted text NOT NULL, actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(mid,version), FOREIGN KEY(org,actor) REFERENCES school.memberships(org,actor)
);
ALTER TABLE billing.toss_connections ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS manage_connection ON billing.toss_connections;
CREATE POLICY manage_connection ON billing.toss_connections TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
GRANT SELECT,INSERT(mid,version,label,client_key,encrypted) ON billing.toss_connections TO staff_app;
CREATE OR REPLACE FUNCTION billing.toss_connection(target text)
RETURNS TABLE(org text,mid text,label text,version integer,encrypted text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT c.org,c.mid,c.label,c.version,c.encrypted FROM billing.toss_connections c
  WHERE c.mid=target ORDER BY c.version DESC LIMIT 1
$fn$;
REVOKE ALL ON FUNCTION billing.toss_connection(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.toss_connection(text) TO staff_app;

-- Older revisions required a webhook key and used the provider MID as the connection ID.
ALTER TABLE billing.toss_connections ADD COLUMN IF NOT EXISTS webhook_configured boolean NOT NULL DEFAULT true;
GRANT INSERT(webhook_configured) ON billing.toss_connections TO staff_app;
CREATE INDEX IF NOT EXISTS toss_connection_client ON billing.toss_connections(client_key);
CREATE OR REPLACE FUNCTION billing.toss_client_used_elsewhere(target text, client text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT EXISTS (SELECT FROM billing.toss_connections c WHERE c.client_key=client AND c.mid<>target)
$fn$;
REVOKE ALL ON FUNCTION billing.toss_client_used_elsewhere(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.toss_client_used_elsewhere(text,text) TO staff_app;

CREATE TABLE IF NOT EXISTS billing.toss_merchant_ids (
  connection_id text PRIMARY KEY,
  provider_mid text NOT NULL UNIQUE
);
INSERT INTO billing.toss_merchant_ids(connection_id,provider_mid)
  SELECT mid,mid FROM billing.toss_connections WHERE version=1 AND left(mid,1)<>'~'
  ON CONFLICT (connection_id) DO NOTHING;
ALTER TABLE billing.toss_merchant_ids ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS read_connection_mid ON billing.toss_merchant_ids;
CREATE POLICY read_connection_mid ON billing.toss_merchant_ids FOR SELECT TO staff_app
  USING (EXISTS (SELECT FROM billing.toss_connections c WHERE c.mid=connection_id));
GRANT SELECT ON billing.toss_merchant_ids TO staff_app;

CREATE OR REPLACE FUNCTION billing.bind_toss_mid(target text, academy text, reported text, invoice_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
  IF reported IS NULL OR btrim(reported)='' OR
     (left(target,1)<>'~' AND target<>reported) OR
     NOT EXISTS (SELECT FROM billing.toss_connections WHERE mid=target AND org=academy AND version=1)
  THEN RETURN false; END IF;
  IF left(target,1)='~' AND NOT EXISTS (
    SELECT FROM billing.invoices i WHERE i.id=invoice_id AND i.org=academy AND i.merchant_mid=target
  ) THEN RETURN false; END IF;
  INSERT INTO billing.toss_merchant_ids(connection_id,provider_mid) VALUES(target,reported)
    ON CONFLICT DO NOTHING;
  RETURN EXISTS (SELECT FROM billing.toss_merchant_ids WHERE connection_id=target AND provider_mid=reported);
END;
$fn$;
REVOKE ALL ON FUNCTION billing.bind_toss_mid(text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.bind_toss_mid(text,text,text,uuid) TO staff_app;
