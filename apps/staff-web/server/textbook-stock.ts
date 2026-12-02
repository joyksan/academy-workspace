import { BadRequestException, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Put, Body, Query, Req, UseGuards } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { isCalendarDay, isCommandId } from '../shared/school.ts';
import { isTextbookQuantity, normalizeTextbookIsbn, planStockMovement, type StockMovement, type TextbookStockBoard, type TextbookIssue, type TextbookOrder, type TextbookStockRow, type TextbookWarehouse } from '../shared/textbook-stock.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import { linkTextbookBill, textbookBillReview } from './textbook-reconciliation.ts';
import { recoverRejectedSupplierReturn, registerSupplierReturnResult, supplyReturnBoard, validateSupplierReturn } from './textbook-returns.ts';
import { textbookCatalogDetail, textbookMovementDetail, textbookWarehouseDetail } from './textbook-details.ts';
import { setTextbookSafetyLevel, textbookReplenishment } from './textbook-replenishment.ts';

import { ensureDirectReceipt, holdInspection, inspectBoard, resolveInspection } from './textbook-inspection.ts';

const bad = (label: string) => new BadRequestException(label + '을(를) 확인하세요.');
const missing = () => new NotFoundException('이 학원의 교재 또는 보관 위치를 찾을 수 없습니다.');
const collision = () => new ConflictException('이미 등록했거나 같은 요청 번호의 내용이 다릅니다.');
function text(value: unknown, label: string, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value)) throw bad(label);
  return value.trim();
}
function uuid(value: unknown) {
  if (typeof value !== 'string' || !isCommandId(value)) throw bad('요청 번호');
  return value.toLowerCase();
}
function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw bad('요청 내용');
  return value as Record<string, unknown>;
}
function catalogMetadata(input:Record<string,unknown>) {
  const source = input.sourceKind === undefined ? 'unclassified' : input.sourceKind;
  if (source !== 'unclassified' && source !== 'academy' && source !== 'published') throw bad('교재 구분');
  if (source === 'unclassified' && (input.publisher || input.isbn || input.revisionDay)) throw bad('교재 구분');
  if (source !== 'published' && input.publisher || source !== 'academy' && input.revisionDay) throw bad('교재 구분과 추가 정보');
  const publisher = source === 'published' ? text(input.publisher, '출판사', 160) : null;
  const revision = input.revisionDay === undefined || input.revisionDay === '' ? null : input.revisionDay;
  if (revision !== null && (typeof revision !== 'string' || !isCalendarDay(revision))) throw bad('개정일');
  const supplied = input.isbn === undefined || input.isbn === '' ? '' : text(input.isbn, 'ISBN', 35);
  const isbn = supplied ? normalizeTextbookIsbn(supplied) : null;
  if (supplied && !isbn) throw bad('ISBN');
  return {source,publisher,isbn,revision};
}
async function lock(db: PoolClient, org: string) {
  // One short stock transaction per organization, with no dependence on external I/O.
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('textbook-stock/' || $1,0))", [org]);
}

type CountSession = {
  id: string; book: string; warehouse: string; actor: string; cutoff: string; basis: number; basisLines: number;
  cancelled: boolean; result: string | null;
};
const countSelect = `SELECT x.id,x.book,x.warehouse,x.actor,x.cutoff::text,x.basis,x.basis_lines AS "basisLines",
  x.cancelled_at IS NOT NULL AS cancelled,c.id AS result
  FROM school.textbook_counts x LEFT JOIN school.textbook_commands c ON (c.org,c.count_id)=(x.org,x.id)`;
