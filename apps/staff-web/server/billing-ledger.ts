import { invoiceTuition, refundCalculation, checkPreviousRefunds, sameBasis } from './tuition-basis.ts';
import { resolveMerchant } from './merchant-connections.ts';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { maxInvoiceAmount } from '../shared/billing.ts';
import type { BillingView, Invoice, IssueInvoice, PaymentCommand } from '../shared/billing.ts';
import type { TuitionBasis } from '../shared/tuition.ts';
import type { Member } from './school.ts';
import { isCalendarDay, isCommandId as uuid } from '../shared/school.ts';
import { schoolPaymentConfiguration, refundReason, settledPayment, uncertain } from './payment-gateway.ts';
import type { Operation, Order, Payment } from './payment-gateway.ts';
import { hasMerchantRegistry, testMerchants } from './toss-merchants.ts';
import { collectionSettings } from './billing-collections.ts';

export { uuid };
const amountOK = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= maxInvoiceAmount;
const keyOK = (key: unknown): key is string => typeof key === 'string' && key.length > 0 && key.length <= 200;
const missing = () => new NotFoundException('이 청구를 열 수 없습니다.');
const reused = () => new ConflictException('이미 다른 거래에 사용한 요청입니다.');
export function operator(m: Member) {
  if (m.role !== 'operator') throw new ForbiddenException('청구·수납은 운영 담당만 이용할 수 있습니다.');
}
async function studentName(c: PoolClient, student: string): Promise<string> {
  const row = (await c.query('SELECT name FROM school.students WHERE id=$1', [student])).rows[0];
  if (!row) throw missing();
  return row.name;
}
export async function lockInvoice(c: PoolClient, id: string) {
  if (!uuid(id)) throw missing();
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,13))', [id]);
}
export async function orderFor(c: PoolClient, id: string, student?: string): Promise<Order> {
  await lockInvoice(c, id);
  const row = (
    await c.query<Order>(
      'SELECT id,org,student,amount,provider,tuition,group_mode,merchant_mid AS merchant FROM billing.invoices WHERE id=$1 AND NOT EXISTS(SELECT FROM billing.inactive_invoices WHERE id=$1) AND ($2::text IS NULL OR student=$2) AND ($3::text IS NULL OR provider=$3)',
      [id, student ?? null, student === undefined ? null : (await schoolPaymentConfiguration(c)).provider],
    )
  ).rows[0];
  if (!row) throw missing();
  return row;
}

export interface RefundTargetItem {
  id: string;
  title: string;
  amount: number;
  tuition: TuitionBasis | null;
}

export async function resolveRefundTarget(
  c: PoolClient,
  order: Order,
  body: PaymentCommand,
): Promise<RefundTargetItem | null> {
  if (body.targetInvoice === undefined || body.targetInvoice === null || body.targetInvoice === '')
    return null;
  if (body.kind !== 'refund')
    throw new BadRequestException('원 항목 지정은 환불에만 사용할 수 있습니다.');
  if (!order.group_mode)
    throw new BadRequestException('묶음 청구에서만 원 항목을 지정할 수 있습니다.');
  if (typeof body.targetInvoice !== 'string' || !uuid(body.targetInvoice))
    throw new BadRequestException('반환할 원 청구 항목을 확인하세요.');
  const row = (
    await c.query<RefundTargetItem>(
      `SELECT s.id, s.title, s.amount, s.tuition
       FROM billing.invoice_group_items k
       JOIN billing.invoices s ON s.org = k.org AND s.id = k.invoice
       WHERE k.org = $1 AND k.group_id = $2 AND k.invoice = $3
         AND k.mode <> 'statement' AND NOT k.released`,
      [order.org, order.id, body.targetInvoice],
    )
  ).rows[0];
  if (!row) throw new BadRequestException('이 묶음 청구에 포함된 원 항목을 선택하세요.');
  return row;
}

export async function refundTargetSummary(c: PoolClient, orderId: string, targetInvoice: string) {
  const row = (
    await c.query<{ amount: number; refunded: number }>(
      `SELECT s.amount,
         coalesce((
           SELECT sum(e.amount)::int
           FROM billing.entries e
           JOIN billing.operations o ON o.id = e.operation
           WHERE e.invoice = $1 AND e.kind = 'refund' AND o.target_invoice = s.id
         ), 0) AS refunded
       FROM billing.invoice_group_items k
       JOIN billing.invoices s ON s.org = k.org AND s.id = k.invoice
       WHERE k.group_id = $1 AND k.invoice = $2 AND k.mode <> 'statement' AND NOT k.released`,
      [orderId, targetInvoice],
    )
  ).rows[0];
  return row ?? null;
}

