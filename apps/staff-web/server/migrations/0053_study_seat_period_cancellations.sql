CREATE TABLE school.study_seat_period_cancellations (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL,
  room uuid NOT NULL,
  period uuid NOT NULL,
  starts_on date NOT NULL,
  note text NOT NULL CHECK(length(note) BETWEEN 1 AND 200),
  affected int NOT NULL CHECK(affected BETWEEN 1 AND 90),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,id),
  FOREIGN KEY(org,room,period) REFERENCES school.study_seat_periods(org,room,id),
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
ALTER TABLE school.study_seat_period_cancellations ENABLE ROW LEVEL SECURITY;
CREATE POLICY study_seat_period_cancel_read ON school.study_seat_period_cancellations FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY study_seat_period_cancel_append ON school.study_seat_period_cancellations FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
   AND actor=current_setting('school.actor',true));
GRANT SELECT, INSERT ON school.study_seat_period_cancellations TO staff_app;
