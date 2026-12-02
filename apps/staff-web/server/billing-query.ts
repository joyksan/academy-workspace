import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import writeExcelFile, { type SheetData } from 'write-excel-file/node';
import { collectionMethods, invoiceStates, type BillingReport, type InvoicePage, type InvoiceRow } from '../shared/billing.ts';
import { schoolPaymentConfiguration } from './payment-gateway.ts';
import { billingRange, isBillingDate, isBillingMonth } from '../shared/billing-period.ts';
import { seoulDay } from '../shared/school.ts';
import { uuid } from './billing-ledger.ts';
import { escapeLike, parseListParams, ValidationException } from './platform.ts';

const pageSize = 30;
const BILLING_SORTS = ['date', 'amount', 'student', 'title'] as const;
const entryDay = "coalesce(e.business_day,(e.occurred_at AT TIME ZONE 'Asia/Seoul')::date)";

function checkedRange(period: string) {
  const range = billingRange(period);
  if (!range) throw new BadRequestException('조회 기간을 확인하세요.');
  return range;
}
const issuedDay = "(i.issued_at AT TIME ZONE 'Asia/Seoul')::date";
const dateRange = "daterange($8::date,$9::date,'[]')";
const matchedDays = {
  issued: issuedDay,
  due: 'i.due_day',
  receipt: transactionDate('receipt'),
  refund: transactionDate('refund'),
};
function transactionDate(kind: 'receipt' | 'refund') {
  return `max(${entryDay}) FILTER (WHERE e.kind='${kind}' AND ${dateRange} @> ${entryDay})`;
}

const orders = (matchedDay = issuedDay) => `WITH orders AS (
  SELECT i.id,i.student,i.guardian,i.group_mode AS "groupMode",s.name AS "studentName",g.name AS "guardianName",i.title,i.amount,i.issued_at,i.due_day::text AS "dueDay",
    ${issuedDay}::text AS day, ${matchedDay} AS "matchedDay",
    coalesce(sum(e.amount) FILTER(WHERE e.kind='receipt'),0)::integer AS received,
    coalesce(sum(e.amount) FILTER(WHERE e.kind='refund'),0)::integer AS refunded,
    max(e.method) FILTER(WHERE e.kind='receipt') AS method,
    EXISTS(SELECT FROM billing.operations o WHERE o.invoice=i.id AND o.state='pending') AS pending
  FROM billing.invoices i JOIN school.students s ON (s.org,s.id)=(i.org,i.student)
  JOIN school.guardians g ON g.id=i.guardian
  LEFT JOIN billing.entries e ON e.invoice=i.id
  WHERE i.org=$1 AND i.provider=$4 AND NOT EXISTS(SELECT FROM billing.inactive_invoices WHERE id=i.id)
    AND ($2::text='' OR lower(i.title) LIKE '%'||$2||'%' ESCAPE '\\' OR lower(s.name||' '||s.id) LIKE '%'||$2||'%' ESCAPE '\\')
    AND ($3::uuid[] IS NULL OR i.id=ANY($3))
  GROUP BY i.id,s.name,g.name
), states AS (
  SELECT *,received<amount AND coalesce("dueDay"::date < (now() AT TIME ZONE 'Asia/Seoul')::date,false) AS overdue,
    CASE WHEN received=0 THEN 'unpaid' WHEN received<amount AND refunded=0 THEN 'partPaid' WHEN refunded=0 THEN 'paid'
         WHEN refunded<received THEN 'partial' ELSE 'refunded' END AS status FROM orders
)`;

