import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { RawBodyRequest } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import {
  logTossWebhookCheck,
  rejectPaymentSecret,
  TossWebhookAdapter,
  type PaymentEventData,
  type TossRetryCredential,
  type WebhookConnection,
} from './payment-webhook.ts';
import { publicDemoOrg } from './public-demo.ts';
import { recordCollection } from './billing-collections.ts';
import type { PoolClient } from 'pg';
import {
  applyPayment,
  issue,
  listBilling,
  operationFor,
  operator,
  orderFor,
  prepare,
  refundTargetSummary,
  uuid,
} from './billing-ledger.ts';
import { PaymentDeclined, PaymentGateway, settledPayment, settledStatuses, uncertain } from './payment-gateway.ts';
import type { Order, Payment } from './payment-gateway.ts';
import type { BillingComparison, IssueInvoice, PaymentCommand } from '../shared/billing.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import { Store } from './store.ts';
import { assertRefundRelease } from './bank-reconciliation-refunds.ts';

type StaffScope = { authId: string; org: string; student: string; invoice: string };
const scopeFor = (r: StaffRequest, p: { org: string; student: string; invoice: string }): StaffScope => ({
  authId: r.authId,
  org: p.org,
  student: p.student,
  invoice: p.invoice,
});
const declined = () => new ConflictException('PG가 거래를 승인하지 않았습니다. 결제 상태를 확인하세요.');

async function paymentTarget(c: PoolClient, order: Order) {
  if (order.provider !== 'toss-test') return { order, paymentKey: undefined };
  const { rows } = await c.query<{ payment_key: string | null }>(
    "SELECT payment_key FROM billing.entries WHERE org=$1 AND invoice=$2 AND kind='receipt'",
    [order.org, order.id],
  );
  return { order, paymentKey: rows[0]?.payment_key ?? undefined };
}

