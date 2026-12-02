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
  Req,
  UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import type {
  LevelTestEntry,
  LevelTestRevision,
  LevelTestSection,
  LevelTestSession,
  LevelTestStatus,
} from '../shared/level-tests.ts';
import { isCalendarDay, isCommandId } from '../shared/school.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';

type Input = Record<string, unknown>;
const sessionColumns = `s.id,s.name,s.day::text,to_char(s.starts_at,'HH24:MI') AS time,s.capacity,s.sections,
  (SELECT count(*)::integer FROM school.current_level_test_entries b
   WHERE (b.org,b.session_id)=(s.org,s.id) AND b.status<>'cancelled') AS booked`;
const entryColumns = `b.session_id AS "sessionId",b.inquiry AS "inquiryId",i.name AS "inquiryName",
  b.status,b.scores,b.version,b.note`;
const joinInquiry = ' JOIN LATERAL school.exam_candidate(b.session_id,b.inquiry) i ON true ';
const currentEntries = ' FROM school.current_level_test_entries b' + joinInquiry;
const allEntries = ' FROM school.level_test_entries b' + joinInquiry;
const conflict = () => new ConflictException('이미 변경된 예약입니다. 현재 상태를 확인해 주세요.');
const reused = () => new ConflictException('이미 다른 내용으로 사용한 요청 번호입니다.');

function id(value: unknown) {
  if (!isCommandId(value)) throw new BadRequestException('요청 번호를 확인하세요.');
  return value;
}

function textField(value: unknown, max: number, label: string, optional = false) {
  const text = typeof value === 'string' ? value.normalize('NFC').trim() : '';
  if (
    (!optional && !text) ||
    (value != null && typeof value !== 'string') ||
    text.length > max ||
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(text)
  )
    throw new BadRequestException(label + ' 입력을 확인하세요.');
  return text;
}

function sessionInput(body: Input) {
  if (
    !body ||
    typeof body.day !== 'string' ||
    !isCalendarDay(body.day) ||
    typeof body.time !== 'string' ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.time)
  )
    throw new BadRequestException('시험 날짜와 시작 시각을 확인하세요.');
  if (
    typeof body.capacity !== 'number' ||
    !Number.isSafeInteger(body.capacity) ||
    body.capacity < 1 ||
    body.capacity > 2147483647
  )
    throw new BadRequestException('정원은 1 이상의 정수로 입력하세요.');
  if (!Array.isArray(body.sections) || !body.sections.length || body.sections.length > 100)
    throw new BadRequestException('평가 영역을 확인하세요.');
  const seen = new Set<string>();
  const sections: LevelTestSection[] = body.sections.map((section) => {
    const name = textField(section?.name, 80, '평가 영역');
    const max = section?.max;
    if (seen.has(name) || typeof max !== 'number' || !Number.isFinite(max) || max <= 0)
      throw new BadRequestException('영역 이름과 만점을 확인하세요.');
    seen.add(name);
    return { name, max };
  });
  return {
    name: textField(body.name, 120, '시험명'),
    day: body.day,
    time: body.time,
    capacity: body.capacity,
    sections,
  };
}

function entryInput(body: Input, sections: LevelTestSection[]) {
  if (
    !body ||
    typeof body.expected !== 'number' ||
    !Number.isSafeInteger(body.expected) ||
    body.expected < 0 ||
    body.expected >= 2147483647
  )
    throw new BadRequestException('예약 버전을 확인하세요.');
  let status: LevelTestStatus;
  if (body.action === 'reserve' || body.action === 'cancel') {
    if (body.status !== undefined) throw new BadRequestException('예약 요청 내용을 확인하세요.');
    status = body.action === 'reserve' ? 'reserved' : 'cancelled';
  } else if (
    body.action === 'record' &&
    (body.status === 'attended' || body.status === 'absent' || body.status === 'graded')
  ) {
    status = body.status;
  } else {
    throw new BadRequestException('예약 또는 응시 상태를 확인하세요.');
  }
  const scores = body.scores === undefined ? {} : body.scores;
  if (!scores || typeof scores !== 'object' || Array.isArray(scores))
    throw new BadRequestException('영역별 점수를 확인하세요.');
  const values = scores as Record<string, unknown>;
  if (status === 'graded') {
    if (
      Object.keys(values).length !== sections.length ||
      !sections.every(({ name, max }) => {
        const score = values[name];
        return (
          Object.hasOwn(values, name) &&
          typeof score === 'number' &&
          Number.isFinite(score) &&
          score >= 0 &&
          score <= max
        );
      })
    )
      throw new BadRequestException('각 영역의 점수를 0점부터 만점 사이로 입력하세요.');
  } else if (Object.keys(values).length) {
    throw new BadRequestException('점수는 채점 완료 상태에서 입력하세요.');
  }
  return {
    expected: body.expected,
    status,
    scores: values as Record<string, number>,
    note: textField(body.note, 2000, '메모', true),
  };
}

