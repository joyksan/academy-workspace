CREATE TABLE school.schedule_room_blocks (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, room uuid NOT NULL, day date NOT NULL,
  starts_at time NOT NULL, ends_at time NOT NULL CHECK(starts_at<ends_at),
  note text NOT NULL CHECK(length(note) BETWEEN 1 AND 200),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  released_at timestamptz, release_id uuid, release_actor text, release_note text, release_request uuid,
  PRIMARY KEY(org,id), UNIQUE(org,release_id),
  FOREIGN KEY(org,room) REFERENCES school.schedule_rooms,
  FOREIGN KEY(org,actor) REFERENCES school.memberships,
  FOREIGN KEY(org,release_actor) REFERENCES school.memberships,
  CHECK ((released_at IS NULL AND release_id IS NULL AND release_actor IS NULL AND release_note IS NULL AND release_request IS NULL)
    OR (released_at IS NOT NULL AND release_id IS NOT NULL AND release_actor IS NOT NULL
      AND length(release_note) BETWEEN 1 AND 200 AND release_note IS NOT NULL AND release_request IS NOT NULL)),
  CONSTRAINT schedule_room_block_overlap EXCLUDE USING gist
    (org WITH =, room WITH =, tsrange(day+starts_at,day+ends_at,'[)') WITH &&) WHERE(released_at IS NULL)
);
CREATE INDEX schedule_room_blocks_day ON school.schedule_room_blocks(org,room,day,starts_at);
ALTER TABLE school.schedule_room_blocks ENABLE ROW LEVEL SECURITY;
CREATE POLICY schedule_room_block_read ON school.schedule_room_blocks FOR SELECT TO staff_app USING
 (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY schedule_room_block_write ON school.schedule_room_blocks FOR INSERT TO staff_app WITH CHECK
 (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
   AND actor=current_setting('school.actor',true) AND released_at IS NULL);
CREATE POLICY schedule_room_block_release ON school.schedule_room_blocks FOR UPDATE TO staff_app USING
 (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator' AND released_at IS NULL)
 WITH CHECK (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
  AND release_actor=current_setting('school.actor',true) AND released_at IS NOT NULL);
GRANT SELECT,INSERT ON school.schedule_room_blocks TO staff_app;
GRANT UPDATE(released_at,release_id,release_actor,release_note,release_request) ON school.schedule_room_blocks TO staff_app;
