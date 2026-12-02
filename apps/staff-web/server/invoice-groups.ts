import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  groupModes,
  maxInvoiceAmount,
  type GroupCommand,
  type GroupItem,
  type GroupResult,
} from '../shared/billing.ts';
import { isCalendarDay, isCommandId } from '../shared/school.ts';
import { lockInvoice } from './billing-ledger.ts';
import { changePayerLink, payerLinkContext } from './payer-links.ts';
import { schoolPaymentConfiguration, type Order, type PaymentGateway } from './payment-gateway.ts';

type Source = Order &
  GroupItem & {
    guardian: string;
    group_mode: string | null;
    used: boolean;
    paid: boolean;
    pending: boolean;
    noticePending: boolean;
  };
function validate(id: string, body: GroupCommand) {
  if (
    !isCommandId(id) ||
    !body ||
    !Object.hasOwn(groupModes, body.mode) ||
    !Array.isArray(body.ids) ||
    body.ids.length < 2 ||
    body.ids.length > 30 ||
    !body.ids.every(isCommandId) ||
    new Set(body.ids).size !== body.ids.length ||
    body.ids.includes(id) ||
    typeof body.title !== 'string' ||
    !body.title.trim() ||
    body.title.trim().length > 80 ||
    typeof body.reason !== 'string' ||
    body.reason.trim().length > 120 ||
    (body.mode === 'reissue' && !body.reason.trim()) ||
    (body.dueDay !== null && (typeof body.dueDay !== 'string' || !isCalendarDay(body.dueDay))) ||
    typeof body.withLinks !== 'boolean' ||
    (body.withLinks && body.mode !== 'statement')
  )
    throw new BadRequestException('선택한 청구와 묶는 방식을 확인하세요.');
}

