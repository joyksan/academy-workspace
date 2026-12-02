import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { planStockMovement, type TextbookInspection, type TextbookOrder } from '../shared/textbook-stock.ts';

const replayError = () => new ConflictException('같은 요청 번호의 내용이 다릅니다.');
const duplicateDelivery = () => new ConflictException('이 납품 번호는 입고 또는 검수 보류에 이미 기록되어 있습니다.');
const availableToReceive = (order: TextbookOrder) => order.quantity - order.received - order.held;

export async function ensureDirectReceipt(db: PoolClient, order: TextbookOrder, quantity: number, delivery: string) {
  if (order.stage !== 'dispatched') throw new ConflictException('발송을 기록한 발주만 입고할 수 있습니다.');
  if (quantity > availableToReceive(order)) throw new ConflictException('검수 보류를 제외한 남은 입고 수량을 초과했습니다.');
  const used = await db.query(`SELECT FROM school.textbook_commands WHERE order_id=$1 AND delivery_reference=$2
    UNION ALL SELECT FROM school.textbook_inspection_holds WHERE order_id=$1 AND delivery=$2`, [order.id,delivery]);
  if (used.rowCount) throw duplicateDelivery();
}

export async function inspectBoard(db: PoolClient, order: TextbookOrder) {
  const {rows} = await db.query<TextbookInspection>(`SELECT h.id,h.delivery,h.label,h.note,h.quantity,
    (h.quantity-coalesce(r.resolved,0))::int AS remaining,
    CASE WHEN h.quantity>coalesce(r.resolved,0) THEN 'held' WHEN r.accepted=0 THEN 'return'
      WHEN r.accepted=h.quantity THEN 'accept' ELSE 'mixed' END AS status,
    coalesce(r.accepted,0)::int AS accepted,coalesce(r.returned,0)::int AS returned,
    r.outcomes->0->>'note' AS "resultNote", r.outcomes->0->>'shipmentReference' AS "shipmentReference",
    coalesce(r.outcomes,'[]'::jsonb) AS outcomes
    FROM school.textbook_inspection_holds h LEFT JOIN LATERAL (
      SELECT sum(quantity) AS resolved,
        coalesce(sum(quantity) FILTER(WHERE status='accept'),0) AS accepted,
        sum(quantity) FILTER(WHERE status='return') AS returned,
        jsonb_agg(jsonb_build_object('id',id,'status',status,'note',note,'quantity',quantity,
          'shipmentReference',shipment_reference) ORDER BY at DESC,id) AS outcomes
      FROM school.textbook_inspection_results r WHERE (r.org,r.hold)=(h.org,h.id)
    ) r ON true WHERE h.order_id=$1
    ORDER BY (h.quantity>coalesce(r.resolved,0)) DESC,h.at DESC,h.id LIMIT 51`, [order.id]);
  return { rows: rows.slice(0,50), more: rows.length > 50 };
}

export async function holdInspection(db: PoolClient, order: TextbookOrder, id: string, actor: string,
  quantity: number, delivery: string, label: string, note: string) {
  const values = [id,order.id,quantity,delivery,label,note];
  const prior = (await db.query<{ same: boolean }>(`SELECT order_id=$2 AND quantity=$3 AND delivery=$4 AND label=$5
    AND note=$6 AND actor=$7 AS same FROM school.textbook_inspection_holds WHERE id=$1`, [...values, actor])).rows[0];
  if (prior) {
    if (!prior.same) throw replayError();
    return { id };
  }
  await ensureDirectReceipt(db, order, quantity, delivery);
  await db.query(`INSERT INTO school.textbook_inspection_holds(id,order_id,quantity,delivery,label,note)
    VALUES($1,$2,$3,$4,$5,$6)`, values);
  return { id };
}

export async function resolveInspection(db: PoolClient, order: TextbookOrder, hold: string, id: string, actor: string,
  status: 'accept' | 'return', note: string, shipment: string | null, requested?:number) {
  const item = (await db.query<{ quantity:number; delivery:string; processed:number }>(
    `SELECT h.quantity,h.delivery,coalesce((SELECT sum(quantity) FROM school.textbook_inspection_results r
      WHERE (r.org,r.hold)=(h.org,h.id)),0)::int AS processed
    FROM school.textbook_inspection_holds h WHERE h.order_id=$1 AND h.id=$2`, [order.id,hold],
  )).rows[0];
  if (!item) throw new NotFoundException('이 발주의 검수 보류 기록을 찾을 수 없습니다.');
  const quantity = requested ?? item.quantity;
  const args = [id,order.id,hold,status,note,shipment,quantity];
  const prior = (await db.query<{ same: boolean }>(`SELECT order_id=$2 AND hold=$3 AND status=$4 AND note=$5
    AND shipment_reference IS NOT DISTINCT FROM $6::text AND quantity=$7 AND actor=$8 AS same
    FROM school.textbook_inspection_results WHERE id=$1`, [...args,actor])).rows[0];
  if (prior) {
    if (!prior.same) throw replayError();
    return { id };
  }
  if (quantity>item.quantity-item.processed)
    throw new ConflictException('남은 검수 보류 수량을 초과했습니다.');
  if (shipment && (await db.query('SELECT FROM school.textbook_inspection_results WHERE order_id=$1 AND shipment_reference=$2',
    [order.id,shipment])).rowCount) throw new ConflictException('이미 처리된 반송 번호입니다.');
  if (status === 'accept') {
    const priorCommand = await db.query('SELECT FROM school.textbook_commands WHERE id=$1', [id]);
    if (priorCommand.rowCount) throw replayError();
    const { rows } = await db.query<{ quantity: number }>(`SELECT coalesce(sum(delta),0)::int AS quantity
      FROM school.textbook_lines WHERE book=$1 AND warehouse=$2`, [order.book,order.warehouse]);
    const plan = planStockMovement({ kind:'receive', warehouse:order.warehouse, quantity },
      new Map([[order.warehouse, rows[0].quantity]]));
    if ('error' in plan) throw new ConflictException('현재 재고로 검수 입고를 반영할 수 없습니다.');
    await db.query(`INSERT INTO school.textbook_commands(id,book,kind,reason,input,order_id,delivery_reference)
      VALUES($1,$2,'receive',$3,$4,$5,$6)`,
    [id,order.book,note,{inspection:hold,quantity},order.id,item.delivery]);
    const line = plan.lines[0];
    await db.query('INSERT INTO school.textbook_lines(command,book,warehouse,delta,remaining) VALUES($1,$2,$3,$4,$5)',
      [id,order.book,line.warehouse,line.delta,line.remaining]);
  }
  await db.query(`INSERT INTO school.textbook_inspection_results(id,order_id,hold,status,note,shipment_reference,quantity,receipt)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [...args,status === 'accept' ? id : null]);
  return { id };
}
