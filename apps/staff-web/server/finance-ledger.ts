import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Param,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { isCommandId, calendarMonthRange, seoulDay } from '../shared/school.ts';
import { isBillingMonth } from '../shared/billing-period.ts';
import { PaymentGateway } from './payment-gateway.ts';
import { openDay } from './bank-reconciliation-payments.ts';
import { readVouchers, saveVoucher } from './finance-vouchers.ts';
import type { FinanceRow } from '../shared/supplier-ledger.ts';
import { readSupplierReturnCredit, saveSupplierReturnCredit } from './supplier-return-credit.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import {
  financeConflict,
  financeDay,
  financeInteger,
  financeMissing,
  financeText,
  supplierBills,
  supplierCommand,
  supplierDetail,
} from './supplier-accounts.ts';

// Receipt allocations change the payer's invoice balance; the single bank deposit supplies the cash date.
const movements = `SELECT concat('tuition/',m.invoice,'/',m.reference,'/',coalesce(m.item::text,'')) AS id,
  m.day,CASE WHEN m.kind='refund' THEN '환불' ELSE '수납' END AS kind,coalesce(i.title,doc.title) AS label,
  m.reference,coalesce(cl.campus,'') AS campus,coalesce(cl.name,'') AS subject,
  greatest(m.net,0)::bigint AS income,greatest(-m.net,0)::bigint AS expense,NULL::uuid AS bill,m.invoice,doc.student
  FROM billing.settlement_movements m JOIN billing.invoices doc ON (doc.org,doc.id)=(m.org,m.invoice)
  LEFT JOIN billing.invoices i ON (i.org,i.id)=(m.org,m.item)
  LEFT JOIN LATERAL (SELECT class_id FROM billing.settlement_allocations sa WHERE (sa.org,sa.invoice)=(m.org,m.item)
    ORDER BY version DESC LIMIT 1) alloc ON true
  LEFT JOIN billing.fee_occurrences fo ON (fo.org,fo.invoice)=(m.org,m.item)
  LEFT JOIN school.classes cl ON (cl.org,cl.id)=(m.org,coalesce(alloc.class_id,fo.class_id))
  WHERE NOT (m.kind='receipt' AND m.reference LIKE 'bank/%')
  UNION ALL SELECT 'supplier/'||e.command,e.day,CASE WHEN cash<0 THEN '거래처 지급' ELSE '거래처 환급' END,
    b.supplier||' · '||b.document,e.reference,b.campus,b.subject,greatest(cash,0),greatest(-cash,0),e.bill,NULL,NULL
    FROM billing.supplier_events e JOIN billing.supplier_bills b ON (b.org,b.id)=(e.org,e.bill) WHERE cash<>0
  UNION ALL SELECT 'expense/'||id,day,CASE WHEN amount>0 THEN '지출' ELSE '지출 정정' END,label,evidence,campus,subject,
    greatest(-amount,0),greatest(amount,0),NULL,NULL,NULL FROM billing.cash_expenses
  UNION ALL SELECT source,day,'입금 대사',label,source,'','',income,expense,NULL,NULL,NULL FROM billing.bank_cash_movements`;
