import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import type { InvoiceLinkState, PayerInvoice } from '../shared/billing.ts';
import { isCommandId } from '../shared/school.ts';
import { applyPayment, operator, orderFor } from './billing-ledger.ts';
import { checkOrigin } from './login.ts';
import { resolveMerchant } from './merchant-connections.ts';
import { PaymentDeclined, PaymentGateway, paymentConfiguration, settledPayment, uncertain, type Order } from './payment-gateway.ts';
import { publicDemoOrg } from './public-demo.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import { Store } from './store.ts';

const isToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const digest = (token: string) => createHash('sha256').update(token).digest();
const unavailable = () => new NotFoundException('유효한 청구 링크를 열어 주세요.');
type LinkCommand = { version: number; command: string; action: 'issue' | 'revoke' };
type StaffParams = { org: string; student: string; invoice: string };

export async function payerLinkContext(c: PoolClient, o: Order) {
  const {
    rows: [row],
  } = await c.query<{
    version: number;
    command: string | null;
    issued: boolean;
    expires: Date | null;
    active: boolean;
    shareVersion: number;
    ready: boolean;
    since: string | null;
    unpaid: boolean;
  }>(
    `SELECT coalesce(l.version,0) AS version,l.command_id AS command,l.token_hash IS NOT NULL AS issued,l.expires,
    EXISTS(SELECT FROM billing.read_payer_invoice(l.token_hash)) AS active,
    coalesce(p.share_version,0) AS "shareVersion",
    coalesce(p.allow_invoice_share AND (i.merchant_mid IS NOT NULL OR ('bank'=ANY(p.methods) AND p.deposit IS NOT NULL)),false) AS ready,
    (SELECT g.starts_on::text FROM school.guardian_links g WHERE (g.org,g.student,g.guardian)=(i.org,i.student,i.guardian)
      AND g.billing AND g.starts_on<=(now() AT TIME ZONE 'Asia/Seoul')::date
      AND (g.ends_on IS NULL OR (now() AT TIME ZONE 'Asia/Seoul')::date<g.ends_on)
      ORDER BY g.starts_on DESC LIMIT 1) AS since,
    (SELECT coalesce(sum(amount),0)<i.amount FROM billing.entries WHERE invoice=i.id AND kind='receipt') AS unpaid
    FROM billing.invoices i
    LEFT JOIN LATERAL (SELECT * FROM billing.payer_links WHERE org=i.org AND invoice=i.id ORDER BY version DESC LIMIT 1) l ON true
    LEFT JOIN LATERAL (SELECT * FROM billing.collection_settings WHERE org=i.org ORDER BY version DESC LIMIT 1) p ON true
    WHERE i.org=$1 AND i.id=$2`,
    [o.org, o.id],
  );
  return row;
}
function state(row: Awaited<ReturnType<typeof payerLinkContext>>): InvoiceLinkState {
  return {
    version: row.version,
    active: row.active,
    expires: row.active ? row.expires!.toISOString() : null,
    unavailable: !row.unpaid
      ? '이미 수납된 청구입니다.'
      : !row.since
        ? '청구 수신 보호자의 관계를 확인해 주세요.'
        : !row.ready
          ? '수납 방식에서 대납 허용과 납부 방식을 확인해 주세요.'
          : null,
  };
}

@Controller('api/school/:org/students/:student/billing/:invoice/payer-link')
@UseGuards(SchoolGuard)
export class InvoiceLinksController {
  constructor(private readonly school: SchoolStore) {}
  private scoped<T>(req: StaffRequest, params: StaffParams, run: (c: PoolClient, o: Order) => Promise<T>) {
    return this.school.scope(req.authId, params.org, async (c, m) => {
      operator(m);
      const order = await orderFor(c, params.invoice, params.student);
      if (order.provider !== 'manual' && !order.merchant) throw unavailable();
      await c.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,29))', [order.org]);
      return run(c, order);
    });
  }
  @Get() read(@Req() req: StaffRequest, @Param() p: StaffParams) {
    return this.scoped(req, p, async (c, o) => state(await payerLinkContext(c, o)));
  }
  @Put() update(@Req() req: StaffRequest, @Param() p: StaffParams, @Body() body: LinkCommand) {
    if (
      !Number.isSafeInteger(body?.version) ||
      body.version < 0 ||
      !isCommandId(body.command) ||
      !['issue', 'revoke'].includes(body.action)
    )
      throw new BadRequestException('링크 요청을 확인하세요.');
    return this.scoped(req, p, (c, o) => changePayerLink(c, o, body));
  }
}

export async function changePayerLink(c: PoolClient, o: Order, body: LinkCommand) {
  const row = await payerLinkContext(c, o);
  const issue = body.action === 'issue';
  if (row.command === body.command && row.version === body.version + 1 && row.issued === issue)
    return { ...state(row), token: null };
  if (row.version !== body.version)
    throw new ConflictException('링크가 변경됐습니다. 현재 상태를 확인하세요.');
  if (
    issue &&
    (state(row).unavailable !== null ||
      !(
        await c.query(
          'SELECT billing.lock_recipient(student,guardian) AS valid FROM billing.invoices WHERE id=$1',
          [o.id],
        )
      ).rows[0].valid)
  )
    throw new ConflictException('수신 권한, 미수납 상태와 학원의 대납 수납 방식을 확인하세요.');
  if (!issue && !row.issued) return { ...state(row), token: null };
  const token = issue ? randomBytes(32).toString('hex') : null;
  const result = await c.query(
    `INSERT INTO billing.payer_links(org,invoice,version,token_hash,share_version,recipient_since,expires,command_id)
    VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $4::bytea IS NOT NULL THEN now()+interval '30 days' END,$7)
    ON CONFLICT DO NOTHING`,
    [
      o.org,
      o.id,
      row.version + 1,
      token && digest(token),
      row.shareVersion,
      issue ? row.since : null,
      body.command,
    ],
  );
  if (!result.rowCount) throw new ConflictException('새 링크를 발급해 주세요.');
  return { ...state(await payerLinkContext(c, o)), token };
}

