import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { StudySeatBooking } from '../shared/lesson-schedule.ts';
import { isCalendarDay, isCommandId, seoulDay } from '../shared/school.ts';
import { getScheduleRoom } from './schedule-rooms.ts';
import { lockTimetable } from './student-timetable.ts';

function key(x: unknown) {
  if (typeof x !== 'string' || !isCommandId(x)) throw new BadRequestException('좌석 요청 번호를 확인하세요.');
  return x;
}
function text(x: unknown, label: string, max = 200) {
  if (typeof x !== 'string' || !x.trim() || x.length > max || /[\x00-\x1f]/.test(x)) throw new BadRequestException(label + '을(를) 확인하세요.');
  return x.trim();
}
function dayValue(x: unknown) {
  if (typeof x !== 'string' || !isCalendarDay(x)) throw new BadRequestException('좌석 배정 날짜를 확인하세요.');
  return x;
}
export async function bookedStudySeats(db: PoolClient, roomId: string, rawDay: string, rawPage?: string) {
  const day = dayValue(rawDay), room = await getScheduleRoom(db,roomId,day);
  if (rawPage !== undefined && (typeof rawPage !== 'string' || !/^[1-9]\d{0,2}$/.test(rawPage)))
    throw new BadRequestException('목록 페이지를 확인하세요.');
  const page = Number(rawPage ?? 1);
  const { rows } = await db.query<StudySeatBooking>(`SELECT b.id,b.student,s.name,b.seat,b.note,
    to_char(b.starts_at,'HH24:MI') AS "startsAt",to_char(b.ends_at,'HH24:MI') AS "endsAt",
    b.cancelled_at IS NOT NULL AS cancelled,b.cancel_note AS "cancelNote",
    CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('id',p.id,'startsOn',p.starts_on::text,'endsOn',p.ends_on::text) END AS period
    FROM school.study_seat_bookings b JOIN school.students s ON (s.org,s.id)=(b.org,b.student)
    LEFT JOIN school.study_seat_periods p ON (p.org,p.room,p.id)=(b.org,b.room,b.period)
    WHERE b.room=$1 AND b.day=$2 ORDER BY b.cancelled_at IS NOT NULL,b.starts_at,b.seat,b.id LIMIT 51 OFFSET $3`,
    [room.id,day,(page-1)*50]);
  return { room, day, rows:rows.slice(0,50), more:rows.length>50 && page<999 };
}
export async function findSeatStudents(db: PoolClient, query: string) {
  const q = text(query, '이름 또는 학번 검색어', 80);
  const { rows } = await db.query<{ id: string; name: string }>(`SELECT id,name FROM school.students
    WHERE strpos(lower(name),lower($1))>0 OR id=$1 ORDER BY name,id LIMIT 31`, [q]);
  return { rows:rows.slice(0,30), more:rows.length>30 };
}
function seatIntent(body: Record<string,unknown>) {
  const start = body?.startsAt, end = body?.endsAt, seat = body?.seat;
  const student = text(body?.student,'학생',120), note = text(body?.note,'배정 사유');
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (typeof start !== 'string' || typeof end !== 'string' || !time.test(start) || !time.test(end) || end<=start)
    throw new BadRequestException('좌석 배정의 시작·종료 시각을 확인하세요.');
  if (seat !== null && (typeof seat !== 'number' || !Number.isInteger(seat) || seat<1 || seat>999))
    throw new BadRequestException('공간 정원 안의 좌석 번호를 선택하세요.');
  return { student,note,seat,startsAt:start,endsAt:end };
}
export async function assignStudySeat(db: PoolClient, roomId: string, actor: string, rawKey: string, body: Record<string,unknown>, period: string|null = null) {
  const roomKey = key(roomId), id = key(rawKey), day = dayValue(body?.day);
  const { student,note,seat,startsAt:start,endsAt:end } = seatIntent(body);
  await lockTimetable(db);
  const values = [id,roomKey,student,day,start,end,seat,note];
  const previous = (await db.query<{ same: boolean }>(`SELECT room=$2 AND student=$3 AND day=$4::date AND starts_at=$5::time AND ends_at=$6::time
    AND seat IS NOT DISTINCT FROM $7::integer AND note=$8 AND actor=$9 AND period IS NOT DISTINCT FROM $10::uuid AS same FROM school.study_seat_bookings WHERE id=$1`, [...values,actor,period])).rows[0];
  if (previous) {
    if (!previous.same) throw new ConflictException('같은 배정 요청 번호의 내용이 다릅니다.');
    return { id };
  }
  const room = await getScheduleRoom(db,roomKey,day);
  if (seat!==null && seat>room.capacity) throw new BadRequestException('공간 정원 안의 좌석 번호를 선택하세요.');
  if (room.kind==='classroom') throw new ConflictException('수업실에는 자습 좌석을 배정할 수 없습니다.');
  if (!(await db.query('SELECT FROM school.students WHERE id=$1', [student])).rowCount)
    throw new NotFoundException('이 학원의 학생을 찾을 수 없습니다.');
  const blocked = await db.query(`SELECT FROM school.schedule_room_blocks WHERE room=$1 AND day=$2
    AND released_at IS NULL AND starts_at<$4::time AND ends_at>$3::time LIMIT 1`,[room.id,day,start,end]);
  if (blocked.rowCount) throw new ConflictException('해당 공간은 이 시간에 휴실입니다.');
  const classUse = await db.query(`SELECT FROM school.lessons WHERE room_campus=$1 AND lower(room)=lower($2)
    AND day=$3 AND cancelled_at IS NULL AND starts_at<$5::time AND (ends_at>$4::time OR (ends_at IS NULL AND starts_at>=$4::time)) LIMIT 1`,
    [room.campus,room.name,day,start,end]);
  if (classUse.rowCount) throw new ConflictException('해당 공간의 수업 시간과 겹칩니다.');
  if ((await db.query('SELECT FROM school.student_slot_conflicts($1,$2::date,$3::time,$4::time,NULL) LIMIT 1', [student,day,start,end])).rowCount)
    throw new ConflictException('학생의 수업이나 다른 좌석 배정 시간과 겹칩니다.');
  const { rows:[full] } = await db.query<{point:string}>(`SELECT to_char(point,'HH24:MI') AS point
    FROM school.study_seat_occupancy($1,$2::date,$2::date+1,$3::time,$4::time)
    WHERE occupied >= $5 ORDER BY point LIMIT 1`,[room.id,day,start,end,room.capacity]);
  if (full) throw new ConflictException(full.point + '에 해당 공간의 정원이 이미 찼습니다.');
  try {
    await db.query(`INSERT INTO school.study_seat_bookings(id,room,student,day,starts_at,ends_at,seat,note,period)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [...values,period]);
  } catch (e) {
    const error = e as { code?: string; constraint?: string };
    if (error.code === '23P01') throw new ConflictException(error.constraint === 'study_student_overlap'
      ? '이 학생의 좌석 배정 시간이 겹칩니다.' : '같은 좌석에 다른 학생이 배정되어 있습니다.');
    throw e;
  }
  return { id };
}
export async function assignStudySeatPeriod(db: PoolClient, roomId: string, actor: string, rawKey: string, body: Record<string,unknown>) {
  const room = key(roomId), id = key(rawKey);
  const startsOn = dayValue(body?.startsOn), endsOn = dayValue(body?.endsOn);
  const span = (Date.parse(endsOn) - Date.parse(startsOn)) / 86400000;
  if (span<0 || span>=90) throw new BadRequestException('기간 지정석은 한 번에 1일부터 90일까지 배정할 수 있습니다.');
  const intent = seatIntent(body);
  // Same transaction and same org lock used by daily assignments, capacity, room closures and lesson writes.
  await lockTimetable(db);
  const values = [id,room,startsOn,endsOn,JSON.stringify(intent)];
  const { rows:[previous] } = await db.query<{same:boolean}>(`SELECT room=$2 AND starts_on=$3::date
    AND ends_on=$4::date AND intent=$5::jsonb AND actor=$6 AS same FROM school.study_seat_periods WHERE id=$1`,[...values,actor]);
  if (previous) {
    if (!previous.same) throw new ConflictException('같은 기간 배정 요청 번호의 내용이 다릅니다.');
    return { id };
  }
  if (startsOn<seoulDay()) throw new BadRequestException('기간 지정은 오늘 이후부터 배정할 수 있습니다.');
  await getScheduleRoom(db,room,startsOn);
  await db.query('INSERT INTO school.study_seat_periods(id,room,starts_on,ends_on,intent) VALUES($1,$2,$3,$4,$5)', values);
  for (let offset=0; offset<=span; offset++) {
    const day = new Date(Date.parse(startsOn)+offset*86400000).toISOString().slice(0,10);
    try {
      await assignStudySeat(db,room,actor,randomUUID(),{...intent,day},id);
    } catch (e) {
      if (e instanceof ConflictException || e instanceof BadRequestException)
        throw new ConflictException(day + ' · ' + e.message);
      throw e;
    }
  }
  return { id };
}

export async function cancelStudySeat(db: PoolClient, room: string, id: string, rawKey: string, actor: string, rawNote: unknown) {
  await getScheduleRoom(db,room,seoulDay());
  const command = key(rawKey), booking = key(id), note = text(rawNote,'배정 취소 사유');
  await lockTimetable(db);
  const row = (await db.query<{ cancelled: boolean; same: boolean }>(`SELECT cancelled_at IS NOT NULL AS cancelled,
    cancel_id=$3 AND cancel_note=$4 AND cancel_actor=$5 AS same
    FROM school.study_seat_bookings WHERE id=$1 AND room=$2`, [booking,room,command,note,actor])).rows[0];
  if (!row) throw new NotFoundException('좌석 배정을 찾을 수 없습니다.');
  if (row.cancelled) {
    if (!row.same) throw new ConflictException('이미 취소한 좌석 배정입니다.');
    return { id:booking };
  }
  if ((await db.query('SELECT FROM school.study_seat_bookings WHERE cancel_id=$1', [command])).rowCount)
    throw new ConflictException('같은 취소 요청 번호가 이미 사용됐습니다.');
  await db.query(`UPDATE school.study_seat_bookings SET cancelled_at=clock_timestamp(),cancel_id=$2,
    cancel_actor=$3,cancel_note=$4,cancel_request=current_setting('school.request')::uuid WHERE id=$1`, [booking,command,actor,note]);
  return { id:booking };
}

export async function cancelStudySeatPeriod(db: PoolClient, roomId: string, actor: string, rawPeriod: string, rawKey: string, body: Record<string,unknown>) {
  const id = key(rawKey), period = key(rawPeriod), room = key(roomId);
  const startsOn = dayValue(body?.startsOn), note = text(body?.note,'배정 취소 사유');
  await lockTimetable(db);
  const values = [id,room,period,startsOn,note];
  const { rows:[previous] } = await db.query<{same:boolean;affected:number}>(`SELECT affected,room=$2 AND period=$3
    AND starts_on=$4::date AND note=$5 AND actor=$6 AS same
    FROM school.study_seat_period_cancellations WHERE id=$1`,[...values,actor]);
  if (previous) {
    if (!previous.same) throw new ConflictException('같은 기간 취소 요청 번호의 내용이 다릅니다.');
    return {id,affected:previous.affected};
  }
  const { rows:[range] } = await db.query<{first:string;last:string}>(
    'SELECT starts_on::text AS first, ends_on::text AS last FROM school.study_seat_periods WHERE room=$1 AND id=$2',
    [room,period],
  );
  if (!range) throw new NotFoundException('이 학원의 기간 지정석을 찾을 수 없습니다.');
  if (startsOn<seoulDay() || startsOn<range.first || startsOn>range.last)
    throw new BadRequestException('오늘 이후의 배정 기간 안에서 취소 시작일을 선택하세요.');
  const { rowCount:affected } = await db.query(`UPDATE school.study_seat_bookings
    SET cancelled_at=clock_timestamp(),cancel_id=gen_random_uuid(),cancel_actor=current_setting('school.actor'),
      cancel_note=$4,cancel_request=current_setting('school.request')::uuid
    WHERE room=$1 AND period=$2 AND day BETWEEN $3::date AND $5::date AND cancelled_at IS NULL`,
    [room,period,startsOn,note,range.last]);
  if (!affected) throw new ConflictException('선택한 기간에 남은 활성 배정이 없습니다.');
  await db.query(`INSERT INTO school.study_seat_period_cancellations(id,room,period,starts_on,note,affected)
    VALUES($1,$2,$3,$4,$5,$6)`,[...values,affected]);
  return {id,affected};
}
