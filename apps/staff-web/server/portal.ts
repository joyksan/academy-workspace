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
  Res,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import type { PoolClient } from 'pg';
import type { PortalChild, PortalInvoice, PortalReport } from '../shared/portal.ts';
import { isCalendarDay, isCommandId, seoulDay } from '../shared/school.ts';
import { lockInvoice, orderFor } from './billing-ledger.ts';
import { learningPdf } from './learning-pdf.ts';
import { resolveMerchant } from './merchant-connections.ts';
import { confirmPayerPayment } from './payer-links.ts';
import { PaymentGateway } from './payment-gateway.ts';
import { publicDemoOrg } from './public-demo.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import { Store } from './store.ts';

type ChildPath = { org: string; child: string };
const unavailable = () => new NotFoundException('현재 이 자녀의 기록을 열 수 없습니다.');
const portalOrg = (p: ChildPath) => {
  const org = publicDemoOrg();
  if (org && org !== p.org) throw unavailable();
};
const childSql = 'SELECT * FROM school.portal_children($1) WHERE org=$2 AND student=$3';
const invoicesSql = `SELECT p.*,a.received FROM billing.portal_invoices($1,$2,$3,$4) p
  LEFT JOIN billing.portal_allocations($1,$2,$3,$4) a ON a.invoice=p.id`;
const reportSql = 'SELECT * FROM school.portal_reports($1,$2,$3,$4)';
type InvoiceTarget = PortalInvoice & { merchant: string | null };
function requireId(id: unknown) {
  if (!isCommandId(id)) throw unavailable();
}

@Controller('api/portal')
@UseGuards(SchoolGuard)
export class GuardianPortalController {
  constructor(
    private readonly db: Store,
    private readonly gateway: PaymentGateway,
  ) {}

  @Get('children') children(@Req() req: StaffRequest) {
    return this.db.pool
      .query<PortalChild>(
        'SELECT * FROM school.portal_children($1) WHERE ($2::text IS NULL OR org=$2) ORDER BY academy,name,org,student',
        [req.authId, publicDemoOrg()],
      )
      .then((r) => r.rows);
  }

  @Get(':org/children/:child') async home(@Req() req: StaffRequest, @Param() p: ChildPath) {
    portalOrg(p);
    const args = [req.authId, p.org, p.child];
    return this.db.transaction(async (c) => {
      const child = (await c.query<PortalChild>(childSql, args)).rows[0];
      if (!child) throw unavailable();
      const reports = child.learning
        ? (
            await c.query<PortalReport>(
              'SELECT id,version,period,start,"publishedAt" FROM school.portal_reports($1,$2,$3,NULL)',
              args,
            )
          ).rows
        : [];
      const invoices = child.billing
        ? (
            await c.query<PortalInvoice>(
              `SELECT p.id,p.title,p.amount,p."dueDay",p.settled,a.received FROM billing.portal_invoices($1,$2,$3,NULL) p
              LEFT JOIN billing.portal_allocations($1,$2,$3,NULL) a ON a.invoice=p.id`,
              args,
            )
          ).rows
        : [];
      return { child, reports, invoices: invoices.map(({received, ...i}) => received ? {...i,received} : i) };
    });
  }

  private async report(req: StaffRequest, p: ChildPath & { report: string }) {
    portalOrg(p);
    requireId(p.report);
    const report = (await this.db.pool.query(reportSql, [req.authId, p.org, p.child, p.report])).rows[0];
    if (!report) throw unavailable();
    return report;
  }
  @Get(':org/children/:child/reports/:report') readReport(
    @Req() req: StaffRequest,
    @Param() p: ChildPath & { report: string },
  ) {
    return this.report(req, p);
  }
  @Get(':org/children/:child/reports/:report/pdf') async pdf(
    @Req() req: StaffRequest,
    @Param() p: ChildPath & { report: string },
    @Res() reply: FastifyReply,
  ) {
    const report = await this.report(req, p);
    const bytes = await learningPdf(report.snapshot, report.version);
    return reply
      .type('application/pdf')
      .header('Content-Disposition', 'inline; filename="learning-report-v' + report.version + '.pdf"')
      .header('Referrer-Policy', 'no-referrer')
      .send(Buffer.from(bytes));
  }

