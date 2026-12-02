import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { ScheduleRoom, RoomCapacityChange } from '../shared/lesson-schedule.ts';
import { isCalendarDay, isCommandId, seoulDay } from '../shared/school.ts';

import { lockTimetable } from './student-timetable.ts';

function field(value: unknown, label: string, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value))
    throw new BadRequestException(label + '을(를) 확인하세요.');
  return value.trim();
}
const roomAtDay = `SELECT r.id,r.campus,r.name,r.kind,COALESCE(rev.capacity,r.capacity) AS capacity,
  r.display_name AS "displayName",coalesce(r.label_version,0) AS "labelVersion",r.label_note AS "labelNote"
  FROM school.schedule_room_labels_current r LEFT JOIN LATERAL (
    SELECT c.capacity FROM school.schedule_room_capacity_current c
    WHERE (c.org,c.room)=(r.org,r.id) AND c.capacity IS NOT NULL AND c.effective_on <= $1::date
    ORDER BY c.effective_on DESC LIMIT 1
  ) rev ON true`;

export async function readScheduleRooms(db: PoolClient, day: string) {
  const { rows } = await db.query<ScheduleRoom>(roomAtDay + ' ORDER BY r.campus,coalesce(r.display_name,r.name),r.id LIMIT 201', [day]);
  return { rooms: rows.slice(0,200), more: rows.length > 200 };
}

export async function getScheduleRoom(db: PoolClient, id: string, day: string) {
  if (!isCommandId(id)) throw new BadRequestException('공간 번호를 확인하세요.');
  const { rows:[room] } = await db.query<ScheduleRoom>(roomAtDay + ' WHERE r.id=$2', [day,id]);
  if (!room) throw new NotFoundException('이 학원의 등록 공간을 찾을 수 없습니다.');
  return room;
}

export async function readRoomCapacity(db: PoolClient, id: string, day: string) {
  const room = await getScheduleRoom(db,id,day);
  const { rows } = await db.query<RoomCapacityChange>(`SELECT id,effective_on::text AS "effectiveOn",coalesce(capacity,original_capacity) AS capacity,note,
    revision,capacity IS NULL AS withdrawn FROM school.schedule_room_capacity_current WHERE room=$1 ORDER BY effective_on DESC LIMIT 31`,[id]);
  return { room, day, changes:rows.slice(0,30), more:rows.length>30 };
}

export async function changeRoomCapacity(db: PoolClient, room: string, actor: string, id: string, input: Record<string, unknown>) {
  if (!isCommandId(id) || !isCommandId(room)) throw new BadRequestException('공간·정원 요청 번호를 확인하세요.');
  const { effectiveOn, capacity } = input ?? {};
  if (typeof effectiveOn !== 'string' || !isCalendarDay(effectiveOn)) throw new BadRequestException('적용 날짜를 확인하세요.');
  if (typeof capacity !== 'number' || !Number.isInteger(capacity) || capacity < 1 || capacity > 999)
    throw new BadRequestException('정원을 1명부터 999명까지 입력하세요.');
  const note = field(input.note, '변경 사유', 200);
  await lockTimetable(db);
  const values = [id,room,effectiveOn,capacity,note];
  const { rows:[prior] } = await db.query<{same:boolean}>(`SELECT room=$2 AND effective_on=$3::date AND capacity=$4
    AND note=$5 AND actor=$6 AS same FROM school.schedule_room_capacity WHERE id=$1`,[...values,actor]);
  if (prior) {
    if (!prior.same) throw new ConflictException('같은 정원 변경 요청 번호의 내용이 다릅니다.');
    return { id };
  }
  await getScheduleRoom(db,room,effectiveOn);
  if (effectiveOn <= seoulDay()) throw new BadRequestException('정원은 내일부터 변경할 수 있습니다.');
  if ((await db.query('SELECT FROM school.schedule_room_capacity WHERE room=$1 AND effective_on=$2',[room,effectiveOn])).rowCount)
    throw new ConflictException('이 날짜에 이미 등록한 정원 변경이 있습니다.');
  await verifyCapacity(db,room,effectiveOn,capacity);
  await db.query('INSERT INTO school.schedule_room_capacity(id,room,effective_on,capacity,note) VALUES($1,$2,$3,$4,$5)',values);
  return { id };
}

