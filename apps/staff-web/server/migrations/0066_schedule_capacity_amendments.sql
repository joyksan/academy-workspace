CREATE TABLE school.schedule_capacity_amendments (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL,
  change_id uuid NOT NULL,
  revision int NOT NULL CHECK(revision>0),
  capacity int CHECK(capacity BETWEEN 1 AND 999),
  note text NOT NULL CHECK(length(note) BETWEEN 1 AND 200),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), UNIQUE(org,change_id,revision),
  FOREIGN KEY(org,change_id) REFERENCES school.schedule_room_capacity,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
ALTER TABLE school.schedule_capacity_amendments ENABLE ROW LEVEL SECURITY;
CREATE POLICY operator_read ON school.schedule_capacity_amendments FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY operator_append ON school.schedule_capacity_amendments FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator' AND actor=current_setting('school.actor',true));
GRANT SELECT, INSERT ON school.schedule_capacity_amendments TO staff_app;

CREATE VIEW school.schedule_room_capacity_current WITH (security_invoker=true) AS
SELECT c.org,c.id,c.room,c.effective_on,
  CASE WHEN v.revision IS NULL THEN c.capacity ELSE v.capacity END AS capacity,
  c.capacity AS original_capacity,coalesce(v.note,c.note) AS note,coalesce(v.revision,0) AS revision
FROM school.schedule_room_capacity c
LEFT JOIN LATERAL (
  SELECT revision,capacity,note FROM school.schedule_capacity_amendments v
  WHERE (v.org,v.change_id)=(c.org,c.id) ORDER BY v.revision DESC LIMIT 1
) v ON true;
GRANT SELECT ON school.schedule_room_capacity_current TO staff_app;
