CREATE TABLE school.learning_items (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, lesson text NOT NULL, kind text NOT NULL CHECK (kind IN ('assessment','assignment')),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
  maximum double precision CHECK (maximum > 0 AND maximum < 'Infinity'::float8), actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,id), FOREIGN KEY(org,lesson) REFERENCES school.lessons,
  FOREIGN KEY(org,actor) REFERENCES school.memberships,
  CHECK ((kind='assessment')=(maximum IS NOT NULL))
);
CREATE INDEX learning_by_lesson ON school.learning_items(org,lesson);
CREATE TABLE school.learning_marks (
  org text NOT NULL DEFAULT current_setting('school.org'), item uuid NOT NULL, student text NOT NULL,
  version integer NOT NULL CHECK (version>0), status text NOT NULL CHECK (status IN ('unrecorded','scored','absent','complete','partial','incomplete')),
  score double precision CHECK (score>=0 AND score < 'Infinity'::float8), comment text NOT NULL CHECK (length(comment)<=4000),
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid, command uuid NOT NULL,
  PRIMARY KEY(org,item,student,version), UNIQUE(org,actor,command),
  FOREIGN KEY(org,item) REFERENCES school.learning_items, FOREIGN KEY(org,student) REFERENCES school.students,
  FOREIGN KEY(org,actor) REFERENCES school.memberships, CHECK ((status='scored')=(score IS NOT NULL))
);
CREATE TABLE school.learning_reports (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL DEFAULT gen_random_uuid(),
  student text NOT NULL, period text NOT NULL CHECK(period IN ('week','month')), starts_on date NOT NULL,
  version integer NOT NULL CHECK(version>0), snapshot jsonb NOT NULL, digest text NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), UNIQUE(org,student,period,starts_on,version),
  FOREIGN KEY(org,student) REFERENCES school.students, FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.learning_withdrawals (
  org text NOT NULL DEFAULT current_setting('school.org'), report uuid NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), withdrawn_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,report), FOREIGN KEY(org,report) REFERENCES school.learning_reports,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.learning_publish_commands (
  org text NOT NULL DEFAULT current_setting('school.org'), actor text NOT NULL DEFAULT current_setting('school.actor'),
  command uuid NOT NULL, report uuid NOT NULL, fingerprint text NOT NULL,
  PRIMARY KEY(org,actor,command), FOREIGN KEY(org,actor) REFERENCES school.memberships,
  FOREIGN KEY(org,report) REFERENCES school.learning_reports
);

-- A write locks the same current assignment checked by the historical roster.
CREATE FUNCTION school.learning_lesson_allowed(p_lesson text, p_lock boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,school AS $$
DECLARE tenant text := current_setting('school.org',true); cls text;
BEGIN
  SELECT class_id INTO cls FROM school.lessons WHERE org=tenant AND id=p_lesson;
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
REVOKE ALL ON FUNCTION school.learning_lesson_allowed(text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.learning_lesson_allowed(text,boolean) TO staff_app;

ALTER TABLE school.learning_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY item_staff ON school.learning_items TO staff_app USING (
  org=current_setting('school.org',true) AND school.learning_lesson_allowed(lesson)
) WITH CHECK (org=current_setting('school.org',true) AND actor=current_setting('school.actor') AND school.learning_lesson_allowed(lesson,true));
ALTER TABLE school.learning_marks ENABLE ROW LEVEL SECURITY;
CREATE POLICY mark_staff ON school.learning_marks TO staff_app USING (
  org=current_setting('school.org',true) AND EXISTS (SELECT FROM school.learning_items i WHERE i.org=learning_marks.org AND i.id=item)
) WITH CHECK (
  org=current_setting('school.org',true) AND actor=current_setting('school.actor') AND EXISTS (
    SELECT FROM school.learning_items i WHERE i.org=learning_marks.org AND i.id=item
      AND school.lock_roster_member(i.lesson,student)
      AND ((i.kind='assessment' AND status IN ('unrecorded','absent','scored') AND (score IS NULL OR score<=i.maximum))
        OR (i.kind='assignment' AND status IN ('unrecorded','complete','partial','incomplete'))))
);
DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['learning_reports','learning_withdrawals','learning_publish_commands'] LOOP
    EXECUTE format('ALTER TABLE school.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY operator_report ON school.%I TO staff_app USING (
      org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'') WITH CHECK (
      org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'' AND actor=current_setting(''school.actor''))',t);
  END LOOP;
END $$;
GRANT SELECT,INSERT ON school.learning_items,school.learning_marks,school.learning_reports,
  school.learning_withdrawals,school.learning_publish_commands TO staff_app;

-- A named employee may read a student's published learning reports. Provision per academy.
-- A teacher's explicit grant is effective only while teaching that student's current class.
CREATE TABLE school.learning_report_readers (
  org text NOT NULL, student text NOT NULL, actor text NOT NULL, PRIMARY KEY(org,student,actor),
  FOREIGN KEY(org,student) REFERENCES school.students, FOREIGN KEY(org,actor) REFERENCES school.memberships
);
ALTER TABLE school.learning_report_readers ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_grant ON school.learning_report_readers FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND actor=current_setting('school.actor',true));
GRANT SELECT ON school.learning_report_readers TO staff_app;

CREATE FUNCTION school.learning_report_reader(p_student text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,school AS $$
  SELECT EXISTS(SELECT FROM school.learning_report_readers g WHERE g.org=current_setting('school.org',true) AND g.actor=current_setting('school.actor',true) AND g.student=p_student AND
    (current_setting('school.role',true)='assistant' OR
     (current_setting('school.role',true)='teacher' AND EXISTS (
       SELECT FROM school.enrollments e JOIN school.assignments a USING(org,class_id)
       WHERE e.student=g.student AND e.org=g.org AND a.actor=g.actor AND a.active
         AND e.starts_on<=(now() AT TIME ZONE 'Asia/Seoul')::date AND
             (e.ends_on IS NULL OR e.ends_on>(now() AT TIME ZONE 'Asia/Seoul')::date)))))
$$;
REVOKE ALL ON FUNCTION school.learning_report_reader(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.learning_report_reader(text) TO staff_app;
-- Reader visibility and withdrawals must be determined together without recursive RLS.
CREATE FUNCTION school.learning_report_visible(p_id uuid,p_student text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,school AS $$
  SELECT school.learning_report_reader(p_student) AND NOT EXISTS(SELECT FROM school.learning_withdrawals w WHERE w.org=current_setting('school.org',true) AND w.report=p_id)
    AND EXISTS(SELECT FROM school.learning_reports r WHERE r.org=current_setting('school.org',true) AND r.id=p_id AND r.student=p_student)
$$;
REVOKE ALL ON FUNCTION school.learning_report_visible(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.learning_report_visible(uuid,text) TO staff_app;
CREATE POLICY reader_reports ON school.learning_reports FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND school.learning_report_reader(student) AND school.learning_report_visible(id,student));
