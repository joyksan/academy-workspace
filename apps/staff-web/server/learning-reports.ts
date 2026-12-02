import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import type { PoolClient } from 'pg';
import type {
  PublishedReport,
  ReportPeriod,
  ReportPreview,
  ReportSnapshot,
  ReportSummary,
  RecentLearningReport,
} from '../shared/learning.ts';
import { isCalendarDay, isCommandId } from '../shared/school.ts';
import {
  learningMissing,
  lessonEnrollment,
  lockLearningKey,
  reportMarkColumns,
  reportMarkTables,
} from './learning.ts';
import { learningPdf } from './learning-pdf.ts';
import { type Member, SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';

function requireOperator(member: Member) {
  if (member.role !== 'operator')
    throw new ForbiddenException('학습 리포트 관리 권한이 필요합니다.');
}
export function reportRange(period: ReportPeriod, day: string) {
  if ((period !== 'week' && period !== 'month') || typeof day !== 'string' || !isCalendarDay(day))
    throw new BadRequestException('주간·월간과 기준일을 확인하세요.');
  const start = new Date(day + 'T12:00:00Z'),
    end = new Date(start);
  if (period === 'week') {
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    end.setTime(start.valueOf());
    end.setUTCDate(end.getUTCDate() + 6);
  } else {
    start.setUTCDate(1);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
  }
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}
const hash = (data: string) => createHash('sha256').update(data).digest('hex');
const changed = () =>
  new ConflictException('원본이나 발행 이력이 달라졌습니다. 새 초안을 확인하고 다시 발행하세요.');
const summaryColumns = `r.id,r.period,r.starts_on::text AS start,r.version,p.name AS actor,r.published_at AS "publishedAt",
  w.withdrawn_at AS "withdrawnAt",z.name AS "withdrawnBy"`;
const summaryTables = `FROM school.learning_reports r JOIN school.employees p ON p.actor=r.actor
  LEFT JOIN school.learning_withdrawals w ON (w.org,w.report)=(r.org,r.id) LEFT JOIN school.employees z ON z.actor=w.actor`;

async function preview(
  db: PoolClient,
  student: string,
  period: ReportPeriod,
  day: string,
): Promise<ReportPreview> {
  const { start, end } = reportRange(period, day);
  // Both attendance and the latest version of every mark come from the same SELECT snapshot.
  const { rows } = await db.query<{
    name: string;
    lessons: ReportSnapshot['lessons'];
    items: ReportSnapshot['items'];
    latestVersion: number;
  }>(
    `
    SELECT s.name,COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.day,a."startsAt",a.lesson) FROM (
      SELECT l.id AS lesson,l.day::text,to_char(l.starts_at,'HH24:MI') AS "startsAt",
        c.id AS "classId",c.name AS "className",a.status,COALESCE(a.version,0) AS version
      FROM school.lessons l JOIN school.classes c ON (c.org,c.id)=(l.org,l.class_id)
      LEFT JOIN school.attendance a ON (a.org,a.lesson,a.student)=(l.org,l.id,s.id)
      WHERE l.org=s.org AND l.day BETWEEN $2::date AND $3::date AND ${lessonEnrollment}) a),'[]') AS lessons,
    COALESCE((SELECT jsonb_agg((to_jsonb(g)-'evidence'-'attempt') ||
      CASE WHEN g.evidence IS NOT NULL THEN jsonb_build_object('evidence',g.evidence,'attempt',g.attempt)
           WHEN g.attempt>1 THEN jsonb_build_object('attempt',g.attempt) ELSE '{}'::jsonb END ORDER BY g.day,g.lesson,g.kind,g.title,g.id) FROM (
      SELECT ${reportMarkColumns} ${reportMarkTables} WHERE s.id=$1 AND l.day BETWEEN $2::date AND $3::date) g),'[]') AS items,
    (SELECT COALESCE(max(version),0) FROM school.learning_reports r WHERE r.student=s.id AND r.period=$4 AND r.starts_on=$2) AS "latestVersion"
    FROM school.students s WHERE s.id=$1`,
    [student, start, end, period],
  );
  if (!rows.length) throw learningMissing();
  const { name, lessons, items, latestVersion } = rows[0];
  const snapshot: ReportSnapshot = { student, name, period, start, end, lessons, items };
  return { snapshot, digest: hash(JSON.stringify(snapshot)), latestVersion };
}
async function byId(db: PoolClient, student: string, id: string) {
  if (!isCommandId(id)) throw learningMissing();
  const record = (
    await db.query<PublishedReport>(
      `SELECT ${summaryColumns},r.snapshot ${summaryTables} WHERE r.id=$1 AND r.student=$2`,
      [id, student],
    )
  ).rows[0];
  if (!record) throw learningMissing();
  return record;
}
interface Publication {
  commandId: string;
  period: ReportPeriod;
  day: string;
  digest: string;
  expectedVersion: number;
}

@Controller('api/school/:org/learning/reports')
@UseGuards(SchoolGuard)
export class RecentLearningReportsController {
  constructor(private readonly store: SchoolStore) {}

  @Get()
  list(@Req() r: StaffRequest, @Param('org') org: string) {
    return this.store.scope(r.authId, org, async (db, member) => {
      requireOperator(member);
      return (await db.query<RecentLearningReport>(
        `SELECT ${summaryColumns},r.student,s.name ${summaryTables}
         JOIN school.students s ON (s.org,s.id)=(r.org,r.student)
         ORDER BY r.published_at DESC,r.id LIMIT 20`,
      )).rows;
    }, r.requestId);
  }
}

@Controller('api/school/:org/learning/students/:student/reports')
@UseGuards(SchoolGuard)
export class LearningReportsController {
  constructor(private readonly store: SchoolStore) {}
  private run<T>(r: StaffRequest, org: string, fn: (db: PoolClient, m: Member) => Promise<T>) {
    return this.store.scope(
      r.authId,
      org,
      (db, m) => {
        requireOperator(m);
        return fn(db, m);
      },
      r.requestId,
    );
  }
  private read<T>(
    r: StaffRequest,
    org: string,
    student: string,
    fn: (db: PoolClient) => Promise<T>,
  ) {
    return this.store.scope(
      r.authId,
      org,
      async (db, m) => {
        if (
          m.role !== 'operator' &&
          !(await db.query('SELECT school.learning_report_reader($1) AS allowed', [student]))
            .rows[0].allowed
        )
          throw new ForbiddenException('이 학생의 발행본 열람 권한이 필요합니다.');
        return fn(db);
      },
      r.requestId,
    );
  }
  @Get() list(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
  ) {
    return this.read(r, org, student, async (db) => {
      if (!(await db.query('SELECT FROM school.students WHERE id=$1', [student])).rowCount)
        throw learningMissing();
      return (
        await db.query<ReportSummary>(
          `SELECT ${summaryColumns} ${summaryTables}
        WHERE r.student=$1 ORDER BY r.published_at DESC,r.id`,
          [student],
        )
      ).rows;
    });
  }
  @Get('preview') draft(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
    @Query('period') period: ReportPeriod,
    @Query('day') day: string,
  ) {
    return this.run(r, org, (db) => preview(db, student, period, day));
  }
  @Post() publish(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
    @Body() body: Publication,
  ) {
    return this.run(r, org, async (db, m) => {
      if (
        !body ||
        !isCommandId(body.commandId) ||
        !/^[a-f\d]{64}$/.test(body.digest) ||
        !Number.isSafeInteger(body.expectedVersion) ||
        body.expectedVersion < 0
      )
        throw new BadRequestException('미리 본 초안과 요청 번호를 확인하세요.');
      const { start } = reportRange(body.period, body.day);
      const fingerprint = hash(
        JSON.stringify([student, body.period, start, body.digest, body.expectedVersion]),
      );
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [org + ':' + student]);
      await lockLearningKey(db, [org, 'publish-command', m.actor, body.commandId]);
      await lockLearningKey(db, [org, 'publish', student, body.period, start]);
      const previous = (
        await db.query(
          'SELECT report,fingerprint FROM school.learning_publish_commands WHERE actor=$1 AND command=$2',
          [m.actor, body.commandId],
        )
      ).rows[0];
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw changed();
        return byId(db, student, previous.report);
      }
      const draft = await preview(db, student, body.period, body.day);
      if (draft.digest !== body.digest) throw changed();
      const last = (
        await db.query(
          `SELECT r.id,r.digest,r.version,w.report AS withdrawn FROM school.learning_reports r
        LEFT JOIN school.learning_withdrawals w ON (w.org,w.report)=(r.org,r.id)
        WHERE r.student=$1 AND r.period=$2 AND r.starts_on=$3 ORDER BY r.version DESC LIMIT 1`,
          [student, body.period, start],
        )
      ).rows[0];
      let id: string;
      if (
        last &&
        last.digest === draft.digest &&
        !last.withdrawn &&
        (last.version === body.expectedVersion || last.version === body.expectedVersion + 1)
      )
        id = last.id;
      else {
        if (draft.latestVersion !== body.expectedVersion) throw changed();
        // A concurrent timetable change must either precede this snapshot or see the published lesson.
        const lessons = draft.snapshot.lessons;
        if (lessons.length) {
          const locked = await db.query(
            `SELECT l.id FROM school.lessons l JOIN jsonb_to_recordset($1) AS r(lesson text,day date,"startsAt" text)
               ON l.id=r.lesson AND l.day=r.day AND to_char(l.starts_at,'HH24:MI')=r."startsAt"
             ORDER BY l.id FOR SHARE OF l`,
            [JSON.stringify(lessons)],
          );
          if (locked.rowCount !== lessons.length) throw changed();
        }
        id = (
          await db.query(
            `INSERT INTO school.learning_reports(student,period,starts_on,version,snapshot,digest)
          VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
            [student, body.period, start, draft.latestVersion + 1, draft.snapshot, draft.digest],
          )
        ).rows[0].id;
      }
      await db.query(
        'INSERT INTO school.learning_publish_commands(command,report,fingerprint) VALUES($1,$2,$3)',
        [body.commandId, id, fingerprint],
      );
      return byId(db, student, id);
    });
  }
  @Get(':id') detail(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
    @Param('id') id: string,
  ) {
    return this.read(r, org, student, (db) => byId(db, student, id));
  }
  @Get(':id/pdf') async pdf(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: FastifyReply,
  ) {
    const record = await this.read(r, org, student, (db) => byId(db, student, id));
    response
      .type('application/pdf')
      .header(
        'Content-Disposition',
        'inline; filename="learning-report-v' + record.version + '.pdf"',
      );
    return Buffer.from(await learningPdf(record.snapshot, record.version));
  }
  @Post(':id/withdraw') withdraw(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
    @Param('id') id: string,
  ) {
    return this.run(r, org, async (db) => {
      const record = await byId(db, student, id);
      await lockLearningKey(db, [org, 'publish', student, record.period, record.start]);
      await db.query(
        'INSERT INTO school.learning_withdrawals(report) VALUES($1) ON CONFLICT DO NOTHING',
        [id],
      );
      return byId(db, student, id);
    });
  }
}
