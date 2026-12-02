import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { isCalendarDay, isCommandId } from '../shared/school.ts';
import { textbookBillEvidence } from './textbook-reconciliation.ts';
import { openDay } from './bank-reconciliation-payments.ts';
import {
  supplierAmounts,
  type SupplierBill,
  type SupplierItem,
  type SupplierState,
} from '../shared/supplier-ledger.ts';

type Input = Record<string, unknown>;
export function financeText(value: unknown, field: string, optional = false, maxLength = 200) {
  if (optional && (value == null || value === '')) return '';
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > maxLength ||
    /[\x00-\x1f]/.test(value)
  )
    throw new BadRequestException(field + '을(를) 확인하세요.');
  return value.trim();
}
export function financeDay(value: unknown) {
  if (typeof value !== 'string' || !isCalendarDay(value))
    throw new BadRequestException('거래 날짜를 확인하세요.');
  return value;
}
export function financeInteger(value: unknown, min = 1) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > 999999999)
    throw new BadRequestException('수량과 원화 금액을 확인하세요.');
  return value;
}
export const financeConflict = () =>
  new ConflictException('원 거래가 변경됐습니다. 현재 상태와 금액을 다시 확인하세요.');
export const financeMissing = () => new NotFoundException('이 거래를 찾을 수 없습니다.');
function items(value: unknown): SupplierItem[] {
  if (!Array.isArray(value) || !value.length || value.length > 100)
    throw new BadRequestException('명세에 품목을 추가하세요.');
  const parsed = value.map((v) => {
    const item = {
      name: financeText(v?.name, '품목명'),
      ordered: financeInteger(v?.ordered, 0),
      received: financeInteger(v?.received, 0),
      billed: financeInteger(v?.billed, 0),
      price: financeInteger(v?.price),
    };
    return item;
  });
  financeInteger(
    parsed.reduce((sum, row) => sum + row.billed * row.price, 0),
    0,
  );
  return parsed;
}
const selectBill = `SELECT b.id,b.supplier,b.document,b.campus,b.subject,b.day::text,b.due::text,b.terms,e.version,e.state
  FROM billing.supplier_bills b JOIN LATERAL
    (SELECT version,state FROM billing.supplier_events WHERE (org,bill)=(b.org,b.id) ORDER BY version DESC LIMIT 1) e ON true`;