export async function groupInvoices(
  db: PoolClient,
  gateway: PaymentGateway,
  org: string,
  id: string,
  body: GroupCommand,
): Promise<GroupResult> {
  validate(id, body);
  const ids = [...body.ids].sort();
  const { mode, withLinks, dueDay } = body;
  const title = body.title.trim(),
    reason = body.reason.trim();
  for (const key of [...ids, id].sort()) await lockInvoice(db, key);
  await db.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,29))', [org]);
  const { rows } = await db.query<Source>(
    `SELECT i.id,i.org,i.student,i.guardian,i.amount,i.provider,i.merchant_mid AS merchant,i.title,i.due_day::text AS "dueDay",i.group_mode,
       EXISTS(SELECT FROM billing.inactive_invoices WHERE id=i.id) AS used,
       EXISTS(SELECT FROM billing.entries WHERE invoice=i.id AND kind='receipt') AS paid,
       EXISTS(SELECT FROM billing.operations WHERE invoice=i.id AND state='pending') AS pending,
       EXISTS(SELECT FROM billing.notices WHERE invoice=i.id AND state IN ('requested','accepted')) AS "noticePending"
     FROM billing.invoices i WHERE i.org=$1 AND i.id=ANY($2::uuid[]) AND i.provider=$3 ORDER BY i.issued_at,i.id`,
    [org, ids, (await schoolPaymentConfiguration(db)).provider],
  );
  if (rows.length !== ids.length) throw new NotFoundException('선택한 청구를 모두 열 수 없습니다.');
  const first = rows[0];
  if (
    rows.some(
      (r) =>
        r.student !== first.student ||
        r.guardian !== first.guardian ||
        (mode !== 'statement' && r.merchant !== first.merchant),
    )
  )
    throw new ConflictException(
      '학생과 청구 수신 보호자를 확인하세요. 합산 납부와 재발행은 같은 상점의 청구만 선택할 수 있습니다.',
    );
  const items = rows.map(({ id, title, amount, dueDay }) => ({ id, title, amount, dueDay }));
  const result: GroupResult = { id, student: first.student, items };
  const previous = (
    await db.query(
      `SELECT mode,title,reason,due_day::text,with_links,
    ARRAY(SELECT invoice::text FROM billing.invoice_group_items WHERE group_id=g.id ORDER BY invoice) AS ids
    FROM billing.invoice_groups g WHERE id=$1`,
      [id],
    )
  ).rows[0];
  if (previous) {
    if (
      previous.mode !== mode ||
      previous.title !== title ||
      previous.reason !== reason ||
      previous.due_day !== dueDay ||
      previous.with_links !== withLinks ||
      previous.ids.join() !== ids.join()
    )
      throw new ConflictException('다른 청구 묶기에 사용한 요청 번호입니다.');
    return result;
  }
  if ((await db.query('SELECT FROM billing.invoices WHERE id=$1', [id])).rowCount)
    throw new ConflictException('이미 사용한 청구 번호입니다.');
  if (rows.some((r) => r.used || r.paid || r.pending || r.group_mode))
    throw new ConflictException(
      '이미 묶였거나 거래가 진행된 청구가 있습니다. 미납 원 청구를 다시 선택하세요.',
    );
  if (mode !== 'statement' && rows.some((r) => r.noticePending))
    throw new ConflictException('발송 중인 청구 안내가 있습니다. 안내 결과를 확인한 뒤 다시 시도하세요.');
  if (
    !(await db.query('SELECT billing.lock_recipient($1,$2) AS valid', [first.student, first.guardian]))
      .rows[0].valid
  )
    throw new ConflictException('현재 청구를 받을 수 있는 보호자를 확인하세요.');
  const total = items.reduce((n, i) => n + i.amount, 0);
  if (mode !== 'statement' && total > maxInvoiceAmount)
    throw new BadRequestException('합계가 한 건의 청구 한도를 넘습니다.');
  if (mode !== 'statement' && first.provider !== 'manual') {
    for (const r of rows) {
      const payment = await gateway.read(r, db);
      if (payment && !['EXPIRED', 'ABORTED'].includes(payment.status))
        throw new ConflictException('결제 진행 또는 승인 내역이 있습니다. 원 청구에서 PG 대조를 확인하세요.');
    }
  }
  const inserted = await db.query(
    `INSERT INTO billing.invoice_groups(id,org,mode,title,reason,due_day,with_links)
     VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
    [id, org, mode, title, reason, dueDay, withLinks],
  );
  if (!inserted.rowCount) throw new ConflictException('청구 묶기 요청 번호를 다시 확인하세요.');
  const statementLinks = new Map<string, number>();
  for (const r of rows) {
    if (withLinks || mode !== 'statement') {
      const link = await payerLinkContext(db, r);
      if (withLinks || link.issued) {
        const changed = await changePayerLink(db, r, {
          version: link.version,
          command: randomUUID(),
          action: withLinks ? 'issue' : 'revoke',
        });
        if (withLinks) {
          if (!changed.token || !changed.active)
            throw new ConflictException('각 청구의 대납 설정을 확인하세요.');
          (result.links ??= {})[r.id] = changed.token;
          statementLinks.set(r.id, changed.version);
        }
      }
    }
  }
  await db.query(
    `INSERT INTO billing.invoice_group_items(org,group_id,mode,invoice,statement_link)
    SELECT $1,$2,$3,item.invoice,item.version FROM unnest($4::uuid[],$5::int[]) AS item(invoice,version)`,
    [org, id, mode, ids, ids.map(invoice => statementLinks.get(invoice) ?? null)],
  );
  if (mode !== 'statement') {
    const posted = await db.query(
      `INSERT INTO billing.invoices(id,org,student,title,guardian,amount,provider,due_day,merchant_mid,group_mode)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`,
      [id, org, first.student, title, first.guardian, total, first.provider, dueDay, first.merchant, mode],
    );
    if (!posted.rowCount) throw new ConflictException('이미 사용한 청구 번호입니다.');
  }
  return result;
}
