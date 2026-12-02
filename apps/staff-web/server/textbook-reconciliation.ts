import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { TextbookBillLine, TextbookBillMatch, TextbookOrder } from '../shared/textbook-stock.ts';
import type { SupplierStockEvidence, SupplierStockLine } from '../shared/supplier-ledger.ts';

type BillRevision = {
  id: string; version: number; document: string; items: TextbookBillLine[];
};
const currentDocuments = `SELECT b.id,b.document,e.version,e.state->'items' AS items
  FROM billing.supplier_bills b JOIN LATERAL (
    SELECT version,state FROM billing.supplier_events WHERE (org,bill)=(b.org,b.id)
      AND kind IN ('open','revise') ORDER BY version DESC LIMIT 1
  ) e ON true WHERE b.supplier=$1 AND (b.campus='' OR b.campus=$2)`;
const latestLink = `SELECT l.bill,l.bill_version AS version,l.line_number AS "lineNumber",b.document
  FROM school.textbook_bill_links l JOIN billing.supplier_bills b ON (b.org,b.id)=(l.org,l.bill)
  WHERE l.order_id=$1 ORDER BY l.at DESC,l.id DESC LIMIT 1`;
const unavailable = () => new NotFoundException('공급처·지점에 맞는 거래명세를 찾을 수 없습니다.');
const changed = () => new ConflictException('거래명세가 변경됐습니다. 최신 명세를 다시 확인하세요.');

async function campusFor(db: PoolClient, order: TextbookOrder) {
  return (await db.query<{ campus: string }>('SELECT campus FROM school.textbook_warehouses WHERE id=$1', [order.warehouse])).rows[0].campus;
}
function externalItems(items: TextbookBillLine[]) {
  return items.map(({ name, billed, price }) => ({ name, billed, price }));
}

export async function textbookBillReview(db: PoolClient, order: TextbookOrder) {
  const campus = await campusFor(db, order);
  const documents = (await db.query<BillRevision>(currentDocuments + ' ORDER BY b.day DESC,b.id LIMIT 51', [order.supplier,campus])).rows;
  const prior = (await db.query<{ bill: string; version: number; lineNumber: number; document: string }>(latestLink, [order.id])).rows[0];
  let match: TextbookBillMatch | null = null;
  if (prior) {
    const current = (await db.query<BillRevision>(currentDocuments + ' AND b.id=$3', [order.supplier,campus,prior.bill])).rows[0];
    const original = (await db.query<{ items: TextbookBillLine[] }>(
      "SELECT state->'items' AS items FROM billing.supplier_events WHERE bill=$1 AND version=$2",
      [prior.bill,prior.version],
    )).rows[0];
    const totals = (await db.query<{ ordered: number; received: number; returned: number }>(`SELECT
      coalesce(sum(o.quantity),0)::float8 AS ordered, coalesce(sum(r.received),0)::float8 AS received,
      coalesce(sum(back.returned),0)::float8 AS returned
      FROM school.textbook_bill_links l JOIN school.textbook_orders o ON (o.org,o.id)=(l.org,l.order_id)
      LEFT JOIN LATERAL (SELECT sum(x.delta) AS received FROM school.textbook_commands c
        JOIN school.textbook_lines x ON (x.org,x.command)=(c.org,c.id)
        WHERE c.org=o.org AND c.order_id=o.id) r ON true
      LEFT JOIN LATERAL (SELECT sum(-x.delta-school.textbook_recovered_quantity(sent.org,sent.id)) AS returned FROM school.textbook_commands sent
        JOIN school.textbook_commands c ON (c.org,c.id)=(sent.org,sent.original)
        JOIN school.textbook_lines x ON (x.org,x.command)=(sent.org,sent.id)
        WHERE c.org=o.org AND c.order_id=o.id AND sent.kind='supplier-return' ) back ON true
      WHERE l.bill=$1 AND l.bill_version=$2 AND l.line_number=$3 AND NOT EXISTS (
        SELECT 1 FROM school.textbook_bill_links newer
        WHERE (newer.org,newer.order_id)=(l.org,l.order_id) AND (newer.at,newer.id)>(l.at,l.id))`,
      [prior.bill,prior.version,prior.lineNumber],
    )).rows[0];
    match = {
      ...prior, ...totals, item: externalItems(original.items)[prior.lineNumber - 1], stale: prior.version !== current?.version,
    };
  }
  return { match, documents: documents.slice(0,50).map((v) => ({ ...v, items: externalItems(v.items) })), more: documents.length > 50 };
}