export async function issue(c: PoolClient, org: string, student: string, id: string, body: IssueInvoice, original?: Order) {
  await lockInvoice(c, id);
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  if (!title || title.length > 80 || !amountOK(body.amount) || typeof body.guardian !== 'string')
    throw new BadRequestException('청구 항목, 보호자와 금액을 확인하세요.');
  if ((await c.query('SELECT FROM billing.invoice_groups WHERE id=$1', [id])).rowCount) throw reused();
  const tuition = invoiceTuition(body);
  const due = body.dueDay ?? null;
  if (due !== null && (typeof due !== 'string' || !isCalendarDay(due)))
    throw new BadRequestException('납부기한을 확인하세요.');
  await studentName(c, student);
  const prev = (await c.query(
    'SELECT student,title,guardian,amount,provider,tuition,due_day::text FROM billing.invoices WHERE id=$1', [id],
  )).rows[0];
  if (prev) {
    if (
      prev.student !== student ||
      prev.provider !== (await schoolPaymentConfiguration(c)).provider ||
      prev.title !== title ||
      prev.amount !== body.amount ||
      prev.guardian !== body.guardian ||
      prev.due_day !== due || !sameBasis(prev.tuition, tuition)
    )
      throw reused();
    return { id };
  }
  if (
    !(await c.query('SELECT billing.lock_recipient($1,$2) AS allowed', [student, body.guardian])).rows[0]
      .allowed
  )
    throw new BadRequestException('현재 청구를 받을 수 있는 보호자를 선택하세요.');
  let merchant: string | null = null;
  await c.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,29))', [org]);
  const settings = await collectionSettings(c);
  if (original) merchant = original.merchant ?? null;
  else if (hasMerchantRegistry() || settings.merchant) {
    merchant = settings.merchant ?? null;
    if (!merchant) throw new ConflictException('수납 방식에서 이 학원의 시험 상점을 선택하세요.');
    if (!(await resolveMerchant(c, merchant, org)))
      throw new ConflictException('등록된 시험 상점을 확인하세요.');
  }
  const added = await c.query(
    'INSERT INTO billing.invoices(id,org,student,title,guardian,amount,provider,due_day,merchant_mid,tuition) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING',
    [
      id,
      org,
      student,
      title,
      body.guardian,
      body.amount,
      (await schoolPaymentConfiguration(c)).provider,
      due,
      merchant,
      tuition,
    ],
  );
  if (!added.rowCount) throw reused();
  return { id };
}

