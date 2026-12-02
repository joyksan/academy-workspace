import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type {
  ScheduledLesson,
  ScheduleSeriesInput,
  ScheduleSeriesPreview,
  ScheduleSeriesResult,
  ScheduleDispositionInput,
  ScheduleDispositionResult,
} from '../shared/lesson-schedule.ts';
import { isCommandId } from '../shared/school.ts';
import {
  field,
  validDay,
  readInput,
  saveLessonSchedule,
  scheduleColumns,
  scheduleJoins,
} from './lesson-schedule-core.ts';
import { lockTimetable } from './student-timetable.ts';

function seriesInput(body: ScheduleSeriesInput) {
  if (!body || !['term', 'special'].includes(body.kind))
    throw new BadRequestException('학기 또는 특강을 선택하세요.');
  const name = field(body.name, 120, '학기·특강 이름을 120자 이내로 입력하세요.');
  const from = validDay(body.from),
    to = validDay(body.to);
  const first = Date.parse(from + 'T00:00:00Z'),
    last = Date.parse(to + 'T00:00:00Z');
  if (last < first || last - first > 365 * 86_400_000)
    throw new BadRequestException('시작일부터 366일 이내의 종료일을 선택하세요.');
  if (
    !Array.isArray(body.weekdays) ||
    !body.weekdays.length ||
    body.weekdays.length > 7 ||
    body.weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)
  )
    throw new BadRequestException('편성할 요일을 선택하세요.');
  const weekdays = [...new Set(body.weekdays)].sort();
  const days: string[] = [];
  for (let t = first; t <= last; t += 86_400_000) {
    const d = new Date(t);
    if (weekdays.includes(d.getUTCDay())) days.push(d.toISOString().slice(0, 10));
  }
  if (
    !Array.isArray(body.excluded) ||
    body.excluded.length > 366 ||
    body.excluded.some((day) => !days.includes(day))
  )
    throw new BadRequestException('기간과 요일에 포함된 날짜만 제외할 수 있습니다.');
  const excluded = [...new Set(body.excluded)].sort();
  if (days.length === excluded.length)
    throw new BadRequestException('편성할 날짜를 한 개 이상 선택하세요.');
  const slot = readInput({
    lessonId: null,
    expected: 0,
    classId: body.classId,
    day: from,
    teacherId: body.teacherId,
    startsAt: body.startsAt,
    endsAt: body.endsAt,
    room: body.room,
    reason: body.reason,
  });
  const input: ScheduleSeriesInput = {
    name,
    kind: body.kind,
    from,
    to,
    weekdays,
    excluded,
    classId: slot.classId,
    teacherId: slot.teacherId,
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
    room: slot.room,
    reason: slot.reason,
  };
  return { input, days, slot };
}

