import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import type { PoolClient } from 'pg';
import type {
  ApplicantRole,
  PortalBinding,
  PortalProfile,
  RequestGrant,
  RequestInput,
} from '../shared/academic-requests.ts';
import { isCalendarDay, isCommandId } from '../shared/school.ts';
import {
  applicantList,
  deskList,
  requestLessons,
  requestMissing,
  writeRequest,
} from './academic-request-records.ts';
import { learningPdf } from './learning-pdf.ts';
import { publicDemoOrg } from './public-demo.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import { Store } from './store.ts';

type StaffPath = { org: string; student: string; id: string };
type PortalPath = StaffPath & { role: ApplicantRole };
const digest = (code: string) => createHash('sha256').update(code).digest('hex');
const refuseChange = () => new ConflictException('연결 상태가 변경됐습니다. 다시 조회하세요.');
function validateOrg(org: string) {
  const limit = publicDemoOrg();
  if (limit && limit !== org) throw requestMissing();
}
function validateRole(role: unknown): asserts role is ApplicantRole {
  if (role !== 'student' && role !== 'guardian') throw requestMissing();
}
@Controller('api/school/:org/academic-requests')
@UseGuards(SchoolGuard)
export class AcademicRequestsController {
  constructor(private readonly school: SchoolStore) {}
  private operate<T>(
    req: StaffRequest,
    org: string,
    fn: (c: PoolClient, actor: string) => Promise<T>,
  ) {
    return this.school.scope(
      req.authId,
      org,
      (c, m) => {
        if (m.role !== 'operator')
          throw new ForbiddenException('학생·보호자 신청은 운영 담당만 처리할 수 있습니다.');
        return fn(c, 'staff:' + m.actor);
      },
      req.requestId,
    );
  }
  @Get() list(@Req() req: StaffRequest, @Param('org') org: string) {
    return this.operate(req, org, deskList);
  }
  @Get('students') students(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Query('q') q = '',
  ) {
    if (typeof q !== 'string' || q.length > 120)
      throw new BadRequestException('학생 검색어를 확인하세요.');
    return this.operate(
      req,
      org,
      async (c) =>
        (
          await c.query<PortalBinding>(
            `SELECT s.id AS student,s.name,a.id,u.email,a.expires_at AS "expiresAt",a.claimed_at AS "claimedAt"
      FROM school.students s LEFT JOIN school.student_portal_links a ON (a.org,a.student)=(s.org,s.id) AND a.revoked_at IS NULL
      LEFT JOIN staff_auth."user" u ON u.id=a.account WHERE s.org=$1 AND position(lower($2) in lower(s.name||' '||s.id))>0
      ORDER BY s.name,s.id LIMIT 50`,
            [org, q.trim()],
          )
        ).rows,
    );
  }
  @Get('students/:student/settings') settings(@Req() req: StaffRequest, @Param() p: StaffPath) {
    return this.operate(
      req,
      p.org,
      async (c) =>
        (
          await c.query<RequestGrant>(
            `SELECT l.guardian,g.name,l.starts_on::text AS "startsOn",coalesce(p.allowed,false) AS allowed,coalesce(p.version,0) AS version
      FROM school.guardian_links l JOIN school.guardians g ON (g.org,g.id)=(l.org,l.guardian)
      LEFT JOIN school.guardian_request_grants p ON (p.org,p.student,p.guardian,p.starts_on)=(l.org,l.student,l.guardian,l.starts_on)
      WHERE l.org=$1 AND l.student=$2 AND l.starts_on<=(now() AT TIME ZONE 'Asia/Seoul')::date
      AND (l.ends_on IS NULL OR l.ends_on>(now() AT TIME ZONE 'Asia/Seoul')::date) ORDER BY g.name,l.guardian,l.starts_on`,
            [p.org, p.student],
          )
        ).rows,
    );
  }
  @Put('students/:student/grants/:guardian') grant(
    @Req() req: StaffRequest,
    @Param() p: StaffPath & { guardian: string },
    @Body() body: { startsOn: string; allowed: boolean; expected: number },
  ) {
    if (
      typeof body?.allowed !== 'boolean' ||
      !isCalendarDay(body.startsOn) ||
      !Number.isSafeInteger(body.expected) ||
      body.expected < 0
    )
      throw new BadRequestException('보호자 관계와 신청권을 확인하세요.');
    return this.operate(req, p.org, async (c) => {
      const key = [p.org, p.student, p.guardian, body.startsOn];
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,448))', [
        JSON.stringify(key),
      ]);
      if (
        !(
          await c.query(
            `SELECT FROM school.guardian_links WHERE (org,student,guardian,starts_on)=($1,$2,$3,$4::date)
        AND starts_on<=(now() AT TIME ZONE 'Asia/Seoul')::date AND (ends_on IS NULL OR ends_on>(now() AT TIME ZONE 'Asia/Seoul')::date)`,
            key,
          )
        ).rowCount
      )
        throw requestMissing();
      const old = (
        await c.query(
          'SELECT allowed,version FROM school.guardian_request_grants WHERE (org,student,guardian,starts_on)=($1,$2,$3,$4::date) FOR UPDATE',
          key,
        )
      ).rows[0];
      if ((old?.allowed ?? false) === body.allowed) return { version: old?.version ?? 0 };
      if ((old?.version ?? 0) !== body.expected) throw refuseChange();
      return (
        await c.query(
          `INSERT INTO school.guardian_request_grants(org,student,guardian,starts_on,allowed,version)
        VALUES($1,$2,$3,$4,$5,1) ON CONFLICT(org,student,guardian,starts_on) DO UPDATE SET allowed=excluded.allowed,
        version=school.guardian_request_grants.version+1,updated_by=current_setting('school.actor') RETURNING version`,
          [...key, body.allowed],
        )
      ).rows[0];
    });
  }
  @Put('students/:student/link') link(
    @Req() req: StaffRequest,
    @Param() p: StaffPath,
    @Body()
    body: { expected: string | null; code: string | null; email?: string; expiresAt?: string },
  ) {
    if (
      !body ||
      !(body.expected === null || isCommandId(body.expected)) ||
      !(
        body.code === null ||
        (isCommandId(body.code) &&
          typeof body.email === 'string' &&
          body.email.length <= 254 &&
          /^\S+@\S+$/.test(body.email.trim()) &&
          typeof body.expiresAt === 'string' &&
          Number.isFinite(Date.parse(body.expiresAt)))
      )
    )
      throw new BadRequestException('연결할 계정과 코드 만료 시각을 확인하세요.');
    return this.operate(req, p.org, async (c) => {
      await c.query(
        'SELECT pg_advisory_xact_lock(hashtextextended(jsonb_build_array($1::text,$2::text)::text,453))',
        [p.org, p.student],
      );
      if (
        !(await c.query('SELECT FROM school.students WHERE org=$1 AND id=$2', [p.org, p.student]))
          .rowCount
      )
        throw requestMissing();
      const old = (
        await c.query(
          'SELECT id,digest,account,expires_at FROM school.student_portal_links WHERE org=$1 AND student=$2 AND revoked_at IS NULL FOR UPDATE',
          [p.org, p.student],
        )
      ).rows[0];
      const account =
        body.code &&
        (
          await c.query('SELECT id FROM staff_auth."user" WHERE email=$1', [
            body.email!.trim().toLowerCase(),
          ])
        ).rows[0]?.id;
      if (body.code && !account)
        throw new BadRequestException('학원에서 확인한 학생 로그인 계정 이메일을 입력하세요.');
      if (
        body.code &&
        old?.digest === digest(body.code) &&
        old.account === account &&
        old.expires_at.getTime() === Date.parse(body.expiresAt!)
      )
        return { id: old.id };
      if (!old && body.code === null) return { id: null };
      if ((old?.id ?? null) !== body.expected) throw refuseChange();
      if (body.code && Date.parse(body.expiresAt!) <= Date.now())
        throw new BadRequestException('앞으로 사용할 만료 시각을 선택하세요.');
      if (old)
        await c.query(
          "UPDATE school.student_portal_links SET revoked_at=now(),revoked_by=current_setting('school.actor') WHERE id=$1",
          [old.id],
        );
      if (!body.code) return { id: null };
      const linked = (
        await c.query(
          `INSERT INTO school.student_portal_links(org,student,account,digest,expires_at)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`,
          [p.org, p.student, account, digest(body.code), body.expiresAt],
        )
      ).rows[0];
      if (!linked) throw refuseChange();
      return linked;
    });
  }
  @Get('students/:student/lessons') lessons(
    @Req() req: StaffRequest,
    @Param() p: StaffPath,
    @Query('day') day: string,
  ) {
    return this.operate(req, p.org, (c) => requestLessons(c, p.org, p.student, day));
  }
  @Get('students/:student/consultations') consultations(
    @Req() req: StaffRequest,
    @Param() p: StaffPath,
  ) {
    return this.operate(
      req,
      p.org,
      async (c) =>
        (
          await c.query(
            `SELECT x.id,v.day::text,v.title FROM school.consultations x
      JOIN school.consultation_versions v ON (v.org,v.student,v.consultation,v.version)=(x.org,x.student,x.id,x.version)
      WHERE x.org=$1 AND x.student=$2 ORDER BY v.day DESC,x.id`,
            [p.org, p.student],
          )
        ).rows,
    );
  }
  @Get(':id/history') history(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('id') id: string,
  ) {
    if (!isCommandId(id)) throw requestMissing();
    return this.operate(
      req,
      org,
      async (c) =>
        (
          await c.query(
            'SELECT revision,at,record FROM school.academic_request_changes WHERE org=$1 AND request=$2 ORDER BY revision DESC',
            [org, id],
          )
        ).rows,
    );
  }
  @Put('students/:student/requests/:id') write(
    @Req() req: StaffRequest,
    @Param() p: StaffPath,
    @Body() body: RequestInput,
  ) {
    return this.operate(req, p.org, async (c, actor) => {
      if (
        !(await c.query('SELECT FROM school.students WHERE org=$1 AND id=$2', [p.org, p.student]))
          .rowCount
      )
        throw requestMissing();
      return writeRequest(c, p.org, p.student, p.id, actor, body, 'staff');
    });
  }
}
@Controller('api/portal/academic')
@UseGuards(SchoolGuard)
export class AcademicRequestPortalController {
  constructor(private readonly store: Store) {}
  private applicant<T>(
    req: StaffRequest,
    p: PortalPath,
    fn: (c: PoolClient, actor: string) => Promise<T>,
  ) {
    validateOrg(p.org);
    validateRole(p.role);
    return this.store.transaction(async (c) => {
      if (
        !(
          await c.query('SELECT school.lock_academic_applicant($1,$2,$3,$4) AS ok', [
            req.authId,
            p.org,
            p.student,
            p.role,
          ])
        ).rows[0].ok
      )
        throw requestMissing();
      const actor = p.role + ':' + req.authId;
      await c.query(
        "SELECT set_config('portal.request_org',$1,true),set_config('portal.request_student',$2,true),set_config('portal.request_actor',$3,true)",
        [p.org, p.student, actor],
      );
      return fn(c, actor);
    });
  }
  @Get('profiles/:role') profiles(@Req() req: StaffRequest, @Param('role') role: ApplicantRole) {
    validateRole(role);
    const fn = role === 'student' ? 'student_portal_profiles' : 'guardian_request_profiles';
    return this.store.pool
      .query<PortalProfile>(
        `SELECT * FROM school.${fn}($1) WHERE ($2::text IS NULL OR org=$2) ORDER BY academy,name,org,student`,
        [req.authId, publicDemoOrg()],
      )
      .then((r) => r.rows);
  }
  @Post('claim') @HttpCode(200) async claim(
    @Req() req: StaffRequest,
    @Body() body: { code: string },
  ) {
    if (!isCommandId(body?.code)) throw requestMissing();
    try {
      const result = await this.store.pool.query(
        'SELECT * FROM school.claim_student_portal($1,$2,$3)',
        [req.authId, digest(body.code), publicDemoOrg()],
      );
      if (!result.rowCount) throw requestMissing();
      return result.rows[0];
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw refuseChange();
      throw e;
    }
  }
  @Get(':role/:org/:student/requests') list(@Req() req: StaffRequest, @Param() p: PortalPath) {
    return this.applicant(req, p, applicantList);
  }
  @Get(':role/:org/:student/lessons') lessons(
    @Req() req: StaffRequest,
    @Param() p: PortalPath,
    @Query('day') day: string,
  ) {
    return this.applicant(req, p, (c) => requestLessons(c, p.org, p.student, day));
  }
  @Put(':role/:org/:student/requests/:id') write(
    @Req() req: StaffRequest,
    @Param() p: PortalPath,
    @Body() body: RequestInput,
  ) {
    return this.applicant(req, p, (c, actor) =>
      writeRequest(c, p.org, p.student, p.id, actor, body, p.role),
    );
  }
  private reports(req: StaffRequest, p: StaffPath, id: string | null) {
    validateOrg(p.org);
    if (id !== null && !isCommandId(id)) throw requestMissing();
    return this.store.pool.query('SELECT * FROM school.student_portal_reports($1,$2,$3,$4)', [
      req.authId,
      p.org,
      p.student,
      id,
    ]);
  }
  @Get('student/:org/:student/reports') async listReports(
    @Req() req: StaffRequest,
    @Param() p: PortalPath,
  ) {
    return this.applicant(
      req,
      { ...p, role: 'student' },
      async (c) =>
        (
          await c.query(
            'SELECT id,version,period,start,"publishedAt" FROM school.student_portal_reports($1,$2,$3,NULL)',
            [req.authId, p.org, p.student],
          )
        ).rows,
    );
  }
  @Get('student/:org/:student/reports/:id') async report(
    @Req() req: StaffRequest,
    @Param() p: StaffPath,
  ) {
    const report = (await this.reports(req, p, p.id)).rows[0];
    if (!report) throw requestMissing();
    return report;
  }
  @Get('student/:org/:student/reports/:id/pdf') async pdf(
    @Req() req: StaffRequest,
    @Param() p: StaffPath,
    @Res() reply: FastifyReply,
  ) {
    const report = await this.report(req, p);
    const bytes = await learningPdf(report.snapshot, report.version);
    return reply
      .type('application/pdf')
      .header(
        'Content-Disposition',
        'inline; filename="learning-report-v' + report.version + '.pdf"',
      )
      .header('Referrer-Policy', 'no-referrer')
      .send(Buffer.from(bytes));
  }
}
