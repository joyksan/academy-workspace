CREATE TABLE school.schedule_room_capacity (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL,
  room uuid NOT NULL,
  effective_on date NOT NULL,
  capacity int NOT NULL CHECK(capacity BETWEEN 1 AND 999),
  note text NOT NULL CHECK(length(note) BETWEEN 1 AND 200),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,id),
  UNIQUE(org,room,effective_on),
  FOREIGN KEY(org,room) REFERENCES school.schedule_rooms,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
ALTER TABLE school.schedule_room_capacity ENABLE ROW LEVEL SECURITY;
CREATE POLICY schedule_room_capacity_read ON school.schedule_room_capacity FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY schedule_room_capacity_append ON school.schedule_room_capacity FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
    AND actor=current_setting('school.actor',true));
GRANT SELECT, INSERT ON school.schedule_room_capacity TO staff_app;
