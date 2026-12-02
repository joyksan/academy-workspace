import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { ScheduleRoom, ScheduleRoomBlock } from '../shared/lesson-schedule.ts';
import { isCalendarDay, isCommandId } from '../shared/school.ts';
import { lockTimetable } from './student-timetable.ts';

function blockId(value: string) {
  if (!isCommandId(value)) throw new BadRequestException('휴실 기록 번호를 확인하세요.');
  return value;
}
function blockDate(value: unknown) {
  if (typeof value !== 'string' || !isCalendarDay(value)) throw new BadRequestException('휴실 날짜를 확인하세요.');
  return value;
}
function reason(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || /[\x00-\x1f]/.test(value))
    throw new BadRequestException('휴실 처리 사유를 확인하세요.');
  return value.trim();
}
async function space(db: PoolClient, key: string) {
  const room = (await db.query<ScheduleRoom>('SELECT id,campus,name,kind,capacity FROM school.schedule_rooms WHERE id=$1',[blockId(key)])).rows[0];
  if (!room) throw new NotFoundException('이 학원의 등록 공간을 찾을 수 없습니다.');
  return room;
}
export async function activeRoomBlocks(db: PoolClient, day:string) {
  return (await db.query<ScheduleRoomBlock>(`SELECT id,room,day::text,
    to_char(starts_at,'HH24:MI') AS "startsAt",to_char(ends_at,'HH24:MI') AS "endsAt",note,
    false AS released,NULL::text AS "releaseNote"
    FROM school.schedule_room_blocks WHERE day=$1 AND released_at IS NULL ORDER BY starts_at,room,id LIMIT 500`,[day])).rows;
}
export async function listRoomBlocks(db: PoolClient, roomId: string, rawDay: string) {
  const room = await space(db,roomId), day = blockDate(rawDay);
  const { rows } = await db.query<ScheduleRoomBlock>(`SELECT id,room,day::text,
    to_char(starts_at,'HH24:MI') AS "startsAt",to_char(ends_at,'HH24:MI') AS "endsAt",note,
    released_at IS NOT NULL AS released,release_note AS "releaseNote"
    FROM school.schedule_room_blocks WHERE room=$1 AND day=$2 ORDER BY released_at IS NOT NULL,starts_at,id LIMIT 51`, [room.id,day]);
  return { room, day, rows:rows.slice(0,50), more:rows.length>50 };
}
export async function addRoomBlock(db: PoolClient, roomId: string, actor: string, id: string, body: Record<string,unknown>) {
  const room = await space(db,roomId), key = blockId(id), day = blockDate(body?.day), note = reason(body?.note);
  const start = body?.startsAt, end = body?.endsAt, time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (typeof start !== 'string' || typeof end !== 'string' || !time.test(start) || !time.test(end) || end<=start)
    throw new BadRequestException('휴실 시작·종료 시각을 확인하세요.');
  await lockTimetable(db);
  const values = [key,room.id,day,start,end,note];
  const prior = (await db.query<{ same:boolean }>(`SELECT room=$2 AND day=$3::date AND starts_at=$4::time AND ends_at=$5::time
    AND note=$6 AND actor=$7 AS same FROM school.schedule_room_blocks WHERE id=$1`,[...values,actor])).rows[0];
  if (prior) {
    if (!prior.same) throw new ConflictException('같은 휴실 요청 번호의 내용이 다릅니다.');
    return { id:key };
  }
  const lessons = await db.query(`SELECT FROM school.lessons WHERE room_campus=$1 AND lower(room)=lower($2)
    AND day=$3 AND cancelled_at IS NULL AND starts_at<$5::time AND (ends_at>$4::time OR (ends_at IS NULL AND starts_at>=$4::time)) LIMIT 1`,
    [room.campus,room.name,day,start,end]);
  if (lessons.rowCount) throw new ConflictException('휴실 전에 해당 시간에 편성된 수업을 옮기거나 휴강 처리하세요.');
  const seats = await db.query(`SELECT FROM school.study_seat_bookings WHERE room=$1 AND day=$2 AND cancelled_at IS NULL
    AND starts_at<$4::time AND ends_at>$3::time LIMIT 1`,[room.id,day,start,end]);
  if (seats.rowCount) throw new ConflictException('휴실 전에 해당 시간에 배정된 자습 좌석을 확인하세요.');
  try {
    await db.query('INSERT INTO school.schedule_room_blocks(id,room,day,starts_at,ends_at,note) VALUES($1,$2,$3,$4,$5,$6)',values);
  } catch(e) {
    if ((e as { code?:string }).code==='23P01') throw new ConflictException('이미 등록된 휴실과 시간이 겹칩니다.');
    throw e;
  }
  return { id:key };
}
export async function releaseRoomBlock(db: PoolClient, roomId: string, actor: string, rawId: string, rawKey: string, rawNote: unknown) {
  const room = await space(db,roomId), id=blockId(rawId), key=blockId(rawKey), note=reason(rawNote);
  await lockTimetable(db);
  const row=(await db.query<{ released:boolean; same:boolean }>(`SELECT released_at IS NOT NULL AS released,
    release_id=$3 AND release_actor=$4 AND release_note=$5 AS same
    FROM school.schedule_room_blocks WHERE room=$1 AND id=$2`, [room.id,id,key,actor,note])).rows[0];
  if (!row) throw new NotFoundException('휴실 기록을 찾을 수 없습니다.');
  if (row.released) {
    if (!row.same) throw new ConflictException('이미 해제한 휴실입니다.');
    return { id };
  }
  if ((await db.query('SELECT FROM school.schedule_room_blocks WHERE release_id=$1',[key])).rowCount)
    throw new ConflictException('이미 사용된 해제 요청 번호입니다.');
  await db.query(`UPDATE school.schedule_room_blocks SET released_at=clock_timestamp(),release_id=$2,release_actor=$3,
    release_note=$4,release_request=current_setting('school.request')::uuid WHERE id=$1`,[id,key,actor,note]);
  return { id };
}