async function countAt(db: PoolClient, book: string, warehouse: string, cutoff: string | null) {
  return (await db.query<{ balance: number; lines: number }>(`SELECT coalesce(sum(l.delta),0)::int AS balance,count(l.delta)::int AS lines
    FROM school.textbook_lines l JOIN school.textbook_commands c ON (c.org,c.id)=(l.org,l.command)
    WHERE l.book=$1 AND l.warehouse=$2 AND ($3::timestamptz IS NULL OR coalesce(c.effective_at,c.at)<=$3)`,
    [book, warehouse, cutoff])).rows[0];
}
async function knownLocations(db: PoolClient, book: string, warehouse: string) {
  const allowed = await db.query(`SELECT FROM school.textbook_catalog b JOIN school.textbook_warehouses w ON w.org=b.org
    WHERE b.id=$1 AND w.id=$2`, [book, warehouse]);
  if (!allowed.rowCount) throw missing();
}
const stockInstant = (pgText: string) => new Date(pgText.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')).toISOString();
const countFields = (record: CountSession) => ({
  id: record.id, book: record.book, warehouse: record.warehouse, cutoff: stockInstant(record.cutoff),
  basis: record.basis, status: record.cancelled ? 'cancelled' : record.result ? 'confirmed' : 'open',
});

const orderSelect = `SELECT o.id,o.book,o.warehouse,o.supplier,o.reference,o.quantity,
  CASE WHEN sent.id IS NOT NULL THEN 'dispatched' WHEN ap.id IS NOT NULL THEN 'approved' ELSE 'requested' END AS stage,
  coalesce(r.received,0)::int AS received,coalesce(h.held,0)::int AS held
  FROM school.textbook_orders o
  LEFT JOIN school.textbook_order_steps ap ON (ap.org,ap.order_id)=(o.org,o.id) AND ap.step='approve'
  LEFT JOIN school.textbook_order_steps sent ON (sent.org,sent.order_id)=(o.org,o.id) AND sent.step='dispatch'
  LEFT JOIN LATERAL (SELECT sum(l.delta) AS received FROM school.textbook_commands c
    JOIN school.textbook_lines l ON (l.org,l.command)=(c.org,c.id)
    WHERE c.org=o.org AND c.order_id=o.id) r ON true
  LEFT JOIN LATERAL (SELECT sum(x.quantity-coalesce((SELECT sum(y.quantity) FROM school.textbook_inspection_results y
      WHERE (y.org,y.hold)=(x.org,x.id)),0)) AS held FROM school.textbook_inspection_holds x
    WHERE (x.org,x.order_id)=(o.org,o.id)) h ON true`;
const absentOrder = () => new NotFoundException('이 학원의 발주를 찾을 수 없습니다.');
async function readOrder(db: PoolClient, id: string) {
  const order = (await db.query<TextbookOrder>(orderSelect + ' WHERE o.id=$1', [id])).rows[0];
  if (!order) throw absentOrder();
  return order;
}

@Controller('api/school/:org/textbook-stock')
@UseGuards(SchoolGuard)
export class TextbookStockController {
  constructor(private readonly school: SchoolStore) {}
  private operate<T>(req: StaffRequest, org: string, job: (db: PoolClient, actor: string) => Promise<T>) {
    return this.school.scope(req.authId, org, (db, member) => {
      if (member.role !== 'operator') throw new ForbiddenException('교재 재고는 운영 담당만 관리할 수 있습니다.');
      return job(db, member.actor);
    }, req.requestId);
  }
  @Put('catalog/:key')
  register(@Req() req: StaffRequest, @Param('org') org: string, @Param('key') key: string, @Body() body: unknown) {
    return this.operate(req, org, async (db, actor) => {
      const id = uuid(key), input = object(body);
      const sku = text(input.sku, '품목 코드', 80), title = text(input.title, '교재명', 160), edition = text(input.edition, '판본', 80);
      const {source,publisher,isbn,revision}=catalogMetadata(input);
      await lock(db, org);
      const values = [id, sku, title, edition, source, publisher, isbn, revision];
      const result = await db.query(
        'INSERT INTO school.textbook_catalog(id,sku,title,edition,source_kind,publisher,isbn,revision_day) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING id', values,
      );
      if (!result.rowCount) {
        const found = await db.query(`SELECT id FROM school.textbook_catalog WHERE id=$1 AND sku=$2 AND title=$3 AND edition=$4
          AND source_kind=$5 AND publisher IS NOT DISTINCT FROM $6 AND isbn IS NOT DISTINCT FROM $7
          AND revision_day IS NOT DISTINCT FROM $8 AND actor=$9`, [...values, actor]);
        if (!found.rowCount) throw collision();
      }
      return { id };
    });
  }
  @Put('catalog/:book/metadata/:key')
  amendCatalog(@Req() req:StaffRequest,@Param('org') org:string,@Param('book') rawBook:string,
    @Param('key') key:string,@Body() body:unknown) {
    return this.operate(req,org,async(db,actor)=>{
      const id=uuid(key),book=uuid(rawBook),input=object(body),expected=input.expected;
      if(typeof expected!=='number' || !Number.isSafeInteger(expected) || expected<0 || expected>=2147483647) throw bad('교재 정보 버전');
      const reason=text(input.reason,'정정 사유',200);
      const {source,publisher,isbn,revision}=catalogMetadata(input);
      await lock(db,org);
      const values=[id,book,expected+1,source,publisher,isbn,revision,reason];
      const prior=(await db.query(`SELECT version,book=$2 AND version=$3 AND source_kind=$4 AND publisher IS NOT DISTINCT FROM $5
        AND isbn IS NOT DISTINCT FROM $6 AND revision_day IS NOT DISTINCT FROM $7 AND reason=$8 AND actor=$9 AS matches
        FROM school.textbook_catalog_amendments WHERE id=$1`,[...values,actor])).rows[0];
      if(prior) {
        if(!prior.matches)throw collision();
        return {id,book,version:prior.version};
      }
      const current=(await db.query(`SELECT metadata_version FROM school.textbook_catalog_current WHERE id=$1`,[book])).rows[0];
      if(!current)throw missing();
      if(current.metadata_version!==expected)throw new ConflictException('다른 직원이 교재 정보를 변경했습니다. 상세를 다시 열고 내용을 확인하세요.');
      const inserted=await db.query(`INSERT INTO school.textbook_catalog_amendments
        (id,book,version,source_kind,publisher,isbn,revision_day,reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,values);
      if(!inserted.rowCount)throw collision();
      return {id,book,version:expected+1};
    });
  }
  @Put('warehouses/:key')
  warehouse(@Req() req: StaffRequest, @Param('org') org: string, @Param('key') key: string, @Body() body: unknown) {
    return this.operate(req, org, async (db, actor) => {
      const id = uuid(key), input = object(body);
      const campus = text(input.campus, '지점', 80), name = text(input.name, '보관 위치', 100);
      await lock(db, org);
      const result = await db.query('INSERT INTO school.textbook_warehouses(id,campus,name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id', [id, campus, name]);
      if (!result.rowCount) {
        const found = await db.query('SELECT id FROM school.textbook_warehouses WHERE id=$1 AND campus=$2 AND name=$3 AND actor=$4', [id, campus, name, actor]);
        if (!found.rowCount) throw collision();
      }
      return { id };
    });
  }
  @Get('catalog/:book')
  catalogRecord(@Req() req: StaffRequest, @Param('org') org: string, @Param('book') raw: string) {
    return this.operate(req, org, (db) => textbookCatalogDetail(db, uuid(raw)));
  }
  @Get('movements/:movement')
  movementRecord(@Req() req: StaffRequest, @Param('org') org: string, @Param('movement') raw: string) {
    return this.operate(req, org, (db) => textbookMovementDetail(db, uuid(raw)));
  }
  @Get('warehouses/:warehouse')
  warehouseRecord(@Req() req: StaffRequest, @Param('org') org: string, @Param('warehouse') raw: string) {
    return this.operate(req, org, (db) => textbookWarehouseDetail(db, uuid(raw)));
  }
  @Get('warehouses/:warehouse/replenishment')
  replenishment(@Req() req: StaffRequest, @Param('org') org: string, @Param('warehouse') rawWarehouse: string, @Query('book') rawBook?: string) {
    return this.operate(req, org, (db) => textbookReplenishment(db, uuid(rawWarehouse), rawBook === undefined ? null : uuid(rawBook)));
  }
  @Put('warehouses/:warehouse/replenishment/:key')
  setSafety(@Req() req: StaffRequest, @Param('org') org: string, @Param('warehouse') rawWarehouse: string,
    @Param('key') key: string, @Body() body: unknown) {
    return this.operate(req, org, async (db, actor) => {
      const warehouse = uuid(rawWarehouse), id = uuid(key), input = object(body), book = uuid(input.book);
      const { minimum, target } = input, expected = input.expected === null ? null : uuid(input.expected);
      if (!isTextbookQuantity(minimum) || !isTextbookQuantity(target) || target < minimum) throw bad('안전재고·보충 목표');
      await lock(db, org);
      return setTextbookSafetyLevel(db, id, book, warehouse, minimum, target, expected, actor);
    });
  }
  @Get('board')
  board(
    @Req() req: StaffRequest, @Param('org') org: string,
    @Query('warehouse') rawWarehouse?: string, @Query('q') rawSearch?: string, @Query('page') rawPage?: string,
  ) {
    return this.operate(req, org, async (db): Promise<TextbookStockBoard> => {
      const warehouse = rawWarehouse ? uuid(rawWarehouse) : null;
      if (rawSearch !== undefined && typeof rawSearch !== 'string') throw bad('검색어');
      if (rawPage !== undefined && (typeof rawPage !== 'string' || !/^\d{1,4}$/.test(rawPage)))
        throw bad('목록 페이지');
      const q = rawSearch?.trim() ? text(rawSearch, '검색어', 120) : '';
      const page = rawPage === undefined ? 1 : Number(rawPage);
      if (!Number.isSafeInteger(page) || page < 1 || page > 1000) throw bad('목록 페이지');
      const warehouses = (await db.query<TextbookWarehouse>(
        'SELECT id,name,campus FROM school.textbook_warehouses ORDER BY campus,name,id LIMIT 201',
      )).rows;
      if (warehouse && !(await db.query('SELECT id FROM school.textbook_warehouses WHERE id=$1', [warehouse])).rowCount)
        throw missing();
      const { rows } = await db.query<TextbookStockRow>(`SELECT b.id,b.sku,b.title,b.edition,s.quantity,
        loc.locations,loc."locationCount"
        FROM (SELECT org,id,sku,title,edition FROM school.textbook_catalog_current
          WHERE $1='' OR strpos(lower(title || ' ' || sku || ' ' || edition),lower($1))>0 OR isbn=$4
          ORDER BY title,sku,id LIMIT 51 OFFSET $2) b
        CROSS JOIN LATERAL (SELECT coalesce(sum(l.delta),0)::double precision AS quantity
          FROM school.textbook_lines l WHERE (l.org,l.book)=(b.org,b.id)
           AND ($3::uuid IS NULL OR l.warehouse=$3)) s
        CROSS JOIN LATERAL (
          SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'campus',p.campus)
            ORDER BY p.campus,p.name,p.id),'[]'::jsonb) AS locations,coalesce(max(p.total),0)::int AS "locationCount"
          FROM (
            SELECT w.id,w.name,w.campus,count(*) OVER () AS total
            FROM (
              SELECT l.warehouse AS id FROM school.textbook_lines l
              WHERE (l.org,l.book)=(b.org,b.id) AND $3::uuid IS NULL
              GROUP BY l.warehouse HAVING sum(l.delta)>0
              UNION ALL SELECT $3::uuid WHERE $3 IS NOT NULL
            ) held JOIN school.textbook_warehouses w ON (w.org,w.id)=(b.org,held.id)
            ORDER BY w.campus,w.name,w.id LIMIT 2
          ) p
        ) loc
        ORDER BY b.title,b.sku,b.id`, [q, (page - 1) * 50, warehouse, normalizeTextbookIsbn(q)]);
      return { rows: rows.slice(0, 50), more: rows.length > 50 && page < 1000,
        warehouses: warehouses.slice(0, 200), warehousesMore: warehouses.length > 200 };
    });
  }
  @Get('issues')
  issues(@Req() req: StaffRequest, @Param('org') org: string, @Query('book') rawBook: string, @Query('day') day: string) {
    return this.operate(req, org, async (db) => {
      const book = uuid(rawBook);
      if (typeof day !== 'string' || !isCalendarDay(day)) throw bad('수업 날짜');
      const { rows } = await db.query<TextbookIssue>(`SELECT c.id,s.name,k.name AS "className",l.day::text,
        (-line.delta - coalesce(r.quantity,0))::int AS available
        FROM school.textbook_commands c
        JOIN school.textbook_lines line ON (line.org,line.command)=(c.org,c.id)
        JOIN school.students s ON (s.org,s.id)=(c.org,c.student)
        JOIN school.lessons l ON (l.org,l.id)=(c.org,c.lesson)
        JOIN school.classes k ON (k.org,k.id)=(l.org,l.class_id)
        LEFT JOIN LATERAL (SELECT sum(x.delta) AS quantity
          FROM school.textbook_commands ret JOIN school.textbook_lines x ON (x.org,x.command)=(ret.org,ret.id)
          WHERE ret.org=c.org AND ret.original=c.id AND ret.kind='student-return') r ON true
        WHERE c.book=$1 AND l.day=$2::date AND c.kind='issue' AND -line.delta > coalesce(r.quantity,0)
        ORDER BY k.name,s.name,c.id LIMIT 201`, [book, day]);
      return { rows: rows.slice(0, 200), more: rows.length > 200 };
    });
  }
  @Get('balance')
  balance(@Req() req: StaffRequest, @Param('org') org: string, @Query('book') rawBook: string, @Query('warehouse') rawWarehouse: string) {
    return this.operate(req, org, async (db) => {
      const book = uuid(rawBook), warehouse = uuid(rawWarehouse);
      const { rows } = await db.query<{ quantity: number }>(`SELECT coalesce(sum(l.delta),0)::int AS quantity
        FROM school.textbook_catalog b CROSS JOIN school.textbook_warehouses w
        LEFT JOIN school.textbook_lines l ON (l.org,l.book,l.warehouse)=(b.org,b.id,w.id)
        WHERE b.id=$1 AND w.id=$2 GROUP BY b.id,w.id`, [book, warehouse]);
      if (!rows[0]) throw missing();
      return { book, warehouse, quantity: rows[0].quantity };
    });
  }
  @Get('counts')
  activeCount(@Req() req: StaffRequest, @Param('org') org: string,
    @Query('book') rawBook: string, @Query('warehouse') rawWarehouse: string) {
    return this.operate(req, org, async (db) => {
      const book = uuid(rawBook), warehouse = uuid(rawWarehouse);
      await knownLocations(db, book, warehouse);
      const active = (await db.query<CountSession>(countSelect + `
        WHERE x.book=$1 AND x.warehouse=$2 AND x.cancelled_at IS NULL AND c.id IS NULL
        ORDER BY x.cutoff DESC LIMIT 1`, [book, warehouse])).rows[0];
      return { count: active ? countFields(active) : null };
    });
  }
  @Put('counts/:key')
  beginCount(@Req() req: StaffRequest, @Param('org') org: string, @Param('key') key: string, @Body() body: unknown) {
    return this.operate(req, org, async (db, actor) => {
      const id = uuid(key), input = object(body), book = uuid(input.book), warehouse = uuid(input.warehouse);
      await lock(db, org);
      const replay = (await db.query<CountSession>(countSelect + ' WHERE x.id=$1', [id])).rows[0];
      if (replay) {
        if (replay.actor !== actor || replay.book !== book || replay.warehouse !== warehouse) throw collision();
        return countFields(replay);
      }
      await knownLocations(db, book, warehouse);
      const active = await db.query(countSelect + ` WHERE x.book=$1 AND x.warehouse=$2 AND x.cancelled_at IS NULL AND c.id IS NULL LIMIT 1`,
        [book, warehouse]);
      if (active.rowCount) throw new ConflictException('이 위치에 진행 중인 실사가 있습니다. 기존 실사를 열어 주세요.');
      const { cutoff } = (await db.query<{ cutoff: string }>('SELECT clock_timestamp()::text AS cutoff')).rows[0];
      const basis = await countAt(db, book, warehouse, cutoff);
      await db.query('INSERT INTO school.textbook_counts(id,book,warehouse,cutoff,basis,basis_lines) VALUES($1,$2,$3,$4,$5,$6)',
        [id, book, warehouse, cutoff, basis.balance, basis.lines]);
      return { id, book, warehouse, cutoff: stockInstant(cutoff), basis: basis.balance, status: 'open' };
    });
  }
  @Put('counts/:count/cancel')
  cancelCount(@Req() req: StaffRequest, @Param('org') org: string, @Param('count') rawCount: string) {
    return this.operate(req, org, async (db, actor) => {
      const id = uuid(rawCount);
      await lock(db, org);
      const count = (await db.query<CountSession>(countSelect + ' WHERE x.id=$1', [id])).rows[0];
      if (!count) throw missing();
      if (count.result) throw new ConflictException('이미 확정한 실사는 취소할 수 없습니다.');
      if (!count.cancelled)
        await db.query('UPDATE school.textbook_counts SET cancelled_at=clock_timestamp(),cancelled_by=$2 WHERE id=$1', [id, actor]);
      return { id, status: 'cancelled' };
    });
  }
  @Put('counts/:count/confirm/:key')
  confirmCount(
    @Req() req: StaffRequest, @Param('org') org: string, @Param('count') rawCount: string,
    @Param('key') key: string, @Body() body: unknown,
  ) {
    return this.operate(req, org, async (db, actor) => {
      const id = uuid(key), countId = uuid(rawCount), input = object(body);
      const counted = input.counted, reason = text(input.reason, '조정 사유', 200);
      if (!isTextbookQuantity(counted)) throw bad('실측 수량');
      const normalized = { count: countId, counted, reason };
      await lock(db, org);
      const replay = (await db.query<{ same: boolean }>(
        'SELECT actor=$2 AND input=$3::jsonb AS same FROM school.textbook_commands WHERE id=$1', [id, actor, normalized],
      )).rows[0];
      const lines = async () => (await db.query('SELECT warehouse,delta,remaining FROM school.textbook_lines WHERE command=$1', [id])).rows;
      if (replay) {
        if (!replay.same) throw collision();
        return { id, lines: await lines() };
      }
      const count = (await db.query<CountSession>(countSelect + ' WHERE x.id=$1', [countId])).rows[0];
      if (!count) throw missing();
      if (count.cancelled || count.result) throw new ConflictException('이미 닫힌 실사입니다.');
      const basis = await countAt(db, count.book, count.warehouse, count.cutoff);
      if (basis.balance !== count.basis || basis.lines !== count.basisLines)
        throw new ConflictException('기준 시각 이전에 발생한 수불이 새로 등록됐습니다. 기존 실사를 취소하고 다시 확인하세요.');
      const current = await countAt(db, count.book, count.warehouse, null);
      const plan = planStockMovement({ kind: 'count', warehouse: count.warehouse, counted, atCutoff: basis.balance }, new Map([[count.warehouse, current.balance]]));
      if ('error' in plan) throw new ConflictException('현재 재고로 실사 차이를 반영할 수 없습니다.');
      await db.query(`INSERT INTO school.textbook_commands(id,book,kind,reason,input,count_id) VALUES($1,$2,'count',$3,$4,$5)`,
        [id, count.book, reason, normalized, countId]);
      const row = plan.lines[0];
      if (row.delta) await db.query('INSERT INTO school.textbook_lines(command,book,warehouse,delta,remaining) VALUES($1,$2,$3,$4,$5)',
        [id, count.book, row.warehouse, row.delta, row.remaining]);
      return { id, lines: await lines() };
    });
  }
  @Get('orders')
  orders(@Req() req: StaffRequest, @Param('org') org: string, @Query('book') rawBook: string, @Query('warehouse') rawWarehouse: string) {
    return this.operate(req, org, async (db) => {
      const book = uuid(rawBook), warehouse = uuid(rawWarehouse);
      await knownLocations(db, book, warehouse);
      const { rows } = await db.query<TextbookOrder>(
        orderSelect + ' WHERE o.book=$1 AND o.warehouse=$2 ORDER BY o.at DESC,o.id LIMIT 51', [book, warehouse],
      );
      return { rows: rows.slice(0, 50), more: rows.length > 50 };
    });
  }
  @Put('orders/:key')
  requestOrder(@Req() req: StaffRequest, @Param('org') org: string, @Param('key') key: string, @Body() body: unknown) {
    return this.operate(req, org, async (db, actor) => {
      const id = uuid(key), input = object(body);
      const book = uuid(input.book), warehouse = uuid(input.warehouse);
      const supplier = text(input.supplier, '공급처', 120), reference = text(input.reference, '발주 번호', 100);
      const quantity = input.quantity;
      if (!isTextbookQuantity(quantity) || quantity === 0) throw bad('발주 수량');
      await lock(db, org);
      await knownLocations(db, book, warehouse);
      const params = [id, book, warehouse, supplier, reference, quantity];
      const inserted = await db.query(
        'INSERT INTO school.textbook_orders(id,book,warehouse,supplier,reference,quantity) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id',
        params,
      );
      if (!inserted.rowCount) {
        const same = await db.query('SELECT id FROM school.textbook_orders WHERE id=$1 AND book=$2 AND warehouse=$3 AND supplier=$4 AND reference=$5 AND quantity=$6 AND actor=$7',
          [...params, actor]);
        if (!same.rowCount) throw collision();
      }
      return { id };
    });
  }
  @Put('orders/:order/steps/:key')
  orderStep(@Req() req: StaffRequest, @Param('org') org: string, @Param('order') rawOrder: string, @Param('key') key: string, @Body() body: unknown) {
    return this.operate(req, org, async (db, actor) => {
      const id = uuid(key), orderId = uuid(rawOrder), input = object(body);
      const step = input.step, note = text(input.note, '처리 메모', 200);
      if (step !== 'approve' && step !== 'dispatch') throw bad('발주 처리');
      await lock(db, org);
      const prior = (await db.query<{ same: boolean }>(
        'SELECT order_id=$2 AND step=$3 AND note=$4 AND actor=$5 AS same FROM school.textbook_order_steps WHERE id=$1',
        [id, orderId, step, note, actor],
      )).rows[0];
      if (prior) {
        if (!prior.same) throw collision();
        return { id };
      }
      const order = await readOrder(db, orderId);
      if (step === 'approve' ? order.stage !== 'requested' : order.stage !== 'approved')
        throw new ConflictException('발주의 현재 단계에서는 이 작업을 할 수 없습니다.');
      await db.query('INSERT INTO school.textbook_order_steps(id,order_id,step,note) VALUES($1,$2,$3,$4)', [id, orderId, step, note]);
      return { id };
    });
  }
  @Get('orders/:order/inspection')
  inspection(@Req() req: StaffRequest, @Param('org') org: string, @Param('order') rawOrder: string) {
    return this.operate(req, org, async (db) => inspectBoard(db, await readOrder(db, uuid(rawOrder))));
  }
  @Put('orders/:order/inspection/:key')
  inspectArrival(@Req() req: StaffRequest, @Param('org') org: string, @Param('order') rawOrder: string,
    @Param('key') key: string, @Body() body: unknown) {
    return this.operate(req, org, async (db, actor) => {
      const id = uuid(key), orderId = uuid(rawOrder), input = object(body);
      const delivery = text(input.delivery, '납품 번호', 100), label = text(input.label, '격리 장소', 120);
      const note = text(input.note, '검수 보류 사유', 200), quantity = input.quantity;
      if (!isTextbookQuantity(quantity) || quantity < 1) throw bad('보류 수량');
      await lock(db, org);
      return holdInspection(db, await readOrder(db, orderId), id, actor, quantity, delivery, label, note);
    });
  }
  @Put('orders/:order/inspection/:hold/results/:key')
  inspectResult(@Req() req: StaffRequest, @Param('org') org: string, @Param('order') rawOrder: string,
    @Param('hold') rawHold: string, @Param('key') key: string, @Body() body: unknown) {
    return this.operate(req, org, async (db, actor) => {
      const id = uuid(key), orderId = uuid(rawOrder), hold = uuid(rawHold), input = object(body);
      const status = input.status, note = text(input.note, '검수 결과 근거', 200);
      if (status !== 'accept' && status !== 'return') throw bad('검수 결과');
      const shipment = status === 'return' ? text(input.shipment, '반송 번호', 100) : null;
      const quantity = input.quantity;
      if (quantity!==undefined && (!isTextbookQuantity(quantity) || quantity<1)) throw bad('검수 수량');
      await lock(db, org);
      return resolveInspection(db, await readOrder(db, orderId), hold, id, actor, status, note, shipment, quantity as number | undefined);
    });
  }
  @Get('orders/:order/bill')
  billReview(@Req() req: StaffRequest, @Param('org') org: string, @Param('order') rawOrder: string) {
    return this.operate(req, org, async (db) => {
      const order = await readOrder(db, uuid(rawOrder));
      return textbookBillReview(db, order);
    });
  }
  @Put('orders/:order/bill/:key')
  billLink(@Req() req: StaffRequest, @Param('org') org: string, @Param('order') rawOrder: string, @Param('key') key: string, @Body() body: unknown) {
    return this.operate(req, org, async (db, actor) => {
      const id = uuid(key), orderId = uuid(rawOrder), input = object(body);
      const bill = uuid(input.bill), version = input.version, line = input.lineNumber;
      if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version > 2147483647
          || typeof line !== 'number' || !Number.isInteger(line) || line < 1 || line > 100) throw bad('명세 항목');
      await lock(db, org);
      // Shared with the finance ledger so a revision cannot race this link.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,72))', [org]);
      return linkTextbookBill(db, await readOrder(db, orderId), actor, id, bill, version, line);
    });
  }
  @Get('orders/:order/returns')
  orderReturns(@Req() req: StaffRequest, @Param('org') org: string, @Param('order') rawOrder: string) {
    return this.operate(req, org, async (db) => {
      const order = await readOrder(db, uuid(rawOrder));
      return supplyReturnBoard(db, order.id);
    });
  }
  @Put('orders/:order/returns/:sent/result/:key')
  orderReturnResult(@Req() req: StaffRequest, @Param('org') org: string, @Param('order') rawOrder: string,
    @Param('sent') rawSent: string, @Param('key') key: string, @Body() body: unknown) {
    return this.operate(req, org, async (db, actor) => {
      const id = uuid(key), orderId = uuid(rawOrder), sent = uuid(rawSent), input = object(body);
      const status = input.status, note = text(input.note, '공급사 처리 근거', 200);
      if (status !== 'accepted' && status !== 'rejected') throw bad('공급사 확인 결과');
      await lock(db, org);
      await readOrder(db, orderId);
      return registerSupplierReturnResult(db, id, orderId, sent, status, note, actor);
    });
  }
  @Put('orders/:order/returns/:sent/recovery/:key')
  orderReturnRecovery(@Req() req: StaffRequest, @Param('org') org: string, @Param('order') rawOrder: string,
    @Param('sent') rawSent: string, @Param('key') key: string, @Body() body: unknown) {
    return this.operate(req, org, async (db, actor) => {
      const input = object(body), id = uuid(key), orderId = uuid(rawOrder), sent = uuid(rawSent);
      const reference = text(input.reference, '회수 입고 번호', 100), note = text(input.note, '실물 상태 확인 근거', 200);
      if (input.resalable !== true) throw bad('재판매 가능한 실물 확인');
      const quantity=input.quantity;
      if (quantity!==undefined && (!isTextbookQuantity(quantity) || quantity<1)) throw bad('회수 수량');
      await lock(db, org);
      return recoverRejectedSupplierReturn(db, await readOrder(db, orderId), sent, id, actor, reference, note,quantity as number|undefined);
    });
  }
  @Put('movements/:key')
  movement(@Req() req: StaffRequest, @Param('org') org: string, @Param('key') key: string, @Body() body: unknown) {
    return this.operate(req, org, async (db, actor) => {
      const id = uuid(key), input = object(body);
      const book = uuid(input.book), warehouse = uuid(input.warehouse), reason = text(input.reason, '처리 사유', 200);
      const kind = input.kind;
      if (kind !== 'receive' && kind !== 'transfer' && kind !== 'issue' && kind !== 'student-return' && kind !== 'supplier-return') throw bad('수불 유형');
      const quantity = input.quantity;
      if (!isTextbookQuantity(quantity) || quantity === 0) throw bad('수량');
      const destination = kind === 'transfer' ? uuid(input.destination) : '';
      if (destination === warehouse) throw bad('도착 위치');
      const lesson = kind === 'issue' ? text(input.lesson, '수업 회차', 100) : null;
      const student = kind === 'issue' ? text(input.student, '학생', 100) : null;
      const original = kind === 'student-return' || kind === 'supplier-return' ? uuid(input.original) : null;
      const returnReference = kind === 'supplier-return' ? text(input.returnReference, '반품 번호', 100) : null;
      let effectiveAt: string | null = null;
      if (input.occurredAt !== undefined) {
        const value = input.occurredAt;
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.\d{3})?Z$/.test(value)
            || !isCalendarDay(value.slice(0, 10)) || !Number.isFinite(Date.parse(value)) || Date.parse(value) > Date.now())
          throw bad('실제 처리 시각');
        effectiveAt = new Date(value).toISOString();
      }
      const orderId = input.order === undefined ? null : uuid(input.order);
      const delivery = orderId ? text(input.delivery, '납품 번호', 100) : null;
      if ((orderId && kind !== 'receive') || (!orderId && input.delivery !== undefined)) throw bad('발주 입고');
      const base = { book, warehouse, reason, kind, quantity, destination, ...(orderId ? { order: orderId, delivery } : {}), ...(returnReference ? { returnReference } : {}), ...(effectiveAt ? { occurredAt: effectiveAt } : {}) };
      const normalized = lesson && student ? { ...base, lesson, student } : original ? { ...base, original } : base;
      await lock(db, org);
      const replay = (await db.query<{ same: boolean }>(
        'SELECT actor=$2 AND input=$3::jsonb AS same FROM school.textbook_commands WHERE id=$1', [id, actor, normalized],
      )).rows[0];
      const lines = async () => (await db.query(
        'SELECT warehouse,delta,remaining FROM school.textbook_lines WHERE command=$1 ORDER BY warehouse', [id],
      )).rows;
      if (replay) {
        if (!replay.same) throw collision();
        return { id, lines: await lines() };
      }
      if (orderId) {
        const order = await readOrder(db, orderId);
        if (order.book !== book || order.warehouse !== warehouse) throw absentOrder();
        await ensureDirectReceipt(db, order, quantity, delivery!);
      }
      if (kind === 'issue') {
        const roster = await db.query<{ allowed: boolean }>('SELECT school.lock_roster_member($1,$2) AS allowed', [lesson, student]);
        if (!roster.rows[0].allowed) throw new NotFoundException('이 회차에서 배부할 학생을 찾을 수 없습니다.');
        const issued = await db.query(`SELECT id FROM school.textbook_commands WHERE book=$1 AND kind='issue' AND lesson=$2 AND student=$3`, [book, lesson, student]);
        if (issued.rowCount) throw new ConflictException('이 회차에서 이미 같은 학생에게 교재를 지급했습니다.');
      }
      if (kind === 'supplier-return') await validateSupplierReturn(db, original!, book, warehouse, quantity, returnReference!);
      if (kind === 'student-return') {
        const previous = await db.query<{ issued: number; returned: number }>(
          `SELECT -line.delta AS issued, coalesce((
            SELECT sum(x.delta)::int FROM school.textbook_commands r
            JOIN school.textbook_lines x ON (x.org,x.command)=(r.org,r.id)
            WHERE r.original=c.id AND r.org=c.org AND r.kind='student-return'
          ),0) AS returned
          FROM school.textbook_commands c JOIN school.textbook_lines line ON (line.org,line.command)=(c.org,c.id)
          WHERE c.id=$1 AND c.book=$2 AND c.kind='issue'`, [original, book],
        );
        const source = previous.rows[0];
        if (!source) throw new NotFoundException('원래 교재 지급을 찾을 수 없습니다.');
        if (source.returned + quantity > source.issued) throw new ConflictException('원 지급에서 반환 가능한 수량을 초과했습니다.');
      }
      const positions = destination ? [warehouse, destination] : [warehouse];
      if (effectiveAt) {
        const confirmed = await db.query(`SELECT FROM school.textbook_counts x
          JOIN school.textbook_commands c ON (c.org,c.count_id)=(x.org,x.id)
          WHERE x.book=$1 AND x.warehouse=ANY($2::uuid[]) AND x.cutoff >= $3::timestamptz LIMIT 1`,
          [book, positions, effectiveAt]);
        if (confirmed.rowCount) throw new ConflictException('확정된 실사의 기준 시각 이전 수불입니다. 원 실사를 먼저 대조하세요.');
      }
      const balances = (await db.query<{ id: string; quantity: number }>(`SELECT w.id,coalesce(sum(l.delta),0)::int AS quantity
        FROM school.textbook_catalog b CROSS JOIN school.textbook_warehouses w
        LEFT JOIN school.textbook_lines l ON (l.org,l.book,l.warehouse)=(b.org,b.id,w.id)
        WHERE b.id=$1 AND w.id=ANY($2::uuid[]) GROUP BY w.id`, [book, positions])).rows;
      if (balances.length !== positions.length) throw missing();
      const movement: StockMovement = kind === 'transfer' ? { kind, warehouse, destination, quantity } : { kind, warehouse, quantity };
      const plan = planStockMovement(movement, new Map(balances.map((v) => [v.id, v.quantity])));
      if ('error' in plan) throw new ConflictException('현재 재고로 수량을 반영할 수 없습니다.');
      await db.query(
        'INSERT INTO school.textbook_commands(id,book,kind,reason,input,lesson,student,original,effective_at,order_id,delivery_reference,return_reference) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
        [id, book, kind, reason, normalized, lesson, student, original, effectiveAt, orderId, delivery, returnReference],
      );
      for (const row of plan.lines)
        await db.query('INSERT INTO school.textbook_lines(command,book,warehouse,delta,remaining) VALUES($1,$2,$3,$4,$5)',
          [id, book, row.warehouse, row.delta, row.remaining]);
      return { id, lines: await lines() };
    });
  }
}
