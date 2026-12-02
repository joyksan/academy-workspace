import { ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { FeeSnapshot } from '../shared/rate-policy.ts';
import { isCommandId, seoulDay } from '../shared/school.ts';
import { orderFor, issue } from './billing-ledger.ts';
import { ensureUnpaid, revokeLink } from './invoice-changes.ts';
import type { PaymentGateway } from './payment-gateway.ts';
import {
  feeConflict,
  feeInvalid,
  feeText,
  grantFeeCredit,
  lockFeeStudent,
} from './rate-policy-credit.ts';
import { feeDay, feeDigest } from './rate-policy-preview.ts';
import { lockTimetable } from './student-timetable.ts';

export async function feeReview(db: PoolClient, org: string, id: string) {
  if (!isCommandId(id)) throw feeInvalid();
  const row = (
    await db.query<{ snapshot: FeeSnapshot; invoice: string | null; guardian: string; voided: boolean }>(
      `SELECT o.snapshot,o.invoice,o.guardian,
 EXISTS(SELECT FROM billing.fee_voids v WHERE(v.org,v.occurrence)=(o.org,o.id)) voided FROM billing.fee_occurrences o WHERE o.org=$1 AND o.id=$2`,
      [org, id],
    )
  ).rows[0];
  if (!row) throw new NotFoundException('청구의 적용 근거를 확인하세요.');
  const s = row.snapshot;
  const decisions = (
    await db.query<{ decision: string; case_id: string; policy: string; version: number }>(
      `SELECT d.decision,d.case_id,d.policy,d.version FROM
 (SELECT DISTINCT ON (x.decision) x.* FROM school.evidence_decisions x WHERE x.org=$1 AND x.student=$2 AND x.kind='scholarship' ORDER BY x.decision,x.version DESC) d
 WHERE d.state='approved' AND d.basis=(SELECT max(r.version) FROM school.evidence_revisions r WHERE (r.org,r.case_id)=(d.org,d.case_id)) AND $3 BETWEEN d.starts_on AND d.ends_on
 AND ((d.invoice IS NOT NULL AND d.invoice=$4) OR (d.invoice IS NULL AND d.class_id=$5 AND d.enrollment_start=$6)) ORDER BY d.policy,d.decision`,
      [org, s.student, s.day, row.invoice, s.classId, s.startsOn],
    )
  ).rows;
  const history = (
    await db.query<{
      sequence: number;
      adjustment: number;
      reason: string;
      credit: string | null;
      resultingInvoice: string | null;
      replaced: boolean;
    }>(
      `SELECT sequence,adjustment,reason,credit,resulting_invoice AS "resultingInvoice",replaced FROM billing.fee_adjustments WHERE org=$1 AND occurrence=$2 ORDER BY sequence`,
      [org, id],
    )
  ).rows;
  let scholarshipApplied = false;
  let discount = 0,
    applied = 0;
  for (const rule of [...s.settings.rules].sort((a, b) => a.priority - b.priority)) {
    if (s.day < rule.from || (rule.until && rule.until < s.day) || (!rule.stack && applied)) continue;
    const eligible =
      rule.kind === 'scholarship'
        ? decisions.some((d) => d.policy === rule.policy)
        : s.eligible[rule.kind].length > 0;
    if (eligible) {
      if (rule.kind === 'scholarship') scholarshipApplied = true;
      discount += Math.min(rule.amount, s.gross - discount);
      applied++;
      if (!rule.stack || discount === s.gross) break;
    }
  }
  // Credits consumed by the original posting remain traceable even when a later award exceeds its cash amount.
  const delta = s.discount - discount - history.reduce((sum, h) => sum + h.adjustment, 0);
  const refs = decisions.map((d) => d.case_id + '/' + d.decision + '/' + d.version);
  return {
    row,
    review: {
      scholarshipApplied,
      handover:
        (
          await db.query(
            'SELECT h.day::text,h.quantity,h.note,e.name actor FROM billing.fee_material_handovers h JOIN school.employees e ON e.actor=h.actor WHERE h.org=$1 AND h.occurrence=$2',
            [org, id],
          )
        ).rows[0] ?? null,
      delta,
      expected: history.length,
      digest: feeDigest([delta, refs, history.length]),
      decisions: refs,
      totalDiscount: discount,
      history,
    },
  };
}
export async function adjustFee(
  db: PoolClient,
  gateway: PaymentGateway,
  org: string,
  id: string,
  command: string,
  b: { digest: string; reason: string },
) {
  if (!isCommandId(command) || !feeText(b?.reason, 120) || !feeText(b.digest, 64)) throw feeInvalid();
  await lockTimetable(db);
  const prev = (
    await db.query(
      `SELECT occurrence,reason,evidence->>'digest' digest FROM billing.fee_adjustments WHERE org=$1 AND command=$2`,
      [org, command],
    )
  ).rows[0];
  if (prev) {
    if (prev.occurrence !== id || prev.reason !== b.reason.trim() || prev.digest !== b.digest)
      throw feeConflict();
    return { id };
  }
  const { row, review } = await feeReview(db, org, id),
    s = row.snapshot;
  if (!s.settings.retroactive || row.voided || !review.delta || review.digest !== b.digest)
    throw feeConflict();
  await lockFeeStudent(db, org, s.student);
  for (const ref of [...new Set(review.decisions.map((x) => x.split('/')[0]))].sort())
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,328))', [
      JSON.stringify([org, ref]),
    ]);
  if ((await feeReview(db, org, id)).review.digest !== b.digest) throw feeConflict();
  const previous = review.history.filter((h) => h.replaced).at(-1);
  const current = previous ? previous.resultingInvoice : row.invoice;
  let result: string | null = null,
    credit: string | null = null,
    replaced = false,
    amount = review.delta;
  if (review.delta < 0 && current) {
    const order = await orderFor(db, current, s.student);
    const received = (
      await db.query(
        "SELECT coalesce(sum(amount) FILTER(WHERE kind='receipt'),0)::int amount,coalesce(sum(amount) FILTER(WHERE kind='refund'),0)::int refunded FROM billing.entries WHERE org=$1 AND invoice=$2",
        [org, current],
      )
    ).rows[0];
    if (received.refunded || (received.amount > 0 && received.amount < order.amount))
      throw new ConflictException('부분 수납·환불을 먼저 대조하세요.');
    if (!received.amount) {
      if (
        (
          await db.query('SELECT FROM billing.invoice_group_items WHERE invoice=$1 AND NOT released', [
            current,
          ])
        ).rowCount
      )
        throw feeConflict();
      await ensureUnpaid(db, gateway, order);
      await revokeLink(db, order);
      replaced = true;
      amount = order.amount + review.delta;
    }
  }
  if (amount > 0) {
    result = randomUUID();
    await issue(db, org, s.student, result, {
      title: s.title,
      amount,
      guardian: row.guardian,
      dueDay: s.due,
    });
  } else if (amount < 0) {
    credit = randomUUID();
    await grantFeeCredit(db, org, {
      id: credit,
      student: s.student,
      amount: -amount,
      source: 'scholarship:' + command,
      reason: b.reason.trim(),
    });
  }
  await db.query(
    `INSERT INTO billing.fee_adjustments(org,occurrence,command,sequence,evidence,adjustment,reason,previous_invoice,resulting_invoice,credit,replaced)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      org,
      id,
      command,
      review.expected + 1,
      { digest: b.digest, decisions: review.decisions },
      review.delta,
      b.reason.trim(),
      current,
      result,
      credit,
      replaced,
    ],
  );
  return { id };
}

export async function handOverFeeMaterial(
  db: PoolClient,
  org: string,
  id: string,
  command: string,
  b: { day: string; quantity: number; note: string },
) {
  if (
    !isCommandId(command) ||
    !feeDay(b?.day) ||
    b.day > seoulDay() ||
    !Number.isSafeInteger(b.quantity) ||
    b.quantity < 1 ||
    b.quantity > 9999 ||
    !feeText(b.note, 120)
  )
    throw feeInvalid();
  await lockTimetable(db);
  const prior = (
    await db.query(
      'SELECT occurrence,command,day::text,quantity,note FROM billing.fee_material_handovers WHERE org=$1 AND (occurrence=$2 OR command=$3)',
      [org, id, command],
    )
  ).rows[0];
  if (prior) {
    if (
      prior.occurrence !== id ||
      prior.command !== command ||
      prior.day !== b.day ||
      prior.quantity !== b.quantity ||
      prior.note !== b.note.trim()
    )
      throw feeConflict();
    return { id };
  }
  const { row, review } = await feeReview(db, org, id);
  if (
    !row.snapshot.settings.material ||
    row.voided ||
    !review.scholarshipApplied ||
    review.delta !== 0 ||
    b.day < row.snapshot.cycle
  )
    throw feeConflict();
  for (const ref of [...new Set(review.decisions.map((x) => x.split('/')[0]))].sort())
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,328))', [
      JSON.stringify([org, ref]),
    ]);
  if ((await feeReview(db, org, id)).review.digest !== review.digest) throw feeConflict();
  await db.query(
    'INSERT INTO billing.fee_material_handovers(occurrence,command,day,quantity,note) VALUES($1,$2,$3,$4,$5)',
    [id, command, b.day, b.quantity, b.note.trim()],
  );
  return { id };
}
