ALTER TABLE school.inbox_notifications
  ADD COLUMN IF NOT EXISTS dedupe_key text;

CREATE UNIQUE INDEX IF NOT EXISTS inbox_notifications_dedupe
  ON school.inbox_notifications(org, recipient, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS school.outbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL REFERENCES school.organizations(id),
  topic text NOT NULL CHECK (
    topic IN ('inbox.notify', 'billing.notice.dispatch', 'billing.notice.poll', 'export.audit.async')
  ),
  dedupe_key text NOT NULL CHECK (length(trim(dedupe_key)) BETWEEN 1 AND 200),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  actor text NOT NULL,
  request_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done', 'dead')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  locked_at timestamptz,
  processed_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, topic, dedupe_key),
  FOREIGN KEY (org, actor) REFERENCES school.memberships(org, actor)
);

CREATE INDEX IF NOT EXISTS outbox_pending_ready
  ON school.outbox_events(available_at, created_at, id)
  WHERE status = 'pending';

ALTER TABLE school.outbox_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS outbox_tenant_scope ON school.outbox_events;
CREATE POLICY outbox_tenant_scope ON school.outbox_events TO staff_app
  USING (org = current_setting('school.org', true))
  WITH CHECK (org = current_setting('school.org', true));

REVOKE ALL ON school.outbox_events FROM PUBLIC;
GRANT SELECT, INSERT ON school.outbox_events TO staff_app;

CREATE OR REPLACE FUNCTION school.claim_outbox_events(
  p_limit integer DEFAULT 10,
  p_stale_seconds integer DEFAULT 60
)
RETURNS SETOF school.outbox_events
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, school AS $f$
BEGIN
  UPDATE school.outbox_events
  SET status = 'pending', locked_at = NULL
  WHERE status = 'processing'
    AND locked_at < clock_timestamp() - make_interval(secs => GREATEST(1, COALESCE(p_stale_seconds, 60)));

  RETURN QUERY
  WITH batch AS (
    SELECT id
    FROM school.outbox_events
    WHERE status = 'pending'
      AND available_at <= clock_timestamp()
    ORDER BY available_at ASC, created_at ASC, id ASC
    FOR UPDATE SKIP LOCKED
    LIMIT GREATEST(1, LEAST(100, COALESCE(p_limit, 10)))
  )
  UPDATE school.outbox_events e
  SET status = 'processing',
      locked_at = clock_timestamp(),
      attempts = e.attempts + 1
  FROM batch
  WHERE e.id = batch.id
  RETURNING e.*;
END
$f$;

CREATE OR REPLACE FUNCTION school.complete_outbox_event(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, school AS $f$
BEGIN
  UPDATE school.outbox_events
  SET status = 'done',
      processed_at = clock_timestamp(),
      locked_at = NULL,
      last_error = NULL
  WHERE id = p_id AND status = 'processing';
  RETURN FOUND;
END
$f$;

CREATE OR REPLACE FUNCTION school.fail_outbox_event(
  p_id uuid,
  p_error text,
  p_backoff_seconds integer DEFAULT 30
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, school AS $f$
DECLARE next_state text;
BEGIN
  UPDATE school.outbox_events
  SET status = CASE WHEN attempts >= max_attempts THEN 'dead' ELSE 'pending' END,
      locked_at = NULL,
      available_at = CASE
        WHEN attempts >= max_attempts THEN available_at
        ELSE clock_timestamp() + make_interval(secs => GREATEST(0, COALESCE(p_backoff_seconds, 30)))
      END,
      last_error = left(COALESCE(p_error, ''), 1000)
  WHERE id = p_id AND status IN ('processing', 'pending')
  RETURNING status INTO next_state;
  RETURN next_state;
END
$f$;

CREATE OR REPLACE FUNCTION school.worker_actor_role(p_org text, p_actor text)
RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, school AS $f$
  SELECT m.role
  FROM school.memberships m
  JOIN school.organizations o ON o.id = m.org
  WHERE m.org = p_org AND m.actor = p_actor AND m.active AND o.active
  FOR SHARE OF m;
$f$;

CREATE OR REPLACE FUNCTION school.deliver_inbox_notification(
  p_org text,
  p_recipient text,
  p_kind text,
  p_title text,
  p_target_area text,
  p_target_student text,
  p_target_id text,
  p_dedupe_key text
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, school AS $f$
DECLARE inserted_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM school.memberships m
    JOIN school.organizations o ON o.id = m.org
    WHERE m.org = p_org AND m.actor = p_recipient AND m.active AND o.active
  ) THEN
    RETURN false;
  END IF;
  INSERT INTO school.inbox_notifications(
    org, recipient, kind, title, target_area, target_student, target_id, dedupe_key
  ) VALUES (
    p_org, p_recipient, p_kind, p_title, p_target_area, p_target_student, p_target_id, NULLIF(trim(p_dedupe_key), '')
  )
  ON CONFLICT (org, recipient, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
  RETURNING id INTO inserted_id;
  RETURN inserted_id IS NOT NULL;
END
$f$;

REVOKE ALL ON FUNCTION
  school.claim_outbox_events(integer, integer),
  school.complete_outbox_event(uuid),
  school.fail_outbox_event(uuid, text, integer),
  school.worker_actor_role(text, text),
  school.deliver_inbox_notification(text, text, text, text, text, text, text, text)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  school.claim_outbox_events(integer, integer),
  school.complete_outbox_event(uuid),
  school.fail_outbox_event(uuid, text, integer),
  school.worker_actor_role(text, text),
  school.deliver_inbox_notification(text, text, text, text, text, text, text, text)
TO staff_app;
