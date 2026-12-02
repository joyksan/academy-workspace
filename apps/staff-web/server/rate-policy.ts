import { Body, Controller, Get, Param, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { isCommandId } from '../shared/school.ts';
import type { FeeArrear, FeeSettings } from '../shared/rate-policy.ts';
import { operator } from './billing-ledger.ts';
import { PaymentGateway, schoolPaymentConfiguration } from './payment-gateway.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import { feeInvalid, feeText, grantFeeCredit } from './rate-policy-credit.ts';
import { feeDay, feePreview, listFeePolicies, monthBounds } from './rate-policy-preview.ts';
import { feeScheduleInterval } from './rate-policy-worker.ts';
import { adjustFee, feeReview, handOverFeeMaterial } from './rate-policy-review.ts';
import { postFee, saveFeePolicy, voidFee, type FeeSelection } from './rate-policy-write.ts';
type Path = { org: string; id: string; command: string };
export async function feeArrears(db: PoolClient, org: string, asOf: string) {
  if (!feeDay(asOf)) throw feeInvalid();
  const { provider } = await schoolPaymentConfiguration(db);
  return (
    await db.query<FeeArrear>(
      `SELECT i.id invoice,i.student,s.name,i.title,i.due_day::text due,$2::date-i.due_day days,i.amount,paid.received,i.amount-paid.received remaining
 FROM billing.invoices i JOIN school.students s ON(s.org,s.id)=(i.org,i.student) CROSS JOIN LATERAL(
   SELECT coalesce(sum(e.amount),0)::int received FROM billing.entries e WHERE (e.org,e.invoice)=(i.org,i.id) AND e.kind='receipt'
    AND coalesce(e.business_day,(e.occurred_at AT TIME ZONE 'Asia/Seoul')::date)<=$2) paid
 WHERE i.org=$1 AND i.provider=$3 AND i.due_day<$2 AND (i.issued_at AT TIME ZONE 'Asia/Seoul')::date<=$2 AND i.amount>paid.received
 AND NOT EXISTS(SELECT FROM billing.invoice_changes x WHERE x.org=i.org AND (x.invoice=i.id OR (x.group_id=i.id AND x.group_mode<>'statement')) AND (x.at AT TIME ZONE 'Asia/Seoul')::date<=$2)
 AND NOT EXISTS(SELECT FROM billing.invoice_group_items k JOIN billing.invoice_groups g ON(g.org,g.id)=(k.org,k.group_id) WHERE (k.org,k.invoice)=(i.org,i.id)
  AND k.mode<>'statement' AND (g.created_at AT TIME ZONE 'Asia/Seoul')::date<=$2 AND NOT EXISTS(SELECT FROM billing.invoice_changes x WHERE (x.org,x.group_id)=(k.org,k.group_id) AND (x.at AT TIME ZONE 'Asia/Seoul')::date<=$2))
 AND NOT EXISTS(SELECT FROM billing.fee_voids v JOIN billing.fee_occurrences o ON(o.org,o.id)=(v.org,v.occurrence) WHERE (o.org,o.invoice)=(i.org,i.id) AND (v.at AT TIME ZONE 'Asia/Seoul')::date<=$2)
 AND NOT EXISTS(SELECT FROM billing.fee_adjustments a WHERE (a.org,a.previous_invoice)=(i.org,i.id) AND a.replaced AND (a.at AT TIME ZONE 'Asia/Seoul')::date<=$2)
 ORDER BY i.due_day,s.name,i.id`,
      [org, asOf, provider],
    )
  ).rows;
}
@Controller('api/school/:org/rate-policy')
@UseGuards(SchoolGuard)
export class RatePolicyController {
  constructor(
    private readonly school: SchoolStore,
    private readonly gateway: PaymentGateway,
  ) {}
  private run<T>(r: StaffRequest, org: string, fn: (db: PoolClient) => Promise<T>) {
    return this.school.scope(
      r.authId,
      org,
      (db, m) => {
        operator(m);
        return fn(db);
      },
      r.requestId,
    );
  }
  @Get() desk(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Query('cycle') cycle: string,
    @Query('asOf') asOf: string,
  ) {
    return this.run(r, org, async (db) => {
      monthBounds(cycle);
      return {
        scheduleActive: feeScheduleInterval() > 0,
        policies: await listFeePolicies(db, org),
        rows: await feePreview(db, org, cycle),
        arrears: await feeArrears(db, org, asOf),
        students: (
          await db.query('SELECT id,name FROM school.students WHERE org=$1 ORDER BY name,id', [org])
        ).rows,
        classes: (
          await db.query('SELECT id,name FROM school.classes WHERE org=$1 ORDER BY name,id', [org])
        ).rows,
      };
    });
  }
  @Get('origin/:id') origin(@Req() r: StaffRequest, @Param() p: Path) {
    return this.run(r, p.org, async (db) => {
      if (!isCommandId(p.id)) throw feeInvalid();
      return (
        (
          await db.query(
            `SELECT o.id,o.snapshot,o.invoice,o.guardian,o.mode,v.reason,o.at FROM billing.fee_occurrences o
    LEFT JOIN billing.fee_voids v ON(v.org,v.occurrence)=(o.org,o.id) WHERE o.org=$1 AND (o.invoice=$2 OR o.id=$2 OR EXISTS(SELECT FROM billing.fee_adjustments a WHERE (a.org,a.occurrence)=(o.org,o.id) AND a.resulting_invoice=$2))`,
            [p.org, p.id],
          )
        ).rows[0] ?? { id: null }
      );
    });
  }
  @Get('review/:id') review(@Req() r: StaffRequest, @Param() p: Path) {
    return this.run(r, p.org, async (db) => (await feeReview(db, p.org, p.id)).review);
  }
  @Put('handovers/:id/:command') handover(
    @Req() r: StaffRequest,
    @Param() p: Path,
    @Body() b: { day: string; quantity: number; note: string },
  ) {
    return this.run(r, p.org, (db) => handOverFeeMaterial(db, p.org, p.id, p.command, b));
  }
  @Put('review/:id/:command') adjust(
    @Req() r: StaffRequest,
    @Param() p: Path,
    @Body() b: { digest: string; reason: string },
  ) {
    return this.run(r, p.org, (db) => adjustFee(db, this.gateway, p.org, p.id, p.command, b));
  }
  @Put('policies/:id/:command') policy(
    @Req() r: StaffRequest,
    @Param() p: Path,
    @Body() b: { expected: number; classId: string; item: string; settings: FeeSettings },
  ) {
    return this.run(r, p.org, (db) => saveFeePolicy(db, p.org, p.id, p.command, b));
  }
  @Put('credits/:id') credit(
    @Req() r: StaffRequest,
    @Param() p: Path,
    @Body() b: { student: string; amount: number; source: string; reason: string },
  ) {
    if (!feeText(b?.source, 150)) throw feeInvalid();
    return this.run(r, p.org, (db) =>
      grantFeeCredit(db, p.org, { ...b, id: p.id, source: 'desk:' + b.source.trim() }),
    );
  }
  @Put('issues') issue(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Body() b: { cycle: string; rows: FeeSelection[] },
  ) {
    return this.run(r, org, async (db) => {
      monthBounds(b?.cycle);
      if (!Array.isArray(b.rows) || !b.rows.length || b.rows.length > 200) throw feeInvalid();
      const receipts = [];
      for (const row of b.rows) receipts.push(await postFee(db, org, b.cycle, row, 'manual'));
      return { receipts };
    });
  }
  @Put('voids/:id/:command') void(
    @Req() r: StaffRequest,
    @Param() p: Path,
    @Body() b: { reason: string },
  ) {
    return this.run(r, p.org, (db) => voidFee(db, this.gateway, p.org, p.id, p.command, b?.reason));
  }
}
