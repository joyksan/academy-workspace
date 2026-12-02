import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { TextbookReplenishment } from '../shared/textbook-stock.ts';

export async function textbookReplenishment(db: PoolClient, warehouse: string, book: string | null) {
  if (!(await db.query('SELECT FROM school.textbook_warehouses WHERE id=$1', [warehouse])).rowCount)
    throw new NotFoundException('보관 위치를 찾을 수 없습니다.');
  if (book && !(await db.query('SELECT FROM school.textbook_catalog WHERE id=$1', [book])).rowCount)
    throw new NotFoundException('교재를 찾을 수 없습니다.');
  const { rows } = await db.query<TextbookReplenishment>(`SELECT
    s.id,s.book,b.title,b.edition,s.minimum,s.target,q.quantity,p.expected,
    CASE WHEN q.quantity<s.minimum THEN greatest(0,s.target-q.quantity-p.expected) ELSE 0 END AS suggested
    FROM (
      SELECT DISTINCT ON (org,book) org,book,id,minimum,target FROM school.textbook_safety_levels
      WHERE warehouse=$1 AND ($2::uuid IS NULL OR book=$2) ORDER BY org,book,revision DESC
    ) s
    JOIN school.textbook_catalog b ON (b.org,b.id)=(s.org,s.book)
    LEFT JOIN LATERAL (SELECT coalesce(sum(delta),0)::float8 AS quantity
      FROM school.textbook_lines WHERE org=s.org AND book=s.book AND warehouse=$1) q ON true
    LEFT JOIN LATERAL (SELECT coalesce(sum(greatest(0,o.quantity-coalesce(r.n,0))),0)::float8 AS expected
      FROM school.textbook_orders o LEFT JOIN LATERAL (
        SELECT sum(l.delta) AS n FROM school.textbook_commands c
        JOIN school.textbook_lines l ON (l.org,l.command)=(c.org,c.id)
        WHERE c.org=o.org AND c.order_id=o.id
      ) r ON true WHERE o.org=s.org AND o.book=s.book AND o.warehouse=$1
      AND EXISTS (SELECT FROM school.textbook_order_steps d WHERE (d.org,d.order_id)=(o.org,o.id)
        AND d.step='dispatch')) p ON true
    ORDER BY (q.quantity<s.minimum) DESC,b.title,b.edition,b.id LIMIT 51`, [warehouse,book]);
  return { rows: rows.slice(0,50), more: rows.length > 50 };
}
export async function setTextbookSafetyLevel(db: PoolClient, id: string, book: string, warehouse: string,
  minimum: number, target: number, expected: string | null, actor: string) {
  const replay = (await db.query<{ same: boolean }>(
    'SELECT book=$2 AND warehouse=$3 AND minimum=$4 AND target=$5 AND actor=$6 AND prior IS NOT DISTINCT FROM $7::uuid AS same FROM school.textbook_safety_levels WHERE id=$1',
    [id,book,warehouse,minimum,target,actor,expected],
  )).rows[0];
  if (replay) {
    if (!replay.same) throw new ConflictException('같은 요청 번호의 내용이 다릅니다.');
    return { id };
  }
  if (!(await db.query('SELECT FROM school.textbook_catalog WHERE id=$1', [book])).rowCount ||
      !(await db.query('SELECT FROM school.textbook_warehouses WHERE id=$1', [warehouse])).rowCount)
    throw new NotFoundException('이 학원의 교재나 보관 위치를 찾을 수 없습니다.');
  const current = (await db.query<{ id: string; revision: number }>(
    'SELECT id,revision FROM school.textbook_safety_levels WHERE warehouse=$1 AND book=$2 ORDER BY revision DESC LIMIT 1',
    [warehouse,book],
  )).rows[0];
  if ((current?.id ?? null) !== expected) throw new ConflictException('다른 사람이 안전재고를 바꿨습니다. 최신 기준을 확인하세요.');
  await db.query('INSERT INTO school.textbook_safety_levels(id,book,warehouse,minimum,target,prior,revision) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [id,book,warehouse,minimum,target,expected,(current?.revision ?? 0)+1]);
  return { id };
}