export async function invoicePage(
  db: PoolClient,
  org: string,
  query: Partial<Record<'q' | 'page' | 'status' | 'student' | 'period' | 'dateBy' | 'sortBy' | 'sortDir' | 'limit', string>>,
): Promise<InvoicePage> {
  const { q = '', page = '1', status = '', student = '', period = 'all', dateBy = 'issued' } = query;
  if (typeof q !== 'string' || q.length > 200 || q.includes('\0') || typeof page !== 'string' || !/^[1-9]\d{0,5}$/.test(page))
    throw new ValidationException('검색어나 페이지를 확인하세요.', { q: '검색어나 페이지를 확인하세요.' });
  if (typeof student !== 'string' || student.length > 200)
    throw new ValidationException('학번을 확인하세요.', { student: '학번을 확인하세요.' });
  if (status && status !== 'overdue' && !Object.hasOwn(invoiceStates, status))
    throw new BadRequestException('청구 상태를 확인하세요.');
  const { from, to } = checkedRange(period);
  if (!isBillingDate(dateBy)) throw new BadRequestException('목록의 날짜 기준을 확인하세요.');
  const { sortBy, sortDir, limit } = parseListParams(query, {
    allowedSort: BILLING_SORTS,
    defaultSort: 'date',
    defaultDir: 'desc',
    defaultLimit: pageSize,
    maxLimit: 100,
  });
  const dir = sortDir === 'asc' ? 'ASC' : 'DESC';
  const orderExpr = (prefix: string) => {
    const p = prefix ? prefix + '.' : '';
    const qcol = prefix ? `${prefix}."matchedDay"` : '"matchedDay"';
    const scol = prefix ? `${prefix}."studentName"` : '"studentName"';
    if (sortBy === 'amount') return `${p}amount ${dir}, ${qcol} DESC, ${p}issued_at DESC, ${p}id`;
    if (sortBy === 'student') return `${scol} ${dir}, ${p}student ${dir}, ${qcol} DESC, ${p}id`;
    if (sortBy === 'title') return `${p}title ${dir}, ${qcol} DESC, ${p}issued_at DESC, ${p}id`;
    return `${qcol} ${dir}, ${p}issued_at ${dir}, ${p}id`;
  };
  const normalizedQ = q.trim().normalize('NFC');
  const like = escapeLike(normalizedQ.toLowerCase());
  const { provider } = await schoolPaymentConfiguration(db);
  const {
    rows: [result],
  } = await db.query<InvoicePage>(
    orders(matchedDays[dateBy]) +
      `,
    matching AS (SELECT * FROM states WHERE ($7='' OR student=$7) AND ${dateRange} @> "matchedDay"),
    page AS (SELECT * FROM matching WHERE $5='' OR status=$5 OR ($5='overdue' AND overdue)
      ORDER BY ${orderExpr('')} LIMIT ${limit + 1} OFFSET $6)
    SELECT json_build_object('all',count(*),'unpaid',count(*) FILTER(WHERE status='unpaid'),
      'paid',count(*) FILTER(WHERE status='paid'),'partPaid',count(*) FILTER(WHERE status='partPaid'),'partial',count(*) FILTER(WHERE status='partial'),
      'refunded',count(*) FILTER(WHERE status='refunded'),'overdue',count(*) FILTER(WHERE overdue)) AS counts,
      (SELECT coalesce(json_agg((to_jsonb(p)-'issued_at') || jsonb_build_object('notice',
        CASE WHEN n.invoice IS NOT NULL THEN jsonb_build_object('state',n.state,'provider',n.provider) END)
        ORDER BY ${orderExpr('p')}),'[]')
       FROM page p LEFT JOIN billing.notices n ON n.org=$1 AND n.invoice=p.id) AS rows
    FROM matching`,
    [org, like, null, provider, status, (Number(page) - 1) * limit, student, from, to],
  );
  return { ...result, provider, more: result.rows.length > limit, rows: result.rows.slice(0, limit) };
}