async function inspectDays(
  db: PoolClient,
  { input, days }: ReturnType<typeof seriesInput>,
): Promise<ScheduleSeriesPreview> {
  const cls = await db.query('SELECT campus FROM school.classes WHERE id=$1', [input.classId]);
  if (!cls.rowCount) throw new NotFoundException('반을 찾을 수 없습니다.');
  const teacher = await db.query('SELECT school.lock_schedule_teacher($1,$2) AS allowed', [
    input.classId,
    input.teacherId,
  ]);
  if (!teacher.rows[0].allowed)
    throw new ConflictException('현재 이 반을 담당하는 강사를 선택하세요.');
  const conflicts = await db.query<{ day: string; detail: string }>(
    `SELECT l.day::text,
    concat_ws(' · ',c.name,to_char(l.starts_at,'HH24:MI'),concat_ws('/',
      CASE WHEN l.class_id=$2 THEN '반' END, CASE WHEN l.teacher=$3 THEN '강사' END,
      CASE WHEN l.room_campus=$4 AND lower(l.room)=lower($5) THEN '강의실' END,
      CASE WHEN l.class_id<>$2 AND personal.shared THEN '수강생' END)) AS detail
    FROM school.lessons l JOIN school.classes c ON (c.org,c.id)=(l.org,l.class_id)
    CROSS JOIN LATERAL (SELECT EXISTS(SELECT FROM school.lesson_students(l.id) r JOIN school.enrollments e
      ON e.org=l.org AND e.student=r.student AND e.class_id=$2 AND e.starts_on<=l.day AND (e.ends_on IS NULL OR l.day<e.ends_on)) AS shared) personal
    WHERE l.day=ANY($1::date[]) AND l.cancelled_at IS NULL AND l.starts_at<$7::time AND (l.ends_at>$6::time OR (l.ends_at IS NULL AND l.starts_at>=$6::time))
    AND (l.class_id=$2 OR l.teacher=$3 OR (l.room_campus=$4 AND lower(l.room)=lower($5)) OR personal.shared)
    ORDER BY l.day,l.starts_at,c.name,l.id`,
    [
      days,
      input.classId,
      input.teacherId,
      cls.rows[0].campus,
      input.room,
      input.startsAt,
      input.endsAt,
    ],
  );
  const byDay = new Map<string, string[]>();
  for (const row of conflicts.rows) {
    const details = byDay.get(row.day) ?? [];
    details.push(row.detail);
    byDay.set(row.day, details);
  }
  const blocked = await db.query<{ day: string; detail: string }>(`SELECT DISTINCT b.day::text AS day,'휴실' AS detail
    FROM school.schedule_room_blocks b JOIN school.schedule_rooms r ON (r.org,r.id)=(b.org,b.room)
    WHERE b.day=ANY($1::date[]) AND b.released_at IS NULL AND b.starts_at<$3::time AND b.ends_at>$2::time
      AND r.campus=$4 AND lower(r.name)=lower($5)`,
    [days,input.startsAt,input.endsAt,cls.rows[0].campus,input.room]);
  for (const row of blocked.rows) byDay.set(row.day, [...(byDay.get(row.day) ?? []),row.detail]);
  const study = await db.query<{ day: string; detail: string }>(`SELECT DISTINCT b.day::text AS day,'자습 좌석 배정' AS detail
    FROM school.study_seat_bookings b JOIN school.schedule_rooms r ON (r.org,r.id)=(b.org,b.room)
    WHERE b.day=ANY($1::date[]) AND b.cancelled_at IS NULL AND b.starts_at<$4::time AND b.ends_at>$3::time
      AND ((r.campus=$5 AND lower(r.name)=lower($6)) OR EXISTS (
        SELECT FROM school.enrollments e WHERE (e.org,e.student,e.class_id)=(b.org,b.student,$2)
          AND e.starts_on<=b.day AND (e.ends_on IS NULL OR b.day<e.ends_on)))`,
    [days,input.classId,input.startsAt,input.endsAt,cls.rows[0].campus,input.room]);
  for (const row of study.rows) byDay.set(row.day, [...(byDay.get(row.day) ?? []),row.detail]);
  return {
    days: days.map((day) => ({
      day,
      excluded: input.excluded.includes(day),
      conflicts: byDay.get(day) ?? [],
    })),
  };
}
export function previewSeries(db: PoolClient, body: ScheduleSeriesInput) {
  return inspectDays(db, seriesInput(body));
}

