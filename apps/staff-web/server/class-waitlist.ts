import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { isCalendarDay, isCommandId } from '../shared/school.ts';
import type { ClassWaitEntry, ClassWaitlistDetail } from '../shared/class-waitlist.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import { enrollFromWaitlist } from './student-registration.ts';
import { lockTimetable } from './student-timetable.ts';

function day(value: unknown) {
  if (typeof value !== 'string' || !isCalendarDay(value))
    throw new BadRequestException('기준일을 확인하세요.');
  return value;
}
function uuid(value: unknown) {
  if (!isCommandId(value)) throw new BadRequestException('요청 번호를 확인하세요.');
  return value;
}
async function getClass(db: PoolClient, classId: string, lock = false) {
  const {
    rows: [row],
  } = await db.query<{ capacity: number | null; capacityVersion: number }>(
    `SELECT capacity,capacity_version AS "capacityVersion" FROM school.classes WHERE id=$1 ${lock ? 'FOR NO KEY UPDATE' : ''}`,
    [classId],
  );
  if (!row) throw new NotFoundException('반을 찾을 수 없습니다.');
  return row;
}
async function getInquiry(db: PoolClient, inquiry: string, lock = false) {
  const {
    rows: [row],
  } = await db.query<{ student: string | null }>(
    'SELECT student FROM school.inquiries WHERE id=$1' + (lock ? ' FOR UPDATE' : ''),
    [uuid(inquiry)],
  );
  if (!row) throw new NotFoundException('문의를 찾을 수 없습니다.');
  return row;
}
async function replay(db: PoolClient, classId: string, key: string, payload: object) {
  const inserted = await db.query(
    'INSERT INTO school.class_seat_commands(key,class_id,payload) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [uuid(key), classId, payload],
  );
  if (inserted.rowCount) return false;
  const saved = await db.query(
    'SELECT FROM school.class_seat_commands WHERE key=$1 AND class_id=$2 AND payload=$3',
    [key, classId, payload],
  );
  if (!saved.rowCount) throw new ConflictException('다른 내용으로 사용한 저장 요청입니다.');
  return true;
}

@Controller('api/school/:org/admissions/waitlist/classes')
@UseGuards(SchoolGuard)
export class ClassWaitlistController {
  constructor(private readonly school: SchoolStore) {}
  private operate<T>(req: StaffRequest, org: string, run: (db: PoolClient) => Promise<T>) {
    return this.school.scope(
      req.authId,
      org,
      (db, member) => {
        if (member.role !== 'operator')
          throw new ForbiddenException('반 정원과 대기는 운영 담당만 처리할 수 있습니다.');
        return run(db);
      },
      req.requestId,
    );
  }

  @Get(':classId')
  detail(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('classId') classId: string,
    @Query('on') on: string,
    @Query('inquiry') inquiry?: string,
  ) {
    return this.operate(req, org, async (db): Promise<ClassWaitlistDetail> => {
      const from = day(on);
      if (inquiry !== undefined) await getInquiry(db, inquiry);
      const row = await getClass(db, classId);
      const {
        rows: [usage],
      } = await db.query<{ enrolled: number; peak: number }>(
        'SELECT enrolled,peak FROM school.class_seat_usage($1,$2)',
        [classId, from],
      );
      const { rows } = await db.query<ClassWaitEntry>(
        `SELECT w.id,w.inquiry,i.name,w.status,w.joined_at AS "joinedAt",opened.name AS "joinedBy",
           w.closed_at AS "closedAt",closed.name AS "closedBy",w.student,w.starts_on::text AS "startsOn"
         FROM school.class_waitlist w JOIN school.inquiries i ON (i.org,i.id)=(w.org,w.inquiry)
         JOIN school.employees opened ON opened.actor=w.joined_by LEFT JOIN school.employees closed ON closed.actor=w.closed_by
         WHERE w.class_id=$1 AND (w.status='waiting' OR w.inquiry=$2) ORDER BY w.joined_at,w.id`,
        [classId, inquiry],
      );
      return {
        ...row,
        ...usage,
        waiting: rows.filter((e) => e.status === 'waiting'),
        history: rows.filter((e) => e.inquiry === inquiry).reverse(),
      };
    });
  }

