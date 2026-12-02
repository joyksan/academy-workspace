import { NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { TextbookCatalogDetail, TextbookLedgerEntry, TextbookMovementDetail, TextbookWarehouse, TextbookWarehouseDetail } from '../shared/textbook-stock.ts';

const unknownRecord = () => new NotFoundException('이 학원의 교재나 보관 위치를 찾을 수 없습니다.');
async function ledger(db: PoolClient, key: string, mode: 'catalog' | 'warehouse') {
  return (await db.query<TextbookLedgerEntry>(`SELECT c.id,coalesce(c.effective_at,c.at) AS at,c.kind,
    b.title || ' · ' || b.edition AS book,w.campus || ' · ' || w.name AS warehouse,l.delta,l.remaining
    FROM school.textbook_lines l
    JOIN school.textbook_commands c ON (c.org,c.id)=(l.org,l.command)
    JOIN school.textbook_catalog b ON (b.org,b.id)=(l.org,l.book)
    JOIN school.textbook_warehouses w ON (w.org,w.id)=(l.org,l.warehouse)
    WHERE ${mode === 'catalog' ? 'l.book' : 'l.warehouse'}=$1
    ORDER BY coalesce(c.effective_at,c.at) DESC,c.at DESC,c.id,l.warehouse LIMIT 25`, [key])).rows;
}
export async function textbookCatalogDetail(db: PoolClient, id: string): Promise<TextbookCatalogDetail> {
  const book = (await db.query<Omit<TextbookCatalogDetail,'balances'|'more'|'ledger'>>(`SELECT
    id,sku,title,edition,source_kind AS "sourceKind",publisher,isbn,revision_day::text AS "revisionDay",
    metadata_version AS "metadataVersion",metadata_reason AS "metadataReason"
    FROM school.textbook_catalog_current WHERE id=$1`, [id])).rows[0];
  if (!book) throw unknownRecord();
  const balances = (await db.query<TextbookCatalogDetail['balances'][number]>(`SELECT
    w.id,w.name,w.campus,sum(l.delta)::float8 AS quantity
    FROM school.textbook_lines l JOIN school.textbook_warehouses w ON (w.org,w.id)=(l.org,l.warehouse)
    WHERE l.book=$1 GROUP BY w.org,w.id HAVING sum(l.delta)>0 ORDER BY w.campus,w.name,w.id LIMIT 51`, [id])).rows;
  return { ...book, balances: balances.slice(0,50), more: balances.length > 50, ledger: await ledger(db,id,'catalog') };
}
export async function textbookWarehouseDetail(db: PoolClient, id: string): Promise<TextbookWarehouseDetail> {
  const warehouse = (await db.query<TextbookWarehouse>('SELECT id,name,campus FROM school.textbook_warehouses WHERE id=$1', [id])).rows[0];
  if (!warehouse) throw unknownRecord();
  const books = (await db.query<TextbookWarehouseDetail['books'][number]>(`SELECT
    b.id,b.title,b.sku,b.edition,sum(l.delta)::float8 AS quantity
    FROM school.textbook_lines l JOIN school.textbook_catalog b ON (b.org,b.id)=(l.org,l.book)
    WHERE l.warehouse=$1 GROUP BY b.org,b.id HAVING sum(l.delta)>0 ORDER BY b.title,b.edition,b.id LIMIT 51`, [id])).rows;
  return { ...warehouse, books: books.slice(0,50), more: books.length > 50, ledger: await ledger(db,id,'warehouse') };
}


export async function textbookMovementDetail(db: PoolClient, id: string): Promise<TextbookMovementDetail> {
  const result = (await db.query<TextbookMovementDetail>(`SELECT c.id,c.kind,
    coalesce(c.effective_at,c.at) AS at,c.at AS "recordedAt",c.reason,
    b.title,b.edition,b.sku,c.original,o.reference AS "purchaseReference",
    c.delivery_reference AS "deliveryReference",c.return_reference AS "returnReference",
    c.recovery_reference AS "recoveryReference",
    coalesce((SELECT jsonb_agg(jsonb_build_object('id',w.id,'warehouse',w.campus || ' · ' || w.name,
      'delta',l.delta,'remaining',l.remaining) ORDER BY l.delta,w.id)
      FROM school.textbook_lines l JOIN school.textbook_warehouses w ON (w.org,w.id)=(l.org,l.warehouse)
      WHERE (l.org,l.command)=(c.org,c.id)), '[]'::jsonb) AS lines
    FROM school.textbook_commands c
    JOIN school.textbook_catalog b ON (b.org,b.id)=(c.org,c.book)
    LEFT JOIN school.textbook_orders o ON (o.org,o.id)=(c.org,c.order_id)
    WHERE c.id=$1 AND c.org=current_setting('school.org',true)`, [id])).rows[0];
  if (!result) throw unknownRecord();
  return result;
}