export async function listBilling(c: PoolClient, student: string): Promise<BillingView> {
  const name = await studentName(c, student);
  const config = await schoolPaymentConfiguration(c);
  const recipients = (
    await c.query(
      `SELECT DISTINCT g.id AS value,g.name AS label FROM school.guardian_links k JOIN school.guardians g ON g.id=k.guardian
    WHERE k.student=$1 AND k.billing AND k.starts_on<=(now() AT TIME ZONE 'Asia/Seoul')::date
    AND (k.ends_on IS NULL OR (now() AT TIME ZONE 'Asia/Seoul')::date<k.ends_on) ORDER BY label,value`,
      [student],
    )
  ).rows;
  const stored = await c.query<{ org: string; mid: string; clientKey: string }>(
    'SELECT DISTINCT ON (mid) org,mid,client_key AS "clientKey" FROM billing.toss_connections ORDER BY mid,version DESC',
  );
  const merchants = [...testMerchants(), ...stored.rows];
  const rows = (
    await c.query<{ merchant: string | null; org: string } & Omit<Invoice, 'received' | 'refunded' | 'net'>>(
      `SELECT i.id,i.org,i.guardian,i.group_mode AS "groupMode",
    coalesce((SELECT json_build_object('reason',x.reason,'at',x.at,'actor',a.name,'replacement',x.replacement)
      FROM billing.invoice_changes x LEFT JOIN school.employees a ON a.actor=x.actor
      WHERE x.invoice=i.id OR x.group_id=i.id),
      (SELECT json_build_object('reason',v.reason,'at',v.at,'actor',a.name,'replacement',NULL)
       FROM billing.fee_voids v JOIN billing.fee_occurrences occ ON (occ.org,occ.id)=(v.org,v.occurrence)
       LEFT JOIN school.employees a ON a.actor=v.actor WHERE (occ.org,occ.invoice)=(i.org,i.id)),
      (SELECT json_build_object('reason',z.reason,'at',z.at,'actor',a.name,'replacement',z.resulting_invoice)
       FROM billing.fee_adjustments z LEFT JOIN school.employees a ON a.actor=z.actor
       WHERE (z.org,z.previous_invoice)=(i.org,i.id) AND z.replaced)) AS closure,
    (SELECT x.invoice FROM billing.invoice_changes x WHERE x.replacement=i.id) AS "revisedFrom",
    (SELECT json_build_object('provider',n.provider,'state',n.state) FROM billing.notices n WHERE n.invoice=i.id) AS notice,
    (SELECT json_agg(json_build_object('id',g.id,'title',g.title,'mode',g.mode,'released',k.released,
      'reason',x.reason,'at',x.at,'actor',a.name) ORDER BY g.created_at DESC)
      FROM billing.invoice_group_items k JOIN billing.invoice_groups g ON g.id=k.group_id
      LEFT JOIN billing.invoice_changes x ON x.group_id=g.id LEFT JOIN school.employees a ON a.actor=x.actor
      WHERE k.invoice=i.id AND (k.mode='statement' OR k.released)) AS memberships,
    gdoc.reason AS "groupReason",gdoc.created_at AS "groupCreated",author.name AS "groupActor",
    (SELECT CASE WHEN st.refunded > 0
      THEN json_build_object('id',k.group_id,'mode',k.mode,'settled',st.settled,'refunded',st.refunded)
      ELSE json_build_object('id',k.group_id,'mode',k.mode,'settled',st.settled) END
      FROM billing.invoice_group_items k
      CROSS JOIN LATERAL (
        SELECT EXISTS(SELECT FROM billing.entries WHERE invoice=k.group_id AND kind='receipt') AS settled,
          coalesce((SELECT sum(e.amount)::int FROM billing.entries e JOIN billing.operations o ON o.id=e.operation
            WHERE e.invoice=k.group_id AND e.kind='refund' AND o.target_invoice=i.id), 0) AS refunded
      ) st
      WHERE k.invoice=i.id AND k.mode<>'statement' AND NOT k.released) AS "groupedInto",
    (SELECT json_agg(json_build_object('id',s.id,'title',s.title,'dueDay',s.due_day,'amount',s.amount,
      'tuition',s.tuition,'refunded',coalesce((
        SELECT sum(e.amount)::int FROM billing.entries e JOIN billing.operations o ON o.id=e.operation
        WHERE e.invoice=i.id AND e.kind='refund' AND o.target_invoice=s.id), 0))
      ORDER BY s.issued_at,s.id)
      FROM billing.invoice_group_items k JOIN billing.invoices s ON s.id=k.invoice WHERE k.group_id=i.id) AS items,
    i.merchant_mid AS merchant,i.tuition,i.title,i.amount,i.provider,g.name AS "guardianName",i.due_day::text AS "dueDay",
    (SELECT json_build_object('id',o.id,'kind',o.kind,'amount',o.amount) FROM billing.operations o WHERE o.invoice=i.id AND o.state='pending') AS pending,
    (SELECT json_agg(json_build_object('kind',e.kind,'at',e.occurred_at,'amount',e.amount,'actor',p.name,'source',a.source,'reason',nullif(o.reason,''),
        'refundBasis',o.refund_basis,'targetInvoice',o.target_invoice,'targetTitle',ti.title,'bankReceipt',ba.receipt,'method',e.method,'businessDay',e.business_day,'evidence',e.evidence)
      ORDER BY e.occurred_at DESC, e.kind DESC, e.reference) FROM billing.entries e
      LEFT JOIN billing.bank_allocations ba ON (ba.org,ba.invoice)=(e.org,e.invoice) AND e.reference='bank/'||ba.id
      LEFT JOIN billing.audit a ON (a.invoice,a.reference)=(e.invoice,e.reference)
      LEFT JOIN billing.operations o ON o.id=e.operation
      LEFT JOIN billing.invoices ti ON ti.org=o.org AND ti.id=o.target_invoice
      LEFT JOIN school.employees p ON p.actor=CASE WHEN e.kind='charge' THEN i.issued_by ELSE coalesce(o.actor,a.actor) END
      WHERE e.invoice=i.id) AS entries
    FROM billing.invoices i JOIN school.guardians g ON g.id=i.guardian
    LEFT JOIN billing.invoice_groups gdoc ON gdoc.id=i.id
    LEFT JOIN school.employees author ON author.actor=gdoc.actor WHERE i.student=$1 AND i.provider=$2 ORDER BY i.issued_at DESC,i.id`,
      [student, config.provider],
    )
  ).rows;
  return {
    ...config,
    methods: config.provider === 'manual' ? (await collectionSettings(c)).methods : [],
    studentName: name,
    recipients,
    invoices: rows.map(({org, merchant, ...row}) => {
      const entries = row.entries ?? [];
      const received = entries.filter((e) => e.kind === 'receipt').reduce((s, e) => s + e.amount, 0);
      const refunded = entries.filter((e) => e.kind === 'refund').reduce((s, e) => s + e.amount, 0);
      const net = received - refunded;
      const items = row.items?.map((item) => {
        const itemRefunded = item.refunded ?? 0;
        const remaining = received > 0 ? Math.max(0, Math.min(item.amount - itemRefunded, net)) : item.amount;
        return { ...item, refunded: itemRefunded, remaining };
      }) ?? row.items;
      const unallocatedRefunded = row.groupMode
        ? entries.filter((e) => e.kind === 'refund' && !e.targetInvoice).reduce((s, e) => s + e.amount, 0)
        : undefined;
      return {
        ...row,
        items,
        entries,
        ...(merchant ? {merchantBound:true, merchantClientKey: merchants.find((m) => m.mid === merchant && m.org === org)?.clientKey ?? null} : {}),
        received,
        refunded,
        ...(unallocatedRefunded !== undefined ? { unallocatedRefunded } : {}),
        net,
      };
    }),
  };
}

