import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { NoticeProvider, NoticeState } from '../shared/billing-notice.ts';
import type { PoolClient } from 'pg';

export interface NoticeTarget {
  invoice: string;
  org: string;
  guardian: string;
  title: string;
  amount: number;
  provider: NoticeProvider;
  template: string;
  created_at: Date;
  request_id: string | null;
  recipient_seq: number | null;
}
export interface Observation {
  state: 'accepted' | 'delivered' | 'failed';
  requestId: string | null;
  seq: number | null;
}
export const finalState = (state: NoticeState) => ['delivered', 'failed', 'withdrawn'].includes(state);
export type StoredNotice = NoticeTarget & { state: NoticeState };

export async function loadNoticeTarget(c: PoolClient, id: string): Promise<StoredNotice | undefined> {
  return (
    await c.query<StoredNotice>(
      `SELECT n.*, i.title, i.amount, i.guardian
       FROM billing.notices n
       JOIN billing.invoices i ON i.id = n.invoice
       WHERE n.invoice = $1`,
      [id],
    )
  ).rows[0];
}

export async function applyNoticeObservation(c: PoolClient, n: StoredNotice, observation: Observation) {
  if (finalState(n.state) || n.state === observation.state) return;
  if (n.state === 'requested' && observation.requestId && observation.state !== 'accepted') {
    await applyNoticeObservation(c, n, { ...observation, state: 'accepted' });
  }
  await c.query('UPDATE billing.notices SET state=$2, request_id=$3, recipient_seq=$4 WHERE invoice=$1', [
    n.invoice,
    observation.state,
    observation.requestId,
    observation.seq,
  ]);
}
const uncertain = () =>
  new ServiceUnavailableException('공급자 결과를 확인하지 못했습니다. 잠시 후 결과를 다시 확인하세요.');
const setup = () => new ServiceUnavailableException('알림톡 시험 채널 설정을 확인하세요.');

export function noticeConfiguration(): { provider: NoticeProvider; template: string } {
  const mode = process.env.STAFF_ALIM_MODE ?? 'local';
  if (mode === 'local') return { provider: 'local', template: 'billing-notice' };
  if (mode !== 'nhn-test' || !process.env.STAFF_ALIM_TEMPLATE) throw setup();
  return { provider: mode, template: process.env.STAFF_ALIM_TEMPLATE };
}

function nhnTarget(t: Pick<NoticeTarget, 'org' | 'guardian' | 'template'>) {
  const e = process.env;
  if (
    noticeConfiguration().provider !== 'nhn-test' ||
    t.template !== e.STAFF_ALIM_TEMPLATE ||
    !e.STAFF_ALIM_APP_KEY ||
    !e.STAFF_ALIM_SECRET_KEY ||
    !e.STAFF_ALIM_SENDER_KEY ||
    !e.STAFF_ALIM_TEST_PHONE ||
    !/^010\d{8}$/.test(e.STAFF_ALIM_TEST_PHONE)
  )
    throw setup();
  if (t.org !== e.STAFF_ALIM_TEST_ORG || t.guardian !== e.STAFF_ALIM_TEST_GUARDIAN)
    throw new ServiceUnavailableException('이 보호자는 시험 채널의 지정 수신자가 아닙니다.');
  return {
    url:
      'https://kakaotalk-bizmessage.api.nhncloudservice.com/alimtalk/v2.3/appkeys/' +
      encodeURIComponent(e.STAFF_ALIM_APP_KEY) +
      '/messages',
    secret: e.STAFF_ALIM_SECRET_KEY,
    sender: e.STAFF_ALIM_SENDER_KEY,
    phone: e.STAFF_ALIM_TEST_PHONE,
  };
}

const minuteKST = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
interface RecipientResult {
  recipientNo?: string;
  recipientSeq: number;
  recipientGroupingKey?: string;
  resultCode?: number | string;
}
interface ResultRow extends RecipientResult {
  requestId: string;
  senderKey: string;
  templateCode: string;
  senderGroupingKey: string;
  messageStatus: string;
}
interface NhnEnvelope {
  header?: { isSuccessful: boolean };
  message?: { requestId: string; senderGroupingKey?: string; sendResults: RecipientResult[] };
  messageSearchResultResponse?: { messages: ResultRow[]; totalCount: number };
}

