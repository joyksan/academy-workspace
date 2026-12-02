import { NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { EnrollmentBoardRow, EnrollmentDetail } from '../shared/enrollment-operations.ts';

// Root the first interval in itself; pre-migration registrations need no backfill.
const periods = `periods AS (
  SELECT e.*,coalesce(p.origin_class,e.class_id) AS root_class,coalesce(p.origin_start,e.starts_on) AS root_start
  FROM school.enrollments e LEFT JOIN school.enrollment_lineages p USING(org,student,class_id,starts_on)
), second_lessons AS (
  SELECT student,root_class,root_start,min(day) FILTER(WHERE seq=2) AS second
  FROM (SELECT p.student,p.root_class,p.root_start,l.day,
      row_number() OVER(PARTITION BY p.org,p.student,p.root_class,p.root_start ORDER BY l.day,l.starts_at,l.id) AS seq
    FROM periods p JOIN school.lessons l ON l.org=p.org AND l.class_id=p.class_id AND l.kind='정규' AND l.cancelled_at IS NULL
      AND l.day>=p.starts_on AND (p.ends_on IS NULL OR l.day<p.ends_on) AND l.day <= $1::date
    JOIN school.attendance a ON (a.org,a.lesson,a.student)=(p.org,l.id,p.student) AND a.status IN ('present','late')) att
  GROUP BY student,root_class,root_start
)`;
const latest = (asOf = false) => `LEFT JOIN LATERAL (SELECT x.* FROM school.enrollment_changes x
  WHERE (x.org,x.student,x.class_id,x.starts_on)=(p.org,p.student,p.class_id,p.starts_on)
  ${asOf ? 'AND x.effective<=$1' : ''} ORDER BY version DESC LIMIT 1) v ON true`;
const reviewSelect = `SELECT f.id AS task,f.version,f.origin_class AS "classId",f.origin_start::text AS "startsOn",
   f.basis,f.due::text,f.owner,f.status,f.reason,f.consultation,f.at,u.name AS "actorName",o.name AS "ownerName"
   FROM school.enrollment_followups f JOIN school.employees u ON u.actor=f.actor JOIN school.employees o ON o.actor=f.owner`;
export async function enrollmentBoard(
  db: PoolClient,
  day: string,
  query: string,
): Promise<EnrollmentBoardRow[]> {
  const { rows } = await db.query<EnrollmentBoardRow>(
    `WITH ${periods}, latest_tasks AS (
    SELECT DISTINCT ON (id) * FROM school.enrollment_followups ORDER BY id,version DESC)
    SELECT p.student,s.name,p.class_id AS "classId",c.name AS "className",p.starts_on::text AS "startsOn",p.ends_on::text AS "endsOn",
      coalesce(v.action,parent.action) AS action,coalesce(v.effective,parent.effective)::text AS effective,v.planned_return::text AS "plannedReturn",sl.second::text AS "secondLesson",
      (p.ends_on IS NULL OR p.ends_on>$1) AS active,
      task.due::text AS "pendingReview",o.name AS "ownerName",task.basis,
      (p.ends_on IS NOT NULL AND p.ends_on<=$1 AND v.action IN ('pause','plan-return','resume')) IS TRUE AS paused,
      (SELECT max(f.at) FROM school.enrollment_followups f WHERE f.student=p.student AND f.origin_class=p.root_class
       AND f.origin_start=p.root_start AND f.status IN ('contacted','done')) AS "lastContact"
    FROM periods p JOIN school.students s ON (s.org,s.id)=(p.org,p.student) JOIN school.classes c ON (c.org,c.id)=(p.org,p.class_id)
    ${latest(true)}
    LEFT JOIN school.enrollment_changes parent ON (parent.org,parent.student,parent.target_class,parent.target_start)=(p.org,p.student,p.class_id,p.starts_on)
    LEFT JOIN second_lessons sl ON (sl.student,sl.root_class,sl.root_start)=(p.student,p.root_class,p.root_start)
    LEFT JOIN LATERAL (SELECT * FROM latest_tasks f WHERE f.student=p.student AND f.origin_class=p.root_class
      AND f.origin_start=p.root_start AND f.status<>'done' ORDER BY due,id LIMIT 1) task ON true
    LEFT JOIN school.employees o ON o.actor=task.owner
    WHERE p.starts_on <= $1 AND (strpos(s.name,$2)>0 OR strpos(s.id,$2)>0 OR strpos(c.name,$2)>0)
      AND (p.ends_on IS NULL OR p.ends_on>$1 OR
        (p.ends_on <= $1 AND EXISTS (SELECT FROM school.enrollment_changes h WHERE
          (h.org,h.student,h.class_id,h.starts_on)=(p.org,p.student,p.class_id,p.starts_on) AND h.action IN ('pause','withdraw','end'))
         AND NOT EXISTS(SELECT FROM school.enrollment_changes x WHERE (x.org,x.student,x.class_id,x.starts_on)=(p.org,p.student,p.class_id,p.starts_on)
          AND x.target_start <= $1)))
    ORDER BY s.name,p.student,c.name,p.starts_on`,
    [day, query],
  );
  return rows;
}

export async function enrollmentDetail(
  db: PoolClient,
  student: string,
  day: string,
): Promise<EnrollmentDetail> {
  const pupil = (
    await db.query('SELECT id AS student,name FROM school.students WHERE id=$1', [student])
  ).rows[0];
  if (!pupil) throw new NotFoundException('학생을 찾을 수 없습니다.');
  const periodRows = await db.query(
    `WITH ${periods}
    SELECT p.class_id AS "classId",c.name,p.starts_on::text AS "startsOn",p.ends_on::text AS "endsOn",coalesce(v.version,0) AS version,
      v.action,v.planned_return::text AS "plannedReturn",p.root_class AS "originClass",p.root_start::text AS "originStart",
      EXISTS(SELECT FROM school.enrollment_changes x WHERE (x.org,x.student,x.class_id,x.starts_on)=(p.org,p.student,p.class_id,p.starts_on)
        AND x.target_start IS NOT NULL) AS successor,sl.second::text AS "secondLesson"
    FROM periods p JOIN school.classes c ON (c.org,c.id)=(p.org,p.class_id) ${latest()}
    LEFT JOIN second_lessons sl ON (sl.student,sl.root_class,sl.root_start)=(p.student,p.root_class,p.root_start)
    WHERE p.student=$2 ORDER BY p.starts_on DESC,c.name,p.class_id`,
    [day, student],
  );
  const history = await db.query(
    `SELECT x.version,x.action,x.effective::text,x.planned_return::text AS "plannedReturn",
    x.target_class AS "targetClass",x.class_id AS "classId",x.starts_on::text AS "startsOn",x.reason,x.at,e.name AS "actorName"
    FROM school.enrollment_changes x JOIN school.employees e ON e.actor=x.actor WHERE x.student=$1 ORDER BY x.at DESC,x.version DESC`,
    [student],
  );
  const reviews = await db.query(
    reviewSelect + ' WHERE f.student=$1 ORDER BY f.at DESC,f.version DESC',
    [student],
  );
  const classes = await db.query(
    `SELECT c.id,c.name,c.campus,c.capacity,CASE WHEN c.capacity IS NOT NULL THEN c.capacity-seats.peak END AS available
    FROM school.classes c CROSS JOIN LATERAL school.class_seat_usage(c.id,$1::date) seats ORDER BY c.campus,c.name,c.id`,
    [day],
  );
  const owners =
    await db.query(`SELECT e.actor AS id,e.name FROM school.memberships m JOIN school.employees e USING(actor)
    WHERE m.org=current_setting('school.org') AND active AND role='operator' ORDER BY e.name,e.actor`);
  const notes = await db.query(
    `SELECT h.id,v.day::text,v.title FROM school.consultations h JOIN school.consultation_versions v
    ON (v.org,v.student,v.consultation,v.version)=(h.org,h.student,h.id,h.version) WHERE h.student=$1 ORDER BY v.day DESC,h.id`,
    [student],
  );
  const family = await db.query(
    `SELECT DISTINCT ON (s.id) s.id,s.name,f.linked,f.version FROM school.sibling_changes f JOIN school.students s
    ON s.org=f.org AND s.id=CASE WHEN f.first_student=$1 THEN f.second_student ELSE f.first_student END
    WHERE $1 IN(f.first_student,f.second_student) ORDER BY s.id,f.version DESC`,
    [student],
  );
  const guardians = await db.query(
    `SELECT g.id,g.name,l.starts_on::text AS since,l.ends_on::text AS until,l.learning,l.billing
    FROM school.guardian_links l JOIN school.guardians g ON (g.org,g.id)=(l.org,l.guardian)
    WHERE l.student=$1 ORDER BY l.starts_on DESC,g.name`,
    [student],
  );
  const candidates = await db.query(
    `SELECT e.class_id AS "classId",e.starts_on::text AS "startsOn",e.ends_on::text AS "endsOn",
    x.class_id AS "sourceClass",x.starts_on::text AS "sourceStart",x.reason FROM school.enrollment_changes x
    JOIN school.enrollments e ON (e.org,e.student,e.class_id,e.starts_on)=(x.org,x.student,x.target_class,x.target_start)
    WHERE x.student=$1 AND e.starts_on <= $2 AND (e.ends_on IS NULL OR $2 < e.ends_on) ORDER BY e.class_id,e.starts_on`,
    [student, day],
  );
  return {
    ...pupil,
    billingCandidates: candidates.rows,
    periods: periodRows.rows,
    history: history.rows,
    reviews: reviews.rows,
    classes: classes.rows,
    owners: owners.rows,
    consultations: notes.rows,
    family: family.rows,
    guardians: guardians.rows,
  };
}
