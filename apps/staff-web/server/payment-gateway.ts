import type { RefundBasis, TuitionBasis } from '../shared/tuition.ts';
import { bindMerchantMid, resolveMerchant, selectedStoredMerchant } from './merchant-connections.ts';
import { ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { hasMerchantRegistry, orderMerchant } from './toss-merchants.ts';
import { Store } from './store.ts';
import type { PoolClient } from 'pg';
import type { BillingProvider, PaymentAction } from '../shared/billing.ts';

export interface Order {
  tuition?: TuitionBasis | null;
  group_mode?: 'combined' | 'reissue' | null;
  id: string;
  org: string;
  student: string;
  amount: number;
  provider: BillingProvider;
  merchant?: string | null;
}
export interface Operation {
  refund_basis?: RefundBasis | null;
  target_invoice?: string | null;
  id: string;
  kind: PaymentAction;
  amount: number;
  reason: string;
  payment_key: string;
  state: 'pending' | 'done' | 'declined';
  created_at: Date;
}
export interface Cancellation {
  transactionKey: string;
  cancelAmount: number;
  cancelStatus: string;
  canceledAt: string;
  cancelReason: string;
}
export interface Payment {
  cashReceipts?: { receiptKey:string; issueNumber?:string; issueStatus:string; transactionType:string }[] | null;
  mId?: string;
  secret?: string | null;
  orderId: string;
  paymentKey: string;
  currency: string;
  status: string;
  totalAmount: number;
  balanceAmount: number;
  approvedAt: string;
  cancels: Cancellation[] | null;
}
export const uncertain = () =>
  new ServiceUnavailableException('PG 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인하세요.');
export const refundReason = (id: string) => '시험 환불 ' + id;
export const settledStatuses = ['DONE', 'PARTIAL_CANCELED', 'CANCELED'];
export const settledPayment = (p: Payment | null): p is Payment =>
  !!p && settledStatuses.includes(p.status);

export function paymentConfiguration() {
  const mode = process.env.STAFF_PG_MODE ?? 'manual';
  if (mode === 'manual') return { provider: 'manual' as const, clientKey: null };
  if (hasMerchantRegistry()) {
    const legacyKey = process.env.STAFF_TOSS_CLIENT_KEY;
    return { provider: 'toss-test' as const, clientKey: legacyKey && /^test_ck_\S+$/.test(legacyKey) ? legacyKey : null };
  }
  if (mode === 'local') return { provider: 'local' as const, clientKey: null };
  if (
    mode !== 'toss-test' ||
    !/^test_ck_\S+$/.test(process.env.STAFF_TOSS_CLIENT_KEY ?? '') ||
    !/^test_sk_\S+$/.test(process.env.STAFF_TOSS_SECRET_KEY ?? '')
  )
    throw new ServiceUnavailableException('PG 시험 상점 설정을 확인해 주세요.');
  return { provider: 'toss-test' as const, clientKey: process.env.STAFF_TOSS_CLIENT_KEY! };
}
export async function schoolPaymentConfiguration(c: PoolClient) {
  return (await selectedStoredMerchant(c))
    ? { provider: 'toss-test' as const, clientKey: null }
    : paymentConfiguration();
}
export class PaymentDeclined extends Error {}

// Only the fixed test-credential adapter can reach a remote merchant. Never log provider response bodies.
export class TossTestGateway {
  constructor(
    private readonly transport: typeof fetch = fetch,
    private readonly db?: Store,
  ) {}
  private async request(
    order: Order,
    path: string,
    operation?: Operation,
    body?: object,
    connection?: PoolClient,
  ): Promise<Payment | null> {
    if (!order.merchant && paymentConfiguration().provider !== 'toss-test') throw uncertain();
    let key = process.env.STAFF_TOSS_SECRET_KEY;
    let usesMidMapping = false;
    const db = connection ?? this.db?.pool;
    if (order.merchant) {
      const merchant = db
        ? await resolveMerchant(db, order.merchant, order.org)
        : orderMerchant(order.org, order.merchant);
      key = merchant?.secretKey;
      usesMidMapping = order.merchant.startsWith('~') ||
        (!!db && order.merchant.startsWith('test_ck_') && order.merchant === merchant?.clientKey);
    }
    if (!key || !/^test_sk_\S+$/.test(key)) throw uncertain();
    let response: Response;
    try {
      response = await this.transport('https://api.tosspayments.com/v1/payments/' + path, {
        method: operation ? 'POST' : 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: 'Basic ' + Buffer.from(key + ':').toString('base64'),
          ...(operation ? { 'Content-Type': 'application/json', 'Idempotency-Key': operation.id } : {}),
        },
        body: body && JSON.stringify(body),
      });
    } catch {
      throw uncertain();
    }
    const result = await response.json().catch(() => null);
    if (response.ok && result && typeof result === 'object') {
      const payment = result as Partial<Payment>;
      if (order.merchant && usesMidMapping) {
        if (
          !db || typeof payment.mId !== 'string' || payment.orderId !== order.id ||
          payment.totalAmount !== order.amount || payment.currency !== 'KRW' ||
          typeof payment.paymentKey !== 'string' || !payment.paymentKey ||
          (operation && payment.paymentKey !== operation.payment_key) ||
          !(await bindMerchantMid(db, order.merchant, order.org, payment.mId, order.id))
        ) throw uncertain();
      } else if (order.merchant && payment.mId !== order.merchant) throw uncertain();
      return payment as Payment;
    }
    const code = result && typeof result === 'object' && 'code' in result ? String(result.code) : '';
    if (!operation && response.status === 404 && ['NOT_FOUND', 'NOT_FOUND_PAYMENT'].includes(code))
      return null;
    if (
      operation &&
      response.status >= 400 &&
      response.status < 500 &&
      [
        'REJECT_CARD_PAYMENT',
        'EXPIRED_PAYMENT',
        'NOT_FOUND_PAYMENT_SESSION',
        'NOT_FOUND_PAYMENT',
        'NOT_CANCELABLE_PAYMENT',
        'NOT_ALLOWED_PARTIAL_REFUND',
        'EXCEED_MAX_REFUND_DUE',
        'PAY_PROCESS_CANCELED',
        'INVALID_STOPPED_CARD',
        'NOT_CANCELABLE_AMOUNT',
      ].includes(code)
    )
      throw new PaymentDeclined();
    throw uncertain();
  }
  read(order: Order, connection?: PoolClient) {
    return this.request(order, 'orders/' + encodeURIComponent(order.id), undefined, undefined, connection);
  }
  async readByPaymentKey(order: Order, paymentKey: string) {
    const payment = await this.request(order, encodeURIComponent(paymentKey));
    if (payment && payment.paymentKey !== paymentKey) throw uncertain();
    return payment;
  }
  async execute(order: Order, op: Operation, connection?: PoolClient) {
    const payment =
      op.kind === 'receipt'
        ? await this.request(
            order,
            'confirm',
            op,
            {
              paymentKey: op.payment_key,
              orderId: order.id,
              amount: order.amount,
            },
            connection,
          )
        : await this.request(
            order,
            encodeURIComponent(op.payment_key) + '/cancel',
            op,
            {
              cancelAmount: op.amount,
              cancelReason: refundReason(op.id),
            },
            connection,
          );
    if (!payment) throw uncertain();
    return payment;
  }
}