async function verifyCapacity(db:PoolClient,room:string,effectiveOn:string,capacity:number) {
  const { rows:[affected] } = await db.query<{day:string;seat:number}>(`SELECT b.day::text,b.seat
    FROM school.study_seat_bookings b
    WHERE b.room=$1 AND b.day >= $2::date AND b.seat>$3 AND b.cancelled_at IS NULL
      AND b.day < COALESCE((SELECT min(c.effective_on) FROM school.schedule_room_capacity_current c
        WHERE (c.org,c.room)=(b.org,b.room) AND c.capacity IS NOT NULL AND c.effective_on>$2::date),'infinity'::date)
    ORDER BY b.day,b.seat LIMIT 1`,[room,effectiveOn,capacity]);
  if (affected) throw new ConflictException(affected.day + '에 ' + affected.seat + '번 좌석이 배정되어 있습니다. 배정을 조정하거나 적용 날짜를 바꾸세요.');
  const { rows:[busy] } = await db.query<{day:string;point:string;occupied:string}>(`SELECT counts.day::text,
    to_char(counts.point,'HH24:MI') AS point,counts.occupied::text
    FROM school.study_seat_occupancy($1,$2::date,COALESCE((
      SELECT min(effective_on) FROM school.schedule_room_capacity_current WHERE room=$1 AND capacity IS NOT NULL AND effective_on>$2::date
    ),'infinity'::date),'00:00'::time,'24:00'::time) counts
    WHERE occupied>$3 ORDER BY counts.day,counts.point LIMIT 1`,[room,effectiveOn,capacity]);
  if (busy) throw new ConflictException(busy.day + ' ' + busy.point + '에 ' + busy.occupied + '명이 배정되어 있습니다. 배정을 조정하거나 적용 날짜를 바꾸세요.');
}

export async function amendRoomCapacity(db:PoolClient,room:string,change:string,actor:string,id:string,
  input:Record<string,unknown>) {
  if(!isCommandId(room)||!isCommandId(change)||!isCommandId(id))throw new BadRequestException('공간·정원 요청 번호를 확인하세요.');
  const {capacity,expected}=input??{};
  if(typeof expected!=='number'||!Number.isSafeInteger(expected)||expected<0||expected>=2147483647)
    throw new BadRequestException('정원 예약 버전을 확인하세요.');
  if(capacity!==null&&(typeof capacity!=='number'||!Number.isInteger(capacity)||capacity<1||capacity>999))
    throw new BadRequestException('정원을 1명부터 999명까지 입력하세요.');
  const note=field(input.note,'정정 또는 철회 사유',200);
  await lockTimetable(db);
  const values=[id,change,expected+1,capacity,note];
  const {rows:[prior]}=await db.query(`SELECT a.change_id=$2 AND a.revision=$3 AND a.capacity IS NOT DISTINCT FROM $4
    AND a.note=$5 AND a.actor=$6 AND c.room=$7 AS matches,a.revision
    FROM school.schedule_capacity_amendments a JOIN school.schedule_room_capacity c
    ON (c.org,c.id)=(a.org,a.change_id) WHERE a.id=$1`,[...values,actor,room]);
  if(prior){
    if(!prior.matches)throw new ConflictException('같은 정원 정정 요청 번호의 내용이 다릅니다.');
    return {id,revision:prior.revision};
  }
  const {rows:[current]}=await db.query(`SELECT effective_on::text AS day,capacity,revision
    FROM school.schedule_room_capacity_current WHERE (room,id)=($1,$2)`,[room,change]);
  if(!current)throw new NotFoundException('이 호실의 정원 예약을 찾을 수 없습니다.');
  if(current.day<=seoulDay())throw new ConflictException('적용이 시작된 정원 기록은 정정하거나 철회할 수 없습니다.');
  if(expected!==current.revision||current.capacity===capacity)throw new ConflictException('정원 예약을 다시 조회하고 변경할 내용을 확인하세요.');
  const target=capacity ?? (await db.query(`SELECT coalesce(
    (SELECT c.capacity FROM school.schedule_room_capacity_current c WHERE (c.org,c.room)=(r.org,r.id)
      AND c.capacity IS NOT NULL AND c.effective_on<$2::date ORDER BY c.effective_on DESC LIMIT 1),r.capacity
    ) AS capacity FROM school.schedule_rooms r WHERE r.id=$1`,[room,current.day])).rows[0].capacity;
  await verifyCapacity(db,room,current.day,target);
  const result=await db.query(`INSERT INTO school.schedule_capacity_amendments(id,change_id,revision,capacity,note)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,values);
  if(!result.rowCount)throw new ConflictException('같은 정원 정정 요청이 이미 있습니다.');
  return {id,revision:expected+1};
}

async function uniqueRoomLabel(db:PoolClient,campus:string,label:string,id:string) {
  const collision=(await db.query(`SELECT 1 FROM school.schedule_room_labels_current
    WHERE campus=$1 AND id<>$2 AND (lower(name)=lower($3) OR lower(display_name)=lower($3)) LIMIT 1`,
    [campus,id,label])).rowCount;
  if(collision)throw new ConflictException('같은 지점에 이미 쓰는 공간 이름입니다.');
}

export async function labelScheduleRoom(db:PoolClient,id:string,room:string,actor:string,input:Record<string,unknown>){
  if(!isCommandId(room)||!isCommandId(id))throw new BadRequestException('공간 정정 번호를 확인하세요.');
  const label=field(input?.name,'공간 표시명',80).normalize('NFC').replace(/\s+/gu,' '),note=field(input?.note,'정정 사유',200);
  const expected=input?.expected;
  if(typeof expected!=='number'||!Number.isSafeInteger(expected)||expected<0||expected>=2147483647)
    throw new BadRequestException('공간 표시명 버전을 확인하세요.');
  await lockTimetable(db);
  const values=[id,room,expected+1,label,note];
  const {rows:[prior]}=await db.query(`SELECT version,room=$2 AND version=$3 AND name=$4 AND note=$5 AND actor=$6 AS matches
    FROM school.schedule_room_labels WHERE id=$1`,[...values,actor]);
  if(prior){
    if(!prior.matches)throw new ConflictException('같은 공간 정정 요청 내용이 다릅니다.');
    return {id,version:prior.version};
  }
  const {rows:[r]}=await db.query(`SELECT campus,coalesce(display_name,name) AS label,coalesce(label_version,0) AS version
    FROM school.schedule_room_labels_current WHERE id=$1`,[room]);
  if(!r)throw new NotFoundException('이 학원의 등록 공간을 찾을 수 없습니다.');
  if(r.version!==expected||r.label===label)throw new ConflictException('공간 정보를 다시 조회하고 표시명을 확인하세요.');
  await uniqueRoomLabel(db,r.campus,label,room);
  const result=await db.query(`INSERT INTO school.schedule_room_labels(id,room,version,name,note)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,values);
  if(!result.rowCount)throw new ConflictException('이미 처리한 공간 정정 요청입니다.');
  return {id,version:expected+1};
}

