import type { PoolClient } from 'pg';
import type { BankBoard, RefundPolicy } from '../shared/bank-reconciliation.ts';

export const receiptPositions = `SELECT r.id,r.account,r.reference,r.payer,r.purpose,r.day::text,r.amount,
  (r.amount-coalesce((SELECT sum(a.amount) FROM billing.bank_allocations a WHERE (a.org,a.receipt)=(r.org,r.id)),0)
    -coalesce((SELECT sum(d.amount) FROM billing.bank_dispositions d WHERE (d.org,d.receipt)=(r.org,r.id)),0)
    -coalesce((SELECT sum(m.actual) FROM billing.settlement_matches m WHERE m.confirmed AND (m.org,m.bank_receipt)=(r.org,r.id)),0))::int AS remaining
  FROM billing.bank_receipts r`;
export async function refundPolicy(db: PoolClient): Promise<RefundPolicy> {
  return (
    (
      await db.query<RefundPolicy>(`SELECT version,threshold,approver,delegate,allow_credit AS "allowCredit",allow_return AS "allowReturn",starts_on::text AS "startsOn",ends_on::text AS "endsOn"
    FROM billing.refund_policies ORDER BY version DESC LIMIT 1`)
    ).rows[0] ?? {
      version: 0,
      threshold: 0,
      allowCredit: true,
      allowReturn: true,
      approver: null,
      delegate: null,
      startsOn: null,
      endsOn: null,
    }
  );
}
export async function bankBoard(db: PoolClient, actor: string): Promise<BankBoard> {
  const receipts = (await db.query(receiptPositions + ' ORDER BY r.day DESC,r.at DESC,r.id')).rows;
  const allocations = (
    await db.query(`SELECT a.id,a.receipt,a.invoice,a.day::text,a.amount,a.reason,a.reverses,s.name,i.title,
    EXISTS(SELECT FROM billing.bank_allocations v WHERE (v.org,v.reverses)=(a.org,a.id)) AS reversed
    FROM billing.bank_allocations a JOIN billing.invoices i ON (i.org,i.id)=(a.org,a.invoice)
    JOIN school.students s ON (s.org,s.id)=(i.org,i.student) ORDER BY a.at,a.id`)
  ).rows;
  const dispositions = (
    await db.query(
      'SELECT id,receipt,kind,student,day::text,amount,reason FROM billing.bank_dispositions ORDER BY at,id',
    )
  ).rows;
  const lines = (
    await db.query(`SELECT l.id,l.channel,l.merchant,l.reference,l.issuer,l.cancel_key AS "cancelKey",l.payment_key AS "paymentKey",l.order_id AS "orderId",
    l.trade_day::text AS "tradeDay",l.due_day::text AS "dueDay",l.gross,l.fee,l.net,m.day::text,m.actual,m.bank_receipt AS "bankReceipt",m.bank_reference AS "bankReference",m.confirmed,m.invoice
    FROM billing.settlement_lines l LEFT JOIN LATERAL (SELECT * FROM billing.settlement_matches h WHERE (h.org,h.line)=(l.org,l.id)
      ORDER BY h.confirmed DESC,h.at DESC,h.id DESC LIMIT 1) m ON true ORDER BY l.trade_day DESC,l.at DESC,l.id`)
  ).rows;
  const postings = (
    await db.query(`SELECT e.invoice,e.reference,i.title,s.name,coalesce(e.business_day,(e.occurred_at AT TIME ZONE 'Asia/Seoul')::date)::text AS day,
    CASE WHEN e.kind='refund' THEN -e.amount ELSE e.amount END AS amount,i.merchant_mid AS merchant,e.method,e.evidence,e.payment_key AS "paymentKey"
    FROM billing.entries e JOIN billing.invoices i ON (i.org,i.id)=(e.org,e.invoice) JOIN school.students s ON (s.org,s.id)=(i.org,i.student)
    WHERE e.kind IN ('receipt','refund') AND (i.provider<>'manual' OR e.method='terminal') ORDER BY e.occurred_at DESC,e.invoice,e.reference`)
  ).rows;
  const invoices = (
    await db.query(`SELECT i.id,i.title,i.student,s.name,i.amount,i.provider,i.group_mode AS "groupMode",i.tuition IS NOT NULL AS tuition,
    coalesce((SELECT json_agg(json_build_object('id',part.id,'title',part.title,'amount',part.amount) ORDER BY part.id) FROM billing.invoice_group_items g
      JOIN billing.invoices part ON (part.org,part.id)=(g.org,g.invoice) WHERE (g.org,g.group_id)=(i.org,i.id) AND NOT g.released AND g.mode<>'statement'),'[]') AS items,
    coalesce(sum(e.amount) FILTER(WHERE e.kind='receipt'),0)::int AS received,coalesce(sum(e.amount) FILTER(WHERE e.kind='refund'),0)::int AS refunded
    FROM billing.invoices i JOIN school.students s ON (s.org,s.id)=(i.org,i.student) LEFT JOIN billing.entries e ON (e.org,e.invoice)=(i.org,i.id)
    WHERE NOT EXISTS(SELECT FROM billing.inactive_invoices x WHERE x.id=i.id)
    GROUP BY i.id,s.name ORDER BY i.issued_at DESC,i.id`)
  ).rows;
  const requests = (
    await db.query(`SELECT r.id,(r.at AT TIME ZONE 'Asia/Seoul')::date::text AS day,r.invoice,i.title,s.name,r.approver,r.actor AS owner,r.payment,r.snapshot,d.allowed,d.reason AS "decisionReason",
    d.actor AS "decidedBy",o.state FROM billing.refund_requests r JOIN billing.invoices i ON (i.org,i.id)=(r.org,r.invoice)
    JOIN school.students s ON (s.org,s.id)=(i.org,i.student) LEFT JOIN billing.refund_decisions d ON (d.org,d.request)=(r.org,r.id)
    LEFT JOIN billing.operations o ON (o.org,o.invoice,o.id)=(r.org,r.invoice,r.id) ORDER BY r.at DESC,r.id`)
  ).rows;
  const operators = (
    await db.query(`SELECT m.actor AS id,e.name FROM school.memberships m JOIN school.employees e USING(actor)
    WHERE m.org=current_setting('school.org') AND m.active AND m.role='operator' ORDER BY e.name,m.actor`)
  ).rows;
  const students = (await db.query('SELECT id,name FROM school.students ORDER BY name,id')).rows;
  return {
    receipts,
    allocations,
    dispositions,
    lines,
    postings,
    invoices,
    requests,
    operators,
    students,
    policy: await refundPolicy(db),
    actor,
  };
}
