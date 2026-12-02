import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Put, Req, UseGuards } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { isCalendarDay, isCommandId } from '../shared/school.ts';
import { SchoolGuard, SchoolStore, type Member, type StaffRequest } from './school.ts';

const invalid = () => new BadRequestException('장치 및 수신 기록의 입력값을 확인하세요.');
const missing = () => new NotFoundException('이 학원의 가명 장치 또는 학생을 찾을 수 없습니다.');
const duplicate = () => new ConflictException('같은 요청 번호에 저장된 기록과 내용이 다릅니다.');
const eventColumns = `device,source_id AS "sourceId",student,direction,occurred_at AS "occurredAt",received_at AS "receivedAt"`;
const utc = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?Z$/;

function identifier(raw: unknown) {
  if (typeof raw !== 'string' || !isCommandId(raw)) throw invalid();
  return raw.toLowerCase();
}
function record(raw: unknown): Record<string, unknown> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw invalid();
  return raw as Record<string, unknown>;
}
function text(raw: unknown, max: number) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > max || /[\x00-\x1f]/.test(raw)) throw invalid();
  return raw.trim();
}
function measuredAt(raw: unknown) {
  const m = typeof raw === 'string' && utc.exec(raw);
  if (!m || !isCalendarDay(m[1]) || Number(m[2]) > 23 || Number(m[3]) > 59 || Number(m[4]) > 59) throw invalid();
  const ms = Date.parse(raw as string);
  if (!Number.isFinite(ms) || ms > Date.now() + 300_000) throw invalid();
  return new Date(ms);
}

// No hardware credentials or device route are enabled here. This is an operator's mock intake path.
@Controller('api/school/:org/attendance-device')
@UseGuards(SchoolGuard)
export class AttendanceDeviceController {
  constructor(private readonly school: SchoolStore) {}
  private operator<T>(req: StaffRequest, org: string, work: (db: PoolClient, member: Member) => Promise<T>) {
    if (!/^http:\/\/(?:127\.0\.0\.1|localhost):[0-9]+$/.test(process.env.STAFF_ORIGIN ?? ''))
      throw new NotFoundException('가명 장치 수신은 로컬 검수에서만 사용할 수 있습니다.');
    return this.school.scope(req.authId, org, (db, member) => {
      if (member.role !== 'operator') throw new ForbiddenException('운영 담당만 장치 수신 기록을 확인할 수 있습니다.');
      return work(db, member);
    }, req.requestId);
  }

  @Put('mock-devices/:device')
  register(@Req() req: StaffRequest, @Param('org') org: string, @Param('device') raw: string, @Body() body: unknown) {
    return this.operator(req, org, async (db) => {
      const id = identifier(raw), input = record(body), campus = text(input.campus,80), label = text(input.label,100);
      const created = await db.query('INSERT INTO school.attendance_devices(id,campus,label) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [id,campus,label]);
      if (!created.rowCount) {
        const same = await db.query('SELECT 1 FROM school.attendance_devices WHERE id=$1 AND campus=$2 AND label=$3',
          [id,campus,label]);
        if (!same.rowCount) throw duplicate();
      }
      return { id,campus,label,simulated:true };
    });
  }

  @Put('mock-devices/:device/events/:key')
  async capture(@Req() req: StaffRequest, @Param('org') org: string, @Param('device') raw: string,
    @Param('key') key: string, @Body() body: unknown) {
    return this.operator(req, org, async (db) => {
      const device = identifier(raw), input = record(body);
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(key) || (input.direction !== 'in' && input.direction !== 'out')) throw invalid();
      const student = text(input.student,100), at = measuredAt(input.occurredAt);
      const params = [device,key,student,input.direction,at];
      // Returning the existing event must not change its original receive time or staff attendance.
      const known = await db.query('SELECT 1 FROM school.attendance_devices WHERE id=$1', [device]);
      if (!known.rowCount) throw missing();
      const prior = () => db.query(`SELECT ${eventColumns},
        student=$3 AND direction=$4 AND occurred_at=$5 AS matches
        FROM school.attendance_device_events WHERE device=$1 AND source_id=$2`, params);
      const existing = await prior();
      if (existing.rowCount) {
        const { matches,...row } = existing.rows[0];
        if (!matches) throw duplicate();
        return row;
      }
      // Staff mock events identify only an existing student within the current school.
      if (!(await db.query('SELECT 1 FROM school.students WHERE id=$1 AND org=$2',[student,org])).rowCount) throw missing();
      const inserted = await db.query(`INSERT INTO school.attendance_device_events(device,source_id,student,direction,occurred_at)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING ${eventColumns}`, params);
      if (inserted.rowCount) return inserted.rows[0];
      const { matches,...row } = (await prior()).rows[0];
      if (!matches) throw duplicate();
      return row;
    });
  }

