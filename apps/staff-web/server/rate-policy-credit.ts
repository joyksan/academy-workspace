import { BadRequestException, ConflictException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { isCommandId } from '../shared/school.ts';

export const feeConflict = () =>
  new ConflictException('청구 근거가 변경됐습니다. 새 금액과 대상을 확인하세요.');
export const feeInvalid = () => new BadRequestException('요금의 반·기간·금액과 대상을 확인하세요.');
export const feeText = (s: unknown, n: number): s is string =>
  typeof s === 'string' && !!s.trim() && !s.includes('\0') && s.trim().length <= n;
export const feeNumber = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;
export async function lockFeeStudent(db: PoolClient, org: string, student: string) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,431))', [
    JSON.stringify([org, student]),
  ]);
}
export async function grantFeeCredit(
  db: PoolClient,
  org: string,
  b: { id: string; student: string; amount: number; source: string; reason: string },
) {
  if (
    !isCommandId(b?.id) ||
    !feeText(b.student, 120) ||
    !feeNumber(b.amount, 1, 999999999) ||
    !feeText(b.source, 180) ||
    !feeText(b.reason, 120)
  )
    throw feeInvalid();
  await lockFeeStudent(db, org, b.student);
  if (
    !(await db.query('SELECT 1 FROM school.students WHERE org=$1 AND id=$2', [org, b.student])).rowCount
  )
    throw feeInvalid();
  const result = await db.query(
    `INSERT INTO billing.fee_credits(org,id,student,amount,source,reason) VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT DO NOTHING RETURNING id`,
    [org, b.id, b.student, b.amount, b.source.trim(), b.reason.trim()],
  );
  if (!result.rowCount) {
    const previous = await db.query(
      'SELECT id FROM billing.fee_credits WHERE org=$1 AND source=$2 AND student=$3 AND amount=$4 AND reason=$5 AND id=$6',
      [org, b.source.trim(), b.student, b.amount, b.reason.trim(), b.id],
    );
    if (!previous.rowCount) throw feeConflict();
  }
  return { id: b.id };
}
export async function creditBalances(db: PoolClient, org: string, student: string) {
  return (
    await db.query<{ id: string; source: string; reason: string; remaining: number }>(
      `SELECT c.id,c.source,c.reason,c.amount-coalesce((
    SELECT sum(u.amount)::int FROM billing.fee_credit_uses u WHERE (u.org,u.credit)=(c.org,c.id) AND NOT EXISTS
    (SELECT FROM billing.fee_voids v WHERE (v.org,v.occurrence)=(u.org,u.occurrence))),0) remaining
    FROM billing.fee_credits c WHERE c.org=$1 AND c.student=$2 ORDER BY c.at,c.id`,
      [org, student],
    )
  ).rows.filter((c) => c.remaining > 0);
}
