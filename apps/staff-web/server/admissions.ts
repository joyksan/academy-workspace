import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { inquiryStages, type InquiryDetail } from '../shared/admissions.ts';
import { isCalendarDay, isCommandId, type StudentRegistration } from '../shared/school.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import { registration, registerStudent } from './student-registration.ts';

function field(value: unknown, label: string, max = 100, optional = false) {
  const s = typeof value === 'string' ? value.normalize('NFC').trim() : '';
  if ((!s && !optional) || s.length > max || /[\u0000-\u0008\u000b-\u001f\u007f]/u.test(s))
    throw new BadRequestException(label + ' 입력을 확인하세요.');
  return s;
}
function date(value: unknown) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !isCalendarDay(value)) throw new BadRequestException('날짜를 확인하세요.');
  return value;
}
function contactKey(contact: string) {
  const compact = contact.normalize('NFKC').toLowerCase();
  return /^[+\d\s().-]+$/.test(compact) ? compact.replace(/[\s().-]/g, '') : compact;
}
function uuid(value: string) {
  if (!isCommandId(value)) throw new BadRequestException('요청 번호를 확인하세요.');
  return value;
}
const cardFields = `i.id,i.name,i.course,i.stage,i.version,i.student,i.owner,e.name AS "ownerName",i.next_on::text AS "nextOn"`;
const cardFrom = ' FROM school.inquiries i JOIN school.employees e ON e.actor=i.owner ';
async function detail(db: PoolClient, id: string, lock = false): Promise<InquiryDetail> {
  const row = (
    await db.query(
      `SELECT ${cardFields},i.source,i.contact,i.exam_on::text AS "examOn",
    i.exam_result AS "examResult",i.conversion ${cardFrom} WHERE i.id=$1 ${lock ? 'FOR UPDATE OF i' : ''}`,
      [uuid(id)],
    )
  ).rows[0];
  if (!row) throw new NotFoundException('문의를 찾을 수 없습니다.');
  row.events = (
    await db.query(
      `SELECT v.version,e.name AS actor,v.happened AS at,v.kind,v.note,v.changes
    FROM school.inquiry_events v JOIN school.employees e ON e.actor=v.actor WHERE inquiry=$1 ORDER BY version DESC`,
      [id],
    )
  ).rows;
  return row;
}
async function claim(db: PoolClient, key: string, id: string, payload: object) {
  const body = JSON.stringify(payload);
  if (
    (
      await db.query(
        `INSERT INTO school.inquiry_commands(key,inquiry,payload) VALUES($1,$2,$3)
      ON CONFLICT DO NOTHING`,
        [uuid(key), id, body],
      )
    ).rowCount
  )
    return null;
  const prior = (
    await db.query('SELECT inquiry,payload=$2::jsonb AS same FROM school.inquiry_commands WHERE key=$1', [
      key,
      body,
    ])
  ).rows[0];
  if (!prior?.same) throw new ConflictException('다른 내용으로 사용한 저장 요청입니다.');
  return prior.inquiry as string;
}
async function log(db: PoolClient, id: string, version: number, kind: string, note: string, changes: object) {
  await db.query(
    'INSERT INTO school.inquiry_events(inquiry,version,kind,note,changes) VALUES($1,$2,$3,$4,$5)',
    [id, version, kind, note, changes],
  );
}
async function checkOwner(db: PoolClient, owner: string) {
  const valid = await db.query(
    `SELECT FROM school.memberships WHERE org=current_setting('school.org') AND actor=$1
    AND active AND role='operator'`,
    [owner],
  );
  if (!valid.rowCount) throw new BadRequestException('현재 학원의 운영 담당자를 선택하세요.');
}
type Input = Record<string, unknown>;
@Controller('api/school/:org/admissions')
@UseGuards(SchoolGuard)
export class AdmissionsController {
  constructor(private readonly school: SchoolStore) {}
  private operate<T>(req: StaffRequest, org: string, job: (db: PoolClient) => Promise<T>) {
    return this.school.scope(
      req.authId,
      org,
      (db, m) => {
        if (m.role !== 'operator')
          throw new ForbiddenException('입학 문의는 운영 담당만 이용할 수 있습니다.');
        return job(db);
      },
      req.requestId,
    );
  }
  @Get()
  list(@Req() req: StaffRequest, @Param('org') org: string, @Query('q') search = '') {
    return this.operate(req, org, async (db) => ({
      rows: (
        await db.query(
          `SELECT ${cardFields} ${cardFrom}
        WHERE strpos(lower(i.name || ' ' || i.course),lower($1))>0
        ORDER BY i.next_on NULLS LAST,i.name,i.id`,
          [field(search, '검색', 100, true)],
        )
      ).rows,
      owners: (
        await db.query(
          `SELECT e.actor AS id,e.name FROM school.memberships m JOIN school.employees e USING(actor)
        WHERE org=$1 AND active AND role='operator' ORDER BY e.name,e.actor`,
          [org],
        )
      ).rows,
    }));
  }
  @Post('candidates')
  @HttpCode(200)
  candidates(@Req() req: StaffRequest, @Param('org') org: string, @Body() body: Input) {
    return this.operate(
      req,
      org,
      async (db) =>
        (
          await db.query(
            `SELECT ${cardFields},i.contact ${cardFrom}
      WHERE i.name=$1 OR i.contact_key=$2 ORDER BY (i.name=$1 AND i.contact_key=$2) DESC,i.name,i.id`,
            [field(body?.name, '학생 이름'), contactKey(field(body?.contact, '연락처'))],
          )
        ).rows,
    );
  }
  @Get(':id')
  one(@Req() req: StaffRequest, @Param('org') org: string, @Param('id') id: string) {
    return this.operate(req, org, (db) => detail(db, id));
  }
  @Put('intake/:key')
  intake(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('key') key: string,
    @Body() body: Input,
  ) {
    return this.operate(req, org, async (db) => {
      const name = field(body?.name, '학생 이름'),
        contact = field(body.contact, '연락처'),
        course = field(body.course, '희망 과정');
      const owner = field(body.owner, '담당자'),
        source = field(body.source, '문의 경로'),
        nextOn = date(body.nextOn),
        note = field(body.note, '연락 메모', 2000, true);
      const target = body.target == null ? null : uuid(String(body.target));
      const id = target ?? randomUUID();
      const submitted = {
        name,
        contact,
        course,
        owner,
        source,
        nextOn,
        note,
        target,
        expected: target ? body.expected : null,
      };
      const replay = await claim(db, key, id, { intake: submitted });
      if (replay) return detail(db, replay);
      await checkOwner(db, owner);
      if (target) {
        const before = await detail(db, target, true);
        if (before.name !== name && contactKey(before.contact) !== contactKey(contact))
          throw new BadRequestException('학생 이름 또는 연락처가 일치하는 기존 문의를 선택하세요.');
        if (before.version !== body.expected)
          throw new ConflictException('문의가 변경됐습니다. 최신 내용을 확인하세요.');
        await db.query('UPDATE school.inquiries SET owner=$2,next_on=$3,version=version+1 WHERE id=$1', [
          id,
          owner,
          nextOn,
        ]);
        await log(db, id, before.version + 1, 'contact', note, {
          before: { owner: before.owner, nextOn: before.nextOn },
          after: { name, contact, course, source, owner, nextOn },
        });
      } else {
        await db.query(
          `INSERT INTO school.inquiries(id,name,contact,contact_key,course,source,owner,next_on)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
          [id, name, contact, contactKey(contact), course, source, owner, nextOn],
        );
        await log(db, id, 1, 'intake', note, { after: { source, owner, nextOn } });
      }
      return detail(db, id);
    });
  }
  @Put(':id/handoff/:key')
  update(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('id') id: string,
    @Param('key') key: string,
    @Body() body: Input,
  ) {
    return this.operate(req, org, async (db) => {
      const stage = field(body?.stage, '단계'),
        owner = field(body.owner, '담당자'),
        nextOn = date(body.nextOn),
        examOn = date(body.examOn);
      const examResult = field(body.examResult, '시험 결과', 1000, true),
        note = field(body.note, '상담 메모', 2000, true);
      if (!Object.hasOwn(inquiryStages, stage) || stage === 'registered')
        throw new BadRequestException('등록은 학적을 확인한 뒤 확정하세요.');
      const replay = await claim(db, key, uuid(id), {
        id,
        stage,
        owner,
        nextOn,
        examOn,
        examResult,
        note,
        expected: body.expected,
      });
      if (replay) return detail(db, replay);
      const old = await detail(db, id, true);
      if (old.student || old.version !== body.expected)
        throw new ConflictException('문의가 변경됐습니다. 최신 내용을 확인하세요.');
      await checkOwner(db, owner);
      await db.query(
        `UPDATE school.inquiries SET version=version+1,stage=$2,owner=$3,next_on=$4,exam_on=$5,exam_result=$6 WHERE id=$1`,
        [id, stage, owner, nextOn, examOn, examResult],
      );
      await log(db, id, old.version + 1, 'handoff', note, {
        before: {
          stage: old.stage,
          owner: old.owner,
          nextOn: old.nextOn,
          examOn: old.examOn,
          examResult: old.examResult,
        },
        after: { stage, owner, nextOn, examOn, examResult },
      });
      return detail(db, id);
    });
  }
  @Put(':id/registration/:key')
  convert(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('id') id: string,
    @Param('key') key: string,
    @Body() body: { input: StudentRegistration; existing?: string | null; expected: number },
  ) {
    return this.operate(req, org, async (db) => {
      const input = registration(body?.input),
        existing = body.existing == null ? null : field(body.existing, '기존 학생');
      const selection = { input, existing };
      const replay = await claim(db, key, uuid(id), { id, selection });
      if (replay) return detail(db, replay);
      const old = await detail(db, id, true);
      if (old.student) {
        if (
          !(
            await db.query('SELECT FROM school.inquiries WHERE id=$1 AND conversion=$2::jsonb', [
              id,
              selection,
            ])
          ).rowCount
        )
          throw new ConflictException('먼저 확정된 학생·보호자·수강 정보를 확인하세요.');
        return old;
      }
      if (old.version !== body.expected)
        throw new ConflictException('문의가 변경됐습니다. 최신 내용을 확인하세요.');
      const { id: student } = await registerStudent(db, org, key, input, existing ?? undefined, id);
      await db.query(
        `UPDATE school.inquiries SET version=version+1,stage='registered',student=$2,conversion=$3 WHERE id=$1`,
        [id, student, selection],
      );
      await db.query(
        `UPDATE school.class_waitlist SET status='promoted',closed_at=clock_timestamp(),closed_by=current_setting('school.actor'),
           student=$2,starts_on=$3 WHERE inquiry=$1 AND class_id=ANY($4::text[]) AND status='waiting'`,
        [id, student, input.startsOn, input.classIds],
      );
      await log(db, id, old.version + 1, 'registration', '', {
        before: { stage: old.stage },
        after: { stage: 'registered', student },
      });
      return detail(db, id);
    });
  }
}