export class NhnNoticeGateway {
  constructor(private readonly transport: typeof fetch = fetch) {}
  async query(url: string, init: RequestInit): Promise<NhnEnvelope> {
    try {
      const res = await this.transport(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw uncertain();
      const body = (await res.json()) as NhnEnvelope | null;
      if (body?.header?.isSuccessful !== true) throw uncertain();
      return body;
    } catch {
      throw uncertain();
    }
  }
  async submit(t: NoticeTarget): Promise<Observation> {
    const cfg = nhnTarget(t);
    const { message } = await this.query(cfg.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Secret-Key': cfg.secret,
        'X-NC-API-IDEMPOTENCY-KEY': t.invoice,
      },
      body: JSON.stringify({
        senderKey: cfg.sender,
        templateCode: t.template,
        senderGroupingKey: t.invoice,
        recipientList: [
          {
            recipientNo: cfg.phone,
            recipientGroupingKey: t.invoice,
            resendParameter: { isResend: false },
            templateParameter: { 청구항목: t.title, 청구금액: t.amount.toLocaleString('ko-KR') + '원' },
          },
        ],
      }),
    });
    const row = message?.sendResults?.[0];
    if (
      message?.sendResults?.length !== 1 ||
      !row ||
      (row.recipientNo && row.recipientNo !== cfg.phone) ||
      (message.senderGroupingKey && message.senderGroupingKey !== t.invoice) ||
      (row.recipientGroupingKey && row.recipientGroupingKey !== t.invoice) ||
      typeof row.resultCode !== 'number'
    )
      throw uncertain();
    if (row.resultCode !== 0) return { state: 'failed', requestId: null, seq: null };
    if (!message.requestId || !Number.isSafeInteger(row.recipientSeq) || row.recipientSeq < 0)
      throw uncertain();
    return { state: 'accepted', requestId: message.requestId, seq: row.recipientSeq };
  }
  async read(t: NoticeTarget): Promise<Observation | null> {
    const cfg = nhnTarget(t);
    const params = new URLSearchParams({ senderGroupingKey: t.invoice, recipientGroupingKey: t.invoice });
    if (t.request_id) params.set('requestId', t.request_id);
    else {
      // Search the original attempt even if the staff member returns several days later.
      params.set('startRequestDate', minuteKST(t.created_at.getTime() - 600_000));
      params.set('endRequestDate', minuteKST(t.created_at.getTime() + 600_000));
    }
    const { messageSearchResultResponse: page } = await this.query(cfg.url + '?' + params, {
      method: 'GET',
      headers: { 'X-Secret-Key': cfg.secret },
    });
    if (!Array.isArray(page?.messages)) throw uncertain();
    if (page.messages.length === 0) return null;
    const [row] = page.messages;
    if (
      page.messages.length !== 1 ||
      page.totalCount > 1 ||
      !row.requestId ||
      !Number.isSafeInteger(row.recipientSeq) ||
      row.recipientSeq < 0 ||
      row.templateCode !== t.template ||
      row.senderKey !== cfg.sender ||
      row.recipientNo !== cfg.phone ||
      row.recipientGroupingKey !== t.invoice ||
      row.senderGroupingKey !== t.invoice ||
      (t.request_id && (row.requestId !== t.request_id || row.recipientSeq !== t.recipient_seq))
    )
      throw uncertain();
    let state: Observation['state'] = 'accepted';
    // MRC01/MRC02 are list query filters. The recipient's delivery success code is 1000.
    if (row.messageStatus === 'COMPLETED' && row.resultCode === '1000') state = 'delivered';
    if (['FAILED', 'CANCEL'].includes(row.messageStatus) ||
        (row.messageStatus === 'COMPLETED' && (row.resultCode === '3006' || row.resultCode === '3008')))
      state = 'failed';
    return { state, requestId: row.requestId, seq: row.recipientSeq };
  }
}

@Injectable()
export class NoticeGateway {
  nhn = new NhnNoticeGateway();
  validate(provider: NoticeProvider, t: Pick<NoticeTarget, 'org' | 'guardian' | 'template'>) {
    if (provider === 'nhn-test') nhnTarget(t);
  }
  async submit(c: PoolClient, t: NoticeTarget): Promise<Observation> {
    if (t.provider === 'nhn-test') return this.nhn.submit(t);
    await c.query("SELECT set_config('billing.notice_target',$1,true)", [t.invoice]);
    await c.query('INSERT INTO billing.simulated_notices(invoice) VALUES($1) ON CONFLICT DO NOTHING', [
      t.invoice,
    ]);
    return { state: 'accepted', requestId: t.invoice, seq: 1 };
  }
  async read(c: PoolClient, t: NoticeTarget): Promise<Observation | null> {
    if (t.provider === 'nhn-test') return this.nhn.read(t);
    await c.query("SELECT set_config('billing.notice_target',$1,true)", [t.invoice]);
    const row = (await c.query('SELECT outcome FROM billing.simulated_notices WHERE invoice=$1', [t.invoice]))
      .rows[0];
    return row ? { state: row.outcome, requestId: t.invoice, seq: 1 } : null;
  }
}