interface Target extends PayerInvoice {
  org: string;
  invoice: string;
  merchant: string | null;
}
const targetQuery = 'SELECT * FROM billing.payer_invoice_target($1) WHERE ($2::text IS NULL OR org=$2)';

@Controller('api/payer/invoice')
export class PayerInvoiceController {
  constructor(
    private readonly store: Store,
    private readonly gateway: PaymentGateway,
  ) {}
  private access(req: FastifyRequest, res: FastifyReply, token: unknown) {
    res
      .header('Cache-Control', 'private, no-store')
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Content-Type-Options', 'nosniff');
    checkOrigin(req);
    if (!isToken(token)) throw unavailable();
    return digest(token);
  }
  @Post()
  @HttpCode(200)
  async read(
    @Req() req: FastifyRequest,
    @Body() body: { token?: unknown },
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const hash = this.access(req, res, body?.token);
    const target = (await this.store.pool.query<Target>(targetQuery, [hash, publicDemoOrg()])).rows[0];
    if (!target || (!target.merchant && paymentConfiguration().provider !== 'manual')) throw unavailable();
    const { org, merchant, invoice, ...result } = target;
    if (merchant) {
      const connection = await resolveMerchant(this.store.pool, merchant, org);
      if (!connection) throw unavailable();
      result.academy = connection.label;
      if (!result.settled) result.checkout = { orderId: invoice, clientKey: connection.clientKey };
    }
    const publicKey = process.env.STAFF_KAKAO_JAVASCRIPT_KEY;
    if (!result.settled && publicKey && /^[a-f0-9]{32}$/i.test(publicKey)) result.kakaoShareKey = publicKey;
    return result;
  }

  @Post('confirm')
  @HttpCode(200)
  async confirm(
    @Req() req: FastifyRequest,
    @Body() body: { token?: unknown; orderId?: string; amount?: number; paymentKey?: string },
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const hash = this.access(req, res, body?.token);
    if (
      !isCommandId(body.orderId) ||
      !Number.isSafeInteger(body.amount) ||
      typeof body.paymentKey !== 'string' ||
      !body.paymentKey.length ||
      body.paymentKey.length > 200
    )
      throw new BadRequestException('결제 인증 결과를 확인하세요.');
    const { orderId, paymentKey } = body;
    const targetParams = [hash, publicDemoOrg()];
    return this.store.transaction(async (c) => {
      const initial = (await c.query<Target>(targetQuery, targetParams)).rows[0];
      if (!initial?.merchant || initial.invoice !== orderId) throw unavailable();
      await c.query(
        "SELECT set_config('billing.channel','payer',true),set_config('billing.payer_hash',$1,true),set_config('school.request',$2,true)",
        [hash.toString('hex'), randomUUID()],
      );
      const order = await orderFor(c, orderId);
      await c.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,29))', [order.org]);
      const target = (await c.query<Target>(targetQuery, targetParams)).rows[0];
      if (!target || order.amount !== body.amount) throw unavailable();
      const recipient = await c.query('SELECT billing.lock_payer_recipient($1) AS eligible', [hash]);
      if (!recipient.rows[0].eligible) throw unavailable();
      return confirmPayerPayment(c, this.gateway, order, paymentKey, target.settled);
    });
  }
}

export async function confirmPayerPayment(
  c: PoolClient, gateway: PaymentGateway, order: Order, paymentKey: string, alreadySettled: boolean,
) {
  let payment = await gateway.read(order, c);
  if (
    payment &&
    (payment.orderId !== order.id ||
      payment.totalAmount !== order.amount ||
      payment.currency !== 'KRW' ||
      payment.paymentKey !== paymentKey ||
      !['READY', 'IN_PROGRESS', 'DONE', 'PARTIAL_CANCELED', 'CANCELED'].includes(payment.status))
  ) {
    throw uncertain();
  }
  if (!settledPayment(payment)) {
    if (alreadySettled) throw uncertain();
    const pending = (
      await c.query("SELECT payment_key FROM billing.operations WHERE invoice=$1 AND state='pending'", [
        order.id,
      ])
    ).rows[0];
    if (pending && pending.payment_key !== paymentKey)
      throw new ConflictException('이미 처리 중인 결제가 있습니다.');
    try {
      payment = await gateway.execute(
        order,
        {
          id: createHash('sha256')
            .update(order.id + '/' + paymentKey)
            .digest('hex'),
          kind: 'receipt',
          amount: order.amount,
          reason: '',
          payment_key: paymentKey,
          state: 'pending',
          created_at: new Date(),
        },
        c,
      );
    } catch (e) {
      if (e instanceof PaymentDeclined)
        throw new ConflictException('결제가 승인되지 않았습니다. 납부 상태를 확인하세요.');
      throw e;
    }
  }
  if (!settledPayment(payment) || payment.paymentKey !== paymentKey) throw uncertain();
  await applyPayment(c, order, payment);
  return { settled: true };
}
