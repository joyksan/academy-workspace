import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { planStockMovement, type TextbookOrder, type TextbookSupplyReceipt, type TextbookSupplyReturn } from '../shared/textbook-stock.ts';

const source = `SELECT c.id,c.delivery_reference AS reference,l.delta AS quantity,
  coalesce(s.returned,0)::int AS returned,l.warehouse,c.book
  FROM school.textbook_commands c JOIN school.textbook_lines l ON (l.org,l.command)=(c.org,c.id)
  LEFT JOIN LATERAL (SELECT sum(-x.delta-school.textbook_recovered_quantity(r.org,r.id)) AS returned FROM school.textbook_commands r
    JOIN school.textbook_lines x ON (x.org,x.command)=(r.org,r.id)
    WHERE r.org=c.org AND r.original=c.id AND r.kind='supplier-return') s ON true
  WHERE c.kind='receive' AND c.order_id IS NOT NULL`;

export async function supplyReturnBoard(db: PoolClient, order: string) {
  const receipts = (await db.query<TextbookSupplyReceipt>(
    `SELECT id,reference,quantity,returned FROM (${source} AND c.order_id=$1 ORDER BY c.at DESC,c.id LIMIT 51) q`, [order],
  )).rows;
  const returns = (await db.query<TextbookSupplyReturn>(`SELECT r.id,r.return_reference AS reference,
    c.delivery_reference AS "receiptReference",-l.delta AS quantity,coalesce(s.status,'sent') AS status,
    recovered.reference AS "recoveryReference",school.textbook_recovered_quantity(r.org,r.id)::int AS recovered
    FROM school.textbook_commands r JOIN school.textbook_commands c ON (c.org,c.id)=(r.org,r.original)
    JOIN school.textbook_lines l ON (l.org,l.command)=(r.org,r.id)
    LEFT JOIN school.textbook_supplier_return_results s ON (s.org,s.sent)=(r.org,r.id)
    LEFT JOIN LATERAL (SELECT v.recovery_reference AS reference FROM school.textbook_commands v
      WHERE (v.org,v.original)=(r.org,r.id) AND v.kind='supplier-return-receive'
      ORDER BY v.at DESC,v.id LIMIT 1) recovered ON true
    WHERE c.order_id=$1 AND r.kind='supplier-return' ORDER BY r.at DESC,r.id LIMIT 51`, [order])).rows;
  return { receipts: receipts.slice(0, 50), returns: returns.slice(0, 50), more: receipts.length > 50 || returns.length > 50 };
}
export async function validateSupplierReturn(db: PoolClient, original: string, book: string, warehouse: string, quantity: number, reference: string) {
  const receipt = (await db.query<TextbookSupplyReceipt>(source + ' AND c.id=$1 AND c.book=$2 AND l.warehouse=$3', [original, book, warehouse])).rows[0];
  if (!receipt) throw new NotFoundException('이 위치에서 반품할 원 입고를 찾을 수 없습니다.');
  if (receipt.quantity - receipt.returned < quantity) throw new ConflictException('원 입고에서 반품 가능한 수량을 초과했습니다.');
  if ((await db.query("SELECT FROM school.textbook_commands WHERE kind='supplier-return' AND original=$1 AND return_reference=$2",
    [original, reference])).rowCount) throw new ConflictException('같은 반품 번호가 이미 등록됐습니다.');
}
export async function registerSupplierReturnResult(db: PoolClient, id: string, order: string, sent: string, status: string, note: string, actor: string) {
  const target = await db.query(`SELECT FROM school.textbook_commands r JOIN school.textbook_commands c
    ON (c.org,c.id)=(r.org,r.original) WHERE r.id=$1 AND r.kind='supplier-return' AND c.order_id=$2`, [sent,order]);
  if (!target.rowCount) throw new NotFoundException('이 발주의 공급사 반품을 찾을 수 없습니다.');
  const inserted = await db.query(`INSERT INTO school.textbook_supplier_return_results(id,sent,status,note)
    VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`, [id,sent,status,note]);
  if (!inserted.rowCount) {
    const same = await db.query('SELECT FROM school.textbook_supplier_return_results WHERE id=$1 AND sent=$2 AND status=$3 AND note=$4 AND actor=$5', [id,sent,status,note,actor]);
    if (!same.rowCount) throw new ConflictException('이미 공급사의 응답을 기록했거나 요청 내용이 다릅니다.');
  }
  return { id };
}

export async function recoverRejectedSupplierReturn(db: PoolClient, order: TextbookOrder, sent: string, id: string,
  actor: string, reference: string, note: string, requested?:number) {
  const input = { order: order.id, sent, reference, note, quantity:requested };
  const replay = (await db.query<{ same: boolean }>(`SELECT actor=$2 AND input=$3::jsonb
    AND kind='supplier-return-receive' AS same FROM school.textbook_commands WHERE id=$1`, [id,actor,input])).rows[0];
  const duplicate = () => new ConflictException('이미 재입고했거나 같은 요청 번호의 내용이 다릅니다.');
  if (replay) {
    if (!replay.same) throw duplicate();
    return { id };
  }
  const row = (await db.query<{ quantity:number; status:string|null; recovered:number }>(`SELECT -x.delta AS quantity,s.status,
    school.textbook_recovered_quantity(r.org,r.id)::int AS recovered
    FROM school.textbook_commands r JOIN school.textbook_commands c ON (c.org,c.id)=(r.org,r.original)
    JOIN school.textbook_lines x ON (x.org,x.command)=(r.org,r.id)
    LEFT JOIN school.textbook_supplier_return_results s ON (s.org,s.sent)=(r.org,r.id)
    WHERE r.id=$1 AND c.order_id=$2 AND r.kind='supplier-return' AND r.book=$3 AND x.warehouse=$4`,
    [sent,order.id,order.book,order.warehouse])).rows[0];
  if (!row) throw new NotFoundException('이 발주의 공급사 반품을 찾을 수 없습니다.');
  if (row.status !== 'rejected') throw new ConflictException('공급사의 반품 거절과 실물 상태를 확인하세요.');
  const quantity=requested ?? row.quantity;
  if (quantity>row.quantity-row.recovered) throw new ConflictException('남은 회수 수량을 초과했습니다.');
  const used = await db.query(`SELECT FROM school.textbook_commands WHERE kind='supplier-return-receive'
    AND recovery_reference=$1`, [reference]);
  if (used.rowCount) throw duplicate();
  const balance = (await db.query<{ quantity: number }>(
    'SELECT coalesce(sum(delta),0)::int AS quantity FROM school.textbook_lines WHERE book=$1 AND warehouse=$2',
    [order.book,order.warehouse])).rows[0].quantity;
  const plan = planStockMovement({ kind:'receive', warehouse:order.warehouse, quantity },
    new Map([[order.warehouse,balance]]));
  if ('error' in plan) throw new ConflictException('현재 재고에 회수 수량을 반영할 수 없습니다.');
  await db.query(`INSERT INTO school.textbook_commands(id,book,kind,reason,input,original,recovery_reference)
    VALUES($1,$2,'supplier-return-receive',$3,$4,$5,$6)`, [id,order.book,note,input,sent,reference]);
  const line = plan.lines[0];
  await db.query('INSERT INTO school.textbook_lines(command,book,warehouse,delta,remaining) VALUES($1,$2,$3,$4,$5)',
    [id,order.book,line.warehouse,line.delta,line.remaining]);
  return { id };
}
