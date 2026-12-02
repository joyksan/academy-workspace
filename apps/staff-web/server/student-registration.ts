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
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { isCalendarDay, isCommandId, type StudentRegistration } from '../shared/school.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import { assertEnrollmentTimes, lockTimetable } from './student-timetable.ts';

function field(value: unknown, label: string) {
  const text = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!text || text.length > 100 || /[\u0000-\u001f\u007f]/u.test(text))
    throw new BadRequestException(label + ' 입력값을 확인하세요.');
  return text;
}
function day(value: unknown) {
  if (typeof value !== 'string' || !isCalendarDay(value)) throw new BadRequestException('날짜를 확인하세요.');
  return value;
}
export function registration(input: StudentRegistration): StudentRegistration {
  const guardian = input?.guardian;
  if (!guardian || typeof guardian !== 'object' || 'id' in guardian === 'name' in guardian)
    throw new BadRequestException('연결할 보호자를 확인하세요.');
  if (typeof input.learning !== 'boolean' || typeof input.billing !== 'boolean')
    throw new BadRequestException('보호자의 학습 열람과 청구 수신 범위를 확인하세요.');
  if (!Array.isArray(input.classIds) || !input.classIds.length)
    throw new BadRequestException('수강할 반을 선택하세요.');
  const classes = input.classIds.map((id) => field(id, '수강 반'));
  if (new Set(classes).size !== classes.length)
    throw new BadRequestException('같은 반이 두 번 선택됐습니다.');
  return {
    name: field(input.name, '학생 이름'),
    campus: field(input.campus, '소속 캠퍼스'),
    guardian:
      'id' in guardian
        ? { id: field(guardian.id, '보호자 번호') }
        : { name: field(guardian.name, '보호자 이름') },
    learning: input.learning,
    billing: input.billing,
    guardianSince: day(input.guardianSince),
    classIds: classes.sort(),
    startsOn: day(input.startsOn),
  };
}

export async function claimRegistration(
  db: PoolClient,
  key: string,
  kind: 'register' | 'end-guardian' | 'enrollment-change' | 'family-change',
  input: object,
  student?: string,
) {
  if (!isCommandId(key)) throw new BadRequestException('저장 요청 번호를 확인하세요.');
  const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const inserted = await db.query<{ student: string }>(
    student === undefined
      ? 'INSERT INTO school.registration_commands(key,kind,fingerprint) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING student'
      : 'INSERT INTO school.registration_commands(key,kind,fingerprint,student) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING student',
    student === undefined ? [key, kind, hash] : [key, kind, hash, student],
  );
  if (inserted.rowCount) {
    await db.query("SELECT set_config('school.command',$1,true)", [key]);
    return { id: inserted.rows[0].student, replay: false };
  }
  const {
    rows: [prior],
  } = await db.query('SELECT student,kind,fingerprint FROM school.registration_commands WHERE key=$1', [key]);
  if (prior?.kind !== kind || prior.fingerprint !== hash || (student && prior.student !== student))
    throw new ConflictException('다른 내용으로 사용한 저장 요청입니다.');
  return { id: prior.student as string, replay: true };
}

export async function registerStudent(
  db: PoolClient,
  org: string,
  key: string,
  input: StudentRegistration,
  existing?: string,
  inquiry?: string,
) {
  await lockTimetable(db);
  const { id, replay } = await claimRegistration(
    db,
    key,
    'register',
    inquiry ? { inquiry, input, existing } : input,
    existing,
  );
  if (replay) return { id };
  if (existing) {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [org + ':' + existing]);
    const row = (await db.query('SELECT name,campus FROM school.students WHERE id=$1', [existing])).rows[0];
    if (!row || row.name !== input.name || row.campus !== input.campus)
      throw new BadRequestException('선택한 학생의 이름과 캠퍼스를 다시 확인하세요.');
  } else {
    const added = await db.query(
      `INSERT INTO school.students(org,id,name,campus)
    SELECT $1,$2,$3,$4 WHERE EXISTS(SELECT FROM school.classes WHERE campus=$4)`,
      [org, id, input.name, input.campus],
    );
    if (!added.rowCount) throw new BadRequestException('소속 캠퍼스를 다시 선택하세요.');
  }
  const guardian =
    'id' in input.guardian
      ? input.guardian.id
      : ((
          await db.query(
            `INSERT INTO school.guardians(org,id,name) VALUES($1,'G-' || nextval('school.guardian_number'),$2) RETURNING id`,
            [org, input.guardian.name],
          )
        ).rows[0].id as string);
  const prior = existing
    ? (
        await db.query(
          `SELECT starts_on::text AS since, ends_on::text AS until, learning,billing FROM school.guardian_links
     WHERE student=$1 AND guardian=$2 AND (ends_on IS NULL OR ends_on>$3::date) ORDER BY starts_on`,
          [id, guardian, input.guardianSince],
        )
      ).rows
    : [];
  if (
    prior.length &&
    (prior.length !== 1 ||
      prior[0].since > input.guardianSince ||
      prior[0].until !== null ||
      prior[0].learning !== input.learning ||
      prior[0].billing !== input.billing)
  )
    throw new ConflictException('기존 보호자 관계의 기간과 열람 범위를 확인하세요.');
  if (!prior.length) {
    const linked = await db.query(
      `INSERT INTO school.guardian_links(org,student,guardian,learning,billing,starts_on)
    SELECT $1,$2,g.id,$4,$5,$6::date FROM school.guardians g WHERE g.id=$3`,
      [org, id, guardian, input.learning, input.billing, input.guardianSince],
    );
    if (!linked.rowCount) throw new BadRequestException('연결할 보호자를 다시 선택하세요.');
  }
  await assignClasses(db, org, id, input.classIds, input.startsOn, !!existing);
  return { id };
}