export async function linkTextbookBill(db: PoolClient, order: TextbookOrder, actor: string, id: string, bill: string, version: number, lineNumber: number) {
  const replay = (await db.query<{ same: boolean }>(`SELECT order_id=$2 AND bill=$3 AND bill_version=$4
    AND line_number=$5 AND actor=$6 AS same FROM school.textbook_bill_links WHERE id=$1`,
    [id,order.id,bill,version,lineNumber,actor],
  )).rows[0];
  if (replay) {
    if (!replay.same) throw changed();
    return { id };
  }
  if (order.stage !== 'dispatched') throw new ConflictException('발송을 기록한 발주에만 거래명세를 연결할 수 있습니다.');
  const campus = await campusFor(db, order);
  const current = (await db.query<BillRevision>(currentDocuments+' AND b.id=$3',[order.supplier,campus,bill])).rows[0];
  if (!current) throw unavailable();
  if (current.version !== version) throw changed();
  if (!current.items[lineNumber-1]) throw unavailable();
  const prior = (await db.query<{ bill: string; version: number }>(latestLink,[order.id])).rows[0];
  // Keep the original bill fixed. Re-select the line only when the source publishes a new revision.
  if (prior && (prior.bill !== bill || prior.version >= version)) throw changed();
  const separate = await db.query(`SELECT FROM school.textbook_bill_links l JOIN school.textbook_orders o
    ON (o.org,o.id)=(l.org,l.order_id)
    WHERE l.bill=$1 AND l.bill_version=$2 AND l.line_number=$3 AND o.book<>$4 LIMIT 1`,
    [bill,version,lineNumber,order.book]);
  if (separate.rowCount) throw new ConflictException('이 명세 항목에는 다른 교재 판본이 이미 연결되어 있습니다.');
  await db.query('INSERT INTO school.textbook_bill_links(id,order_id,bill,bill_version,line_number) VALUES($1,$2,$3,$4,$5)',
    [id,order.id,bill,version,lineNumber]);
  return { id };
}


export async function textbookBillEvidence(db: PoolClient, bill?: string) {
  type EvidenceRow = SupplierStockLine & { bill: string; stale: boolean };
  const rows = (await db.query<EvidenceRow>(`WITH versions AS (
      SELECT bill,max(version) AS version FROM billing.supplier_events
      WHERE kind IN ('open','revise') AND ($1::uuid IS NULL OR bill=$1) GROUP BY bill
    ), links AS (
      SELECT DISTINCT ON (l.org,l.order_id) l.org,l.order_id,l.bill,l.bill_version,l.line_number
      FROM school.textbook_bill_links l WHERE ($1::uuid IS NULL OR l.bill=$1)
      ORDER BY l.org,l.order_id,l.at DESC,l.id DESC
    )
    SELECT l.bill,(l.bill_version<>v.version) AS stale,l.line_number AS "lineNumber",
      sum(o.quantity)::float8 AS ordered,coalesce(sum(r.received),0)::float8 AS received,
      coalesce(sum(r.returned),0)::float8 AS returned,
      array_agg(DISTINCT o.reference ORDER BY o.reference) AS "references"
    FROM links l JOIN versions v ON (v.bill)=(l.bill)
    JOIN school.textbook_orders o ON (o.org,o.id)=(l.org,l.order_id)
    LEFT JOIN LATERAL (
      SELECT sum(x.delta) FILTER(WHERE c.kind='receive') AS received,
        sum(-x.delta-school.textbook_recovered_quantity(c.org,c.id)) FILTER(WHERE c.kind='supplier-return') AS returned
      FROM school.textbook_commands c JOIN school.textbook_lines x ON (x.org,x.command)=(c.org,c.id)
      WHERE c.org=o.org AND (c.order_id=o.id OR (c.kind='supplier-return'
        AND EXISTS (
        SELECT FROM school.textbook_commands incoming WHERE (incoming.org,incoming.id)=(c.org,c.original) AND incoming.order_id=o.id
      )))
    ) r ON true
    GROUP BY l.bill,l.line_number,l.bill_version<>v.version ORDER BY l.bill,l.line_number`, [bill ?? null])).rows;
  const result = new Map<string,SupplierStockEvidence>();
  for (const { bill: id, stale, ...line } of rows) {
    const item = result.get(id) ?? { stale: false, lines: [] };
    if (stale) item.stale = true;
    else item.lines.push(line);
    result.set(id,item);
  }
  return result;
}
