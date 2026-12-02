ALTER TABLE school.lessons
  ADD COLUMN cancelled_at timestamptz,
  DROP CONSTRAINT schedule_class_overlap,
  DROP CONSTRAINT schedule_teacher_overlap,
  DROP CONSTRAINT schedule_room_overlap,
  ADD CONSTRAINT schedule_class_overlap EXCLUDE USING gist
    (org WITH =, class_id WITH =, tsrange(day+starts_at, day+ends_at, '[)') WITH &&) WHERE (ends_at IS NOT NULL AND cancelled_at IS NULL),
  ADD CONSTRAINT schedule_teacher_overlap EXCLUDE USING gist
    (org WITH =, teacher WITH =, tsrange(day+starts_at, day+ends_at, '[)') WITH &&) WHERE (ends_at IS NOT NULL AND cancelled_at IS NULL),
  ADD CONSTRAINT schedule_room_overlap EXCLUDE USING gist
    (org WITH =, room_campus WITH =, lower(room) WITH =, tsrange(day+starts_at, day+ends_at, '[)') WITH &&)
    WHERE (ends_at IS NOT NULL AND cancelled_at IS NULL);
GRANT UPDATE(cancelled_at) ON school.lessons TO staff_app;

CREATE TABLE school.lesson_series (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, name text NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), command uuid NOT NULL, input jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp(), request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,id), UNIQUE(org,actor,command), FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.lesson_series_members (
  org text NOT NULL DEFAULT current_setting('school.org'), series uuid NOT NULL, lesson text NOT NULL, initial_day date NOT NULL,
  PRIMARY KEY(org,lesson), UNIQUE(org,series,initial_day), FOREIGN KEY(org,series) REFERENCES school.lesson_series,
  FOREIGN KEY(org,lesson) REFERENCES school.lessons
);
CREATE TABLE school.lesson_dispositions (
  org text NOT NULL DEFAULT current_setting('school.org'), lesson text NOT NULL, replacement text, replacement_day date,
  actor text NOT NULL DEFAULT current_setting('school.actor'), command uuid NOT NULL, input jsonb NOT NULL, reason text NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp(), request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,lesson), UNIQUE(org,actor,command), UNIQUE(org,replacement), FOREIGN KEY(org,actor) REFERENCES school.memberships,
  FOREIGN KEY(org,lesson) REFERENCES school.lessons, FOREIGN KEY(org,replacement) REFERENCES school.lessons,
  CHECK ((replacement IS NULL)=(replacement_day IS NULL) AND replacement IS DISTINCT FROM lesson)
);
ALTER TABLE school.lesson_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.lesson_series_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.lesson_dispositions ENABLE ROW LEVEL SECURITY;
CREATE POLICY operator ON school.lesson_series TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator')
  WITH CHECK (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator' AND actor=current_setting('school.actor'));
CREATE POLICY operator ON school.lesson_series_members TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY operator ON school.lesson_dispositions TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator')
  WITH CHECK (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator' AND actor=current_setting('school.actor'));
GRANT SELECT,INSERT ON school.lesson_series,school.lesson_series_members,school.lesson_dispositions TO staff_app;
CREATE INDEX academic_request_lesson ON school.academic_requests(org,lesson) WHERE lesson IS NOT NULL;

CREATE OR REPLACE FUNCTION school.lesson_student_ids(p_org text,p_lesson text) RETURNS TABLE(student text)
LANGUAGE sql STABLE ROWS 30 SET search_path=pg_catalog AS $$
  SELECT DISTINCT e.student FROM school.lessons l JOIN school.enrollments e
    ON (e.org,e.class_id)=(l.org,l.class_id) AND e.starts_on<=l.day AND (e.ends_on IS NULL OR l.day<e.ends_on)
    WHERE (l.org,l.id)=(p_org,p_lesson) AND l.cancelled_at IS NULL AND l.makeup_capacity IS NULL
  UNION ALL
  SELECT c.student FROM school.makeup_cases c JOIN school.lessons t ON (t.org,t.id)=(c.org,c.target_lesson) AND t.cancelled_at IS NULL WHERE (c.org,c.target_lesson)=(p_org,p_lesson) AND c.status<>'cancelled'
$$;

CREATE OR REPLACE FUNCTION school.learning_lesson_allowed(p_lesson text, p_lock boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,school AS $$
DECLARE tenant text := current_setting('school.org',true); cls text;
BEGIN
  IF p_lock THEN
    SELECT class_id INTO cls FROM school.lessons WHERE org=tenant AND id=p_lesson AND cancelled_at IS NULL FOR SHARE;
  ELSE
    SELECT class_id INTO cls FROM school.lessons WHERE org=tenant AND id=p_lesson AND cancelled_at IS NULL;
  END IF;
  IF NOT FOUND THEN RETURN false; END IF;
  IF current_setting('school.role',true)='operator' THEN RETURN true; END IF;
  IF current_setting('school.role',true) IS DISTINCT FROM 'teacher' THEN RETURN false; END IF;
  IF p_lock THEN
    PERFORM 1 FROM school.assignments WHERE org=tenant AND actor=current_setting('school.actor') AND class_id=cls AND active FOR SHARE;
  ELSE
    PERFORM 1 FROM school.assignments WHERE org=tenant AND actor=current_setting('school.actor') AND class_id=cls AND active;
  END IF;
  RETURN FOUND;
END $$;

CREATE INDEX academic_request_revision_lesson ON school.academic_request_changes(org,(record->>'lesson')) WHERE (record->>'lesson') IS NOT NULL;

-- A replacement preserves an older class-wide makeup lesson as well as a personal one.
ALTER POLICY schedule_insert ON school.lessons WITH CHECK (
  current_setting('school.role',true)='operator' AND schedule_version=1 AND kind IN ('정규','보강')
);
