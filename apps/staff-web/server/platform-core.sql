CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS students_search_trgm
  ON school.students USING gin (lower(name || ' ' || id) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS consultation_versions_search_trgm
  ON school.consultation_versions USING gin (lower(title || ' ' || body) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS billing_invoices_title_trgm
  ON billing.invoices USING gin (lower(title) gin_trgm_ops);

CREATE TABLE IF NOT EXISTS school.organizations (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{1,24}$'),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

INSERT INTO school.organizations(id, name) VALUES ('A', '학원 A'), ('B', '학원 B')
  ON CONFLICT (id) DO NOTHING;

GRANT SELECT ON school.organizations TO staff_app;

CREATE OR REPLACE FUNCTION school.membership_for(p_user text, p_org text)
RETURNS TABLE(actor text, role text) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,school AS $f$
  SELECT m.actor, m.role
  FROM school.memberships m
  JOIN school.employees e USING(actor)
  JOIN school.organizations o ON o.id = m.org
  WHERE e.auth_id = p_user AND m.org = p_org AND m.active AND o.active
  FOR SHARE OF m;
$f$;
REVOKE ALL ON FUNCTION school.membership_for(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.membership_for(text, text) TO staff_app;

CREATE TABLE IF NOT EXISTS school.inbox_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL REFERENCES school.organizations(id),
  recipient text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('consultation', 'attendance', 'billing', 'system')),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  target_area text NOT NULL CHECK (target_area IN ('work', 'students', 'attendance', 'consultations', 'billing', 'settings')),
  target_student text,
  target_id text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  read_at timestamptz,
  FOREIGN KEY (org, recipient) REFERENCES school.memberships(org, actor)
);

CREATE INDEX IF NOT EXISTS inbox_recipient_recent
  ON school.inbox_notifications(org, recipient, created_at DESC, id DESC);

ALTER TABLE school.inbox_notifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own_inbox ON school.inbox_notifications;
CREATE POLICY own_inbox ON school.inbox_notifications FOR ALL TO staff_app
  USING (org = current_setting('school.org', true) AND recipient = current_setting('school.actor', true))
  WITH CHECK (org = current_setting('school.org', true) AND recipient = current_setting('school.actor', true));
GRANT SELECT, INSERT, UPDATE (read_at) ON school.inbox_notifications TO staff_app;

CREATE TABLE IF NOT EXISTS school.saved_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL REFERENCES school.organizations(id),
  owner text NOT NULL,
  area text NOT NULL CHECK (area IN ('students', 'attendance', 'consultations', 'billing')),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
  scope text NOT NULL DEFAULT 'private' CHECK (scope IN ('private', 'org')),
  query jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(query) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org, owner) REFERENCES school.memberships(org, actor)
);

CREATE INDEX IF NOT EXISTS saved_views_lookup
  ON school.saved_views(org, area, scope, owner, name);

ALTER TABLE school.saved_views ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS saved_views_read ON school.saved_views;
CREATE POLICY saved_views_read ON school.saved_views FOR SELECT TO staff_app
  USING (
    org = current_setting('school.org', true)
    AND (area <> 'billing' OR current_setting('school.role', true) = 'operator')
    AND (owner = current_setting('school.actor', true) OR scope = 'org')
  );
DROP POLICY IF EXISTS saved_views_insert ON school.saved_views;
CREATE POLICY saved_views_insert ON school.saved_views FOR INSERT TO staff_app
  WITH CHECK (
    org = current_setting('school.org', true)
    AND owner = current_setting('school.actor', true)
    AND (area <> 'billing' OR current_setting('school.role', true) = 'operator')
    AND (scope = 'private' OR current_setting('school.role', true) = 'operator')
  );
DROP POLICY IF EXISTS saved_views_modify ON school.saved_views;
CREATE POLICY saved_views_modify ON school.saved_views FOR UPDATE TO staff_app
  USING (
    org = current_setting('school.org', true)
    AND (owner = current_setting('school.actor', true) OR (scope = 'org' AND current_setting('school.role', true) = 'operator'))
  )
  WITH CHECK (
    org = current_setting('school.org', true)
    AND (owner = current_setting('school.actor', true) OR (scope = 'org' AND current_setting('school.role', true) = 'operator'))
  );
DROP POLICY IF EXISTS saved_views_delete ON school.saved_views;
CREATE POLICY saved_views_delete ON school.saved_views FOR DELETE TO staff_app
  USING (
    org = current_setting('school.org', true)
    AND (owner = current_setting('school.actor', true) OR (scope = 'org' AND current_setting('school.role', true) = 'operator'))
  );
GRANT SELECT, INSERT, UPDATE (name, query, updated_at), DELETE ON school.saved_views TO staff_app;
