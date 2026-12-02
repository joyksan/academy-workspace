import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { BankCommand, RefundPolicy } from '../shared/bank-reconciliation.ts';
import type { PaymentCommand } from '../shared/billing.ts';
import { collectionMethods } from '../shared/billing.ts';
import { seoulDay } from '../shared/school.ts';
import { orderFor, refundTargetSummary, resolveRefundTarget } from './billing-ledger.ts';
import { checkPreviousRefunds, refundCalculation } from './tuition-basis.ts';
import type { Order } from './payment-gateway.ts';
import { refundPolicy } from './bank-reconciliation-read.ts';
import { amount, date, field, invoiceBalance, key } from './bank-reconciliation-payments.ts';

async function policyLock(db: PoolClient, org: string, write = false) {
  await db.query(
    write
      ? 'SELECT pg_advisory_xact_lock(hashtextextended($1,433))'
      : 'SELECT pg_advisory_xact_lock_shared(hashtextextended($1,433))',
    [org],
  );
}
async function operatorExists(db: PoolClient, org: string, actor: string) {
  if (
    !(
      await db.query(
        "SELECT FROM school.memberships WHERE org=$1 AND actor=$2 AND active AND role='operator'",
        [org, actor],
      )
    ).rowCount
  )
    throw new BadRequestException('현재 학원의 운영 담당을 선택하세요.');
}
export async function saveRefundPolicy(
  db: PoolClient,
  org: string,
  b: Extract<BankCommand, { kind: 'policy' }>,
) {
  await policyLock(db, org, true);
  const old = await refundPolicy(db),
    threshold = amount(b.threshold, 0),
    approver = b.approver ? field(b.approver) : null,
    delegate = b.delegate ? field(b.delegate) : null;
  if (old.version !== amount(b.expected, 0)) throw new ConflictException('환불 결재 설정이 변경됐습니다.');
  const start = b.startsOn ? date(b.startsOn, true) : null,
    end = b.endsOn ? date(b.endsOn, true) : null;
  if (
    (delegate && (!approver || !start || !end || end < start || approver === delegate)) ||
    (!delegate && (start || end))
  )
    throw new BadRequestException('대리 처리자와 위임 기간을 확인하세요.');
  if (
    (b.allowCredit !== undefined && typeof b.allowCredit !== 'boolean') ||
    (b.allowReturn !== undefined && typeof b.allowReturn !== 'boolean')
  )
    throw new BadRequestException('허용할 과납 처리 방식을 확인하세요.');
  if (approver) await operatorExists(db, org, approver);
  if (delegate) await operatorExists(db, org, delegate);
  await db.query(
    'INSERT INTO billing.refund_policies(version,threshold,approver,delegate,starts_on,ends_on,allow_credit,allow_return) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
    [
      old.version + 1,
      threshold,
      approver,
      delegate,
      start,
      end,
      b.allowCredit ?? old.allowCredit,
      b.allowReturn ?? old.allowReturn,
    ],
  );
}
function applicable(p: RefundPolicy, value: number) {
  return p.approver && value >= p.threshold ? p.approver : null;
}
function paymentInput(order: Order, body: PaymentCommand) {
  if (body?.kind !== 'refund' || body.paymentKey !== undefined)
    throw new BadRequestException('환불 금액과 사유를 입력하세요.');
  const input: PaymentCommand = { kind: 'refund', amount: amount(body.amount), reason: field(body.reason) };
  if (body.targetInvoice) input.targetInvoice = key(body.targetInvoice);
  if (body.withdrawal) input.withdrawal = body.withdrawal;
  if (order.provider === 'manual') {
    if (!body.method || !Object.hasOwn(collectionMethods, body.method))
      throw new BadRequestException('실제 환급 방식을 선택하세요.');
    input.method = body.method;
    input.businessDay = date(body.businessDay);
    if (body.evidence) input.evidence = field(body.evidence, 80);
  }
  return input;
}
export async function requestRefund(
  db: PoolClient,
  org: string,
  id: string,
  b: Extract<BankCommand, { kind: 'request' }>,
) {
  const order = await orderFor(db, key(b.invoice)),
    payment = paymentInput(order, b.payment),
    approver = field(b.approver);
  await policyLock(db, org);
  const assigned = applicable(await refundPolicy(db), payment.amount);
  if (assigned && assigned !== approver)
    throw new ConflictException('학원이 지정한 환불 처리자를 선택하세요.');
  await operatorExists(db, org, approver);
  const target = await resolveRefundTarget(db, order, payment),
    balance = await invoiceBalance(db, order.id);
  const item = target ? await refundTargetSummary(db, order.id, target.id) : null;
  const basis = refundCalculation(target ?? { ...order, amount: balance.received }, payment);
  checkPreviousRefunds(basis, item?.refunded ?? balance.refunded);
  if (
    payment.amount > balance.received - balance.refunded ||
    (item && payment.amount > item.amount - item.refunded)
  )
    throw new ConflictException('환불 가능액보다 신청액이 큽니다.');
  const title = (await db.query('SELECT title FROM billing.invoices WHERE id=$1', [order.id])).rows[0].title;
  const course =
    (
      await db.query(
        `SELECT c.name,c.id,src.starts_on::text AS "startsOn",src.source FROM (
    SELECT class_id,enrollment_start AS starts_on,'정산 귀속' AS source,1 AS priority,version FROM billing.settlement_allocations WHERE invoice=$1
    UNION ALL SELECT class_id,starts_on,'정기 청구',2,version FROM billing.fee_occurrences WHERE invoice=$1
    ) src JOIN school.classes c ON c.id=src.class_id ORDER BY priority,src.version DESC LIMIT 1`,
        [target?.id ?? order.id],
      )
    ).rows[0] ?? null;
  await db.query(
    'INSERT INTO billing.refund_requests(id,invoice,approver,payment,snapshot) VALUES($1,$2,$3,$4,$5)',
    [
      id,
      order.id,
      approver,
      payment,
      {
        ...balance,
        course,
        title,
        tuition: (target ?? order).tuition,
        targetTitle: target?.title ?? null,
        target,
        priorTargetRefund: item?.refunded ?? null,
        basis,
      },
    ],
  );
}
export async function decideRefund(
  db: PoolClient,
  org: string,
  actor: string,
  b: Extract<BankCommand, { kind: 'decide' }>,
) {
  const request = key(b.request),
    reason = field(b.reason);
  if (typeof b.allowed !== 'boolean') throw new BadRequestException('승인 또는 반려를 선택하세요.');
  await policyLock(db, org);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,434))', [org + '/' + request]);
  const row = (await db.query('SELECT * FROM billing.refund_requests WHERE id=$1', [request])).rows[0];
  if (!row) throw new NotFoundException('환불 신청을 찾을 수 없습니다.');
  const p = await refundPolicy(db),
    assigned = applicable(p, row.payment.amount) ?? row.approver,
    today = seoulDay();
  if (
    actor !== assigned &&
    !(
      assigned === p.approver &&
      p.delegate === actor &&
      p.startsOn &&
      p.endsOn &&
      p.startsOn <= today &&
      today <= p.endsOn
    )
  )
    throw new ForbiddenException('지정한 결재 담당만 처리할 수 있습니다.');
  const result = await db.query(
    'INSERT INTO billing.refund_decisions(request,allowed,reason) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [request, b.allowed, reason],
  );
  if (!result.rowCount) throw new ConflictException('이미 처리한 신청입니다. 최신 결재 결과를 확인하세요.');
}
export async function assertRefundRelease(
  db: PoolClient,
  order: Order,
  command: string,
  body: PaymentCommand,
) {
  if (body?.kind !== 'refund') return;
  await policyLock(db, order.org);
  const prior = await db.query('SELECT FROM billing.operations WHERE invoice=$1 AND id=$2', [
    order.id,
    key(command),
  ]);
  if (prior.rowCount) return; // The payment service checks exact replay payloads against the original operation.
  const row = (
    await db.query(
      `SELECT r.id,d.allowed,r.invoice=$2 AND r.payment=$3::jsonb AS matches,r.snapshot
    FROM billing.refund_requests r LEFT JOIN billing.refund_decisions d ON (d.org,d.request)=(r.org,r.id) WHERE r.id=$1`,
      [command, order.id, body],
    )
  ).rows[0];
  if (row) {
    if (!row.allowed || !row.matches)
      throw new ConflictException('승인된 환불 신청의 금액·수단·사유를 확인하세요.');
    const current = await invoiceBalance(db, order.id);
    if (current.received !== row.snapshot.received || current.refunded !== row.snapshot.refunded)
      throw new ConflictException('결재 이후 수납·환불액이 바뀌었습니다. 원장 확인 후 다시 신청하세요.');
  } else if (applicable(await refundPolicy(db), body.amount))
    throw new ConflictException('학원이 설정한 환불 결재 대상입니다. 입금·환불 대사에서 결재를 신청하세요.');
}
