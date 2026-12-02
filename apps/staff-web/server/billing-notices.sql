-- One informational billing notice per original invoice.
CREATE TABLE IF NOT EXISTS billing.notices (
  invoice uuid PRIMARY KEY, org text NOT NULL,
  provider text NOT NULL CHECK(provider IN ('local','nhn-test')), template text NOT NULL,
  state text NOT NULL DEFAULT 'requested' CHECK(state IN ('requested','accepted','delivered','failed','withdrawn')),
  request_id text, recipient_seq integer CHECK(recipient_seq >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((request_id IS NULL) = (recipient_seq IS NULL)),
  CHECK (state NOT IN ('accepted','delivered') OR request_id IS NOT NULL),
  UNIQUE(org,invoice), UNIQUE(provider,request_id,recipient_seq),
  FOREIGN KEY(org,invoice) REFERENCES billing.invoices(org,id)
);
CREATE TABLE IF NOT EXISTS billing.notice_audit (
  invoice uuid NOT NULL, org text NOT NULL, state text NOT NULL,
  actor text NOT NULL, request_id uuid NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(invoice,state), FOREIGN KEY(org,invoice) REFERENCES billing.notices(org,invoice),
  FOREIGN KEY(org,actor) REFERENCES school.memberships(org,actor)
);
CREATE TABLE IF NOT EXISTS billing.simulated_notices (
  invoice uuid PRIMARY KEY REFERENCES billing.invoices(id),
  outcome text NOT NULL DEFAULT 'delivered' CHECK(outcome IN ('accepted','delivered','failed'))
);
ALTER TABLE billing.notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.notice_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.simulated_notices ENABLE ROW LEVEL SECURITY;
DO $policies$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='billing' AND tablename='notices' AND policyname='notice_operator') THEN
    CREATE POLICY notice_operator ON billing.notices TO staff_app USING
      (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
  END IF;
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='billing' AND tablename='notice_audit' AND policyname='notice_operator') THEN
    CREATE POLICY notice_operator ON billing.notice_audit TO staff_app USING
      (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
  END IF;
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='billing' AND tablename='simulated_notices' AND policyname='simulated_notice') THEN
    CREATE POLICY simulated_notice ON billing.simulated_notices TO staff_app USING
      (invoice::text=current_setting('billing.notice_target',true));
  END IF;
END $policies$;
GRANT SELECT ON billing.notices,billing.notice_audit,billing.simulated_notices TO staff_app;
GRANT INSERT(invoice,org,provider,template), UPDATE(state,request_id,recipient_seq) ON billing.notices TO staff_app;
GRANT INSERT(invoice) ON billing.simulated_notices TO staff_app;
CREATE OR REPLACE FUNCTION billing.notice_event() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog AS $f$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF OLD.state IN ('delivered','failed','withdrawn') OR NEW.state='requested'
       OR (OLD.request_id IS NOT NULL AND (OLD.request_id,OLD.recipient_seq) IS DISTINCT FROM (NEW.request_id,NEW.recipient_seq)) THEN
      RAISE EXCEPTION 'Invalid billing notice transition';
    END IF;
    IF NEW.state=OLD.state THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO billing.notice_audit(invoice,org,state,actor,request_id)
    VALUES(NEW.invoice,NEW.org,NEW.state,current_setting('school.actor'),current_setting('school.request')::uuid);
  RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION billing.notice_event() FROM PUBLIC;
CREATE OR REPLACE TRIGGER notice_transition AFTER INSERT OR UPDATE ON billing.notices
  FOR EACH ROW EXECUTE FUNCTION billing.notice_event();
