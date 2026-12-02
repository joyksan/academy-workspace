import { ConflictException } from '@nestjs/common';
import type { PoolClient } from 'pg';

export const lockTimetable = (db: PoolClient) => db.query('SELECT school.lock_timetable()');

export async function assertLessonStudentTimes(db: PoolClient, lesson: string) {
  const overlap = await db.query(
    `SELECT FROM school.lessons l
    CROSS JOIN LATERAL school.lesson_students(l.id) r
    CROSS JOIN LATERAL school.student_slot_conflicts(r.student,l.day,l.starts_at,l.ends_at,l.id) overlap
    WHERE l.id=$1 LIMIT 1`,
    [lesson],
  );
  const block = await db.query(`SELECT FROM school.lessons l JOIN school.schedule_rooms r
    ON r.org=l.org AND r.campus=l.room_campus AND lower(r.name)=lower(l.room)
    JOIN school.schedule_room_blocks b ON (b.org,b.room,b.day)=(r.org,r.id,l.day)
    WHERE l.id=$1 AND b.released_at IS NULL AND b.starts_at<l.ends_at AND b.ends_at>l.starts_at LIMIT 1`,[lesson]);
  if (block.rowCount) throw new ConflictException('해당 공간은 이 시간에 휴실입니다.');
  const seats = await db.query(`SELECT FROM school.lessons l
    JOIN school.study_seat_bookings b ON (b.org,b.day)=(l.org,l.day) AND b.cancelled_at IS NULL
      AND b.starts_at<l.ends_at AND b.ends_at>l.starts_at
    JOIN school.schedule_rooms space ON (space.org,space.id)=(b.org,b.room)
    WHERE l.id=$1 AND space.campus=l.room_campus AND lower(space.name)=lower(l.room) LIMIT 1`, [lesson]);
  if (seats.rowCount)
    throw new ConflictException('이 공간의 자습 좌석 배정과 시간이 겹칩니다.');
  if (overlap.rowCount)
    throw new ConflictException('수강생의 다른 수업이나 자습 좌석 배정과 시간이 겹칩니다. 시간표를 확인하세요.');
}

// Call after adding or extending the effective enrollment, inside the same organization lock.
export async function assertEnrollmentTimes(
  db: PoolClient,
  student: string,
  classes: string[],
  startsOn: string,
  endsOn: string | null = null,
) {
  const overlap = await db.query(
    `SELECT FROM school.lessons l
    CROSS JOIN LATERAL school.student_slot_conflicts($1,l.day,l.starts_at,l.ends_at,l.id) overlap
    WHERE l.class_id=ANY($2::text[]) AND l.cancelled_at IS NULL AND l.makeup_capacity IS NULL AND l.day >= $3::date
      AND ($4::date IS NULL OR l.day<$4::date) LIMIT 1`,
    [student, classes, startsOn, endsOn],
  );
  if (overlap.rowCount)
    throw new ConflictException('학생이 수강할 수업 또는 자습 좌석 배정 시간이 겹칩니다. 반과 수강 기간을 확인하세요.');
}