export async function supplierBills(db: PoolClient) {
  const rows = (await db.query<SupplierBill>(selectBill + ' ORDER BY b.due,b.supplier,b.document,b.id')).rows;
  const evidence = await textbookBillEvidence(db);
  return rows.map((bill) => ({ ...bill, stock: evidence.get(bill.id) }));
}
async function billFor(db: PoolClient, id: unknown) {
  if (!isCommandId(id)) throw financeMissing();
  const bill = (await db.query<SupplierBill>(selectBill + ' WHERE b.id=$1', [id])).rows[0];
  if (!bill) throw financeMissing();
  return { ...bill, stock: (await textbookBillEvidence(db, bill.id)).get(bill.id) };
}
export async function supplierDetail(db: PoolClient, id: string) {
  const bill = await billFor(db, id);
  const history = (
    await db.query(
      `SELECT e.version,e.day::text,e.kind,e.reason,e.reference,e.cash,e.state,e.actor,c.document AS "creditDocument"
    FROM billing.supplier_events e LEFT JOIN billing.supplier_return_credit_evidence c
      ON (c.org,c.bill,c.id)=(e.org,e.bill,e.return_credit)
    WHERE e.bill=$1 ORDER BY e.version DESC`,
      [id],
    )
  ).rows;
  return { bill, history };
}
export async function supplierCommand(
  db: PoolClient,
  org: string,
  actor: string,
  key: string,
  input: Input,
) {
  if (!isCommandId(key) || !input || typeof input !== 'object')
    throw new BadRequestException('요청 번호를 확인하세요.');
  const replay = (
    await db.query(
      'SELECT bill AS id,version,actor=$2 AND input=$3::jsonb AS same FROM billing.supplier_events WHERE command=$1',
      [key, actor, input],
    )
  ).rows[0];
  if (replay) {
    if (!replay.same) throw financeConflict();
    return { id: replay.id, version: replay.version };
  }
  const day = financeDay(input.day),
    reason = financeText(input.reason, '처리 사유'),
    reference = financeText(input.reference, '원본 번호');
  const kind = input.kind;
  await openDay(db, org, day);
  const append = async (
    id: string,
    version: number,
    state: SupplierState,
    action = kind,
    cash = 0,
    command = key,
    credit: { id: string; amount:number } | null = null,
  ) => {
    if (
      version > 1 &&
      (
        await db.query('SELECT FROM billing.supplier_events WHERE bill=$1 AND version=$2 AND day>$3', [
          id,
          version - 1,
          day,
        ])
      ).rowCount
    )
      throw new BadRequestException('지급·환급·정정의 반영일은 선행 명세 처리일 이후로 선택하세요.');
    await db.query(
      `INSERT INTO billing.supplier_events(bill,version,command,day,kind,reason,reference,input,state,cash,return_credit,return_credit_amount)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [id, version, command, day, action, reason, reference, input, state, cash,credit?.id ?? null,credit?.amount ?? null],
    );
    return { id, version };
  };
  if (kind === 'open') {
    const supplier = financeText(input.supplier, '거래처'),
      due = financeDay(input.due);
    if (!['received', 'advance'].includes(String(input.terms)))
      throw new BadRequestException('지급 조건을 선택하세요.');
    const source = (
      await db.query('SELECT id FROM billing.supplier_bills WHERE supplier=$1 AND document=$2', [
        supplier,
        reference,
      ])
    ).rows[0];
    if (source) throw new ConflictException('이미 접수한 거래처 명세입니다.');
    const id = randomUUID();
    await db.query(
      `INSERT INTO billing.supplier_bills(id,supplier,document,day,due,campus,subject,terms)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        id,
        supplier,
        reference,
        day,
        due,
        financeText(input.campus, '지점', true),
        financeText(input.subject, '과목', true),
        input.terms,
      ],
    );
    return append(id, 1, { items: items(input.items), paid: 0, credit: 0, held: false, pending: null });
  }
  const bill = await billFor(db, input.bill);
  const { state, id } = bill;
  if (bill.version !== input.expected) throw financeConflict();
  if (day < bill.day) throw new BadRequestException('명세일 이후 날짜를 선택하세요.');
  const amounts = supplierAmounts(state, bill.terms, bill.stock);
  let cash = 0;
  let linkedCredit: { id:string; amount:number } | null = null;
  if (state.pending && kind !== 'confirm-payment' && kind !== 'cancel-pending') throw financeConflict();
  switch (kind) {
    case 'revise':
      state.items = items(input.items);
      break;
    case 'hold':
    case 'release':
      if (state.held === (kind === 'hold')) throw financeConflict();
      state.held = kind === 'hold';
      break;
    case 'pay':
    case 'pending': {
      const amount = financeInteger(input.amount);
      if (amount > amounts.available) throw new ConflictException('지급 가능한 금액을 초과했습니다.');
      if (kind === 'pending') state.pending = { amount, reference };
      else {
        state.paid += amount;
        cash = -amount;
      }
      break;
    }
    case 'confirm-payment':
    case 'cancel-pending':
      if (!state.pending || input.pendingReference !== state.pending.reference) throw financeConflict();
      if (kind === 'confirm-payment') {
        state.paid += state.pending.amount;
        cash = -state.pending.amount;
      }
      state.pending = null;
      break;
    case 'refund':
    case 'offset': {
      const amount = financeInteger(input.amount);
      if (state.held || amount > -amounts.balance) throw financeConflict();
      const credit = input.returnCredit;
      if (bill.stock || (credit!==undefined && credit!=='' && credit!==null)) {
        if (!isCommandId(credit) || typeof credit!=='string') throw new BadRequestException('반품 차감 증빙을 선택하세요.');
        const { rows:[evidence] } = await db.query<{remaining:number}>(`SELECT (r.amount-COALESCE((
          SELECT sum(e.return_credit_amount) FROM billing.supplier_events e
          WHERE (e.org,e.bill,e.return_credit)=(r.org,r.bill,r.id)),0))::float8 AS remaining
          FROM billing.supplier_return_credit_evidence r WHERE r.bill=$1 AND r.id=$2 AND r.day<=$3::date`,[id,credit,day]);
        if (!evidence || evidence.remaining<amount)
          throw new ConflictException('이 명세에서 사용할 수 있는 차감 증빙의 남은 금액과 날짜를 확인하세요.');
        linkedCredit={id:credit,amount};
      }
      if (kind === 'refund') {
        if (amount>state.paid) throw new ConflictException('실제 지급한 금액을 초과해 환급을 기록할 수 없습니다.');
        cash = amount;
        state.paid -= amount;
      } else {
        const target = await billFor(db, input.target);
        if (
          target.id === id ||
          target.supplier !== bill.supplier ||
          target.version !== input.targetVersion ||
          target.day > day ||
          supplierAmounts(target.state, target.terms, target.stock).available < amount
        )
          throw financeConflict();
        target.state.credit += amount;
        state.credit -= amount;
        await append(target.id, target.version + 1, target.state, 'receive-offset', 0, randomUUID());
      }
      break;
    }
    default:
      throw new BadRequestException('명세 처리 종류를 선택하세요.');
  }
  if (
    cash &&
    (await db.query('SELECT FROM billing.supplier_events WHERE cash<>0 AND reference=$1', [reference]))
      .rowCount
  )
    throw new ConflictException('이미 기록한 이체 번호입니다.');
  return append(id, bill.version + 1, state, kind, cash,key,linkedCredit);
}