  @Put(':classId/capacity/:key')
  capacity(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('classId') classId: string,
    @Param('key') key: string,
    @Body() body: { capacity: number | null; expected: number },
  ) {
    return this.operate(req, org, async (db) => {
      const limit = body?.capacity;
      if (limit !== null && (!Number.isSafeInteger(limit) || limit < 0 || limit > 2147483647))
        throw new BadRequestException('반 정원은 0 이상의 정수로 입력하세요.');
      if (!Number.isSafeInteger(body.expected) || body.expected < 0)
        throw new BadRequestException('정원 버전을 확인하세요.');
      const row = await getClass(db, classId, true);
      if (await replay(db, classId, key, { capacity: limit, expected: body.expected })) return { ok: true };
      if (row.capacityVersion !== body.expected)
        throw new ConflictException('다른 직원이 정원을 변경했습니다. 다시 조회하세요.');
      if (limit !== null) {
        const {
          rows: [usage],
        } = await db.query(
          "SELECT peak FROM school.class_seat_usage($1,(now() AT TIME ZONE 'Asia/Seoul')::date)",
          [classId],
        );
        if (usage.peak > limit)
          throw new ConflictException('현재 또는 예정된 수강 인원이 새 정원을 초과합니다.');
      }
      await db.query(
        'UPDATE school.classes SET capacity=$2,capacity_version=capacity_version+1 WHERE id=$1',
        [classId, limit],
      );
      return { ok: true };
    });
  }

  @Put(':classId/inquiries/:inquiry/:key')
  change(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('classId') classId: string,
    @Param('inquiry') inquiry: string,
    @Param('key') key: string,
    @Body() body: { action: 'join' | 'cancel' | 'promote'; expected: string | null; startsOn?: string },
  ) {
    return this.operate(req, org, async (db) => {
      const { student } = await getInquiry(db, inquiry, true);
      const action = body?.action;
      if (action === 'promote') await lockTimetable(db);
      if (action !== 'join' && action !== 'cancel' && action !== 'promote')
        throw new BadRequestException('대기 처리 방식을 확인하세요.');
      const expected = body.expected === null ? null : uuid(body.expected);
      const startsOn = action === 'promote' ? day(body.startsOn) : null;
      await getClass(db, classId, true);
      if (await replay(db, classId, key, { inquiry, action, expected, startsOn })) return { ok: true };
      const {
        rows: [last],
      } = await db.query<{ id: string; status: string }>(
        `SELECT id,status FROM school.class_waitlist WHERE inquiry=$1 AND class_id=$2 ORDER BY joined_at DESC,id DESC LIMIT 1`,
        [inquiry, classId],
      );
      if ((last?.id ?? null) !== expected)
        throw new ConflictException('대기 상태가 변경됐습니다. 다시 조회하세요.');
      if (action === 'join') {
        if (last?.status === 'waiting') throw new ConflictException('이미 대기 중입니다.');
        if (student) throw new ConflictException('등록이 끝난 문의입니다.');
        await db.query('INSERT INTO school.class_waitlist(inquiry,class_id) VALUES($1,$2)', [
          inquiry,
          classId,
        ]);
      } else {
        if (last?.status !== 'waiting') throw new ConflictException('이미 처리된 대기입니다.');
        if (action === 'promote') {
          if (!student || !startsOn)
            throw new BadRequestException('입학 문의에서 학적 전환을 먼저 완료하세요.');
          await enrollFromWaitlist(db, org, key, last.id, student, classId, startsOn);
        }
        await db.query(
          `UPDATE school.class_waitlist SET status=$2,closed_at=clock_timestamp(),closed_by=current_setting('school.actor'),
            student=$3,starts_on=$4 WHERE id=$1`,
          [
            last.id,
            action === 'cancel' ? 'withdrawn' : 'promoted',
            action === 'promote' ? student : null,
            startsOn,
          ],
        );
      }
      return { ok: true };
    });
  }
}