async function readSession(db: PoolClient, session: string) {
  const { rows } = await db.query<LevelTestSession>(
    'SELECT ' + sessionColumns + ' FROM school.level_test_sessions s WHERE s.id=$1',
    [session],
  );
  if (!rows.length) throw new NotFoundException('시험 회차를 찾을 수 없습니다.');
  return rows[0];
}

async function readInquiry(db: PoolClient, inquiry: string, lock = false) {
  const { rows } = await db.query<{ stage: string }>(
    'SELECT stage FROM school.inquiries WHERE id=$1' + (lock ? ' FOR UPDATE' : ''),
    [inquiry],
  );
  if (!rows.length) throw new NotFoundException('문의를 찾을 수 없습니다.');
  return rows[0];
}

@Controller('api/school/:org/level-tests')
@UseGuards(SchoolGuard)
export class LevelTestsController {
  constructor(private readonly school: SchoolStore) {}
  private operate<T>(req: StaffRequest, org: string, job: (db: PoolClient) => Promise<T>) {
    return this.school.scope(
      req.authId,
      org,
      (db, member) => {
        if (member.role !== 'operator')
          throw new ForbiddenException('레벨테스트는 운영 담당만 이용할 수 있습니다.');
        return job(db);
      },
      req.requestId,
    );
  }

  private examine<T>(
    req: StaffRequest,
    org: string,
    session: string,
    job: (db: PoolClient, operator: boolean) => Promise<T>,
  ) {
    return this.school.scope(
      req.authId,
      org,
      async (db, m) => {
        // Desk assignment changes lock the session before changing its examiner row.
        await db.query(
          'SELECT id FROM school.level_test_sessions WHERE id=$1 FOR ' +
            (req.method === 'PUT' ? 'UPDATE' : 'SHARE'),
          [id(session)],
        );
        const operator = m.role === 'operator';
        if (
          !operator &&
          !(await db.query('SELECT school.lock_exam_assignment($1) AS ok', [id(session)])).rows[0]
            .ok
        )
          throw new ForbiddenException('담당 시험 회차를 확인하세요.');
        return job(db, operator);
      },
      req.requestId,
    );
  }
  @Get('assigned')
  assigned(@Req() req: StaffRequest, @Param('org') org: string) {
    return this.school.scope(
      req.authId,
      org,
      async (db) =>
        (
          await db.query<LevelTestSession>(
            'SELECT ' +
              sessionColumns +
              ' FROM school.level_test_sessions s WHERE school.exam_assigned(s.id) ORDER BY s.day,s.starts_at,s.name',
          )
        ).rows,
      req.requestId,
    );
  }
  @Get()
  sessions(@Req() req: StaffRequest, @Param('org') org: string) {
    return this.operate(
      req,
      org,
      async (db) =>
        (
          await db.query<LevelTestSession>(
            'SELECT ' +
              sessionColumns +
              ' FROM school.level_test_sessions s ORDER BY s.day,s.starts_at,s.name,s.id',
          )
        ).rows,
    );
  }

  @Put('sessions/:key')
  create(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('key') key: string,
    @Body() body: Input,
  ) {
    return this.operate(req, org, async (db) => {
      const input = sessionInput(body);
      const args = [
        id(key),
        input.name,
        input.day,
        input.time,
        input.capacity,
        JSON.stringify(input.sections),
      ];
      const inserted = await db.query(
        `INSERT INTO school.level_test_sessions(id,name,day,starts_at,capacity,sections)
        VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT DO NOTHING`,
        args,
      );
      if (!inserted.rowCount) {
        const same = await db.query(
          `SELECT FROM school.level_test_sessions
          WHERE id=$1 AND actor=current_setting('school.actor') AND name=$2 AND day=$3 AND starts_at=$4 AND capacity=$5 AND sections=$6::jsonb`,
          args,
        );
        if (!same.rowCount) throw reused();
      }
      return readSession(db, key);
    });
  }

  @Get('sessions/:id')
  roster(@Req() req: StaffRequest, @Param('org') org: string, @Param('id') session: string) {
    return this.examine(req, org, session, async (db) => {
      // Keep the count and roster on the same side of a concurrent seat change.
      await db.query('SELECT id FROM school.level_test_sessions WHERE id=$1 FOR SHARE', [
        id(session),
      ]);
      const details = await readSession(db, session);
      const rows = (
        await db.query<LevelTestEntry>(
          'SELECT ' +
            entryColumns +
            currentEntries +
            ' WHERE b.session_id=$1 ORDER BY i.name,b.inquiry',
          [session],
        )
      ).rows;
      return { session: details, rows };
    });
  }

