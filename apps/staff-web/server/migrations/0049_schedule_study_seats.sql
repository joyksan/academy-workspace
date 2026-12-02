CREATE TABLE school.study_seat_bookings (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, room uuid NOT NULL, student text NOT NULL,
  day date NOT NULL, starts_at time NOT NULL, ends_at time NOT NULL CHECK(starts_at<ends_at),
  seat int NOT NULL CHECK(seat BETWEEN 1 AND 999),
  note text NOT NULL CHECK(length(note) BETWEEN 1 AND 200),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  cancelled_at timestamptz, cancel_id uuid, cancel_actor text, cancel_note text, cancel_request uuid,
  PRIMARY KEY(org,id), UNIQUE(org,cancel_id),
  FOREIGN KEY(org,room) REFERENCES school.schedule_rooms,
  FOREIGN KEY(org,student) REFERENCES school.students,
  FOREIGN KEY(org,actor) REFERENCES school.memberships,
  FOREIGN KEY(org,cancel_actor) REFERENCES school.memberships,
  CHECK ((cancelled_at IS NULL AND cancel_id IS NULL AND cancel_actor IS NULL AND cancel_note IS NULL AND cancel_request IS NULL)
    OR (cancelled_at IS NOT NULL AND cancel_id IS NOT NULL AND cancel_actor IS NOT NULL
      AND length(cancel_note) BETWEEN 1 AND 200 AND cancel_note IS NOT NULL AND cancel_request IS NOT NULL)),
  CONSTRAINT study_seat_overlap EXCLUDE USING gist
    (org WITH =, room WITH =, seat WITH =, tsrange(day+starts_at,day+ends_at,'[)') WITH &&) WHERE(cancelled_at IS NULL),
  CONSTRAINT study_student_overlap EXCLUDE USING gist
    (org WITH =, student WITH =, tsrange(day+starts_at,day+ends_at,'[)') WITH &&) WHERE(cancelled_at IS NULL)
);
CREATE INDEX study_seat_by_room_day ON school.study_seat_bookings(org,room,day,starts_at,id);
ALTER TABLE school.study_seat_bookings ENABLE ROW LEVEL SECURITY;
CREATE POLICY study_seat_read ON school.study_seat_bookings FOR SELECT TO staff_app USING
 (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY study_seat_write ON school.study_seat_bookings FOR INSERT TO staff_app WITH CHECK
 (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
   AND actor=current_setting('school.actor',true) AND cancelled_at IS NULL);
CREATE POLICY study_seat_cancel ON school.study_seat_bookings FOR UPDATE TO staff_app USING
 (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator' AND cancelled_at IS NULL)
 WITH CHECK (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
  AND cancel_actor=current_setting('school.actor',true) AND cancelled_at IS NOT NULL);
GRANT SELECT,INSERT ON school.study_seat_bookings TO staff_app;
GRANT UPDATE(cancelled_at,cancel_id,cancel_actor,cancel_note,cancel_request) ON school.study_seat_bookings TO staff_app;

-- The individual makeup picker and regular enrollments use the same personal conflict reader.
CREATE OR REPLACE FUNCTION school.student_slot_conflicts(p_student text,p_day date,p_start time,p_end time,p_except_lesson text)
RETURNS TABLE(lesson text) LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT l.id FROM school.lessons l WHERE l.day=p_day AND l.cancelled_at IS NULL AND l.id IS DISTINCT FROM p_except_lesson
    AND CASE WHEN p_end IS NULL THEN
          (l.starts_at=p_start OR (l.starts_at<p_start AND p_start<l.ends_at))
        ELSE l.starts_at<p_end AND (l.ends_at>p_start OR (l.ends_at IS NULL AND l.starts_at>=p_start))
        END
    AND EXISTS (SELECT FROM school.lesson_students(l.id) r WHERE r.student=p_student)
  UNION ALL
  SELECT 'seat/' || b.id::text FROM school.study_seat_bookings b
    WHERE b.day=p_day AND b.student=p_student AND b.cancelled_at IS NULL
    AND CASE WHEN p_end IS NULL THEN b.starts_at<=p_start AND b.ends_at>p_start
      ELSE b.starts_at<p_end AND b.ends_at>p_start END
$$;
