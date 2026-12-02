CREATE TABLE school.schedule_rooms (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, campus text NOT NULL CHECK(length(campus) BETWEEN 1 AND 120),
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
  kind text NOT NULL CHECK(kind IN ('classroom','study','shared')),
  capacity int NOT NULL CHECK(capacity BETWEEN 1 AND 999),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,id), FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE UNIQUE INDEX schedule_rooms_name ON school.schedule_rooms(org,campus,lower(name));
ALTER TABLE school.schedule_rooms ENABLE ROW LEVEL SECURITY;
CREATE POLICY schedule_rooms_read ON school.schedule_rooms FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY schedule_rooms_append ON school.schedule_rooms FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
    AND actor=current_setting('school.actor',true));
GRANT SELECT, INSERT ON school.schedule_rooms TO staff_app;
