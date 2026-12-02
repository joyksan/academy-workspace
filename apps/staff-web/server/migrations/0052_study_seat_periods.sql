CREATE TABLE school.study_seat_periods (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL,
  room uuid NOT NULL,
  starts_on date NOT NULL,
  ends_on date NOT NULL CHECK(ends_on BETWEEN starts_on AND starts_on+89),
  intent jsonb NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,id), UNIQUE(org,room,id),
  FOREIGN KEY(org,room) REFERENCES school.schedule_rooms,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
ALTER TABLE school.study_seat_periods ENABLE ROW LEVEL SECURITY;
CREATE POLICY study_seat_period_read ON school.study_seat_periods FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY study_seat_period_append ON school.study_seat_periods FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator'
   AND actor=current_setting('school.actor',true));
GRANT SELECT, INSERT ON school.study_seat_periods TO staff_app;
ALTER TABLE school.study_seat_bookings ADD COLUMN period uuid,
  ADD FOREIGN KEY(org,room,period) REFERENCES school.study_seat_periods(org,room,id);
CREATE UNIQUE INDEX study_seat_period_day ON school.study_seat_bookings(org,room,period,day) WHERE period IS NOT NULL;
