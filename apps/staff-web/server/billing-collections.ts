import { resolveRefundTarget } from './billing-ledger.ts';
import { refundCalculation, checkPreviousRefunds, sameBasis } from './tuition-basis.ts';
import { savedMerchants } from './merchant-connections.ts';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import {
  collectionMethods,
  type CollectionMethod,
  type CollectionSettings,
  type DepositInstructions,
  type PaymentCommand,
} from '../shared/billing.ts';
import { isCalendarDay, isCommandId, seoulDay } from '../shared/school.ts';
import { hasMerchantRegistry, testMerchants } from './toss-merchants.ts';
import type { Order } from './payment-gateway.ts';

export async function collectionSettings(c: PoolClient): Promise<CollectionSettings> {
  const { rows } = await c.query<CollectionSettings & {org: string}>(
    `SELECT s.org,p.version,p.methods,p.allow_invoice_share AS "allowInvoiceShare",p.deposit,p.merchant_mid AS merchant
     FROM (SELECT current_setting('school.org') AS org) s LEFT JOIN LATERAL
     (SELECT * FROM billing.collection_settings WHERE org=s.org ORDER BY version DESC LIMIT 1) p ON true`,
  );
  const { org, merchant, ...settings } = rows[0];
  const current = settings.version ? settings : { version: 0, methods: [], allowInvoiceShare: true, deposit: null };
  const saved = await savedMerchants(c);
  if (!hasMerchantRegistry() && !saved.length) return current;
  const merchants = [
    ...testMerchants().filter((m) => m.org === org).map((m) => ({ value: m.mid, label: m.label })),
    ...saved.map((m) => ({ value: m.id, label: m.label })),
  ];
  return { ...current, merchant: merchants.some((m) => m.value === merchant) ? merchant : null, merchants };
}

function normalizeDeposit(value: DepositInstructions | null): DepositInstructions | null {
  if (value === null) return null;
  if (
    !value ||
    typeof value !== 'object' ||
    ![value.academy, value.bank, value.number, value.holder].every(
      (s) => typeof s === 'string' && s.trim() && s.length <= 60,
    ) ||
    !/^[0-9][0-9-]{4,30}[0-9]$/.test(value.number.trim())
  )
    throw new BadRequestException('학원명, 은행, 계좌번호와 예금주를 확인하세요.');
  return {
    academy: value.academy.trim(),
    bank: value.bank.trim(),
    number: value.number.trim(),
    holder: value.holder.trim(),
  };
}
function sameDeposit(a: DepositInstructions | null, b: DepositInstructions | null) {
  return (
    a?.academy === b?.academy && a?.bank === b?.bank && a?.number === b?.number && a?.holder === b?.holder
  );
}
export async function saveCollectionSettings(c: PoolClient, org: string, input: CollectionSettings) {
  if (
    !Number.isSafeInteger(input?.version) ||
    input.version < 0 ||
    (input.allowInvoiceShare !== undefined && typeof input.allowInvoiceShare !== 'boolean') ||
    !Array.isArray(input.methods) ||
    input.methods.length > 3 ||
    new Set(input.methods).size !== input.methods.length ||
    input.methods.some((m) => typeof m !== 'string' || !Object.hasOwn(collectionMethods, m))
  )
    throw new BadRequestException('수납 방식을 확인하세요.');
  const methods = (Object.keys(collectionMethods) as CollectionMethod[]).filter((m) =>
    input.methods.includes(m),
  );
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,29))', [org]);
  const current = await collectionSettings(c);
  const merchant = input.merchant === undefined ? current.merchant : input.merchant;
  if (merchant != null && !current.merchants?.some((m) => m.value === merchant))
    throw new BadRequestException('이 학원에 등록된 시험 상점을 선택하세요.');
  const allowInvoiceShare = input.allowInvoiceShare ?? current.allowInvoiceShare;
  const deposit = input.deposit === undefined ? current.deposit : normalizeDeposit(input.deposit);
  const shareChanged =
    allowInvoiceShare !== current.allowInvoiceShare ||
    !sameDeposit(deposit, current.deposit) ||
    methods.includes('bank') !== current.methods.includes('bank');
  if (current.methods.join() === methods.join() && !shareChanged && merchant === current.merchant) return current;
  if (current.version !== input.version)
    throw new ConflictException('수납 방식이 변경됐습니다. 다시 열어 확인하세요.');
  const version = current.version + 1;
  await c.query(
    `INSERT INTO billing.collection_settings(version,methods,allow_invoice_share,deposit,share_version,merchant_mid)
    VALUES($1,$2,$3,$4,CASE WHEN $5 THEN $1 ELSE coalesce(
      (SELECT share_version FROM billing.collection_settings WHERE org=$6 AND version=$7),0) END, CASE WHEN $8 THEN $9::text ELSE (SELECT merchant_mid FROM billing.collection_settings WHERE org=$6 AND version=$7) END)`,
    [
      version,
      methods,
      allowInvoiceShare,
      deposit,
      shareChanged,
      org,
      current.version,
      !!current.merchants,
      merchant ?? null,
    ],
  );
  return collectionSettings(c);
}