  @Get(':org/children/:child/invoices/:invoice') async invoice(
    @Req() req: StaffRequest,
    @Param() p: ChildPath & { invoice: string },
  ) {
    portalOrg(p);
    requireId(p.invoice);
    const target = (
      await this.db.pool.query<InvoiceTarget>(invoicesSql, [req.authId, p.org, p.child, p.invoice])
    ).rows[0];
    if (!target) throw unavailable();
    const { merchant,received, ...result } = target;
    if (received) Object.assign(result,{received});
    if (merchant && !result.settled) {
      const connection = await resolveMerchant(this.db.pool, merchant, p.org);
      if (connection) result.checkout = { orderId: result.id, clientKey: connection.clientKey };
    }
    return result;
  }

  @Post(':org/children/:child/invoices/:invoice/confirm')
  @HttpCode(200)
  async confirm(
    @Req() req: StaffRequest,
    @Param() p: ChildPath & { invoice: string },
    @Body() body: { orderId: string; amount: number; paymentKey: string },
  ) {
    portalOrg(p);
    requireId(p.invoice);
    if (
      body?.orderId !== p.invoice ||
      !Number.isSafeInteger(body.amount) ||
      body.amount < 1 ||
      typeof body.paymentKey !== 'string' ||
      !body.paymentKey ||
      body.paymentKey.length > 200
    )
      throw new BadRequestException('청구와 결제 인증 정보를 확인하세요.');
    const args = [req.authId, p.org, p.child, p.invoice];
    return this.db.transaction(async (c) => {
      const initial = (await c.query<InvoiceTarget>(invoicesSql, args)).rows[0];
      if (!initial?.merchant || initial.amount !== body.amount) throw unavailable();
      await lockInvoice(c, p.invoice);
      await c.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,29))', [p.org]);
      const valid = (await c.query('SELECT billing.lock_portal_recipient($1,$2,$3,$4) AS valid', args))
        .rows[0].valid;
      if (!valid) throw unavailable();
      await c.query(
        `SELECT set_config('billing.channel','guardian',true),set_config('portal.account',$1,true),
        set_config('portal.org',$2,true),set_config('portal.child',$3,true),set_config('portal.invoice',$4,true),
        set_config('school.request',$5,true)`,
        [...args, req.requestId ?? randomUUID()],
      );
      const target = (await c.query<InvoiceTarget>(invoicesSql, args)).rows[0];
      const order = await orderFor(c, p.invoice);
      if (!target || order.amount !== body.amount || order.merchant !== target.merchant) throw unavailable();
      return confirmPayerPayment(c, this.gateway, order, body.paymentKey, target.settled);
    });
  }
}