export async function operationFor(c: PoolClient, invoice: string, id: string) {
  if (!uuid(id)) throw new BadRequestException('거래 요청 번호를 확인하세요.');
  return (
    await c.query<Operation>('SELECT * FROM billing.operations WHERE invoice=$1 AND id=$2', [invoice, id])
  ).rows[0];
}
export async function prepare(c: PoolClient, order: Order, id: string, body: PaymentCommand) {
  if (!body || !['receipt', 'refund'].includes(body.kind) || !amountOK(body.amount))
    throw new BadRequestException('거래 종류와 금액을 확인하세요.');
  const targetItem = await resolveRefundTarget(c, order, body);
  const basis = refundCalculation(targetItem ?? order, body);
  const receipt = body.kind === 'receipt';
  if (body.paymentKey !== undefined && (!receipt || order.provider !== 'toss-test'))
    throw new BadRequestException('이 청구의 결제 환경을 확인하세요.');
  const reason = !receipt && typeof body.reason === 'string' ? body.reason.trim() : '';
  if ((!receipt && (!reason || reason.length > 120)) || (receipt && body.amount !== order.amount))
    throw new BadRequestException('청구 금액 또는 환불 사유를 확인하세요.');
  const booked = (
    await c.query<{ payment_key: string | null; kind: string; amount: number; target_invoice: string | null }>(
      `SELECT e.payment_key, e.kind, e.amount, o.target_invoice
       FROM billing.entries e
       LEFT JOIN billing.operations o ON o.id = e.operation
       WHERE e.invoice = $1 AND e.kind <> 'charge'`,
      [order.id],
    )
  ).rows;
  const paid = booked.find((e) => e.kind === 'receipt');
  const key = receipt
    ? order.provider === 'local'
      ? 'local-' + order.id
      : body.paymentKey
    : paid?.payment_key;
  if (!keyOK(key)) throw new BadRequestException('승인할 결제 정보가 없습니다.');
  const prev = await operationFor(c, order.id, id);
  if (prev) {
    if (
      prev.kind !== body.kind ||
      prev.amount !== body.amount ||
      prev.reason !== reason ||
      prev.payment_key !== key ||
      (prev.target_invoice ?? null) !== (targetItem?.id ?? null) ||
      !sameBasis(prev.refund_basis, basis)
    )
      throw reused();
    return prev;
  }
  if (
    (await c.query("SELECT FROM billing.operations WHERE invoice=$1 AND state='pending'", [order.id]))
      .rowCount
  )
    throw new ConflictException('처리 중인 거래의 결과를 먼저 확인하세요.');
  const refunds = booked.filter((r) => r.kind === 'refund');
  const totalRefunded = refunds.reduce((s, r) => s + r.amount, 0);
  const itemRefunded = targetItem
    ? refunds.filter((r) => r.target_invoice === targetItem.id).reduce((s, r) => s + r.amount, 0)
    : 0;
  const net = (paid?.amount ?? 0) - totalRefunded;
  checkPreviousRefunds(basis, targetItem ? itemRefunded : totalRefunded);
  if (targetItem && body.amount > targetItem.amount - itemRefunded)
    throw new ConflictException('선택한 원 항목의 환불 가능액을 다시 확인하세요.');
  if ((receipt && paid) || (!receipt && body.amount > net))
    throw new ConflictException('수납 상태와 환불 가능액을 다시 확인하세요.');
  const added = await c.query<Operation>(
    'INSERT INTO billing.operations(id,org,invoice,kind,amount,reason,payment_key,refund_basis,target_invoice) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING *',
    [id, order.org, order.id, body.kind, body.amount, reason, key, basis, targetItem?.id ?? null],
  );
  if (!added.rowCount) throw reused();
  return added.rows[0];
}

