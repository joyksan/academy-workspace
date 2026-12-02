import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type {
  LessonScheduleInput,
  LessonScheduleResult,
  LessonScheduleSlot,
  ScheduledLesson,
} from '../shared/lesson-schedule.ts';
import { isCalendarDay, isCommandId } from '../shared/school.ts';
import { assertLessonStudentTimes, lockTimetable } from './student-timetable.ts';

export function validDay(day: unknown): string {
  if (typeof day !== 'string' || !isCalendarDay(day))
    throw new BadRequestException('수업일을 확인하세요.');
  return day;
}

export function field(value: unknown, max: number, message: string) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0') || value.length > max)
    throw new BadRequestException(message);
  return value.trim();
}

export function readInput(
  body: Partial<LessonScheduleInput> | null | undefined,
): LessonScheduleInput {
  if (
    !body ||
    !Number.isSafeInteger(body.expected) ||
    body.expected! < 0 ||
    (body.lessonId === null && body.expected !== 0)
  )
    throw new BadRequestException('회차 버전을 확인하세요.');
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (
    typeof body.startsAt !== 'string' ||
    !time.test(body.startsAt) ||
    typeof body.endsAt !== 'string' ||
    !time.test(body.endsAt) ||
    body.endsAt <= body.startsAt
  )
    throw new BadRequestException('같은 날의 시작·종료 시각을 확인하세요.');
  if (
    body.makeupCapacity !== undefined &&
    (body.lessonId !== null ||
      !Number.isInteger(body.makeupCapacity) ||
      body.makeupCapacity < 1 ||
      body.makeupCapacity > 2147483647)
  )
    throw new BadRequestException('새 개별 보강 회차의 정원을 양의 정수로 입력하세요.');
  return {
    ...(body.makeupCapacity === undefined ? {} : { makeupCapacity: body.makeupCapacity }),
    lessonId: body.lessonId === null ? null : field(body.lessonId, 200, '수업 회차를 확인하세요.'),
    classId: field(body.classId, 200, '수업할 반을 선택하세요.'),
    day: validDay(body.day),
    startsAt: body.startsAt,
    endsAt: body.endsAt,
    teacherId: field(body.teacherId, 200, '담당 강사를 선택하세요.'),
    room: field(body.room, 80, '강의실을 80자 이내로 입력하세요.')
      .normalize('NFC')
      .replace(/\s+/gu, ' '),
    reason: field(body.reason, 500, '편성 사유를 500자 이내로 입력하세요.'),
    expected: body.expected!,
  };
}

const recorded = `(EXISTS (SELECT FROM school.attendance a WHERE (a.org,a.lesson)=(l.org,l.id))
  OR EXISTS (SELECT FROM school.makeup_cases m WHERE (m.org,m.target_lesson)=(l.org,l.id) AND m.status<>'cancelled')
  OR EXISTS (SELECT FROM school.academic_requests r WHERE (r.org,r.lesson)=(l.org,l.id))
  OR EXISTS (SELECT FROM school.academic_request_changes r WHERE r.org=l.org AND r.record->>'lesson'=l.id)
  OR EXISTS (SELECT FROM school.learning_items i WHERE (i.org,i.lesson)=(l.org,l.id))
  OR EXISTS (SELECT FROM school.learning_reports r WHERE r.org=l.org AND
    (r.snapshot->'lessons') @> jsonb_build_array(jsonb_build_object('lesson',l.id))))`;

export const scheduleColumns = `l.id,l.class_id AS "classId",c.name AS "className",c.campus,l.kind,l.day::text,
  to_char(l.starts_at,'HH24:MI') AS "startsAt",to_char(l.ends_at,'HH24:MI') AS "endsAt",
  l.teacher AS "teacherId",t.name AS "teacherName",l.room,l.makeup_capacity AS "makeupCapacity",l.schedule_version AS version,(${recorded} OR l.cancelled_at IS NOT NULL) AS locked,
  s.name AS "seriesName",l.cancelled_at AS "cancelledAt",d.reason AS "dispositionReason",de.name AS "dispositionActor",
  CASE WHEN n.id IS NOT NULL THEN jsonb_build_object('id',n.id,'day',n.day) END AS replacement,
  CASE WHEN o.id IS NOT NULL THEN jsonb_build_object('id',o.id,'day',o.day) END AS replaces`;
export const scheduleJoins = `FROM school.lessons l JOIN school.classes c ON (c.org,c.id)=(l.org,l.class_id)
  LEFT JOIN school.employees t ON t.actor=l.teacher
  LEFT JOIN school.lesson_series_members sm ON (sm.org,sm.lesson)=(l.org,l.id)
  LEFT JOIN school.lesson_series s ON (s.org,s.id)=(sm.org,sm.series)
  LEFT JOIN school.lesson_dispositions d ON (d.org,d.lesson)=(l.org,l.id)
  LEFT JOIN school.employees de ON de.actor=d.actor
  LEFT JOIN school.lessons n ON (n.org,n.id)=(d.org,d.replacement)
  LEFT JOIN school.lesson_dispositions origin ON (origin.org,origin.replacement)=(l.org,l.id)
  LEFT JOIN school.lessons o ON (o.org,o.id)=(origin.org,origin.lesson)`;

