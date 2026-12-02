import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { SupplierReturnCreditBoard } from '../shared/supplier-ledger.ts';

const options = `SELECT r.id AS sent,r.return_reference AS reference,o.reference AS "orderReference",
  -x.delta AS quantity,l.bill_version AS version,l.line_number AS "lineNumber"
  FROM school.textbook_bill_links l JOIN school.textbook_orders o ON (o.org,o.id)=(l.org,l.order_id)
  JOIN school.textbook_commands c ON (c.org,c.order_id)=(o.org,o.id) AND c.kind='receive'
  JOIN school.textbook_commands r ON (r.org,r.original)=(c.org,c.id) AND r.kind='supplier-return'
  JOIN school.textbook_supplier_return_results confirmation ON (confirmation.org,confirmation.sent)=(r.org,r.id)
    AND confirmation.status='accepted'
  JOIN school.textbook_lines x ON (x.org,x.command)=(r.org,r.id)
  WHERE l.bill=$1 AND NOT EXISTS (SELECT FROM school.textbook_bill_links newer
    WHERE (newer.org,newer.order_id)=(l.org,l.order_id) AND (newer.at,newer.id)>(l.at,l.id))
  AND l.bill_version=(SELECT max(e.version) FROM billing.supplier_events e
    WHERE (e.org,e.bill)=(l.org,l.bill) AND e.kind IN ('open','revise'))
  AND NOT EXISTS (SELECT FROM billing.supplier_return_credit_evidence d WHERE (d.org,d.sent)=(r.org,r.id))`;

async function ensureBill(db: PoolClient, bill: string) {
  if (!(await db.query('SELECT FROM billing.supplier_bills WHERE id=$1', [bill])).rowCount)
    throw new NotFoundException('이 학원의 거래처 명세를 찾을 수 없습니다.');
}
export async function readSupplierReturnCredit(db: PoolClient, bill: string): Promise<SupplierReturnCreditBoard> {
  await ensureBill(db, bill);
  const candidates = (await db.query<SupplierReturnCreditBoard['candidates'][number]>(
    options + ' ORDER BY r.at DESC,r.id LIMIT 51', [bill],
  )).rows;
  const evidence = (await db.query<SupplierReturnCreditBoard['evidence'][number]>(`SELECT e.id,e.sent,r.return_reference AS reference,
    e.document,e.day::text,e.amount::float8,e.note,e.bill_version AS version,e.line_number AS "lineNumber",
    (e.amount-COALESCE((SELECT sum(x.return_credit_amount) FROM billing.supplier_events x
      WHERE (x.org,x.bill,x.return_credit)=(e.org,e.bill,e.id)),0))::float8 AS remaining
    FROM billing.supplier_return_credit_evidence e JOIN school.textbook_commands r ON (r.org,r.id)=(e.org,e.sent)
    WHERE e.bill=$1 ORDER BY e.day DESC,e.at DESC,e.id LIMIT 51`, [bill])).rows;
  return { candidates: candidates.slice(0,50), evidence: evidence.slice(0,50), more: candidates.length > 50 || evidence.length > 50 };
}

export async function saveSupplierReturnCredit(db: PoolClient, bill: string, id: string, actor: string, input: {
  sent: string; version: number; lineNumber: number; document: string; day: string; amount: number; note: string;
}) {
  await ensureBill(db, bill);
  const {sent, version, lineNumber, document, day, amount, note} = input;
  const values = [id,bill,sent,version,lineNumber,document,day,amount,note];
  const conflict = () => new ConflictException('등록된 증빙이 있거나 명세 연결이 바뀌었습니다. 최신 내역을 확인하세요.');
  const prior = (await db.query<{ same: boolean }>(`SELECT bill=$2 AND sent=$3 AND bill_version=$4 AND line_number=$5
    AND document=$6 AND day=$7::date AND amount=$8 AND note=$9 AND actor=$10 AS same
    FROM billing.supplier_return_credit_evidence WHERE id=$1`, [...values,actor])).rows[0];
  if (prior) {
    if (!prior.same) throw conflict();
    return { id };
  }
  const link = await db.query(options + ' AND r.id=$2 AND l.bill_version=$3 AND l.line_number=$4',
    [bill,sent,version,lineNumber]);
  if (!link.rowCount) throw conflict();
  const saved = await db.query(`INSERT INTO billing.supplier_return_credit_evidence
    (id,bill,sent,bill_version,line_number,document,day,amount,note) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
    ON CONFLICT DO NOTHING RETURNING id`, values);
  if (!saved.rowCount) throw conflict();
  return { id };
}
