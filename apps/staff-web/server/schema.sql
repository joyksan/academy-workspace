CREATE SCHEMA IF NOT EXISTS staff;
REVOKE ALL ON SCHEMA staff FROM PUBLIC;
GRANT USAGE ON SCHEMA staff TO staff_app;

CREATE TABLE IF NOT EXISTS staff.sessions (
  id uuid PRIMARY KEY, actor text NOT NULL CHECK (actor IN ('M1','T1')),
  org text NOT NULL CHECK (org IN ('A','B')), expires_at timestamptz NOT NULL,
  fail_list boolean NOT NULL DEFAULT false, failed_originals text[] NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS staff.files (
  sandbox uuid NOT NULL REFERENCES staff.sessions(id), org text NOT NULL, file_id text NOT NULL,
  name text NOT NULL, parent text NOT NULL, PRIMARY KEY (sandbox, org, file_id)
);
CREATE TABLE IF NOT EXISTS staff.grants (
  sandbox uuid NOT NULL, org text NOT NULL, file_id text NOT NULL, actor text NOT NULL, active boolean NOT NULL,
  PRIMARY KEY (sandbox, org, file_id, actor),
  FOREIGN KEY (sandbox,org,file_id) REFERENCES staff.files(sandbox,org,file_id)
);
CREATE TABLE IF NOT EXISTS staff.reads (
  sandbox uuid NOT NULL REFERENCES staff.sessions(id), org text NOT NULL, actor text NOT NULL,
  notice_id text NOT NULL, PRIMARY KEY (sandbox, org, actor, notice_id)
);
CREATE TABLE IF NOT EXISTS staff.audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  sandbox uuid NOT NULL, org text NOT NULL, actor text NOT NULL, request_id uuid NOT NULL,
  tx text NOT NULL DEFAULT pg_current_xact_id()::text, entity text NOT NULL, operation text NOT NULL,
  target text NOT NULL, before_value jsonb, after_value jsonb
);
CREATE INDEX IF NOT EXISTS audit_workspace_time ON staff.audit(sandbox,org,id DESC);
GRANT SELECT, INSERT, UPDATE ON staff.sessions TO staff_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON staff.files, staff.grants, staff.reads TO staff_app;
GRANT SELECT ON staff.audit TO staff_app;

DO $policy$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['files','grants','reads','audit'] LOOP
    EXECUTE format('ALTER TABLE staff.%I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='staff' AND tablename=t AND policyname='workspace_scope') THEN
      EXECUTE format('CREATE POLICY workspace_scope ON staff.%I USING
        (sandbox = nullif(current_setting(''staff.sandbox'', true), '''')::uuid AND org = current_setting(''staff.org'', true)%s)',
        t, CASE WHEN t='audit' THEN ' AND current_setting(''staff.actor'',true) = ''M1''' ELSE '' END);
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='staff' AND tablename='audit' AND policyname='audit_operator') THEN
    CREATE POLICY audit_operator ON staff.audit AS RESTRICTIVE FOR SELECT
      USING (current_setting('staff.org',true)='A' AND current_setting('staff.actor',true)='M1');
  END IF;
END
$policy$;

CREATE OR REPLACE FUNCTION staff.record_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, staff AS $fn$
DECLARE
  old_row jsonb := to_jsonb(OLD);
  new_row jsonb := to_jsonb(NEW);
  row_data jsonb := coalesce(new_row, old_row);
  fields text[]; before_data jsonb; after_data jsonb; target_id text;
BEGIN
  IF TG_OP='UPDATE' AND old_row = new_row THEN RETURN NULL; END IF;
  CASE TG_TABLE_NAME
    WHEN 'files' THEN fields := ARRAY['name','parent']; target_id := row_data->>'file_id';
    WHEN 'grants' THEN fields := ARRAY['actor','active']; target_id := row_data->>'file_id';
    WHEN 'reads' THEN fields := ARRAY['actor','notice_id']; target_id := row_data->>'notice_id';
  END CASE;
  SELECT jsonb_object_agg(key,value) INTO before_data FROM jsonb_each(old_row) WHERE key=ANY(fields);
  SELECT jsonb_object_agg(key,value) INTO after_data FROM jsonb_each(new_row) WHERE key=ANY(fields);
  INSERT INTO staff.audit(sandbox,org,actor,request_id,entity,operation,target,before_value,after_value)
  VALUES ((row_data->>'sandbox')::uuid,row_data->>'org',nullif(current_setting('staff.actor'),''),current_setting('staff.request')::uuid,
    TG_TABLE_NAME,TG_OP,target_id,before_data,after_data);
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION staff.record_change() FROM PUBLIC;
DO $triggers$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['files','grants','reads'] LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON staff.%I FOR EACH ROW EXECUTE FUNCTION staff.record_change()', t);
  END LOOP;
END
$triggers$;

CREATE OR REPLACE FUNCTION staff.record_original_request(target_file text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, staff AS $fn$
  INSERT INTO staff.audit(sandbox,org,actor,request_id,entity,operation,target)
  SELECT f.sandbox,f.org,g.actor,current_setting('staff.request')::uuid,'originals','REQUEST',f.file_id
  FROM staff.files f JOIN staff.grants g USING(sandbox,org,file_id)
  WHERE f.sandbox=current_setting('staff.sandbox')::uuid AND f.org=current_setting('staff.org')
    AND f.file_id=target_file AND g.actor=current_setting('staff.actor') AND g.active;
$fn$;
REVOKE ALL ON FUNCTION staff.record_original_request(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION staff.record_original_request(text) TO staff_app;