export async function billingReport(db: PoolClient, org: string, month?: string, period?: string): Promise<BillingReport> {
  if (month !== undefined && (typeof month !== 'string' || !isBillingMonth(month) || period !== undefined))
    throw new BadRequestException('조회할 월을 확인하세요.');
  const selected = period ?? month ?? seoulDay().slice(0, 7);
  const { from, to } = checkedRange(selected);
  const {
    rows: [report],
  } = await db.query<BillingReport>(
    `WITH movements AS (
    SELECT org,invoice,kind,amount,business_day,occurred_at FROM billing.entries WHERE org=$1 AND kind<>'charge'
    UNION ALL
    SELECT org,invoice,'charge',amount,day,NULL::timestamptz FROM billing.charge_movements WHERE org=$1
  ), days AS (
    SELECT ${entryDay}::text AS day,
      coalesce(sum(e.amount) FILTER(WHERE e.kind='charge'),0) AS charged,
      coalesce(sum(e.amount) FILTER(WHERE e.kind='receipt'),0) AS received,
      coalesce(sum(e.amount) FILTER(WHERE e.kind='refund'),0) AS refunded
    FROM movements e JOIN billing.invoices i ON i.id=e.invoice WHERE e.org=$1 AND i.provider=$3
      AND daterange($2::date,$4::date,'[]') @> ${entryDay} GROUP BY 1
  ) SELECT
    (SELECT coalesce(sum(i.amount-coalesce((SELECT sum(e.amount) FROM billing.entries e WHERE e.invoice=i.id AND e.kind='receipt'),0)),0)::float8 FROM billing.invoices i WHERE i.org=$1 AND i.provider=$3
      AND NOT EXISTS(SELECT FROM billing.inactive_invoices WHERE id=i.id)) AS outstanding,
    (SELECT coalesce(json_agg(to_jsonb(d)||jsonb_build_object('net',received-refunded) ORDER BY day DESC),'[]') FROM days d) AS days`,
    [org, from, (await schoolPaymentConfiguration(db)).provider, to],
  );
  const totals = { charged: 0, received: 0, refunded: 0, net: 0 };
  for (const day of report.days) {
    totals.charged += day.charged;
    totals.received += day.received;
    totals.refunded += day.refunded;
  }
  totals.net = totals.received - totals.refunded;
  return { ...report, month: isBillingMonth(selected) ? selected : '', totals };
}

export async function exportInvoices(db: PoolClient, org: string, ids: unknown) {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > pageSize ||
    !ids.every(uuid) ||
    new Set(ids).size !== ids.length
  )
    throw new BadRequestException('내보낼 청구를 다시 선택하세요.');
  const { rows } = await db.query<Omit<InvoiceRow, 'notice'>>(
    orders() + ' SELECT * FROM states ORDER BY issued_at DESC,id',
    [org, '', ids, (await schoolPaymentConfiguration(db)).provider],
  );
  if (rows.length !== ids.length) throw new NotFoundException('선택한 청구를 모두 열 수 없습니다.');
  const headers = [
    '청구 번호',
    '학생',
    '학번',
    '청구 항목',
    '발행일',
    '납부기한',
    '상태',
    '청구액',
    '수납액',
    '환불액',
    '순수납',
    '미수납',
    '수납 방식',
  ];
  const sheet: SheetData = [headers.map((value) => ({ type: String, value, fontWeight: 'bold' }))];
  for (const r of rows)
    sheet.push([
      ...[r.id, r.studentName, r.student, r.title, r.day, r.dueDay ?? '', invoiceStates[r.status]].map(
        (value) => ({ type: String, value }),
      ),
      ...[r.amount, r.received, r.refunded, r.received - r.refunded, r.amount - r.received].map((value) => ({
        type: Number,
        value,
        format: '#,##0',
      })),
      { type: String, value: r.method ? collectionMethods[r.method] : '' },
    ]);
  const file = await writeExcelFile(sheet, { sheet: '청구·수납', stickyRowsCount: 1 }).toBuffer();
  await db.query('INSERT INTO billing.exports(invoices) VALUES($1)', [ids]);
  return file;
}
