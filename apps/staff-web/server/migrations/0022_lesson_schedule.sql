CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Old lessons keep their recorded start. Unknown duration, teacher and room stay unknown.
ALTER TABLE school.lessons
  ADD COLUMN ends_at time,
  ADD COLUMN teacher text,
  ADD COLUMN room text,
  ADD COLUMN room_campus text,
  ADD COLUMN schedule_version integer NOT NULL DEFAULT 0,
  ADD FOREIGN KEY(org,class_id,teacher) REFERENCES school.assignments(org,class_id,actor),
  ADD CHECK (
    (schedule_version=0 AND ends_at IS NULL AND teacher IS NULL AND room IS NULL AND room_campus IS NULL)
    OR (schedule_version>0 AND ends_at IS NOT NULL AND starts_at<ends_at AND teacher IS NOT NULL
        AND room IS NOT NULL AND length(trim(room)) BETWEEN 1 AND 80 AND room_campus IS NOT NULL)
  ),
  ADD CONSTRAINT schedule_class_overlap EXCLUDE USING gist
    (org WITH =, class_id WITH =, tsrange(day+starts_at, day+ends_at, '[)') WITH &&) WHERE (ends_at IS NOT NULL),
  ADD CONSTRAINT schedule_teacher_overlap EXCLUDE USING gist
    (org WITH =, teacher WITH =, tsrange(day+starts_at, day+ends_at, '[)') WITH &&) WHERE (ends_at IS NOT NULL),
  ADD CONSTRAINT schedule_room_overlap EXCLUDE USING gist
    (org WITH =, room_campus WITH =, lower(room) WITH =, tsrange(day+starts_at, day+ends_at, '[)') WITH &&)
    WHERE (ends_at IS NOT NULL);

GRANT INSERT(org,id,class_id,day,starts_at,kind,ends_at,teacher,room,room_campus,schedule_version),
  UPDATE(day,starts_at,ends_at,teacher,room,room_campus,schedule_version) ON school.lessons TO staff_app;
CREATE POLICY schedule_insert ON school.lessons AS RESTRICTIVE FOR INSERT TO staff_app
  WITH CHECK (current_setting('school.role',true)='operator' AND kind='정규' AND schedule_version=1);
CREATE POLICY schedule_update ON school.lessons AS RESTRICTIVE FOR UPDATE TO staff_app
  USING (current_setting('school.role',true)='operator');

CREATE TABLE school.lesson_schedule_changes (
  org text NOT NULL DEFAULT current_setting('school.org'),
  actor text NOT NULL DEFAULT current_setting('school.actor'), command uuid NOT NULL,
  lesson text NOT NULL, version integer NOT NULL CHECK (version>0), input jsonb NOT NULL, before_slot jsonb,
  after_slot jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp(), request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,actor,command), UNIQUE(org,lesson,version),
  FOREIGN KEY(org,actor) REFERENCES school.memberships, FOREIGN KEY(org,lesson) REFERENCES school.lessons
);
ALTER TABLE school.lesson_schedule_changes ENABLE ROW LEVEL SECURITY;
CREATE POLICY operator ON school.lesson_schedule_changes TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator')
  WITH CHECK (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
    AND actor=current_setting('school.actor',true));
GRANT SELECT,INSERT ON school.lesson_schedule_changes TO staff_app;
CREATE INDEX report_lessons ON school.learning_reports USING gin ((snapshot->'lessons') jsonb_path_ops);

-- Keep revocation of the selected subject teacher ordered with scheduling, without
-- granting the application UPDATE privileges on memberships or assignments.
CREATE FUNCTION school.lock_schedule_teacher(p_class text,p_teacher text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS (SELECT FROM school.assignments a JOIN school.memberships m USING(org,actor)
    WHERE current_setting('school.role',true)='operator' AND a.org=current_setting('school.org',true)
      AND a.class_id=p_class AND a.actor=p_teacher AND a.active AND m.active AND m.role='teacher'
    FOR SHARE OF a,m)
$$;
REVOKE ALL ON FUNCTION school.lock_schedule_teacher(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.lock_schedule_teacher(text,text) TO staff_app;
