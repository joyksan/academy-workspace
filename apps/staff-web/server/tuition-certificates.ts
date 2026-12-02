import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import type { PoolClient } from 'pg';
import { calendarMonthRange, isCommandId, seoulDay } from '../shared/school.ts';
import { isBillingMonth } from '../shared/billing-period.ts';
import { won } from '../shared/billing.ts';
import { Store } from './store.ts';
import { SchoolGuard, type StaffRequest } from './school.ts';
import { publicDemoOrg } from './public-demo.ts';
import { financeTablePdf } from './finance-pdf.ts';

type Path = { org: string; child: string };
const missing = () => new NotFoundException('이 자녀의 납입증명서를 열 수 없습니다.');
function checkMonth(month: unknown): asserts month is string {
  if (typeof month !== 'string' || !isBillingMonth(month))
    throw new BadRequestException('납입 기간을 선택하세요.');
}
@Controller('api/portal/:org/children/:child/certificates')
@UseGuards(SchoolGuard)
export class TuitionCertificatesController {
  constructor(private readonly store: Store) {}
  private run<T>(
    req: StaffRequest,
    p: Path,
    job: (db: PoolClient, child: { name: string; academy: string }, keys: string[]) => Promise<T>,
  ) {
    if (publicDemoOrg() && publicDemoOrg() !== p.org) throw missing();
    return this.store.transaction(async (db) => {
      const keys = (
        await db.query<{ id: string }>('SELECT billing.certificate_guardians($1,$2,$3) AS id', [
          req.authId,
          p.org,
          p.child,
        ])
      ).rows.map((r) => r.id);
      if (!keys.length) throw missing();
      const child = (
        await db.query(
          'SELECT name,academy FROM school.portal_children($1) WHERE org=$2 AND student=$3 AND billing',
          [req.authId, p.org, p.child],
        )
      ).rows[0];
      if (!child) throw missing();
      await db.query(
        "SELECT set_config('portal.org',$1,true),set_config('portal.child',$2,true),set_config('portal.account',$3,true)",
        [p.org, p.child, req.authId],
      );
      return job(db, child, keys);
    });
  }
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@Req() req: StaffRequest, @Param() p: Path, @Query('month') month: string) {
    checkMonth(month);
    return this.run(
      req,
      p,
      async (db) =>
        (
          await db.query(
            `SELECT id,version,at,snapshot->>'total' AS total
      FROM billing.tuition_certificates WHERE month=$1 ORDER BY version DESC`,
            [month + '-01'],
          )
        ).rows,
    );
  }
  @Put('commands/:key')
  issue(@Req() req: StaffRequest, @Param() p: Path & { key: string }, @Body() b: { month: string }) {
    checkMonth(b?.month);
    if (!isCommandId(p.key)) throw new BadRequestException('발급 요청을 확인하세요.');
    return this.run(req, p, async (db, child, keys) => {
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,388))', [
        JSON.stringify([req.authId, p.org, p.child]),
      ]);
      const replay = (
        await db.query(
          `SELECT i.id,i.version,i.month=$2::date AS same FROM billing.certificate_commands c
        LEFT JOIN billing.tuition_certificates i ON (i.org,i.id)=(c.org,c.issue) WHERE c.command=$1`,
          [p.key, b.month + '-01'],
        )
      ).rows[0];
      if (replay) {
        if (!replay.id) throw missing();
        if (!replay.same) throw new ConflictException('발급 요청의 기간이 달라졌습니다.');
        return { id: replay.id, version: replay.version };
      }
      const { from, to } = calendarMonthRange(b.month);
      const items = (
        await db.query<{ guardian: string; source: string; day: string; title: string; net: string }>(
          'SELECT * FROM billing.certificate_items($1,$2,$3,$4,$5)',
          [req.authId, p.org, p.child, from, to],
        )
      ).rows;
      if (!items.length) throw new BadRequestException('이 기간에 발급할 납입 내역이 없습니다.');
      const guardians = [...new Set(items.map((i) => i.guardian))].sort();
      if (guardians.some((g) => !keys.includes(g))) throw missing();
      const digest = createHash('sha256')
        .update(JSON.stringify([child, items]))
        .digest('hex');
      const prior = (
        await db.query(
          'SELECT id,version,digest FROM billing.tuition_certificates WHERE month=$1 ORDER BY version DESC LIMIT 1',
          [from],
        )
      ).rows[0];
      if (prior?.digest === digest) {
        await db.query('INSERT INTO billing.certificate_commands(command,issue) VALUES($1,$2)', [
          p.key,
          prior.id,
        ]);
        return { id: prior.id, version: prior.version };
      }
      const rows = items.map(({ day, title, net }) => ({ day, title, net: Number(net) }));
      const total = rows.reduce((sum, row) => sum + row.net, 0),
        id = randomUUID(),
        version = (await db.query('SELECT billing.next_certificate_version($1) AS v', [from])).rows[0].v,
        issued = seoulDay();
      const snapshot = {
        ...child,
        from,
        to,
        issued,
        rows,
        total,
        sources: items.map((item) => item.source),
      };
      const bytes = await financeTablePdf(
        '교육비 납입증명서',
        child.academy +
          ' · ' +
          child.name +
          ' · ' +
          b.month +
          ' · 발급 ' +
          issued +
          ' · ' +
          version +
          '판',
        ['납입·환불일', '항목', '금액'],
        [...rows.map((r) => [r.day, r.title, won(r.net)]), ['', '기간 순납입액', won(total)]],
        [2, 5, 2],
      );
      await db.query(
        `INSERT INTO billing.tuition_certificates(org,student,account,guardians,id,month,version,digest,snapshot,pdf,command)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [p.org, p.child, req.authId, guardians, id, from, version, digest, snapshot, bytes, p.key],
      );
      await db.query('INSERT INTO billing.certificate_commands(command,issue) VALUES($1,$2)', [
        p.key,
        id,
      ]);
      return { id, version };
    });
  }
  @Get(':id/pdf')
  async download(
    @Req() req: StaffRequest,
    @Param() p: Path & { id: string },
    @Res() reply: FastifyReply,
  ) {
    if (!isCommandId(p.id)) throw missing();
    const doc = await this.run(req, p, async (db) => {
      const row = (
        await db.query('SELECT pdf,version FROM billing.tuition_certificates WHERE id=$1', [p.id])
      ).rows[0];
      if (!row) throw missing();
      return row;
    });
    return reply
      .type('application/pdf')
      .header('Cache-Control', 'private, no-store')
      .header(
        'Content-Disposition',
        'attachment; filename="payment-certificate-v' + doc.version + '.pdf"',
      )
      .send(doc.pdf);
  }
}
