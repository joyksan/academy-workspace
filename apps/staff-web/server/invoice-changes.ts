import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { IssueInvoice } from '../shared/billing.ts';
import { issue, lockInvoice, orderFor, uuid } from './billing-ledger.ts';
import { changePayerLink, payerLinkContext } from './payer-links.ts';
import { schoolPaymentConfiguration, type Order, type PaymentGateway } from './payment-gateway.ts';
import { invoiceTuition, sameBasis } from './tuition-basis.ts';

function changeReason(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 120)
    throw new BadRequestException('변경 사유를 120자 이내로 입력하세요.');
  return value.trim();
}

export async function ensureUnpaid(c: PoolClient, gateway: PaymentGateway, order: Order) {
  const state = (
    await c.query(
      `SELECT EXISTS(SELECT FROM billing.entries WHERE invoice=$1 AND kind='receipt') AS paid,
      EXISTS(SELECT FROM billing.operations WHERE invoice=$1 AND state='pending') AS pending,
      EXISTS(SELECT FROM billing.notices WHERE invoice=$1 AND state IN ('requested','accepted')) AS sending`,
      [order.id],
    )
  ).rows[0];
  if (state.paid) throw new ConflictException('수납 이력이 있습니다. 반환할 금액은 환불로 기록하세요.');
  if (state.pending || state.sending)
    throw new ConflictException('처리 중인 거래 또는 안내의 결과를 먼저 확인하세요.');
  if (order.provider !== 'manual') {
    const payment = await gateway.read(order, c);
    if (payment && !['EXPIRED', 'ABORTED'].includes(payment.status))
      throw new ConflictException('PG에 진행 중이거나 승인된 결제가 있습니다. PG 대조를 확인하세요.');
  }
}

export async function revokeLink(c: PoolClient, order: Order, version?: number) {
  const link = await payerLinkContext(c, order);
  if (link.issued && (version === undefined || link.version === version))
    await changePayerLink(c, order, { version: link.version, action: 'revoke', command: randomUUID() });
}

export async function reviseInvoice(
  c: PoolClient,
  gateway: PaymentGateway,
  org: string,
  id: string,
  command: string,
  body: IssueInvoice & { reason: string },
) {
  const reason = changeReason(body?.reason);
  if (command === id) throw new BadRequestException('새 정정 요청 번호를 사용하세요.');
  for (const key of [id, command].sort()) await lockInvoice(c, key);
  await c.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,29))', [org]);
  const prior = (
    await c.query('SELECT * FROM billing.invoice_changes WHERE invoice=$1 OR command=$2', [id, command])
  ).rows[0];
  const source = (
    await c.query(
      'SELECT student,group_mode,title,amount,guardian,tuition,due_day::text FROM billing.invoices WHERE org=$1 AND id=$2 AND provider=$3',
      [org, id, (await schoolPaymentConfiguration(c)).provider],
    )
  ).rows[0];
  if (!source) throw new NotFoundException('이 청구를 열 수 없습니다.');
  if (prior) {
    if (prior.command !== command || prior.invoice !== id || prior.reason !== reason)
      throw new ConflictException('이미 변경한 청구입니다. 최신 내역을 확인하세요.');
    return issue(c, org, source.student, command, body); // validates the stored replacement on replay
  }
  if (source.group_mode) throw new ConflictException('묶음을 해제한 뒤 원 청구를 수정하세요.');
  const order = await orderFor(c, id, source.student);
  if ((await c.query('SELECT FROM billing.invoices WHERE id=$1', [command])).rowCount)
    throw new ConflictException('이미 사용한 청구 번호입니다.');
  if (
    typeof body.title === 'string' &&
    source.title === body.title.trim() &&
    source.amount === body.amount &&
    source.guardian === body.guardian &&
    source.due_day === (body.dueDay ?? null) &&
    sameBasis(source.tuition, invoiceTuition(body))
  )
    throw new BadRequestException('변경할 항목을 입력하세요.');
  await ensureUnpaid(c, gateway, order);
  await issue(c, org, source.student, command, body, order);
  await revokeLink(c, order);
  const change = await c.query(
    `INSERT INTO billing.invoice_changes(command,org,invoice,replacement,reason)
     VALUES($1,$2,$3,$1,$4) ON CONFLICT DO NOTHING`,
    [command, org, id, reason],
  );
  if (!change.rowCount) throw new ConflictException('이미 사용한 변경 요청 번호입니다.');
  return { id: command };
}

export async function releaseGroup(
  c: PoolClient,
  gateway: PaymentGateway,
  org: string,
  id: string,
  command: string,
  body: { reason: string },
) {
  const reason = changeReason(body?.reason);
  if (!uuid(id) || !uuid(command)) throw new BadRequestException('청구 묶기 요청 번호를 확인하세요.');
  const { rows } = await c.query<Order & { mode: string; statement_link: number | null }>(
    `SELECT i.id,i.org,i.student,i.amount,i.provider,i.merchant_mid AS merchant,g.mode,k.statement_link
     FROM billing.invoice_groups g JOIN billing.invoice_group_items k ON k.group_id=g.id
     JOIN billing.invoices i ON i.id=k.invoice WHERE g.id=$1 AND g.org=$2`,
    [id, org],
  );
  if (!rows.length) throw new NotFoundException('이 청구 묶음을 열 수 없습니다.');
  for (const key of [...new Set([command, id, ...rows.map((r) => r.id)])].sort()) await lockInvoice(c, key);
  await c.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,29))', [org]);
  if (rows[0].provider !== (await schoolPaymentConfiguration(c)).provider)
    throw new NotFoundException('이 청구 묶음을 열 수 없습니다.');
  const prior = (
    await c.query('SELECT * FROM billing.invoice_changes WHERE group_id=$1 OR command=$2', [id, command])
  ).rows[0];
  if (prior) {
    if (prior.group_id === id && prior.command === command && prior.reason === reason) return { id };
    throw new ConflictException('이미 처리한 요청입니다. 최신 내역을 확인하세요.');
  }
  const mode = rows[0].mode;
  if (mode === 'statement') {
    for (const row of rows) if (row.statement_link !== null) await revokeLink(c, row, row.statement_link);
  } else {
    const order = await orderFor(c, id, rows[0].student);
    await ensureUnpaid(c, gateway, order);
    await revokeLink(c, order);
  }
  const change = await c.query(
    `INSERT INTO billing.invoice_changes(command,org,group_id,group_mode,reason)
     VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
    [command, org, id, mode, reason],
  );
  if (!change.rowCount) throw new ConflictException('이미 사용한 변경 요청 번호입니다.');
  await c.query('UPDATE billing.invoice_group_items SET released=true WHERE group_id=$1', [id]);
  return { id };
}
