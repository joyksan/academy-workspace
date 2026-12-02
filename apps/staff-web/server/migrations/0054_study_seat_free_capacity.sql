-- Unnumbered bookings still participate in the same student, room and time capacity rules.
ALTER TABLE school.study_seat_bookings ALTER COLUMN seat DROP NOT NULL;

CREATE FUNCTION school.study_seat_occupancy(
  p_room uuid, p_from date, p_until date, p_start time, p_end time
)
RETURNS TABLE(day date, point time, occupied bigint)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  WITH bookings AS MATERIALIZED (
    SELECT b.day,greatest(b.starts_at,p_start) AS starts,least(b.ends_at,p_end) AS ends
    FROM school.study_seat_bookings b
    WHERE b.org=current_setting('school.org',true) AND b.room=p_room
      AND b.day>=p_from AND b.day<p_until AND b.cancelled_at IS NULL
      AND b.starts_at<p_end AND b.ends_at>p_start
  ), events AS (
    SELECT day,starts AS point,1 AS delta FROM bookings
    UNION ALL SELECT day,ends,-1 FROM bookings
  ), boundaries AS (
    SELECT events.day,events.point,sum(delta) AS delta FROM events GROUP BY events.day,events.point
  )
  SELECT boundaries.day,boundaries.point,
    sum(boundaries.delta) OVER (PARTITION BY boundaries.day ORDER BY boundaries.point)::bigint
    FROM boundaries
$$;
REVOKE ALL ON FUNCTION school.study_seat_occupancy(uuid,date,date,time,time) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.study_seat_occupancy(uuid,date,date,time,time) TO staff_app;