export async function registerScheduleRoom(db: PoolClient, id: string, actor: string, input: Record<string, unknown>) {
  if (!isCommandId(id)) throw new BadRequestException('공간 등록 번호를 확인하세요.');
  const campus = field(input?.campus, '지점', 120), name = field(input?.name, '공간 이름', 80).normalize('NFC').replace(/\s+/gu,' ');
  const capacity = input?.capacity, kind = input?.kind;
  if (typeof capacity !== 'number' || !Number.isInteger(capacity) || capacity < 1 || capacity > 999)
    throw new BadRequestException('정원을 확인하세요.');
  if (kind !== 'classroom' && kind !== 'study' && kind !== 'shared') throw new BadRequestException('공간 용도를 확인하세요.');
  await lockTimetable(db);
  const values = [id,campus,name,kind,capacity];
  const same = async () => (await db.query<{ match: boolean }>(`SELECT campus=$2 AND name=$3 AND kind=$4 AND capacity=$5
    AND actor=$6 AS match FROM school.schedule_rooms WHERE id=$1`, [...values,actor])).rows[0];
  const prior = await same();
  if (prior) {
    if (!prior.match) throw new ConflictException('같은 공간 등록 번호의 내용이 다릅니다.');
    return { id };
  }
  if (!(await db.query('SELECT FROM school.classes WHERE campus=$1 LIMIT 1', [campus])).rowCount)
    throw new NotFoundException('등록된 반의 지점을 찾을 수 없습니다.');
  await uniqueRoomLabel(db,campus,name,id);
  const inserted = await db.query(`INSERT INTO school.schedule_rooms(id,campus,name,kind,capacity) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT DO NOTHING RETURNING id`, values);
  if (!inserted.rowCount && !(await same())?.match)
    throw new ConflictException('같은 지점에 같은 이름의 공간이 있거나 요청 내용이 다릅니다.');
  return { id };
}