@Controller('api/school/:org/portal-accounts')
@UseGuards(SchoolGuard)
export class PortalAdminController {
  constructor(private readonly school: SchoolStore) {}
  private scope<T>(req: StaffRequest, org: string, run: (c: PoolClient) => Promise<T>) {
    return this.school.scope(req.authId, org, (c, m) => {
      if (m.role !== 'operator')
        throw new ForbiddenException('보호자 계정 연결은 운영 담당만 이용할 수 있습니다.');
      return run(c);
    });
  }
  @Get() list(@Req() req: StaffRequest, @Param('org') org: string, @Query('q') q = '') {
    if (typeof q !== 'string' || q.length > 120)
      throw new BadRequestException('보호자 검색어를 확인해 주세요.');
    return this.scope(
      req,
      org,
      async (c) =>
        (
          await c.query(
            `SELECT g.id AS guardian,g.name,a.id::text AS linked,u.email FROM school.guardians g
       LEFT JOIN school.guardian_accounts a ON (a.org,a.guardian)=(g.org,g.id) AND a.ended_at IS NULL
       LEFT JOIN staff_auth."user" u ON u.id=a.account
       WHERE g.org=$1 AND ($2='' OR position(lower($2) in lower(g.name||' '||g.id))>0)
       ORDER BY g.name,g.id LIMIT 50`,
            [org, q.trim()],
          )
        ).rows,
    );
  }
  @Put(':guardian') edit(
    @Req() req: StaffRequest,
    @Param() p: { org: string; guardian: string },
    @Body() body: { email: string | null; expected: string | null },
  ) {
    if (
      !body ||
      !(body.expected === null || (typeof body.expected === 'string' && /^\d{1,19}$/.test(body.expected))) ||
      !(
        body.email === null ||
        (typeof body.email === 'string' && /^\S+@\S+$/.test(body.email.trim()) && body.email.length <= 254)
      )
    )
      throw new BadRequestException('연결할 계정 이메일과 보호자를 확인해 주세요.');
    return this.scope(req, p.org, async (c) => {
      const guardian = (
        await c.query('SELECT FROM school.guardians WHERE org=$1 AND id=$2', [p.org, p.guardian])
      ).rowCount;
      if (!guardian) throw unavailable();
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,91))', [p.org]);
      const current = (
        await c.query(
          `SELECT id::text,account FROM school.guardian_accounts
        WHERE org=$1 AND guardian=$2 AND ended_at IS NULL`,
          [p.org, p.guardian],
        )
      ).rows[0];
      const account =
        body.email === null
          ? null
          : (
              await c.query('SELECT id FROM staff_auth."user" WHERE email=$1', [
                body.email.trim().toLowerCase(),
              ])
            ).rows[0]?.id;
      if (body.email !== null && !account)
        throw new BadRequestException('발급한 보호자 계정 이메일을 확인해 주세요.');
      if ((current?.account ?? null) === account) return { linked: current?.id ?? null };
      if ((current?.id ?? null) !== body.expected)
        throw new ConflictException('계정 연결이 변경됐습니다. 다시 조회하세요.');
      if (current)
        await c.query(
          "UPDATE school.guardian_accounts SET ended_at=now(),ended_by=current_setting('school.actor') WHERE id=$1",
          [current.id],
        );
      if (!account) return { linked: null };
      const linked = (
        await c.query(
          `INSERT INTO school.guardian_accounts(org,guardian,account) VALUES($1,$2,$3)
        ON CONFLICT DO NOTHING RETURNING id::text`,
          [p.org, p.guardian, account],
        )
      ).rows[0]?.id;
      if (!linked) throw new ConflictException('이 학원에서 이미 다른 보호자와 연결된 계정입니다.');
      return { linked };
    });
  }
}

@Controller('api/school/:org/teacher-day')
@UseGuards(SchoolGuard)
export class TeacherPortalController {
  constructor(private readonly school: SchoolStore) {}
  @Get() today(@Req() req: StaffRequest, @Param('org') org: string, @Query('day') day = seoulDay()) {
    if (!isCalendarDay(day)) throw new BadRequestException('수업 날짜를 확인해 주세요.');
    return this.school.scope(req.authId, org, async (c, m) => {
      if (m.role !== 'teacher') throw new ForbiddenException('담당 강사 계정으로 열어 주세요.');
      const lessons = await this.school.lessons(c, null, { day });
      const items = await c.query<{ lesson: string }>(
        `SELECT DISTINCT lesson FROM school.learning_items
        WHERE kind='assessment' AND lesson=ANY($1::text[])`,
        [lessons.map((l) => l.id)],
      );
      const assessments = new Set(items.rows.map((row) => row.lesson));
      return { day, lessons: lessons.map((l) => ({ ...l, hasAssessment: assessments.has(l.id) })) };
    });
  }
}
