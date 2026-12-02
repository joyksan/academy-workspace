CREATE TABLE school.attendance_device_reviews (
  org text NOT NULL DEFAULT current_setting('school.org'),
  device uuid NOT NULL,
  source_id text NOT NULL,
  key uuid NOT NULL,
  decision text NOT NULL CHECK(decision IN ('present','late','ignore')),
  lesson text,
  note text NOT NULL CHECK(length(note) BETWEEN 1 AND 200),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  reviewed_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,device,source_id),
  UNIQUE(org,key),
  FOREIGN KEY(org,device,source_id) REFERENCES school.attendance_device_events,
  FOREIGN KEY(org,lesson) REFERENCES school.lessons,
  FOREIGN KEY(org,actor) REFERENCES school.memberships,
  CHECK ((decision='ignore')=(lesson IS NULL))
);
ALTER TABLE school.attendance_device_reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY operator_read ON school.attendance_device_reviews FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY operator_append ON school.attendance_device_reviews FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
    AND actor=current_setting('school.actor',true));
GRANT SELECT, INSERT ON school.attendance_device_reviews TO staff_app;
