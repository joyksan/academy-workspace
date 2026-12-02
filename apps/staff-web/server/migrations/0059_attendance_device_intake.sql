-- Mock device intake is separate from the classroom attendance record.
CREATE TABLE school.attendance_devices (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL,
  campus text NOT NULL CHECK(length(campus) BETWEEN 1 AND 80),
  label text NOT NULL CHECK(length(label) BETWEEN 1 AND 100),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,id),
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.attendance_device_events (
  org text NOT NULL DEFAULT current_setting('school.org'),
  device uuid NOT NULL,
  source_id text NOT NULL CHECK(source_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  student text NOT NULL,
  direction text NOT NULL CHECK(direction IN ('in','out')),
  occurred_at timestamptz(3) NOT NULL,
  received_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,device,source_id),
  FOREIGN KEY(org,device) REFERENCES school.attendance_devices,
  FOREIGN KEY(org,student) REFERENCES school.students,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE INDEX attendance_device_event_queue ON school.attendance_device_events (org,received_at DESC,device,source_id);
DO $policy$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_devices','attendance_device_events'] LOOP
    EXECUTE format('ALTER TABLE school.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY operator_read ON school.%I FOR SELECT TO staff_app USING
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'')',t);
    EXECUTE format('CREATE POLICY operator_append ON school.%I FOR INSERT TO staff_app WITH CHECK
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator''
       AND actor=current_setting(''school.actor'',true))',t);
    EXECUTE format('GRANT SELECT, INSERT ON school.%I TO staff_app',t);
  END LOOP;
END $policy$;
