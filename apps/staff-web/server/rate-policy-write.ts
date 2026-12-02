import { randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { FeeRow, FeeSettings, FeeSnapshot } from '../shared/rate-policy.ts';
import { isCommandId } from '../shared/school.ts';
import { issue, orderFor } from './billing-ledger.ts';
import { ensureUnpaid, revokeLink } from './invoice-changes.ts';
import type { PaymentGateway } from './payment-gateway.ts';
import { feeConflict, feeInvalid, feeNumber, feeText, lockFeeStudent } from './rate-policy-credit.ts';
import { feeDay, feePreview, validFeeSettings } from './rate-policy-preview.ts';
import { lockTimetable } from './student-timetable.ts';
export type FeeSelection = {
  item: string;
  student: string;
  startsOn: string;
  guardian: string;
  digest: string;
};
export async function saveFeePolicy(
  db: PoolClient,
  org: string,
  id: string,
  command: string,
  b: { expected: number; classId: string; item: string; settings: FeeSettings },
) {
  if (
    !isCommandId(id) ||
    !isCommandId(command) ||
    !feeNumber(b?.expected, 0, 1000000) ||
    !feeText(b.classId, 100) ||
    !feeText(b.item, 60) ||
    !validFeeSettings(b.settings)
  )
    throw feeInvalid();
  await lockTimetable(db);
  const previous = (
    await db.query(
      `SELECT p.version, i.id=$1 AND i.class_id=$2 AND i.item=$3 AND p.settings=$4::jsonb AND p.version=$5 AS same
  FROM billing.fee_policies p JOIN billing.fee_items i ON(i.org,i.id)=(p.org,p.item) WHERE p.org=$6 AND p.command=$7`,
      [id, b.classId, b.item.trim(), b.settings, b.expected + 1, org, command],
    )
  ).rows[0];
  if (previous) {
    if (!previous.same) throw feeConflict();
    return { id, version: previous.version };
  }
  const stored = (
    await db.query(
      'SELECT class_id,item,(SELECT max(version) FROM billing.fee_policies WHERE org=$1 AND item=$2) version FROM billing.fee_items WHERE org=$1 AND id=$2',
      [org, id],
    )
  ).rows[0];
  if (
    (stored?.version ?? 0) !== b.expected ||
    (stored && (stored.class_id !== b.classId || stored.item !== b.item.trim()))
  )
    throw feeConflict();
  if (!stored) {
    if (
      !(await db.query('SELECT FROM school.classes WHERE org=$1 AND id=$2', [org, b.classId])).rowCount
    )
      throw feeInvalid();
    if (
      !(
        await db.query(
          'INSERT INTO billing.fee_items(org,id,class_id,item) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
          [org, id, b.classId, b.item.trim()],
        )
      ).rowCount
    )
      throw feeConflict();
  }
  await db.query(
    'INSERT INTO billing.fee_policies(org,item,version,settings,command) VALUES($1,$2,$3,$4,$5)',
    [org, id, b.expected + 1, b.settings, command],
  );
  return { id, version: b.expected + 1 };
}
export async function postFee(
  db: PoolClient,
  org: string,
  cycle: string,
  selection: FeeSelection,
  mode: 'manual' | 'scheduled',
  scheduledDay?: string,
) {
  if (
    !selection ||
    !isCommandId(selection.item) ||
    !feeText(selection.student, 100) ||
    !feeDay(selection.startsOn) ||
    !feeText(selection.guardian, 100) ||
    !/^[a-f0-9]{64}$/.test(selection.digest)
  )
    throw feeInvalid();
  await lockTimetable(db);
  await lockFeeStudent(db, org, selection.student);
  const row = (await feePreview(db, org, cycle, selection.item, selection.student)).find(
    (r) => r.startsOn === selection.startsOn,
  );
  if (!row || row.digest !== selection.digest || !row.payers.some((p) => p.id === selection.guardian))
    throw feeConflict();
  if (row.occurrence) return { id: row.occurrence, invoice: row.invoice };
  if (
    mode === 'scheduled' &&
    (!row.settings.scheduled || row.payers.length !== 1 || !scheduledDay || row.day > scheduledDay)
  )
    throw feeConflict();
  // A reviewer or portal upload takes the same case lock. Recheck decisions after locking the applied cases.
  const evidence = new Set(
    row.discounts
      .filter((r) => r.kind === 'scholarship')
      .flatMap((r) => r.sources.map((x) => x.split('/')[0])),
  );
  for (const id of [...evidence].sort())
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,328))', [
      JSON.stringify([org, id]),
    ]);
  if (
    evidence.size &&
    !(await feePreview(db, org, cycle, selection.item, selection.student)).some(
      (r) => r.startsOn === selection.startsOn && r.digest === selection.digest,
    )
  )
    throw feeConflict();
  if (
    !(
      await db.query('SELECT billing.lock_recipient($1,$2) allowed', [
        selection.student,
        selection.guardian,
      ])
    ).rows[0].allowed
  )
    throw feeConflict();
  const id = randomUUID(),
    invoice = row.net ? id : null;
  if (invoice)
    await issue(db, org, row.student, invoice, {
      title: row.title,
      amount: row.net,
      guardian: selection.guardian,
      dueDay: row.due,
    });
  const { key, digest, payers, occurrence, invoice: prior, voided, ...snapshot } = row;
  await db.query(
    `INSERT INTO billing.fee_occurrences(org,id,item,version,student,class_id,starts_on,cycle,guardian,invoice,snapshot,digest,mode)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      org,
      id,
      row.item,
      row.version,
      row.student,
      row.classId,
      row.startsOn,
      cycle,
      selection.guardian,
      invoice,
      snapshot,
      row.digest,
      mode,
    ],
  );
  for (const credit of row.credits)
    await db.query(
      'INSERT INTO billing.fee_credit_uses(org,credit,occurrence,amount) VALUES($1,$2,$3,$4)',
      [org, credit.id, id, credit.applied],
    );
  return { id, invoice };
}
export async function voidFee(
  db: PoolClient,
  gateway: PaymentGateway,
  org: string,
  id: string,
  command: string,
  reason: string,
) {
  if (!isCommandId(id) || !isCommandId(command) || !feeText(reason, 120)) throw feeInvalid();
  await lockTimetable(db);
  const o = (
    await db.query<{ student: string; invoice: string | null }>(
      'SELECT student,invoice FROM billing.fee_occurrences WHERE org=$1 AND id=$2',
      [org, id],
    )
  ).rows[0];
  if (!o) throw new NotFoundException('발행 건을 확인하세요.');
  await lockFeeStudent(db, org, o.student);
  const prior = (
    await db.query('SELECT command,reason FROM billing.fee_voids WHERE org=$1 AND occurrence=$2', [
      org,
      id,
    ])
  ).rows[0];
  if (prior) {
    if (prior.command !== command || prior.reason !== reason.trim()) throw feeConflict();
    return { id };
  }
  if (
    (
      await db.query('SELECT FROM billing.fee_material_handovers WHERE org=$1 AND occurrence=$2', [
        org,
        id,
      ])
    ).rowCount
  )
    throw new ConflictException('이미 인계한 장학 교재입니다. 판정과 청구 차액을 확인하세요.');
  if (
    (await db.query('SELECT FROM billing.fee_adjustments WHERE org=$1 AND occurrence=$2', [org, id]))
      .rowCount
  )
    throw new ConflictException('소급 조정된 청구는 조정 이력을 확인하세요.');
  if (o.invoice) {
    const order = await orderFor(db, o.invoice, o.student);
    if (
      (
        await db.query('SELECT FROM billing.invoice_group_items WHERE invoice=$1 AND NOT released', [
          o.invoice,
        ])
      ).rowCount
    )
      throw new ConflictException('청구 묶음을 먼저 해제하세요.');
    await ensureUnpaid(db, gateway, order);
    await revokeLink(db, order);
  }
  if (
    !(
      await db.query(
        'INSERT INTO billing.fee_voids(org,occurrence,command,reason) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
        [org, id, command, reason.trim()],
      )
    ).rowCount
  )
    throw feeConflict();
  return { id };
}
export const feeSelection = (r: FeeRow): FeeSelection => ({
  item: r.item,
  student: r.student,
  startsOn: r.startsOn,
  guardian: r.payers[0].id,
  digest: r.digest,
});
