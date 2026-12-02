import { BadRequestException, ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { isCommandId } from '../shared/school.ts';
import { orderFor } from './billing-ledger.ts';
import { PaymentGateway, uncertain } from './payment-gateway.ts';
import { financeConflict, financeMissing, financeText } from './supplier-accounts.ts';

export async function readVouchers(db: PoolClient, source: string) {
  return (
    await db.query(
      `SELECT id,version,kind,state,provider,request_ref AS "requestRef",result_ref AS "resultRef",reason,at
    FROM billing.voucher_history WHERE source=$1 ORDER BY at DESC,version DESC`,
      [source],
    )
  ).rows;
}
export async function saveVoucher(
  db: PoolClient,
  gateway: PaymentGateway,
  actor: string,
  key: string,
  b: Record<string, unknown>,
  invoice: string | null,
) {
  if (!isCommandId(key)) throw new BadRequestException('증빙 요청을 확인하세요.');
  const previous = (
    await db.query(
      'SELECT id,version,actor=$2 AND input=$3::jsonb AS same FROM billing.voucher_history WHERE command=$1',
      [key, actor, b],
    )
  ).rows[0];
  if (previous) {
    if (!previous.same) throw financeConflict();
    return { id: previous.id, version: previous.version };
  }
  const source = financeText(b.source, '원장 번호', false, 1024);
  const prior = isCommandId(b.id)
    ? (
        await db.query(
          `SELECT * FROM billing.voucher_history WHERE id=$1 AND source=$2 ORDER BY version DESC LIMIT 1`,
          [b.id, source],
        )
      ).rows[0]
    : null;
  if (b.id && !prior) throw financeMissing();
  if ((prior?.version ?? 0) !== b.expected) throw financeConflict();
  const id = prior?.id ?? randomUUID(),
    kind = prior?.kind ?? b.kind,
    provider = prior?.provider ?? financeText(b.provider, '공급자');
  const requestRef = prior?.request_ref ?? financeText(b.requestRef, '공급자 요청 번호');
  const reason = financeText(b.reason, '발급·정정 사유');
  if (!['현금영수증', '계산서', '세금계산서', '지출 증빙'].includes(kind))
    throw new BadRequestException('증빙 종류를 선택하세요.');
  let state = b.state,
    resultRef = financeText(b.resultRef, '공급자 결과 번호', true);
  const order = provider === 'toss-test' && invoice ? await orderFor(db, invoice) : null;
  const entry =
    order?.provider === 'toss-test'
      ? (
          await db.query(
            "SELECT payment_key FROM billing.entries WHERE invoice=$1 AND kind='receipt' AND payment_key IS NOT NULL ORDER BY occurred_at LIMIT 1",
            [invoice],
          )
        ).rows[0]
      : null;
  if (provider === 'toss-test' && (!order || !entry || kind !== '현금영수증'))
    throw new BadRequestException('토스 수납과 현금영수증 종류를 확인하세요.');
  if (!prior) {
    if (state !== 'requested') throw new BadRequestException('발급 요청을 먼저 기록하세요.');
    if (
      (
        await db.query(
          'SELECT FROM billing.voucher_history WHERE provider=$1 AND request_ref=$2 AND version=1',
          [provider, requestRef],
        )
      ).rowCount
    )
      throw new ConflictException('이미 등록한 공급자 요청 번호입니다.');
  } else if (provider === 'toss-test') {
    if (!order || !entry || b.action !== 'lookup')
      throw new BadRequestException('토스의 기존 거래를 조회하세요.');
    const result = await gateway.toss.readByPaymentKey(order, entry.payment_key);
    if (!result || result.orderId !== invoice || result.paymentKey !== entry.payment_key)
      throw uncertain();
    const receipt = result.cashReceipts?.find((r) => r.receiptKey === requestRef);
    if (!receipt || receipt.issueStatus === 'IN_PROGRESS')
      return { id, version: prior.version, state: prior.state };
    if (!['FAILED', 'COMPLETED'].includes(receipt.issueStatus)) throw uncertain();
    state =
      receipt.issueStatus === 'FAILED'
        ? 'failed'
        : receipt.transactionType === 'CANCEL'
          ? 'cancelled'
          : 'issued';
    resultRef = financeText(receipt.issueNumber || receipt.receiptKey, '공급자 결과 번호');
    if (state === prior.state && resultRef === prior.result_ref)
      return { id, version: prior.version, state };
  } else if (!['issued', 'cancelled', 'failed'].includes(String(state)) || !resultRef) {
    throw new BadRequestException('확인한 공급자 결과와 결과 번호를 입력하세요.');
  }
  if (prior && (prior.state === 'cancelled' || (prior.state === 'issued' && state === 'failed')))
    throw financeConflict();
  const version = (prior?.version ?? 0) + 1;
  await db.query(
    `INSERT INTO billing.voucher_history(id,version,source,kind,state,provider,request_ref,result_ref,reason,command,input)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [id, version, source, kind, state, provider, requestRef, resultRef, reason, key, b],
  );
  return { id, version, state };
}