function reportOverlap(error: unknown): never {
  const failure = error as { code?: string; constraint?: string };
  if (failure.code === '23P01') {
    const label =
      failure.constraint === 'schedule_teacher_overlap'
        ? '담당 강사'
        : failure.constraint === 'schedule_room_overlap'
          ? '강의실'
          : '반';
    throw new ConflictException(
      label + '의 수업 시간이 겹칩니다. 다른 시간이나 배정을 선택하세요.',
    );
  }
  if (failure.code === '40P01')
    throw new ConflictException('동시에 편성이 변경됐습니다. 시간표를 다시 확인하세요.');
  throw error;
}

function slotOf({
  day,
  startsAt,
  endsAt,
  teacherId,
  teacherName,
  room,
}: LessonScheduleSlot): LessonScheduleSlot {
  return { day, startsAt, endsAt, teacherId, teacherName, room };
}

export async function saveLessonSchedule(
  db: PoolClient,
  org: string,
  actor: string,
  key: string,
  body: LessonScheduleInput,
  preservedKind?: ScheduledLesson['kind'],
): Promise<LessonScheduleResult> {
  if (!isCommandId(key)) throw new BadRequestException('저장 요청 번호를 확인하세요.');
  const input = readInput(body);
  await lockTimetable(db);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    JSON.stringify([org, 'schedule', actor, key]),
  ]);
  const previous = await db.query<LessonScheduleResult & { same: boolean }>(
    'SELECT lesson AS id,version,input=$3::jsonb AS same FROM school.lesson_schedule_changes WHERE actor=$1 AND command=$2',
    [actor, key, input],
  );
  if (previous.rowCount) {
    const { id, version, same } = previous.rows[0];
    if (!same) throw new ConflictException('다른 편성에 사용한 요청 번호입니다.');
    return { id, version };
  }

  // Locking the class also orders first assignments of legacy lessons whose duration is unknown.
  const cls = await db.query<{ campus: string }>(
    'SELECT campus FROM school.classes WHERE id=$1 FOR NO KEY UPDATE',
    [input.classId],
  );
  if (!cls.rowCount) throw new NotFoundException('반을 찾을 수 없습니다.');
  const id = input.lessonId ?? randomUUID();
  let before: ScheduledLesson | null = null;
  if (input.lessonId !== null) {
    const locked = await db.query(
      'SELECT FROM school.lessons WHERE id=$1 AND class_id=$2 FOR UPDATE',
      [id, input.classId],
    );
    if (!locked.rowCount) throw new NotFoundException('해당 반의 회차를 찾을 수 없습니다.');
    // Read again after acquiring the lock to see attendance, items or reports committed while waiting.
    before = (
      await db.query<ScheduledLesson>(`SELECT ${scheduleColumns} ${scheduleJoins} WHERE l.id=$1`, [
        id,
      ])
    ).rows[0];
    if (before.version !== input.expected)
      throw new ConflictException('다른 직원이 편성했습니다. 새 시간표를 확인하세요.');
    if (before.locked) throw new ConflictException('휴강 처리 또는 업무 기록이 연결된 회차입니다.');
  }

  const teacher = await db.query<{ name: string }>(
    'SELECT name FROM school.employees WHERE actor=$2 AND school.lock_schedule_teacher($1,$2)',
    [input.classId, input.teacherId],
  );
  if (!teacher.rowCount) throw new ConflictException('현재 이 반을 담당하는 강사를 선택하세요.');
  const unknown = await db.query(
    `SELECT FROM school.lessons WHERE class_id=$1 AND day=$2 AND id<>$3
        AND cancelled_at IS NULL AND ends_at IS NULL AND starts_at >= $4::time AND starts_at < $5::time LIMIT 1`,
    [input.classId, input.day, id, input.startsAt, input.endsAt],
  );
  if (unknown.rowCount)
    throw new ConflictException('해당 시간에 시작하는 같은 반의 미편성 회차가 있습니다.');

  const slot = [
    id,
    input.day,
    input.startsAt,
    input.endsAt,
    input.teacherId,
    input.room,
    cls.rows[0].campus,
  ];
  const version = input.expected + 1;
  try {
    if (before) {
      await db.query(
        `UPDATE school.lessons SET day=$2,starts_at=$3,ends_at=$4,teacher=$5,room=$6,room_campus=$7,
            schedule_version=schedule_version+1 WHERE id=$1`,
        slot,
      );
    } else {
      await db.query(
        `INSERT INTO school.lessons(id,day,starts_at,ends_at,teacher,room,room_campus,class_id,org,kind,schedule_version,makeup_capacity)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,current_setting('school.org'),$9,1,$10)`,
        [
          ...slot,
          input.classId,
          preservedKind ?? (input.makeupCapacity ? '보강' : '정규'),
          input.makeupCapacity ?? null,
        ],
      );
    }
  } catch (error) {
    reportOverlap(error);
  }
  await assertLessonStudentTimes(db, id);
  const after = slotOf({ ...input, teacherName: teacher.rows[0].name });
  await db.query(
    `INSERT INTO school.lesson_schedule_changes(command,lesson,version,input,before_slot,after_slot)
        VALUES($1,$2,$3,$4,$5,$6)`,
    [key, id, version, input, before && slotOf(before), after],
  );
  return { id, version };
}
