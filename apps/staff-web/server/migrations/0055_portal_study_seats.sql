CREATE FUNCTION school.portal_study_seats(p_account text,p_role text,p_org text,p_student text,p_day date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN
    (p_role='student' AND EXISTS (SELECT FROM school.student_portal_profiles(p_account) a
      WHERE (a.org,a.student)=(p_org,p_student))) OR
    (p_role='guardian' AND EXISTS (SELECT FROM school.portal_children(p_account) a
      WHERE (a.org,a.student)=(p_org,p_student) AND a.learning))
  THEN (
    SELECT jsonb_build_object('rows',COALESCE(jsonb_agg(q.entry ORDER BY q.starts_at,q.room,q.id)
        FILTER (WHERE rn<=50),'[]'::jsonb),'more',count(*)>50)
    FROM (
      SELECT b.starts_at,b.room,b.id,row_number() OVER (ORDER BY b.starts_at,b.room,b.id) rn,
        jsonb_build_object('room',r.name,'campus',r.campus,'seat',b.seat,
          'startsAt',to_char(b.starts_at,'HH24:MI'),'endsAt',to_char(b.ends_at,'HH24:MI')) entry
      FROM school.study_seat_bookings b JOIN school.schedule_rooms r ON (r.org,r.id)=(b.org,b.room)
      WHERE (b.org,b.student,b.day)=(p_org,p_student,p_day) AND b.cancelled_at IS NULL
      ORDER BY b.starts_at,b.room,b.id LIMIT 51
    ) q
  ) END
$$;
REVOKE ALL ON FUNCTION school.portal_study_seats(text,text,text,text,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.portal_study_seats(text,text,text,text,date) TO staff_app;
