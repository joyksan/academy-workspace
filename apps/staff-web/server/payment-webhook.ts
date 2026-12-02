import { Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException, type RawBodyRequest } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { resolveMerchant } from './merchant-connections.ts';
import { PaymentGateway, settledPayment, settledStatuses, type Order } from './payment-gateway.ts';
import type { RequestWithId } from './platform.ts';
import { publicDemoOrg } from './public-demo.ts';
import { Store } from './store.ts';

type WebhookCheck = 'key-unavailable' | 'headers-missing' | 'raw-body-missing' | 'timestamp-invalid' |
  'timestamp-out-of-window' | 'signature-mismatch' | 'acknowledged' |
  'payment-secret-rejected' | 'payment-secret-acknowledged';

export function logTossWebhookCheck(req: FastifyRequest, result: WebhookCheck) {
  if (process.env.STAFF_TOSS_WEBHOOK_DIAGNOSTICS !== '1') return;
  const retries = req.headers['tosspayments-webhook-transmission-retried-count'];
  console.info(JSON.stringify({
    event: 'toss-test-webhook', requestId: (req as RequestWithId).requestId, result,
    hasSignature: typeof req.headers['tosspayments-webhook-signature'] === 'string',
    hasTimestamp: typeof req.headers['tosspayments-webhook-transmission-time'] === 'string',
    retries: typeof retries === 'string' && /^\d{1,3}$/.test(retries) ? Number(retries) : undefined,
    rawHeaderNames: req.raw.rawHeaders.filter((_value, index) => index % 2 === 0),
    normalizedHeaderNames: Object.keys(req.headers),
  }));
}

export function verifyTossWebhook(
  req: RawBodyRequest<FastifyRequest>,
  key: string | null | undefined,
  allowPaymentSecretRetry = false,
): 'signed' | 'payment-secret-required' {
  if (!key || !/^[0-9a-f]{64}$/i.test(key)) {
    logTossWebhookCheck(req, 'key-unavailable');
    throw new ServiceUnavailableException('웹훅 보안 키 설정을 확인하세요.');
  }
  const timestamp = req.headers['tosspayments-webhook-transmission-time'];
  const signatures = req.headers['tosspayments-webhook-signature'];
  const retryCount = req.headers['tosspayments-webhook-transmission-retried-count'];
  const paymentSecretRequired = signatures === undefined && allowPaymentSecretRetry &&
    typeof retryCount === 'string' && /^[1-7]$/.test(retryCount);
  const reject = (result: WebhookCheck) => {
    logTossWebhookCheck(req, result);
    return new UnauthorizedException('웹훅 서명을 확인할 수 없습니다.');
  };
  if (typeof timestamp !== 'string' || (!paymentSecretRequired && typeof signatures !== 'string'))
    throw reject('headers-missing');
  if (!Buffer.isBuffer(req.rawBody)) throw reject('raw-body-missing');
  const sent = Date.parse(timestamp);
  if (!Number.isFinite(sent)) throw reject('timestamp-invalid');
  if (Math.abs(Date.now() - sent) > 300_000) throw reject('timestamp-out-of-window');
  if (paymentSecretRequired) return 'payment-secret-required';
  if (typeof signatures !== 'string') throw reject('headers-missing');
  const expected = createHmac('sha256', key, { encoding: 'utf8' }).update(req.rawBody).update(':').update(timestamp).digest();
  const matches = signatures.split(',').some((entry) => {
    const match = /^v1:([A-Za-z0-9+/]{43}=)$/.exec(entry.trim());
    return match !== null && timingSafeEqual(expected, Buffer.from(match[1], 'base64'));
  });
  if (!matches) throw reject('signature-mismatch');
  return 'signed';
}

export type WebhookConnection = { id: string; org: string };
export type TossRetryCredential = { paymentKey: string; secret: string; mId: string };
export type PaymentEventData = Partial<TossRetryCredential> & {
  orderId?: string;
  status?: string;
  lastTransactionKey?: string;
};
export const rejectPaymentSecret = () => new UnauthorizedException('웹훅을 확인할 수 없습니다.');
const validField = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= limit;

@Injectable()
export class TossWebhookAdapter {
  constructor(private readonly store: Store, private readonly gateway: PaymentGateway) {}

  async authenticate(
    req: RawBodyRequest<FastifyRequest>,
    id?: string,
  ): Promise<{ connection?: WebhookConnection; requiresPaymentSecret: boolean }> {
    if (!id) {
      verifyTossWebhook(req, process.env.STAFF_TOSS_WEBHOOK_SECURITY_KEY);
      return { requiresPaymentSecret: false };
    }
    const demoOrg = publicDemoOrg();
    const merchant = await resolveMerchant(this.store.pool, id, demoOrg ?? undefined);
    if (!merchant) throw new NotFoundException();
    const allowPaymentSecretRetry = !!demoOrg && id === process.env.STAFF_TOSS_TEST_SECRET_RETRY_CONNECTION &&
      /^test_sk_\S+$/.test(merchant.secretKey);
    const mode = verifyTossWebhook(req, merchant.webhookKey, allowPaymentSecretRetry);
    return {
      connection: { id: merchant.mid, org: merchant.org },
      requiresPaymentSecret: mode === 'payment-secret-required',
    };
  }

  retryCredential(data: PaymentEventData | undefined): TossRetryCredential {
    if (!data || !data.status || !settledStatuses.includes(data.status) ||
        (data.status !== 'DONE' && !validField(data.lastTransactionKey, 200)) ||
        !validField(data.paymentKey, 200) || !validField(data.secret, 50) || !validField(data.mId, 200))
      throw rejectPaymentSecret();
    return { paymentKey: data.paymentKey, secret: data.secret, mId: data.mId };
  }

  async readRetryPayment(order: Order, retry: TossRetryCredential) {
    const payment = await this.gateway.toss.readByPaymentKey(order, retry.paymentKey);
    if (!settledPayment(payment) || payment.mId !== retry.mId || payment.paymentKey !== retry.paymentKey ||
        payment.orderId !== order.id || payment.currency !== 'KRW' || payment.totalAmount !== order.amount ||
        !validField(payment.secret, 50))
      throw rejectPaymentSecret();
    const expected = Buffer.from(payment.secret);
    const received = Buffer.from(retry.secret);
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) throw rejectPaymentSecret();
    return payment;
  }
}