@Injectable()
export class BillingService {
  constructor(
    private readonly school: SchoolStore,
    private readonly db: Store,
    private readonly gateway: PaymentGateway,
    private readonly tossWebhook: TossWebhookAdapter,
  ) {}
  private scoped<T>(s: StaffScope, job: (c: PoolClient, order: Order) => Promise<T>) {
    return this.school.scope(s.authId, s.org, async (c, m) => {
      operator(m);
      return job(c, await orderFor(c, s.invoice, s.student));
    });
  }
  async execute(s: StaffScope, command: string, body?: PaymentCommand) {
    const prepared = await this.scoped(s, async (c, order) => {
      if (body) await assertRefundRelease(c, order, command, body);
      if (order.provider === 'manual' && body !== undefined)
        return { booked: await recordCollection(c, order, command, body) };
      const op =
        body === undefined
          ? await operationFor(c, order.id, command)
          : await prepare(c, order, command, body);
      if (!op) throw new NotFoundException('이 거래를 열 수 없습니다.');
      return { order, op };
    });
    if (prepared.booked) return prepared.booked;
    const { order, op } = prepared;
    if (op.state === 'done') return { state: 'done' };
    if (op.state === 'declined') throw declined();
    const apply = (p: Payment | null) =>
      this.scoped(s, async (c, locked) => {
        const applied = await applyPayment(c, locked, p);
        const opNow = (await operationFor(c, order.id, op.id))!;
        const targetState = opNow.target_invoice
          ? await refundTargetSummary(c, order.id, opNow.target_invoice)
          : null;
        return { opNow, applied, targetState };
      });
    const current = await this.gateway.read(order);
    const { opNow: after, applied, targetState } = await apply(current);
    if (after.state === 'done') return { state: 'done' };
    if (after.state === 'declined') throw declined();
    // Do not replay a remote write after the provider's idempotency retention window.
    if (order.provider === 'toss-test' && Date.now() - op.created_at.getTime() >= 14 * 86_400_000)
      throw new ServiceUnavailableException('재요청 기한이 지났습니다. PG 시험 상점에서 거래를 대조하세요.');
    try {
      if (current && ['EXPIRED', 'ABORTED'].includes(current.status)) throw new PaymentDeclined();
      if (op.kind === 'refund' && (!settledPayment(current) || current.paymentKey !== op.payment_key))
        throw uncertain();
      if (op.kind === 'refund' && current && current.balanceAmount < op.amount) throw new PaymentDeclined();
      if (op.kind === 'receipt' && settledPayment(current)) throw uncertain();
      if (
        op.kind === 'refund' &&
        !op.target_invoice &&
        current &&
        op.refund_basis &&
        current.balanceAmount !== order.amount - op.refund_basis.previousRefunded
      )
        throw new PaymentDeclined();
      if (op.kind === 'refund' && op.target_invoice) {
        if (!targetState || op.amount > targetState.amount - targetState.refunded)
          throw new PaymentDeclined();
        if (
          op.refund_basis &&
          (targetState.refunded !== op.refund_basis.previousRefunded || applied.addedUnattributedRefund)
        )
          throw new PaymentDeclined();
      }
      const posted = await this.gateway.execute(order, op);
      if ((await apply(posted)).opNow.state !== 'done') throw uncertain();
    } catch (error) {
      if (!(error instanceof PaymentDeclined)) throw error;
      // Another caller with the same idempotency key may already have posted the result.
      const fresh = await this.gateway.read(order);
      const end = await this.scoped(s, async (c, locked) => {
        await applyPayment(c, locked, fresh);
        const opNow = (await operationFor(c, order.id, op.id))!;
        if (opNow.state === 'pending')
          await c.query("UPDATE billing.operations SET state='declined' WHERE id=$1", [op.id]);
        return opNow.state;
      });
      if (end !== 'done') throw declined();
    }
    return { state: 'done' };
  }
  async reconcile(s: StaffScope): Promise<BillingComparison> {
    const { order, paymentKey } = await this.scoped(s, paymentTarget);
    const p = await this.gateway.read(order, undefined, paymentKey);
    return this.scoped(s, async (c, locked) => {
      await applyPayment(c, locked, p);
      const {
        rows: [ledger],
      } = await c.query(
        `SELECT
        coalesce(sum(CASE kind WHEN 'receipt' THEN amount WHEN 'refund' THEN -amount ELSE 0 END),0)::int AS balance,
        bool_or(kind='receipt') AS received,
        EXISTS(SELECT FROM billing.operations WHERE invoice=$1 AND state='pending') AS pending
        FROM billing.entries WHERE invoice=$1`,
        [order.id],
      );
      const providerBalance = settledPayment(p) ? p.balanceAmount : null;
      const different = providerBalance === null ? ledger.received : providerBalance !== ledger.balance;
      return {
        state: different
          ? 'different'
          : providerBalance === null || ledger.pending
            ? 'unconfirmed'
            : 'matched',
        settled: providerBalance !== null,
        providerBalance,
        ledgerBalance: ledger.balance,
        checkedAt: new Date().toISOString(),
      };
    });
  }
  async webhook(
    provider: string,
    id: unknown,
    status?: string,
    lastTransactionKey?: string,
    connection?: WebhookConnection,
    retry?: TossRetryCredential,
  ) {
    if (!uuid(id) || !['local', 'toss-test'].includes(provider)) {
      if (retry) throw rejectPaymentSecret();
      return;
    }
    const target = id;
    const publicOrg = publicDemoOrg();
    const scoped = <T>(job: (c: PoolClient, o: Order) => Promise<T>) =>
      this.db.transaction(async (c) => {
        await c.query(
          "SELECT set_config('billing.target',$1,true),set_config('billing.channel','webhook',true),set_config('school.request',$2,true)",
          [target, randomUUID()],
        );
        const order = await orderFor(c, target);
        if ((publicOrg && order.org !== publicOrg) || order.provider !== provider ||
            (order.merchant ?? undefined) !== connection?.id || (connection && order.org !== connection.org)) return;
        return job(c, order);
      });
    let payment: Awaited<ReturnType<typeof paymentTarget>> | undefined;
    try {
      payment = await scoped(paymentTarget);
    } catch (e) {
      if (e instanceof NotFoundException) {
        if (retry) throw rejectPaymentSecret();
        return;
      }
      throw e;
    }
    if (!payment) {
      if (retry) throw rejectPaymentSecret();
      return;
    }
    const { order, paymentKey } = payment;
    if (retry && retry.paymentKey !== paymentKey) throw rejectPaymentSecret();
    const p = retry
      ? await this.tossWebhook.readRetryPayment(order, retry)
      : await this.gateway.read(order, undefined, paymentKey);
    if (
      status &&
      settledStatuses.includes(status) &&
      (!settledPayment(p) || settledStatuses.indexOf(p.status) < settledStatuses.indexOf(status))
    )
      throw uncertain();
    if (
      settledPayment(p) &&
      lastTransactionKey &&
      ['PARTIAL_CANCELED', 'CANCELED'].includes(status ?? '') &&
      !p.cancels?.some((r) => r.transactionKey === lastTransactionKey && r.cancelStatus === 'DONE')
    )
      throw uncertain();
    await scoped((c, locked) => applyPayment(c, locked, p));
  }
}
type InvoiceParams = { org: string; student: string; invoice: string; command: string };
@Controller('api/school/:org/students/:student/billing')
@UseGuards(SchoolGuard)
export class BillingController {
  constructor(
    private readonly school: SchoolStore,
    private readonly billing: BillingService,
  ) {}
  @Get() list(@Req() req: StaffRequest, @Param() p: InvoiceParams) {
    return this.school.scope(req.authId, p.org, (c, m) => {
      operator(m);
      return listBilling(c, p.student);
    });
  }
  @Put(':invoice') issue(@Req() req: StaffRequest, @Param() p: InvoiceParams, @Body() body: IssueInvoice) {
    return this.school.scope(req.authId, p.org, (c, m) => {
      operator(m);
      return issue(c, p.org, p.student, p.invoice, body);
    });
  }
  @Put(':invoice/operations/:command') transact(
    @Req() req: StaffRequest,
    @Param() p: InvoiceParams,
    @Body() body: PaymentCommand,
  ) {
    if (!body) throw new BadRequestException('거래 내용을 확인하세요.');
    return this.billing.execute(scopeFor(req, p), p.command, body);
  }
  @Post(':invoice/operations/:command/retry')
  @HttpCode(200)
  retry(@Req() req: StaffRequest, @Param() p: InvoiceParams) {
    return this.billing.execute(scopeFor(req, p), p.command);
  }
  @Post(':invoice/reconcile')
  @HttpCode(200)
  reconcile(@Req() req: StaffRequest, @Param() p: InvoiceParams) {
    return this.billing.reconcile(scopeFor(req, p));
  }
}

