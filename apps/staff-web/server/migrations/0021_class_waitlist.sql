ALTER TABLE school.classes
  ADD COLUMN capacity integer CHECK (capacity >= 0),
  ADD COLUMN capacity_version integer NOT NULL DEFAULT 0 CHECK (capacity_version >= 0);
GRANT UPDATE(capacity,capacity_version) ON school.classes TO staff_app;
CREATE POLICY capacity_operator ON school.classes AS RESTRICTIVE FOR UPDATE TO staff_app
  USING (current_setting('school.role',true)='operator');

CREATE TABLE school.class_waitlist (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  inquiry uuid NOT NULL, class_id text NOT NULL,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','withdrawn','promoted')),
  joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  joined_by text NOT NULL DEFAULT current_setting('school.actor'),
  closed_at timestamptz, closed_by text, student text, starts_on date,
  PRIMARY KEY(org,id),
  FOREIGN KEY(org,inquiry) REFERENCES school.inquiries,
  FOREIGN KEY(org,class_id) REFERENCES school.classes,
  FOREIGN KEY(org,joined_by) REFERENCES school.memberships,
  FOREIGN KEY(org,closed_by) REFERENCES school.memberships,
  FOREIGN KEY(org,student,class_id,starts_on) REFERENCES school.enrollments,
  CHECK ((status='waiting')=(closed_at IS NULL) AND (closed_at IS NULL)=(closed_by IS NULL)),
  CHECK ((status='promoted')=(student IS NOT NULL) AND (student IS NULL)=(starts_on IS NULL))
);
CREATE UNIQUE INDEX class_waitlist_open ON school.class_waitlist(org,inquiry,class_id) WHERE status='waiting';
CREATE INDEX class_waitlist_order ON school.class_waitlist(org,class_id,joined_at,id);
CREATE TABLE school.class_seat_commands (
  org text NOT NULL DEFAULT current_setting('school.org'), actor text NOT NULL DEFAULT current_setting('school.actor'),
  key uuid NOT NULL, class_id text NOT NULL, payload jsonb NOT NULL,
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,actor,key), FOREIGN KEY(org,actor) REFERENCES school.memberships,
  FOREIGN KEY(org,class_id) REFERENCES school.classes
);
ALTER TABLE school.class_waitlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.class_seat_commands ENABLE ROW LEVEL SECURITY;
CREATE POLICY operator ON school.class_waitlist TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY own_command ON school.class_seat_commands TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator' AND actor=current_setting('school.actor',true));
GRANT SELECT,INSERT ON school.class_waitlist,school.class_seat_commands TO staff_app;
GRANT UPDATE(status,closed_at,closed_by,student,starts_on) ON school.class_waitlist TO staff_app;

-- Enrollment periods are half open. Group starts and ends on the same day before measuring the peak.
CREATE FUNCTION school.class_seat_usage(p_class text,p_from date)
RETURNS TABLE(enrolled integer,peak integer) LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  WITH periods AS (
    SELECT greatest(starts_on,p_from) AS since,ends_on AS until
    FROM school.enrollments WHERE org=current_setting('school.org') AND class_id=p_class
      AND (ends_on IS NULL OR ends_on>p_from)
  ), changes AS (
    SELECT since AS day,1 AS delta FROM periods
    UNION ALL SELECT until,-1 FROM periods WHERE until IS NOT NULL
  ), daily AS (
    SELECT day,sum(sum(delta)) OVER (ORDER BY day) AS total FROM changes GROUP BY day
  )
  SELECT coalesce(max(total) FILTER (WHERE day=p_from),0)::integer,coalesce(max(total),0)::integer FROM daily
$$;
REVOKE ALL ON FUNCTION school.class_seat_usage(text,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.class_seat_usage(text,date) TO staff_app;
CREATE INDEX enrollments_seat_period ON school.enrollments(org,class_id,starts_on,ends_on);
