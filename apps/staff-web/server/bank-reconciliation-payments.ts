import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { BankCommand } from '../shared/bank-reconciliation.ts';
import { maxInvoiceAmount } from '../shared/billing.ts';
import { isCalendarDay, isCommandId, seoulDay } from '../shared/school.ts';
import { lockInvoice, orderFor } from './billing-ledger.ts';
import { collectionSettings } from './billing-collections.ts';
import { receiptPositions, refundPolicy } from './bank-reconciliation-read.ts';
import { grantFeeCredit } from './rate-policy-credit.ts';

export function field(value: unknown, max = 120) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    /[\u0000-\u001f\u007f]/u.test(value)
  )
    throw new BadRequestException('거래 식별자와 입력 내용을 확인하세요.');
  return value.trim();
}
export function key(value: unknown) {
  if (!isCommandId(value)) throw new BadRequestException('선택한 원본을 확인하세요.');
  return value;
}
export function amount(value: unknown, min = 1) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > maxInvoiceAmount)
    throw new BadRequestException('원 단위 금액을 확인하세요.');
  return value;
}
export function date(value: unknown, future = false) {
  if (typeof value !== 'string' || !isCalendarDay(value) || (!future && value > seoulDay()))
    throw new BadRequestException('거래일을 확인하세요.');
  return value;
}
export async function openDay(db: PoolClient, org: string, day: string) {
  await db.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,72))', [org]);
  if (
    (
      await db.query(
        "SELECT FROM billing.settlement_closings WHERE org=$1 AND month=date_trunc('month',$2::date)::date",
        [org, day],
      )
    ).rowCount
  )
    throw new ConflictException('이미 마감한 달입니다. 열려 있는 반영일을 선택하세요.');
}
export async function invoiceBalance(db: PoolClient, invoice: string) {
  return (
    await db.query<{ received: number; refunded: number }>(
      `SELECT coalesce(sum(amount) FILTER(WHERE kind='receipt'),0)::int AS received,
    coalesce(sum(amount) FILTER(WHERE kind='refund'),0)::int AS refunded FROM billing.entries WHERE invoice=$1`,
      [invoice],
    )
  ).rows[0];
}
export async function saveReceipt(db: PoolClient, id: string, b: Extract<BankCommand, { kind: 'receipt' }>) {
  const purpose = b.purpose ?? 'tuition';
  if (!['tuition', 'settlement'].includes(purpose) || b.amount === 0)
    throw new BadRequestException('통장 거래 구분과 금액을 확인하세요.');
  const values = [
    field(b.account),
    field(b.reference),
    field(b.payer),
    date(b.day),
    amount(b.amount, purpose === 'tuition' ? 1 : -maxInvoiceAmount),
    purpose,
  ];
  const added = await db.query(
    'INSERT INTO billing.bank_receipts(id,account,reference,payer,day,amount,purpose) VALUES($7,$1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id',
    [...values, id],
  );
  if (added.rowCount) return id;
  const old = await db.query(
    'SELECT id FROM billing.bank_receipts WHERE account=$1 AND reference=$2 AND payer=$3 AND day=$4 AND amount=$5 AND purpose=$6',
    values,
  );
  if (!old.rowCount) throw new ConflictException('같은 계좌·원거래 번호에 다른 입금 내용이 있습니다.');
  return old.rows[0].id as string;
}
export async function allocateBank(
  db: PoolClient,
  org: string,
  command: string,
  b: Extract<BankCommand, { receipt: string }>,
) {
  const receipt = key(b.receipt),
    day = date(b.day),
    reason = field(b.reason);
  // The receipt lock covers the pool of unallocated funds, the shared invoice lock also serializes legacy collection and amendments.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,432))', [org + '/' + receipt]);
  const row = (await db.query(receiptPositions + ' WHERE r.id=$1', [receipt])).rows[0];
  if (!row) throw new NotFoundException('입금 원본을 찾을 수 없습니다.');
  if (row.purpose !== 'tuition')
    throw new ConflictException('가맹점 지급 명세는 정산 원장 거래에 연결하세요.');
  if (day < row.day) throw new BadRequestException('원 입금일 이후의 반영일을 선택하세요.');
  await openDay(db, org, day);
  if (b.kind === 'credit' || b.kind === 'return') {
    await db.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,433))', [org]);
    const policy = await refundPolicy(db);
    if (!(b.kind === 'credit' ? policy.allowCredit : policy.allowReturn))
      throw new ConflictException('학원의 과납 처리 설정을 확인하세요.');
    const value = amount(b.amount),
      student = b.student ? field(b.student) : null;
    if (value > row.remaining) throw new ConflictException('미배분 잔액을 다시 확인하세요.');
    if (student && !(await db.query('SELECT FROM school.students WHERE id=$1', [student])).rowCount)
      throw new NotFoundException('학생을 찾을 수 없습니다.');
    if (b.kind === 'credit') {
      if (!student) throw new BadRequestException('이월할 학생을 선택하세요.');
      await grantFeeCredit(db, org, {
        id: command,
        student,
        amount: value,
        source: 'bank:' + receipt + ':' + command,
        reason,
      });
    }
    await db.query(
      'INSERT INTO billing.bank_dispositions(id,receipt,kind,student,day,amount,reason) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [command, receipt, b.kind, student, day, value, reason],
    );
    return;
  }
  async function post(id: string, invoice: string, value: number, reverses: string | null) {
    await db.query(
      'INSERT INTO billing.bank_allocations(id,receipt,invoice,day,amount,reason,reverses) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [id, receipt, invoice, day, value, reason, reverses],
    );
    await db.query(
      `INSERT INTO billing.entries(org,invoice,reference,kind,amount,occurred_at,method,business_day,evidence)
      VALUES($1,$2,$3,'receipt',$4,clock_timestamp(),'bank',$5,$6)`,
      [org, invoice, 'bank/' + id, value, day, reason.slice(0, 80)],
    );
  }
  if (b.kind === 'reverse') {
    const original = (
      await db.query(
        'SELECT invoice,amount,day::text FROM billing.bank_allocations WHERE receipt=$1 AND id=$2 AND reverses IS NULL',
        [receipt, key(b.allocation)],
      )
    ).rows[0];
    if (!original) throw new NotFoundException('원 배분을 찾을 수 없습니다.');
    if (day < original.day) throw new BadRequestException('배분일 이후의 정정일을 선택하세요.');
    await lockInvoice(db, original.invoice);
    const balance = await invoiceBalance(db, original.invoice);
    if (
      (await db.query('SELECT FROM billing.bank_allocations WHERE reverses=$1', [b.allocation])).rowCount ||
      balance.received - balance.refunded < original.amount
    )
      throw new ConflictException('정정할 수 있는 원 배분 잔액을 확인하세요.');
    await post(command, original.invoice, -original.amount, b.allocation);
    return;
  }
  if (b.kind !== 'allocate' || !Array.isArray(b.items) || !b.items.length || b.items.length > 40)
    throw new BadRequestException('배분할 청구와 금액을 선택하세요.');
  await db.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,29))', [org]);
  if (!(await collectionSettings(db)).methods.includes('bank'))
    throw new ConflictException('수납 방식 설정에서 계좌 입금을 확인하세요.');
  const items = b.items
    .map((item) => ({ invoice: key(item?.invoice), amount: amount(item?.amount) }))
    .sort((a, z) => a.invoice.localeCompare(z.invoice));
  if (new Set(items.map((i) => i.invoice)).size !== items.length)
    throw new BadRequestException('같은 청구를 두 번 선택했습니다.');
  if (items.reduce((n, i) => n + i.amount, 0) > row.remaining)
    throw new ConflictException('미배분 잔액보다 배분액이 큽니다.');
  for (const item of items) {
    const invoice = await orderFor(db, item.invoice);
    if (invoice.provider !== 'manual' || invoice.group_mode)
      throw new ConflictException('직접 수납을 사용하는 개별 원 청구를 선택하세요.');
    const balance = await invoiceBalance(db, item.invoice);
    if (item.amount > invoice.amount - balance.received)
      throw new ConflictException('청구의 남은 미수가 변경됐습니다.');
    await post(randomUUID(), item.invoice, item.amount, null);
  }
}
export async function saveLine(db: PoolClient, id: string, b: Extract<BankCommand, { kind: 'line' }>) {
  if (!['pg', 'terminal'].includes(b.channel)) throw new BadRequestException('정산 경로를 선택하세요.');
  const gross = amount(b.gross, -maxInvoiceAmount),
    fee = amount(b.fee, -maxInvoiceAmount),
    net = amount(b.net, -maxInvoiceAmount);
  const trade = date(b.tradeDay),
    due = date(b.dueDay, true);
  if (!gross || net !== gross - fee || due < trade || (b.cancelKey && gross > 0))
    throw new BadRequestException('매출·수수료·예정 입금액과 날짜를 확인하세요.');
  const v = [
    b.channel,
    field(b.merchant),
    field(b.reference, 200),
    field(b.issuer),
    b.paymentKey ? field(b.paymentKey, 200) : null,
    b.orderId ? key(b.orderId) : null,
    trade,
    due,
    gross,
    fee,
    net,
    b.cancelKey ? field(b.cancelKey, 200) : null,
  ];
  const added = await db.query(
    `INSERT INTO billing.settlement_lines(id,channel,merchant,reference,issuer,payment_key,order_id,trade_day,due_day,gross,fee,net,cancel_key)
    VALUES($13,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING id`,
    [...v, id],
  );
  if (added.rowCount) return id;
  const same = await db.query(
    `SELECT id FROM billing.settlement_lines WHERE channel=$1 AND merchant=$2 AND reference=$3 AND issuer=$4 AND payment_key IS NOT DISTINCT FROM $5
    AND order_id IS NOT DISTINCT FROM $6 AND trade_day=$7 AND due_day=$8 AND gross=$9 AND fee=$10 AND net=$11 AND cancel_key IS NOT DISTINCT FROM $12`,
    v,
  );
  if (!same.rowCount) throw new ConflictException('같은 가맹점 전표에 다른 정산 내역이 있습니다.');
  return same.rows[0].id as string;
}
export async function matchLine(
  db: PoolClient,
  org: string,
  id: string,
  b: Extract<BankCommand, { kind: 'match' }>,
) {
  const line = key(b.line),
    invoice = key(b.invoice),
    entry = field(b.entry, 240),
    day = date(b.day),
    actual = amount(b.actual, -maxInvoiceAmount);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,435))', [org + '/' + line]);
  const bankReference = field(b.bankReference),
    bankReceipt = b.bankReceipt ? key(b.bankReceipt) : null;
  if (bankReceipt) {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,432))', [org + '/' + bankReceipt]);
    const raw = (await db.query(receiptPositions + ' WHERE r.id=$1', [bankReceipt])).rows[0];
    if (
      !raw ||
      raw.purpose !== 'settlement' ||
      raw.day !== day ||
      raw.reference !== bankReference ||
      Math.sign(raw.amount) !== Math.sign(actual) ||
      Math.abs(actual) > Math.abs(raw.remaining)
    )
      throw new ConflictException('가맹점 지급 통장 원거래·실입금일과 남은 금액을 확인하세요.');
  } else if (
    (await db.query('SELECT FROM billing.bank_receipts WHERE reference=$1 AND day=$2', [bankReference, day]))
      .rowCount
  ) {
    throw new ConflictException('접수한 통장 거래가 있습니다. 가맹점 지급 원본을 선택하세요.');
  }
  await openDay(db, org, day);
  await lockInvoice(db, invoice);
  const s = (await db.query('SELECT * FROM billing.settlement_lines WHERE id=$1', [line])).rows[0];
  if (!s) throw new NotFoundException('정산 명세 원본을 찾을 수 없습니다.');
  const source = (
    await db.query(
      `SELECT e.kind,e.amount,e.payment_key,e.method,i.provider,i.merchant_mid,h.provider_mid
    FROM billing.entries e JOIN billing.invoices i ON (i.org,i.id)=(e.org,e.invoice) LEFT JOIN billing.toss_merchant_ids h ON h.connection_id=i.merchant_mid
    WHERE e.invoice=$1 AND e.reference=$2 AND e.kind IN ('receipt','refund')`,
      [invoice, entry],
    )
  ).rows[0];
  if (
    !source ||
    s.gross !== (source.kind === 'receipt' ? source.amount : -source.amount) ||
    (source.provider === 'manual' && (s.channel !== 'terminal' || source.method !== 'terminal')) ||
    (s.cancel_key && entry !== 'refund/' + s.cancel_key) ||
    (s.order_id && s.order_id !== invoice) ||
    (s.payment_key && s.payment_key !== source.payment_key) ||
    (source.merchant_mid && ![source.merchant_mid, source.provider_mid].includes(s.merchant))
  )
    throw new ConflictException('원장 금액·가맹점·원 거래 식별자가 명세와 다릅니다.');
  if (
    (
      await db.query(
        'SELECT FROM billing.settlement_matches WHERE confirmed AND (line=$1 OR (invoice=$2 AND entry=$3))',
        [line, invoice, entry],
      )
    ).rowCount
  )
    throw new ConflictException('이미 대사한 원 거래입니다.');
  await db.query(
    `INSERT INTO billing.settlement_matches(id,line,invoice,entry,day,bank_reference,actual,confirmed,reason,bank_receipt) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [id, line, invoice, entry, day, bankReference, actual, actual === s.net, field(b.reason), bankReceipt],
  );
}