function completedCancellations(order: Order, p: Payment) {
  if (!Number.isFinite(Date.parse(p.approvedAt)) || (p.cancels !== null && !Array.isArray(p.cancels)))
    throw uncertain();
  const cancels = (p.cancels ?? []).filter((r) => r?.cancelStatus === 'DONE');
  if (
    cancels.some(
      (r) =>
        !keyOK(r.transactionKey) || !amountOK(r.cancelAmount) || !Number.isFinite(Date.parse(r.canceledAt)),
    ) ||
    new Set(cancels.map((r) => r.transactionKey)).size !== cancels.length
  )
    throw uncertain();
  const balance = order.amount - cancels.reduce((s, r) => s + r.cancelAmount, 0);
  if (
    balance < 0 ||
    balance !== p.balanceAmount ||
    p.status !== (balance === order.amount ? 'DONE' : balance === 0 ? 'CANCELED' : 'PARTIAL_CANCELED')
  )
    throw uncertain();
  return cancels;
}

// Caller holds the invoice lock. Historical snapshots may omit later refunds; immutable entries survive.
export async function applyPayment(
  c: PoolClient,
  order: Order,
  p: Payment | null,
): Promise<{ addedUnattributedRefund: boolean }> {
  if (
    p &&
    (p.orderId !== order.id || p.currency !== 'KRW' || p.totalAmount !== order.amount || !keyOK(p.paymentKey))
  )
    throw uncertain();
  if (!settledPayment(p)) return { addedUnattributedRefund: false };
  const cancels = completedCancellations(order, p);
  const paymentKey = p.paymentKey;
  const operations = (
    await c.query<Operation>('SELECT * FROM billing.operations WHERE invoice=$1', [order.id])
  ).rows;
  if (operations.some((o) => o.kind === 'receipt' && o.state === 'pending' && o.payment_key !== p.paymentKey))
    throw uncertain();
  const entries = (
    await c.query(
      "SELECT reference,amount,payment_key FROM billing.entries WHERE invoice=$1 AND kind<>'charge'",
      [order.id],
    )
  ).rows;
  const known = new Map(entries.map((e) => [e.reference, e]));
  if (entries.some((e) => e.payment_key !== p.paymentKey)) throw uncertain();
  const bookedRefunds = entries.filter((e) => e.reference !== 'receipt');
  const newRefunds = cancels.filter((r) => !known.has('refund/' + r.transactionKey));
  if (
    newRefunds.length &&
    bookedRefunds.some((e) => !cancels.some((r) => e.reference === 'refund/' + r.transactionKey))
  )
    throw uncertain();

  let addedUnattributedRefund = false;
  async function record(
    reference: string,
    kind: 'receipt' | 'refund',
    amount: number,
    at: string,
    op?: Operation,
  ) {
    if (op && (op.amount !== amount || op.payment_key !== paymentKey)) throw uncertain();
    const existing = known.get(reference);
    if (existing && existing.amount !== amount) throw uncertain();
    if (!existing) {
      await c.query(
        'INSERT INTO billing.entries(org,invoice,reference,kind,amount,payment_key,operation,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [order.org, order.id, reference, kind, amount, paymentKey, op?.id ?? null, at],
      );
      if (kind === 'refund' && !op) addedUnattributedRefund = true;
    }
    if (op && op.state !== 'done')
      await c.query("UPDATE billing.operations SET state='done' WHERE id=$1", [op.id]);
  }
  const receipt = operations.find(
    (o) => o.kind === 'receipt' && o.payment_key === p.paymentKey && o.state !== 'declined',
  );
  await record('receipt', 'receipt', order.amount, p.approvedAt, receipt);
  for (const r of cancels)
    await record(
      'refund/' + r.transactionKey,
      'refund',
      r.cancelAmount,
      r.canceledAt,
      operations.find((o) => o.kind === 'refund' && refundReason(o.id) === r.cancelReason),
    );
  return { addedUnattributedRefund };
}