  @Get('mock-devices/:device/events/:source/lessons')
  candidates(@Req() req: StaffRequest, @Param('org') org: string, @Param('device') raw: string, @Param('source') source: string) {
    return this.operator(req, org, async (db) => {
      const event = await eventContext(db, identifier(raw), source);
      if (event.direction === 'out') return { lessons: [] };
      const { rows } = await db.query(`SELECT l.id,c.name,to_char(l.starts_at,'HH24:MI') AS "startsAt",
        a.status,coalesce(a.version,0) AS version
        FROM school.lessons l JOIN school.classes c ON (c.org,c.id)=(l.org,l.class_id)
        CROSS JOIN LATERAL school.lesson_students(l.id) roster
        LEFT JOIN school.attendance a ON (a.org,a.lesson,a.student)=(l.org,l.id,roster.student)
        WHERE l.org=$1 AND l.day=$2 AND c.campus=$3 AND roster.student=$4 AND l.cancelled_at IS NULL
        ORDER BY l.starts_at,l.id LIMIT 50`, [org,event.day,event.campus,event.student]);
      return { lessons:rows };
    });
  }

  @Put('mock-devices/:device/events/:source/review/:key')
  review(@Req() req: StaffRequest, @Param('org') org: string, @Param('device') raw: string,
    @Param('source') source: string, @Param('key') rawKey: string, @Body() body: unknown) {
    return this.operator(req, org, async (db, member) => {
      const device = identifier(raw), key = identifier(rawKey), input = record(body), decision = input.decision;
      if (decision !== 'present' && decision !== 'late' && decision !== 'ignore') throw invalid();
      const lesson = decision === 'ignore' ? null : text(input.lesson,100), note = text(input.note,200);
      if (decision === 'ignore' && input.lesson != null) throw invalid();
      const event = await eventContext(db, device, source);
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended(json_build_array(
        'attendance-device-review'::text,$1::text,$2::text)::text,0))`, [org,key]);
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended(json_build_array(
        'attendance-device-event'::text,$1::text,$2::text,$3::text)::text,0))`, [org,device,source]);
      const params = [device,source,key,decision,lesson,note];
      const existing = (await db.query(`SELECT device,source_id AS "sourceId",decision,lesson,note,reviewed_at AS "reviewedAt",
        device=$1 AND source_id=$2 AND key=$3 AND decision=$4 AND lesson IS NOT DISTINCT FROM $5::text AND note=$6 AS matches
        FROM school.attendance_device_reviews WHERE key=$3 OR (device=$1 AND source_id=$2) LIMIT 2`, params)).rows;
      if (existing.length) {
        const { matches,...row } = existing[0];
        if (!matches || existing.length !== 1) throw duplicate();
        return row;
      }
      if (lesson) {
        if (event.direction !== 'in') throw invalid();
        const candidate = await this.school.roster(db,lesson);
        if (candidate.lesson.day !== event.day || candidate.lesson.campus !== event.campus ||
            !candidate.rows.some((r) => r.id === event.student)) throw missing();
        // Never overwrite a confirmed staff mark, even if this device event arrived much later.
        await this.school.mark(db,member,org,lesson,event.student,{commandId:randomUUID(),expectedVersion:0,status:decision as 'present'|'late'});
      }
      return (await db.query(`INSERT INTO school.attendance_device_reviews(device,source_id,key,decision,lesson,note)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING device,source_id AS "sourceId",decision,lesson,note,reviewed_at AS "reviewedAt"`,params)).rows[0];
    });
  }

  @Get('mock-events')
  read(@Req() req: StaffRequest, @Param('org') org: string) {
    return this.operator(req, org, async (db) => ({
      simulated:true,
      events:(await db.query(`SELECT ${eventColumns}, (SELECT r.decision FROM school.attendance_device_reviews r
        WHERE (r.org,r.device,r.source_id)=(e.org,e.device,e.source_id)) AS decision
        FROM school.attendance_device_events e
        ORDER BY received_at DESC,device,source_id LIMIT 50`)).rows,
    }));
  }
}


async function eventContext(db: PoolClient, device: string, source: string) {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(source)) throw invalid();
  const event = (await db.query<{ student:string; direction:string; day:string; campus:string }>(`SELECT e.student,e.direction,
    (e.occurred_at AT TIME ZONE 'Asia/Seoul')::date::text AS day,d.campus
    FROM school.attendance_device_events e JOIN school.attendance_devices d ON (e.org,e.device)=(d.org,d.id)
    WHERE e.device=$1 AND e.source_id=$2`,[device,source])).rows[0];
  if (!event) throw missing();
  return event;
}