// orderFor holds this invoice's transaction lock. The operation, entry and audit commit together.
export async function recordCollection(c: PoolClient, order: Order, id: string, body: PaymentCommand) {
  if (
    !isCommandId(id) ||
    !body ||
    !['receipt', 'refund'].includes(body.kind) ||
    !Number.isSafeInteger(body.amount) ||
    body.amount <= 0 ||
    body.amount > order.amount ||
    body.paymentKey !== undefined
  )
    throw new BadRequestException('거래 종류와 금액을 확인하세요.');
  if (
    typeof body.method !== 'string' ||
    !Object.hasOwn(collectionMethods, body.method) ||
    typeof body.businessDay !== 'string' ||
    !isCalendarDay(body.businessDay) ||
    body.businessDay > seoulDay()
  )
    throw new BadRequestException('거래일과 수납 방식을 확인하세요.');
  if (body.evidence !== undefined && (typeof body.evidence !== 'string' || body.evidence.length > 80))
    throw new BadRequestException('거래 참조번호는 80자 이내로 입력하세요.');
  const targetItem = await resolveRefundTarget(c, order, body);
  const evidence = body.evidence?.trim() ?? '';
  const reason = body.kind === 'refund' && typeof body.reason === 'string' ? body.reason.trim() : '';
  if (body.kind === 'refund' && (!reason || reason.length > 120))
    throw new BadRequestException('환불 사유를 확인하세요.');
  const { rows } = await c.query(
    `SELECT e.kind,e.amount,e.method,e.business_day::text AS day,e.evidence,e.operation,o.reason,o.refund_basis,o.target_invoice
     FROM billing.entries e LEFT JOIN billing.operations o ON o.id=e.operation WHERE e.invoice=$1 AND e.kind<>'charge'`,
    [order.id],
  );
  const previous = rows.find((row) => row.operation === id);
  const receipts = rows.filter((row) => row.kind === 'receipt');
  const received = receipts.reduce((sum, row) => sum + row.amount, 0);
  const basis = refundCalculation(targetItem ?? {...order,amount:previous?.refund_basis?.paid ?? received}, body);
  if (previous) {
    if (
      previous.kind !== body.kind ||
      previous.amount !== body.amount ||
      previous.method !== body.method ||
      previous.day !== body.businessDay ||
      (previous.evidence ?? '') !== evidence ||
      previous.reason !== reason ||
      (previous.target_invoice ?? null) !== (targetItem?.id ?? null) ||
      !sameBasis(previous.refund_basis, basis)
    )
      throw new ConflictException('이미 다른 거래에 사용한 요청입니다.');
    return { state: 'done' };
  }
  if (body.kind === 'receipt' && body.amount !== order.amount && received + body.amount !== order.amount)
    throw new BadRequestException('남은 미수 전액을 확인하거나 입금 배분에서 부분 수납을 기록하세요.');
  const latestReceiptDay = receipts.reduce((day, row) => row.day > day ? row.day : day, '');
  const refunds = rows.filter((row) => row.kind === 'refund');
  const refunded = refunds.reduce((sum, row) => sum + row.amount, 0);
  const itemRefunded = targetItem
    ? refunds.filter((row) => row.target_invoice === targetItem.id).reduce((sum, row) => sum + row.amount, 0)
    : 0;
  checkPreviousRefunds(basis, targetItem ? itemRefunded : refunded);
  if (targetItem && body.amount > targetItem.amount - itemRefunded)
    throw new ConflictException('선택한 원 항목의 환불 가능액을 확인하세요.');
  if (
    body.kind === 'receipt'
      ? received + body.amount !== order.amount
      : body.amount > received - refunded || body.businessDay < latestReceiptDay
  )
    throw new ConflictException('수납 상태, 거래일과 환불 가능액을 확인하세요.');
  await c.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,29))', [order.org]);
  const settings = await collectionSettings(c);
  if (!settings.methods.includes(body.method) && !(body.kind === 'refund' && receipts.some((r) => r.amount > 0 && r.method === body.method)))
    throw new ConflictException('이 학원에서 사용하는 수납 방식을 선택하세요.');
  const key = 'manual-' + order.id;
  const operation = await c.query(
    'INSERT INTO billing.operations(id,org,invoice,kind,amount,reason,payment_key,refund_basis,target_invoice) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING',
    [id, order.org, order.id, body.kind, body.amount, reason, key, basis, targetItem?.id ?? null],
  );
  if (!operation.rowCount) throw new ConflictException('이미 다른 거래에 사용한 요청입니다.');
  await c.query(
    `INSERT INTO billing.entries(org,invoice,reference,kind,amount,payment_key,operation,occurred_at,method,business_day,evidence)
     VALUES($1,$2,$3,$4,$5,$6,$7,now(),$8,$9,NULLIF($10,''))`,
    [
      order.org,
      order.id,
      body.kind === 'receipt' ? 'receipt' : 'refund/' + id,
      body.kind,
      body.amount,
      key,
      id,
      body.method,
      body.businessDay,
      evidence,
    ],
  );
  await c.query("UPDATE billing.operations SET state='done' WHERE id=$1", [id]);
  return { state: 'done' };
}