interface SimulatedEntry {
  command: string;
  kind: PaymentAction;
  amount: number;
  at: Date;
}
@Injectable()
export class PaymentGateway {
  readonly toss: TossTestGateway;
  constructor(private readonly db: Store) {
    this.toss = new TossTestGateway(fetch, db);
  }
  private async simulated(order: Order, op?: Operation, connection?: PoolClient): Promise<Payment | null> {
    const query = async (c: PoolClient): Promise<Payment | null> => {
      await c.query(
        "SELECT set_config('billing.target',$1,true),pg_advisory_xact_lock(hashtextextended($1,17))",
        [order.id],
      );
      const rows = (
        await c.query<SimulatedEntry>(
          'SELECT command,kind,amount,at FROM billing.simulated_transactions WHERE invoice=$1 ORDER BY at,command',
          [order.id],
        )
      ).rows;
      let receipt = rows.find((r) => r.kind === 'receipt');
      const refunds = rows.filter((r) => r.kind === 'refund');
      let refunded = refunds.reduce((sum, r) => sum + r.amount, 0);
      if (op && !rows.some((r) => r.command === op.id)) {
        if (
          (op.kind === 'receipt' && receipt) ||
          (op.kind === 'refund' && (!receipt || op.amount > receipt.amount - refunded))
        )
          throw new ConflictException('모의 PG의 거래 잔액을 확인하세요.');
        const entry = (
          await c.query<SimulatedEntry>(
            'INSERT INTO billing.simulated_transactions(invoice,command,kind,amount) VALUES($1,$2,$3,$4) RETURNING command,kind,amount,at',
            [order.id, op.id, op.kind, op.amount],
          )
        ).rows[0];
        if (op.kind === 'receipt') receipt = entry;
        else {
          refunds.push(entry);
          refunded += entry.amount;
        }
      }
      if (!receipt) return null;
      return {
        orderId: order.id,
        paymentKey: 'local-' + order.id,
        currency: 'KRW',
        totalAmount: receipt.amount,
        balanceAmount: receipt.amount - refunded,
        approvedAt: receipt.at.toISOString(),
        status: refunded === 0 ? 'DONE' : refunded === receipt.amount ? 'CANCELED' : 'PARTIAL_CANCELED',
        cancels: refunds.map((r) => ({
          transactionKey: r.command,
          cancelAmount: r.amount,
          cancelStatus: 'DONE',
          canceledAt: r.at.toISOString(),
          cancelReason: refundReason(r.command),
        })),
      };
    };
    return connection ? query(connection) : this.db.transaction(query);
  }
  read(order: Order, connection?: PoolClient, settledPaymentKey?: string) {
    if (order.provider === 'manual') throw new ConflictException('직접 수납은 거래 증빙으로 확인하세요.');
    if (order.provider === 'local') return this.simulated(order, undefined, connection);
    return settledPaymentKey ? this.toss.readByPaymentKey(order, settledPaymentKey) : this.toss.read(order, connection);
  }
  async execute(order: Order, op: Operation, connection?: PoolClient) {
    if (order.provider === 'manual') throw new ConflictException('직접 수납은 거래 증빙으로 확인하세요.');
    if (order.provider === 'toss-test') return this.toss.execute(order, op, connection);
    const result = await this.simulated(order, op);
    if (!result) throw uncertain();
    return result;
  }
}