  @Get('inquiries/:id')
  byInquiry(@Req() req: StaffRequest, @Param('org') org: string, @Param('id') inquiry: string) {
    return this.operate(req, org, async (db) => {
      await readInquiry(db, id(inquiry));
      return (
        await db.query<LevelTestEntry>(
          'SELECT ' +
            entryColumns +
            currentEntries +
            ' JOIN school.level_test_sessions s ON (s.org,s.id)=(b.org,b.session_id) WHERE b.inquiry=$1 ORDER BY s.day,s.starts_at,s.id',
          [inquiry],
        )
      ).rows;
    });
  }

  @Get('sessions/:session/inquiries/:inquiry/history')
  history(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('session') session: string,
    @Param('inquiry') inquiry: string,
  ) {
    return this.examine(req, org, session, async (db, operator) => {
      await readSession(db, id(session));
      if (operator) await readInquiry(db, id(inquiry));
      else id(inquiry);
      return (
        await db.query<LevelTestRevision>(
          'SELECT ' +
            entryColumns +
            ',b.happened AS at,e.name AS author' +
            allEntries +
            ' JOIN school.employees e ON e.actor=b.actor WHERE b.session_id=$1 AND b.inquiry=$2 ORDER BY b.version DESC',
          [session, inquiry],
        )
      ).rows;
    });
  }

  @Put('sessions/:session/inquiries/:inquiry/:key')
  change(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('session') session: string,
    @Param('inquiry') inquiry: string,
    @Param('key') key: string,
    @Body() body: Input,
  ) {
    return this.examine(req, org, session, async (db, operator) => {
      if (!operator && body?.action !== 'record')
        throw new ForbiddenException('시험 담당은 응시 상태와 점수를 기록할 수 있습니다.');
      await db.query('SELECT id FROM school.level_test_sessions WHERE id=$1 FOR UPDATE', [
        id(session),
      ]);
      // Read again after acquiring the lock, so the count includes the previous writer.
      const exam = await readSession(db, session);
      const candidate = operator
        ? await readInquiry(db, id(inquiry), true)
        : (await db.query('SELECT stage FROM school.exam_candidate($1,$2)', [session, id(inquiry)]))
            .rows[0];
      if (!candidate) throw new NotFoundException('해당 회차의 응시자를 찾을 수 없습니다.');
      const { expected, status, scores, note } = entryInput(body, exam.sections);
      const args = [session, inquiry, expected + 1, status, JSON.stringify(scores), note, id(key)];
      const receipt = async () => {
        const result = await db.query<LevelTestEntry & { same: boolean }>(
          'SELECT ' +
            entryColumns +
            ',(b.session_id=$1 AND b.inquiry=$2 AND b.version=$3 AND b.status=$4 AND b.scores=$5::jsonb AND b.note=$6) AS same' +
            allEntries +
            " WHERE b.actor=current_setting('school.actor') AND b.command=$7",
          args,
        );
        if (!result.rows.length) return null;
        const { same, ...entry } = result.rows[0];
        if (!same) throw reused();
        return entry;
      };
      const prior = await receipt();
      if (prior) return prior;
      const current = (
        await db.query<{ version: number; status: LevelTestStatus }>(
          'SELECT version,status FROM school.current_level_test_entries WHERE session_id=$1 AND inquiry=$2',
          [session, inquiry],
        )
      ).rows[0];
      if ((current?.version ?? 0) !== expected) throw conflict();
      if (status === 'reserved') {
        if (current && current.status !== 'cancelled') throw conflict();
        if (candidate.stage === 'registered')
          throw new ConflictException('이미 등록된 문의입니다.');
        if (exam.booked >= exam.capacity)
          throw new ConflictException('이 회차의 좌석이 모두 예약되었습니다.');
      } else if (
        !current ||
        current.status === 'cancelled' ||
        (status === 'cancelled' && current.status !== 'reserved')
      ) {
        throw new ConflictException('현재 예약 상태에서 처리할 수 없습니다.');
      }
      const inserted = await db.query(
        `INSERT INTO school.level_test_entries(session_id,inquiry,version,status,scores,note,command)
        VALUES($1,$2,$3,$4,$5::jsonb,$6,$7) ON CONFLICT (org,actor,command) DO NOTHING`,
        args,
      );
      // Another session may have claimed the same command ID; always verify its target.
      const saved = await receipt();
      if (saved) return saved;
      throw new ConflictException(
        inserted.rowCount ? '저장 결과를 확인하지 못했습니다.' : '다른 요청이 먼저 처리되었습니다.',
      );
    });
  }
}