export async function readCashLedger(
  db: PoolClient,
  from: string,
  to: string,
  campus = '',
  unassignedOnly = false,
  subject = '',
) {
  const all = await db.query<FinanceRow & { opening: string }>(
    `WITH entries AS (${movements}), scoped AS
    (SELECT * FROM entries WHERE day<=$2 AND ($3='' OR campus=$3) AND (NOT $4::boolean OR campus='') AND ($5='' OR subject=$5)), opening AS
    (SELECT coalesce(sum(income-expense),0) AS opening FROM scoped WHERE day<$1)
    SELECT s.id,s.day::text,s.kind,s.label,s.reference,s.campus,s.subject,s.income::float8,s.expense::float8,s.bill,s.invoice,s.student,o.opening
    FROM opening o LEFT JOIN scoped s ON s.day >= $1 ORDER BY s.day,s.id`,
    [from, to, campus, unassignedOnly, subject],
  );
  const rows = all.rows.filter((r) => r.id).map(({ opening, ...row }) => row);
  const opening = Number(all.rows[0]?.opening ?? 0);
  const income = rows.reduce((value, row) => value + row.income, 0);
  const expense = rows.reduce((value, row) => value + row.expense, 0);
  return { from, to, opening, income, expense, closing: opening + income - expense, rows };
}
export async function ledgerSource(db: PoolClient, source: string) {
  if (source.startsWith('supplier-bill/')) {
    const { bill } = await supplierDetail(db, source.slice('supplier-bill/'.length));
    return { invoice: null, source: bill.id };
  }
  const result = (
    await db.query(
      `WITH entries AS (${movements}) SELECT invoice,id AS source FROM entries WHERE id=$1`,
      [source],
    )
  ).rows[0];
  if (!result) throw financeMissing();
  return result;
}
async function accrualLedger(db: PoolClient, from: string, to: string, campus: string, subject: string) {
  const rows = (
    await db.query(
      `WITH purchases AS (SELECT e.*,total.face-coalesce(lag(total.face) OVER(PARTITION BY org,bill ORDER BY version),0) AS amount
    FROM billing.supplier_events e CROSS JOIN LATERAL (SELECT sum((i->>'price')::bigint*(i->>'billed')::int) AS face
      FROM jsonb_array_elements(e.state->'items') i) total WHERE kind IN ('open','revise')),
    combined AS (SELECT m.day,m.invoice,i.student,i.title AS label,m.source AS reference,
      coalesce(cl.campus,'') AS campus,coalesce(cl.name,'') AS subject,m.amount AS sale,0 AS purchase,NULL::uuid AS bill
      FROM billing.charge_movements m JOIN billing.invoices i ON (i.org,i.id)=(m.org,m.invoice)
      LEFT JOIN LATERAL (SELECT class_id FROM billing.settlement_allocations a WHERE (a.org,a.invoice)=(i.org,i.id) ORDER BY version DESC LIMIT 1) alloc ON true
      LEFT JOIN billing.fee_occurrences fo ON (fo.org,fo.invoice)=(m.org,m.invoice)
      LEFT JOIN school.classes cl ON (cl.org,cl.id)=(i.org,coalesce(alloc.class_id,fo.class_id))
      UNION ALL SELECT p.day,NULL,NULL,b.supplier||' · '||b.document,p.reference,b.campus,b.subject,0,p.amount,p.bill
      FROM purchases p JOIN billing.supplier_bills b ON (b.org,b.id)=(p.org,p.bill) WHERE p.amount<>0)
    SELECT day::text,invoice,student,label,reference,campus,subject,sale::float8,purchase::float8,bill FROM combined
    WHERE day BETWEEN $1 AND $2 AND ($3='' OR campus=$3) AND ($4='' OR subject=$4) ORDER BY day,label,reference,invoice,bill`,
      [from, to, campus, subject],
    )
  ).rows;
  return {
    rows,
    sales: rows.reduce((n, r) => n + r.sale, 0),
    purchases: rows.reduce((n, r) => n + r.purchase, 0),
  };
}
async function postExpense(
  db: PoolClient,
  org: string,
  actor: string,
  key: string,
  input: Record<string, unknown>,
) {
  if (!isCommandId(key) || !input) throw new BadRequestException('지출 요청 번호를 확인하세요.');
  const day = financeDay(input.day),
    evidence = financeText(input.evidence, '지급 증빙'),
    label = financeText(input.label, '지출 내용');
  const reversal = input.reversed || null,
    claim = input.claim || null;
  if ((reversal && !isCommandId(reversal)) || (claim && !isCommandId(claim)) || (reversal && claim))
    throw financeMissing();
  let amount = financeInteger(input.amount),
    campus = financeText(input.campus, '지점', true),
    subject = financeText(input.subject, '과목', true);
  if (reversal) {
    const prior = (
      await db.query('SELECT amount,campus,subject,day::text FROM billing.cash_expenses WHERE id=$1', [
        reversal,
      ])
    ).rows[0];
    if (!prior || prior.amount !== amount || prior.day > day) throw financeConflict();
    amount = -prior.amount;
    campus = prior.campus;
    subject = prior.subject;
  }
  const replay = (
    await db.query(
      `SELECT actor=$2 AND (day,evidence,label,amount,campus,subject)=($3::date,$4,$5,$6,$7,$8)
    AND reversed IS NOT DISTINCT FROM $9::uuid AND claim IS NOT DISTINCT FROM $10::uuid AS same FROM billing.cash_expenses WHERE id=$1`,
      [key, actor, day, evidence, label, amount, campus, subject, reversal, claim],
    )
  ).rows[0];
  if (replay) {
    if (!replay.same) throw financeConflict();
    return { id: key };
  }
  await openDay(db, org, day);
  if (
    claim &&
    !(
      await db.query(
        'SELECT FROM school.personnel_approved_expenses WHERE id=$1 AND amount=$2 AND day<=$3',
        [claim, amount, day],
      )
    ).rowCount
  )
    throw new ConflictException('승인된 지출 원본의 금액과 날짜를 확인하세요.');
  if (
    (
      await db.query(
        `SELECT FROM billing.cash_expenses e WHERE reversed=$1 OR
        (claim=$2 AND NOT EXISTS(SELECT FROM billing.cash_expenses r WHERE (r.org,r.reversed)=(e.org,e.id))) OR
        (reversed IS NULL AND evidence=$3 AND $1::uuid IS NULL)`,
        [reversal, claim, evidence],
      )
    ).rowCount
  )
    throw new ConflictException('이미 지급 또는 정정한 원본입니다.');
  await db.query(
    'INSERT INTO billing.cash_expenses(id,day,evidence,label,amount,campus,subject,reversed,claim) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [key, day, evidence, label, amount, campus, subject, reversal, claim],
  );
  return { id: key };
}
@Controller('api/school/:org/finance-ledger')
@UseGuards(SchoolGuard)
export class FinanceLedgerController {
  constructor(
    private readonly school: SchoolStore,
    private readonly gateway: PaymentGateway,
  ) {}
  @Get('vouchers')
  @Header('Cache-Control', 'private, no-store')
  vouchers(@Req() req: StaffRequest, @Param('org') org: string, @Query('source') source: string) {
    return this.run(req, org, false, async (db) => {
      await ledgerSource(db, financeText(source, '원장 번호', false, 1024));
      return readVouchers(db, source);
    });
  }
  @Put('vouchers/commands/:key')
  voucher(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('key') key: string,
    @Body() b: Record<string, unknown>,
  ) {
    return this.run(req, org, true, async (db, actor) => {
      const target = await ledgerSource(db, financeText(b?.source, '원장 번호', false, 1024));
      return saveVoucher(db, this.gateway, actor, key, b, target.invoice);
    });
  }
  private run<T>(
    req: StaffRequest,
    org: string,
    write: boolean,
    job: (db: PoolClient, actor: string) => Promise<T>,
    compareStock = false,
  ) {
    return this.school.scope(
      req.authId,
      org,
      async (db, m) => {
        if (m.role !== 'operator') throw new ForbiddenException('재무 원장 권한이 필요합니다.');
        if (compareStock) await db.query("SELECT pg_advisory_xact_lock(hashtextextended('textbook-stock/' || $1,0))", [org]);
        if (write) await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,72))', [org]);
        return job(db, m.actor);
      },
      req.requestId,
    );
  }
  @Get('suppliers')
  @Header('Cache-Control', 'private, no-store')
  bills(@Req() r: StaffRequest, @Param('org') org: string) {
    return this.run(r, org, false, supplierBills);
  }
  @Get('suppliers/:id')
  @Header('Cache-Control', 'private, no-store')
  detail(@Req() r: StaffRequest, @Param('org') org: string, @Param('id') id: string) {
    return this.run(r, org, false, (db) => supplierDetail(db, id));
  }
  @Get('suppliers/:bill/return-credits')
  @Header('Cache-Control', 'private, no-store')
  credits(@Req() r: StaffRequest, @Param('org') org: string, @Param('bill') bill: string) {
    if (!isCommandId(bill)) throw financeMissing();
    return this.run(r, org, false, (db) => readSupplierReturnCredit(db, bill));
  }
  @Put('suppliers/:bill/return-credits/:key')
  saveCredit(@Req() r: StaffRequest, @Param('org') org: string, @Param('bill') bill: string,
    @Param('key') key: string, @Body() body: Record<string, unknown>) {
    if (!isCommandId(bill)) throw financeMissing();
    const sent = body?.sent;
    if (!isCommandId(key) || typeof sent !== 'string' || !isCommandId(sent))
      throw new BadRequestException('반품과 증빙 번호를 확인하세요.');
    const version = financeInteger(body.version), lineNumber = financeInteger(body.lineNumber);
    const day = financeDay(body.day);
    if (day > seoulDay()) throw new BadRequestException('받은 문서의 날짜를 확인하세요.');
    if (lineNumber > 100) throw new BadRequestException('명세 항목을 확인하세요.');
    return this.run(r, org, true, (db, actor) => saveSupplierReturnCredit(db, bill, key, actor, {
      sent, version, lineNumber,
      document: financeText(body.document, '공급사 차감 문서 번호', false, 100),
      day, amount: financeInteger(body.amount),
      note: financeText(body.note, '공급사 차감 근거', false, 200),
    }), true);
  }
  @Put('supplier-commands/:key')
  command(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('key') key: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.run(r, org, true, (db, actor) => supplierCommand(db, org, actor, key, body), true);
  }
  @Get('periods/:month')
  @Header('Cache-Control', 'private, no-store')
  ledger(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('month') month: string,
    @Query('campus') campus = '',
    @Query('subject') subject = '',
  ) {
    if (!isBillingMonth(month)) throw new BadRequestException('조회할 월을 선택하세요.');
    const { from, to } = calendarMonthRange(month);
    return this.run(r, org, false, (db) =>
      readCashLedger(
        db,
        from,
        to,
        financeText(campus, '지점', true),
        false,
        financeText(subject, '과목', true),
      ),
    );
  }
  @Get('accruals/:month')
  @Header('Cache-Control', 'private, no-store')
  accruals(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('month') month: string,
    @Query('campus') campus = '',
    @Query('subject') subject = '',
  ) {
    if (!isBillingMonth(month)) throw new BadRequestException('조회할 월을 선택하세요.');
    const { from, to } = calendarMonthRange(month);
    return this.run(req, org, false, (db) =>
      accrualLedger(db, from, to, financeText(campus, '지점', true), financeText(subject, '과목', true)),
    );
  }
  @Put('expenses/:key')
  expense(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('key') key: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.run(r, org, true, (db, actor) => postExpense(db, org, actor, key, body));
  }
}