function commandKey(key: string) {
  if (!isCommandId(key)) throw new BadRequestException('저장 요청 번호를 확인하세요.');
}
export async function createSeries(
  db: PoolClient,
  org: string,
  actor: string,
  key: string,
  body: ScheduleSeriesInput,
): Promise<ScheduleSeriesResult> {
  commandKey(key);
  const parsed = seriesInput(body);
  await lockTimetable(db);
  const replay = await db.query(
    'SELECT id,input=$3::jsonb AS same FROM school.lesson_series WHERE actor=$1 AND command=$2',
    [actor, key, parsed.input],
  );
  if (replay.rowCount) {
    if (!replay.rows[0].same)
      throw new ConflictException('다른 일괄 편성에 사용한 요청 번호입니다.');
    const { id } = replay.rows[0];
    const lessons = await db.query<{ id: string; day: string }>(
      'SELECT lesson AS id, initial_day::text AS day FROM school.lesson_series_members WHERE series=$1 ORDER BY initial_day',
      [id],
    );
    return { id, lessons: lessons.rows };
  }
  const preview = await inspectDays(db, parsed);
  const selected = preview.days.filter((d) => !d.excluded);
  const blocked = selected.find((d) => d.conflicts.length);
  if (blocked)
    throw new ConflictException(
      blocked.day + ' ' + blocked.conflicts[0] + ' 수업과 시간이 겹칩니다.',
    );
  const id = randomUUID(),
    lessons = [];
  await db.query('INSERT INTO school.lesson_series(id,name,command,input) VALUES($1,$2,$3,$4)', [
    id,
    parsed.input.name,
    key,
    parsed.input,
  ]);
  for (const { day } of selected) {
    const lesson = await saveLessonSchedule(db, org, actor, randomUUID(), { ...parsed.slot, day });
    await db.query(
      'INSERT INTO school.lesson_series_members(series,lesson,initial_day) VALUES($1,$2,$3)',
      [id, lesson.id, day],
    );
    lessons.push({ id: lesson.id, day });
  }
  return { id, lessons };
}

export async function disposeLesson(
  db: PoolClient,
  org: string,
  actor: string,
  lesson: string,
  key: string,
  body: ScheduleDispositionInput,
): Promise<ScheduleDispositionResult> {
  commandKey(key);
  if (
    !body ||
    !['cancel', 'replace'].includes(body.action) ||
    !Number.isSafeInteger(body.expected) ||
    body.expected < 0 ||
    (body.action === 'replace') !== !!body.slot
  )
    throw new BadRequestException('휴강·대체 처리 내용과 회차 버전을 확인하세요.');
  const reason = field(body.reason, 500, '변경 사유를 500자 이내로 입력하세요.');
  await lockTimetable(db);
  if (!(await db.query('SELECT FROM school.lessons WHERE id=$1 FOR UPDATE', [lesson])).rowCount)
    throw new NotFoundException('회차를 찾을 수 없습니다.');
  const old = (
    await db.query<ScheduledLesson>(`SELECT ${scheduleColumns} ${scheduleJoins} WHERE l.id=$1`, [
      lesson,
    ])
  ).rows[0];
  const slot =
    body.action === 'replace' && body.slot
      ? readInput({
          classId: old.classId,
          day: body.slot.day,
          teacherId: body.slot.teacherId,
          startsAt: body.slot.startsAt,
          endsAt: body.slot.endsAt,
          room: body.slot.room,
          lessonId: null,
          expected: 0,
          reason,
          ...(old.makeupCapacity === null ? {} : { makeupCapacity: old.makeupCapacity }),
        })
      : null;
  const input = { action: body.action, expected: body.expected, reason, slot };
  const replay = await db.query(
    'SELECT lesson, replacement, replacement_day::text AS day, input=$3::jsonb AS same FROM school.lesson_dispositions WHERE actor=$1 AND command=$2',
    [actor, key, input],
  );
  if (replay.rowCount) {
    const row = replay.rows[0];
    if (!row.same || row.lesson !== lesson)
      throw new ConflictException('다른 휴강·대체에 사용한 요청 번호입니다.');
    return { lesson, replacement: row.replacement ? { id: row.replacement, day: row.day } : null };
  }
  if (old.version !== body.expected || old.locked)
    throw new ConflictException(
      '회차가 변경됐거나 업무 기록이 연결되어 있습니다. 현재 시간표를 확인하세요.',
    );
  await db.query('UPDATE school.lessons SET cancelled_at=clock_timestamp() WHERE id=$1', [lesson]);
  let replacement: ScheduleDispositionResult['replacement'] = null;
  if (slot) {
    const created = await saveLessonSchedule(db, org, actor, randomUUID(), slot, old.kind);
    replacement = { id: created.id, day: slot.day };
  }
  await db.query(
    'INSERT INTO school.lesson_dispositions(lesson,replacement,replacement_day,command,input,reason) VALUES($1,$2,$3,$4,$5,$6)',
    [lesson, replacement?.id ?? null, replacement?.day ?? null, key, input, reason],
  );
  return { lesson, replacement };
}
