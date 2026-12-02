import {
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { BillingNoticeView } from '../shared/billing-notice.ts';
import { operator, orderFor } from './billing-ledger.ts';
import {
  applyNoticeObservation,
  finalState,
  loadNoticeTarget,
  NoticeGateway,
  noticeConfiguration,
} from './notice-gateway.ts';
import { enqueueOutbox } from './outbox.ts';
import { SchoolGuard, SchoolStore, type Member, type StaffRequest } from './school.ts';

type Params = { org: string; student: string; invoice: string };
async function recipient(c: PoolClient, p: Params) {
  const [i] = (
    await c.query(
      `SELECT i.guardian,i.provider, billing.lock_recipient(i.student,i.guardian) AS entitled,
    EXISTS(SELECT FROM billing.entries e WHERE e.invoice=i.id AND e.kind='receipt') AS paid,
    EXISTS(SELECT FROM billing.operations o WHERE o.invoice=i.id AND o.state='pending') AS pending
    FROM billing.invoices i WHERE i.id=$1`,
      [p.invoice],
    )
  ).rows;
  const unavailable = !i.entitled
    ? '현재 보호자에게 청구 안내를 보낼 수 없습니다.'
    : i.paid
      ? '이미 수납한 청구입니다.'
      : i.pending
        ? '처리 중인 거래의 결과를 먼저 확인하세요.'
        : i.provider === 'manual'
          ? '운영 청구 안내 채널을 연결해야 합니다.'
          : null;
  return { guardian: i.guardian as string, manual: i.provider === 'manual', unavailable };
}

@Controller('api/school/:org/students/:student/billing/:invoice/notice')
@UseGuards(SchoolGuard)
export class BillingNoticeController {
  constructor(
    private readonly school: SchoolStore,
    private readonly gateway: NoticeGateway,
  ) {}
  private scoped<T>(r: StaffRequest, p: Params, job: (c: PoolClient, m: Member) => Promise<T>) {
    return this.school.scope(
      r.authId,
      p.org,
      async (c, m) => {
        operator(m);
        await orderFor(c, p.invoice, p.student);
        return job(c, m);
      },
      r.requestId,
    );
  }
  @Get() view(@Req() r: StaffRequest, @Param() p: Params): Promise<BillingNoticeView> {
    return this.scoped(r, p, async (c) => {
      const n = await loadNoticeTarget(c, p.invoice);
      if (!n) {
        const { guardian, manual, unavailable } = await recipient(c, p);
        if (manual) return { provider: null, state: null, unavailable, history: [] };
        const cfg = noticeConfiguration();
        if (!unavailable) {
          try {
            this.gateway.validate(cfg.provider, { org: p.org, guardian, template: cfg.template });
          } catch (error) {
            return {
              provider: cfg.provider,
              state: null,
              unavailable: (error as Error).message,
              history: [],
            };
          }
        }
        return { provider: cfg.provider, state: null, unavailable, history: [] };
      }
      const { rows: history } = await c.query(
        `SELECT a.state,a.at,e.name AS actor FROM billing.notice_audit a
        JOIN school.employees e ON e.actor=a.actor WHERE a.invoice=$1 ORDER BY a.at,a.state`,
        [p.invoice],
      );
      return { provider: n.provider, state: n.state, unavailable: null, history };
    });
  }
  @Put() async submit(@Req() r: StaffRequest, @Param() p: Params) {
    // Commit the unique intent before talking to the provider. A repeated PUT only reads this intent.
    const created = await this.scoped(r, p, async (c) => {
      if (await loadNoticeTarget(c, p.invoice)) return false;
      const { guardian, unavailable } = await recipient(c, p);
      if (unavailable) throw new ConflictException(unavailable);
      const cfg = noticeConfiguration();
      this.gateway.validate(cfg.provider, { org: p.org, guardian, template: cfg.template });
      await c.query('INSERT INTO billing.notices(invoice,org,provider,template) VALUES($1,$2,$3,$4)', [
        p.invoice,
        p.org,
        cfg.provider,
        cfg.template,
      ]);
      return true;
    });
    if (created) {
      const requestId = r.requestId ?? randomUUID();
      try {
        await this.scoped(r, p, async (c, m) => {
          const n = (await loadNoticeTarget(c, p.invoice))!;
          if (n.state !== 'requested') return;
          // The invoice and entitlement stay locked until the bounded submission returns.
          if ((await recipient(c, p)).unavailable) {
            await c.query("UPDATE billing.notices SET state='withdrawn' WHERE invoice=$1", [p.invoice]);
            return;
          }
          const obs = await this.gateway.submit(c, n);
          await applyNoticeObservation(c, n, obs);
          if (obs.state === 'accepted') {
            await enqueueOutbox(c, {
              org: p.org,
              topic: 'billing.notice.poll',
              dedupeKey: `billing-notice-poll:${p.invoice}`,
              payload: { student: p.student, invoice: p.invoice },
              actor: m.actor,
              requestId,
            });
          }
        });
      } catch (err) {
        await this.scoped(r, p, async (c, m) => {
          const n = await loadNoticeTarget(c, p.invoice);
          if (n && n.state === 'requested') {
            await enqueueOutbox(c, {
              org: p.org,
              topic: 'billing.notice.dispatch',
              dedupeKey: `billing-notice-dispatch:${p.invoice}`,
              payload: { student: p.student, invoice: p.invoice },
              actor: m.actor,
              requestId,
            });
          }
        }).catch(() => {});
        throw err;
      }
    }
    return { recorded: true };
  }
  @Post('result') @HttpCode(200) async result(@Req() r: StaffRequest, @Param() p: Params) {
    return this.scoped(r, p, async (c) => {
      const n = await loadNoticeTarget(c, p.invoice);
      if (!n) throw new ConflictException('발송 요청이 없습니다.');
      if (!finalState(n.state)) {
        const result = await this.gateway.read(c, n);
        if (result) await applyNoticeObservation(c, n, result);
      }
      return { checked: true };
    });
  }
}