@Controller('api/pg')
export class PaymentEventsController {
  constructor(
    private readonly billing: BillingService,
    private readonly tossWebhook: TossWebhookAdapter,
  ) {}
  @Post([':provider/events', ':provider/:merchant/events'])
  @HttpCode(200)
  async event(
    @Param('provider') provider: string,
    @Param('merchant') merchant: string | undefined,
    @Req() req: RawBodyRequest<FastifyRequest>,
    @Body()
    body: { eventType?: string; data?: PaymentEventData },
  ) {
    if (!['local', 'toss-test'].includes(provider) || (!merchant && provider !== process.env.STAFF_PG_MODE) ||
        (merchant && provider !== 'toss-test'))
      throw new NotFoundException();
    const verification = provider === 'toss-test' ? await this.tossWebhook.authenticate(req, merchant) : undefined;
    const verifyPaymentSecret = verification?.requiresPaymentSecret;
    try {
      if (body?.eventType !== 'PAYMENT_STATUS_CHANGED') {
        if (verifyPaymentSecret) throw rejectPaymentSecret();
        return { received: true };
      }
      const data = body.data;
      const retry = verifyPaymentSecret ? this.tossWebhook.retryCredential(data) : undefined;
      await this.billing.webhook(
        provider, data?.orderId, data?.status, data?.lastTransactionKey, verification?.connection, retry,
      );
      if (provider === 'toss-test')
        logTossWebhookCheck(req, retry ? 'payment-secret-acknowledged' : 'acknowledged');
    } catch (error) {
      if (verifyPaymentSecret && error instanceof UnauthorizedException)
        logTossWebhookCheck(req, 'payment-secret-rejected');
      throw error;
    }
    return { received: true };
  }
}