// Keep the open-ended enrollment and its capacity check in the same transaction.
export async function assignClasses(
  db: PoolClient, org: string, id: string, classIds: string[], startsOn: string, existing: boolean,
) {
  await lockTimetable(db);
  const { rows: classes } = await db.query<{ id: string; capacity: number | null }>(
    'SELECT id,capacity FROM school.classes WHERE id=ANY($1::text[]) ORDER BY id FOR NO KEY UPDATE',
    [classIds],
  );
  if (classes.length !== classIds.length) throw new BadRequestException('수강할 반을 다시 선택하세요.');
  const limited = classes.filter((row) => row.capacity !== null).map((row) => row.id);
  if (limited.length) {
    const { rows: [full] } = await db.query<{ name: string }>(
      `SELECT c.name FROM school.classes c CROSS JOIN LATERAL school.class_seat_usage(c.id,$2) seats
        WHERE c.id=ANY($1::text[]) AND seats.peak>=c.capacity ORDER BY c.id LIMIT 1`,
      [limited, startsOn],
    );
    if (full) throw new ConflictException(full.name + '의 수강 기간 중 정원이 찼습니다. 반과 시작일을 확인하세요.');
  }
  if (
    existing &&
    (
      await db.query(
        `SELECT FROM school.enrollments WHERE student=$1 AND class_id=ANY($2::text[]) AND (ends_on IS NULL OR ends_on>$3::date) LIMIT 1`,
        [id, classIds, startsOn],
      )
    ).rowCount
  )
    throw new ConflictException('이미 수강 중이거나 예정된 반이 있습니다.');
  const assigned = await db.query(
    `INSERT INTO school.enrollments(org,student,class_id,starts_on)
    SELECT $1,$2,c.id,$3::date FROM school.classes c WHERE c.id=ANY($4::text[]) ORDER BY c.id`,
    [org, id, startsOn, classIds],
  );
  if (assigned.rowCount !== classIds.length)
    throw new BadRequestException('수강할 반을 다시 선택하세요.');
  await assertEnrollmentTimes(db, id, classIds, startsOn);
}

export async function enrollFromWaitlist(
  db: PoolClient, org: string, key: string, entry: string, student: string, classId: string, startsOn: string,
) {
  const { replay } = await claimRegistration(db, key, 'register', { entry, student, classId, startsOn }, student);
  if (!replay) await assignClasses(db, org, student, [classId], startsOn, true);
}

@Controller('api/school/:org')
@UseGuards(SchoolGuard)
export class StudentRegistrationController {
  constructor(private readonly school: SchoolStore) {}

  private operate<T>(req: StaffRequest, org: string, run: (db: PoolClient) => Promise<T>) {
    return this.school.scope(req.authId, org, (db, member) => {
      if (member.role !== 'operator')
        throw new ForbiddenException('학적 변경은 운영 담당만 이용할 수 있습니다.');
      return run(db);
    });
  }

  @Get('registrations/options')
  options(@Req() req: StaffRequest, @Param('org') org: string) {
    return this.operate(req, org, async (db) => ({
      classes: (await db.query('SELECT id,name,campus FROM school.classes ORDER BY campus,name,id')).rows,
    }));
  }

  @Get('registrations/guardians')
  guardians(@Req() req: StaffRequest, @Param('org') org: string, @Query('q') query?: string) {
    return this.operate(req, org, async (db) => {
      const { rows } = await db.query(
        `SELECT id,name FROM school.guardians
        WHERE strpos(name,$1)>0 OR strpos(lower(id),lower($1))>0 ORDER BY name,id LIMIT 21`,
        [
          String(query ?? '')
            .trim()
            .normalize('NFC'),
        ],
      );
      return { rows: rows.slice(0, 20), more: rows.length > 20 };
    });
  }

  @Put('registrations/:key')
  register(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('key') key: string,
    @Body() body: StudentRegistration,
  ) {
    return this.operate(req, org, async (db) => {
      const input = registration(body);
      return registerStudent(db, org, key, input);
    });
  }

  @Put('students/:student/guardians/:guardian/end')
  endGuardian(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
    @Param('guardian') guardian: string,
    @Body() body: { commandId: string; since: string; expectedEnd: string | null; endsOn: string },
  ) {
    return this.operate(req, org, async (db) => {
      const since = day(body?.since),
        endsOn = day(body?.endsOn);
      const expectedEnd = body.expectedEnd === null ? null : day(body.expectedEnd);
      if (endsOn < since) throw new BadRequestException('종료일은 관계 시작일과 같거나 이후여야 합니다.');
      const { replay } = await claimRegistration(
        db,
        body.commandId,
        'end-guardian',
        { student, guardian, since, expectedEnd, endsOn },
        student,
      );
      if (!replay) {
        const current = (
          await db.query(
            `SELECT ends_on::text AS until FROM school.guardian_links
          WHERE student=$1 AND guardian=$2 AND starts_on=$3 FOR UPDATE`,
            [student, guardian, since],
          )
        ).rows[0];
        if (!current) throw new NotFoundException('이 보호자 관계를 찾을 수 없습니다.');
        if (current.until !== expectedEnd)
          throw new ConflictException('다른 직원이 종료일을 변경했습니다. 관계를 다시 확인하세요.');
        if (current.until !== endsOn)
          await db.query(
            `UPDATE school.guardian_links SET ends_on=$4
          WHERE student=$1 AND guardian=$2 AND starts_on=$3`,
            [student, guardian, since, endsOn],
          );
      }
      return { endsOn };
    });
  }
}
