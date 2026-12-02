CREATE TABLE school.schedule_room_labels (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL,
  room uuid NOT NULL,
  version int NOT NULL CHECK(version>0),
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
  note text NOT NULL CHECK(length(note) BETWEEN 1 AND 200),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), UNIQUE(org,room,version),
  FOREIGN KEY(org,room) REFERENCES school.schedule_rooms,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
ALTER TABLE school.schedule_room_labels ENABLE ROW LEVEL SECURITY;
CREATE POLICY operator_read ON school.schedule_room_labels FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY operator_append ON school.schedule_room_labels FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
    AND actor=current_setting('school.actor',true));
GRANT SELECT, INSERT ON school.schedule_room_labels TO staff_app;

CREATE VIEW school.schedule_room_labels_current WITH (security_invoker=true) AS
  SELECT r.org,r.id,r.campus,r.name,r.kind,r.capacity,l.name AS display_name,l.version AS label_version,l.note AS label_note
  FROM school.schedule_rooms r LEFT JOIN LATERAL (
    SELECT name,version,note FROM school.schedule_room_labels l
    WHERE (l.org,l.room)=(r.org,r.id) ORDER BY version DESC LIMIT 1
  ) l ON true;
GRANT SELECT ON school.schedule_room_labels_current TO staff_app;
