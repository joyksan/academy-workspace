-- Existing class-wide makeup lessons have no individual roster or asserted seat count.
ALTER TABLE school.lessons ADD COLUMN makeup_capacity integer
  CHECK (makeup_capacity IS NULL OR (kind='보강' AND makeup_capacity>0 AND ends_at IS NOT NULL));
GRANT INSERT(makeup_capacity) ON school.lessons TO staff_app;
ALTER POLICY schedule_insert ON school.lessons WITH CHECK (
  current_setting('school.role',true)='operator' AND schedule_version=1 AND
  ((kind='정규' AND makeup_capacity IS NULL) OR (kind='보강' AND makeup_capacity IS NOT NULL))
);

CREATE TABLE school.makeup_cases (
  org text NOT NULL DEFAULT current_setting('school.org'), source_lesson text NOT NULL, student text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('session','materials')),
  status text NOT NULL CHECK (status IN ('planned','completed','cancelled')),
  target_lesson text, note text NOT NULL CHECK (length(note) <= 500), version integer NOT NULL CHECK (version>0),
  PRIMARY KEY (org,source_lesson,student),
  FOREIGN KEY(org,source_lesson,student) REFERENCES school.attendance(org,lesson,student),
  FOREIGN KEY(org,target_lesson) REFERENCES school.lessons(org,id),
  CHECK ((mode='session')=(target_lesson IS NOT NULL) AND target_lesson IS DISTINCT FROM source_lesson)
);
CREATE UNIQUE INDEX makeup_reserved_student ON school.makeup_cases(org,target_lesson,student)
  WHERE target_lesson IS NOT NULL AND status <> 'cancelled';
CREATE TABLE school.makeup_revisions (
  org text NOT NULL DEFAULT current_setting('school.org'), source_lesson text NOT NULL, student text NOT NULL,
  version integer NOT NULL, actor text NOT NULL DEFAULT current_setting('school.actor'), command uuid NOT NULL,
  input jsonb NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,source_lesson,student,version), UNIQUE(org,actor,command),
  FOREIGN KEY(org,source_lesson,student) REFERENCES school.makeup_cases,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
ALTER TABLE school.makeup_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.makeup_revisions ENABLE ROW LEVEL SECURITY;
CREATE POLICY operator ON school.makeup_cases TO staff_app USING (
  org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
);
CREATE POLICY operator ON school.makeup_revisions TO staff_app USING (
  org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
) WITH CHECK (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
  AND actor=current_setting('school.actor',true));
GRANT SELECT,INSERT ON school.makeup_cases,school.makeup_revisions TO staff_app;
GRANT UPDATE(mode,status,target_lesson,note,version) ON school.makeup_cases TO staff_app;

-- Internal roster primitive, also used by account-authorized portal routines.
CREATE FUNCTION school.lesson_student_ids(p_org text,p_lesson text) RETURNS TABLE(student text)
LANGUAGE sql STABLE ROWS 30 SET search_path=pg_catalog AS $$
  SELECT DISTINCT e.student FROM school.lessons l JOIN school.enrollments e
    ON (e.org,e.class_id)=(l.org,l.class_id) AND e.starts_on<=l.day AND (e.ends_on IS NULL OR l.day<e.ends_on)
    WHERE (l.org,l.id)=(p_org,p_lesson) AND l.makeup_capacity IS NULL
  UNION ALL
  SELECT c.student FROM school.makeup_cases c WHERE (c.org,c.target_lesson)=(p_org,p_lesson) AND c.status<>'cancelled'
$$;
REVOKE ALL ON FUNCTION school.lesson_student_ids(text,text) FROM PUBLIC;
CREATE FUNCTION school.lesson_students(p_lesson text) RETURNS TABLE(student text)
LANGUAGE sql STABLE SECURITY DEFINER ROWS 30 SET search_path=pg_catalog AS $$
  SELECT r.student FROM school.lesson_student_ids(current_setting('school.org',true),p_lesson) r
  WHERE school.learning_lesson_allowed(p_lesson)
$$;
REVOKE ALL ON FUNCTION school.lesson_students(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.lesson_students(text) TO staff_app;

CREATE OR REPLACE FUNCTION school.lock_roster_member(p_lesson text,p_student text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tenant text := current_setting('school.org',true); slot school.lessons%ROWTYPE;
BEGIN
  SELECT * INTO slot FROM school.lessons WHERE org=tenant AND id=p_lesson FOR SHARE;
  IF NOT FOUND OR NOT school.learning_lesson_allowed(p_lesson,true) THEN RETURN false; END IF;
  IF slot.makeup_capacity IS NULL THEN
    PERFORM 1 FROM school.enrollments WHERE org=tenant AND class_id=slot.class_id AND student=p_student
      AND starts_on<=slot.day AND (ends_on IS NULL OR slot.day<ends_on) FOR SHARE;
  ELSE
    PERFORM 1 FROM school.makeup_cases WHERE org=tenant AND target_lesson=p_lesson AND student=p_student
      AND status<>'cancelled' FOR SHARE;
  END IF;
  RETURN FOUND;
END $$;

-- Conflicts can span different lessons, classes and uncreated enrollment rows. All schedule,
-- enrollment and makeup writers take this tenant lock before inspecting those snapshots.
CREATE FUNCTION school.lock_timetable() RETURNS void LANGUAGE sql VOLATILE SET search_path=pg_catalog AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('school.timetable:' || current_setting('school.org'),0))
$$;
CREATE FUNCTION school.student_slot_conflicts(p_student text,p_day date,p_start time,p_end time,p_except_lesson text)
RETURNS TABLE(lesson text) LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT l.id FROM school.lessons l WHERE l.day=p_day AND l.id IS DISTINCT FROM p_except_lesson
    AND CASE WHEN p_end IS NULL THEN
          (l.starts_at=p_start OR (l.starts_at<p_start AND p_start<l.ends_at))
        ELSE l.starts_at<p_end AND (l.ends_at>p_start OR (l.ends_at IS NULL AND l.starts_at>=p_start))
        END
    AND EXISTS (SELECT FROM school.lesson_students(l.id) r WHERE r.student=p_student)
$$;
REVOKE ALL ON FUNCTION school.lock_timetable(),school.student_slot_conflicts(text,date,time,time,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.lock_timetable(),school.student_slot_conflicts(text,date,time,time,text) TO staff_app;
