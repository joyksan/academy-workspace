import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { isBillingMonth } from '../shared/billing-period.ts';
import { isCalendarDay, isCommandId } from '../shared/school.ts';
import type { AllocationSource, Statement } from '../shared/settlements.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import { contracts, movementRows, preview, saved } from './settlement-report.ts';

type Input = Record<string, unknown>;
const invalid = (label: string) => new BadRequestException(label + ' 입력값을 확인하세요.');
function text(value: unknown, label: string, max = 160) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value))
    throw invalid(label);
  return value.trim().normalize('NFC');
}
function integer(value: unknown, label: string, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    throw invalid(label);
  return value;
}
function id(value: unknown) {
  if (typeof value !== 'string' || !isCommandId(value)) throw invalid('식별자');
  return value.toLowerCase();
}
function date(value: unknown) {
  if (typeof value !== 'string' || !isCalendarDay(value)) throw invalid('날짜');
  return value;
}
function period(value: string) {
  if (!isBillingMonth(value)) throw invalid('정산 월');
  return value;
}
const missing = () => new NotFoundException('이 정산 자료를 열 수 없습니다.');
const locked = () => new ConflictException('이미 마감한 월입니다. 조정할 월을 선택하세요.');
async function writable(db: PoolClient, month: string) {
  if (await saved(db, month)) throw locked();
}
async function once(db: PoolClient, key: string, input: unknown, write: () => Promise<void>) {
  const prior = await db.query<{ same: boolean }>(
    `SELECT input=$2::jsonb AND actor=current_setting('school.actor') AS same
    FROM billing.settlement_commands WHERE id=$1`,
    [key, JSON.stringify(input)],
  );
  if (prior.rowCount) {
    if (!prior.rows[0].same) throw new ConflictException('이 작업 번호는 다른 변경에 사용했습니다.');
  } else {
    await db.query('INSERT INTO billing.settlement_commands(id,input) VALUES($1,$2)', [
      key,
      JSON.stringify(input),
    ]);
    await write();
  }
  return { id: key };
}
async function teacherInOrg(db: PoolClient, actor: string) {
  if (
    !(
      await db.query(
        `SELECT FROM school.memberships WHERE org=current_setting('school.org') AND actor=$1 AND role='teacher'`,
        [actor],
      )
    ).rowCount
  )
    throw missing();
}
async function source(db: PoolClient, invoice: string) {
  const result = await db.query<AllocationSource>(
    `SELECT i.id AS invoice,i.title,i.student,i.amount,
    ARRAY(SELECT DISTINCT to_char(p.month,'YYYY-MM') FROM billing.settlement_postings p WHERE p.item=i.id ORDER BY 1 DESC) AS "postedMonths",
    coalesce((SELECT json_agg(json_build_object('version',a.version,'className',cl.name,'teacher',person.name,
      'evidence',a.reason,'from',a.service_from,'to',a.service_to,'author',a.actor) ORDER BY a.version DESC)
      FROM billing.settlement_allocations a JOIN billing.settlement_contracts c ON c.org=a.org AND c.id=a.contract
      JOIN school.employees person ON person.actor=c.teacher JOIN school.classes cl ON cl.org=a.org AND cl.id=a.class_id
      WHERE a.invoice=i.id),'[]') AS history,
    coalesce((SELECT max(version) FROM billing.settlement_allocations a WHERE a.invoice=i.id),0) AS version,
    coalesce((SELECT json_agg(json_build_object('classId',e.class_id,'name',cl.name,'startsOn',e.starts_on,
      'endsOn',e.ends_on,'teachers',coalesce((SELECT array_agg(a.actor ORDER BY a.actor) FROM school.assignments a
        WHERE a.org=e.org AND a.class_id=e.class_id),ARRAY[]::text[])) ORDER BY e.class_id,e.starts_on)
      FROM school.enrollments e JOIN school.classes cl ON cl.org=e.org AND cl.id=e.class_id
      WHERE e.org=i.org AND e.student=i.student),'[]') AS enrollments
    FROM billing.invoices i WHERE i.id=$1 AND i.group_mode IS NULL`,
    [invoice],
  );
  if (!result.rowCount) throw missing();
  return result.rows[0];
}

@Controller('api/school/:org/settlements')
@UseGuards(SchoolGuard)
export class SettlementController {
  constructor(private readonly school: SchoolStore) {}
  private ops<T>(org: string, req: StaffRequest, job: (db: PoolClient) => Promise<T>, lock = false) {
    return this.school.scope(
      req.authId,
      org,
      async (db, m) => {
        if (m.role !== 'operator') throw new ForbiddenException('운영 관리 권한이 필요합니다.');
        if (lock) {
          await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,72))', [org]);
          await db.query('SELECT school.lock_timetable()');
        }
        return job(db);
      },
      req.requestId,
    );
  }
  @Get('options')
  options(@Param('org') org: string, @Req() req: StaffRequest) {
    return this.ops(org, req, async (db) => ({
      contracts: await contracts(db),
      classes: (
        await db.query(
          `SELECT a.class_id AS id,c.name,a.actor AS teacher FROM school.assignments a JOIN school.classes c
        ON (c.org,c.id)=(a.org,a.class_id) WHERE a.active AND a.org=$1 ORDER BY a.actor,c.name,a.class_id`,
          [org],
        )
      ).rows,
      teachers: (
        await db.query(
          `SELECT m.actor AS id,e.name FROM school.memberships m JOIN school.employees e USING(actor)
      WHERE m.org=$1 AND m.role='teacher' ORDER BY e.name,m.actor`,
          [org],
        )
      ).rows,
    }));
  }
  @Get('sources/:invoice')
  source(@Param('org') org: string, @Req() req: StaffRequest, @Param('invoice') invoice: string) {
    return this.ops(org, req, (db) => source(db, id(invoice)));
  }
  @Get('periods/:month')
  report(@Param('org') org: string, @Req() req: StaffRequest, @Param('month') month: string) {
    return this.ops(org, req, (db) => preview(db, period(month)));
  }
  @Get('periods/:month/outstanding')
  late(@Param('org') org: string, @Req() req: StaffRequest, @Param('month') month: string) {
    return this.ops(org, req, (db) => movementRows(db, period(month), true));
  }
  @Get('mine/:month')
  mine(
    @Param('org') org: string,
    @Req() req: StaffRequest,
    @Param('month') month: string,
    @Query('teacher') selected?: string,
  ) {
    return this.school.scope(
      req.authId,
      org,
      async (db, m) => {
        if (m.role !== 'teacher') throw new ForbiddenException('강사 본인 명세만 열 수 있습니다.');
        if (selected !== undefined && selected !== m.actor) throw missing();
        const rows = await db.query<{ statement: Statement | null; months: string[] }>(
          `SELECT ARRAY(SELECT to_char(month,'YYYY-MM') FROM billing.settlement_statements WHERE teacher=$1 ORDER BY month DESC) AS months,
            (SELECT statement FROM billing.settlement_statements WHERE teacher=$1 AND month=$2) AS statement,
            (SELECT issued_at FROM billing.settlement_statements WHERE teacher=$1 AND month=$2) AS "issuedAt",
            (SELECT json_build_object('statement',statement,'at',at) FROM billing.settlement_estimates
             WHERE teacher=$1 AND month=$2 ORDER BY at DESC LIMIT 1) AS estimate`,
          [m.actor, period(month) + '-01'],
        );
        return rows.rows[0];
      },
      req.requestId,
    );
  }
  @Put('periods/:month/estimate')
  estimate(
    @Param('org') org: string,
    @Req() req: StaffRequest,
    @Param('month') month: string,
    @Body() b: Input,
  ) {
    return this.ops(
      org,
      req,
      async (db) => {
        const state = await preview(db, period(month));
        if (state.closed || b.digest !== state.digest)
          throw new ConflictException('정산 근거가 변경되었습니다. 다시 계산하세요.');
        for (const statement of state.report.statements)
          await db.query(
            `INSERT INTO billing.settlement_estimates(month,teacher,digest,statement) VALUES($1,$2,$3,$4)
          ON CONFLICT DO NOTHING`,
            [month + '-01', statement.teacher, state.digest, statement],
          );
        return { count: state.report.statements.length };
      },
      true,
    );
  }
  @Put('contracts/:id')
  contract(@Param('org') org: string, @Req() req: StaffRequest, @Param('id') key: string, @Body() b: Input) {
    return this.ops(
      org,
      req,
      async (db) => {
        const teacher = text(b?.teacher, '강사'),
          start = date(b?.startsOn),
          end = date(b?.endsOn);
        const baseDay = integer(b?.baseDay, '기본액 적용일', 1, 31);
        const base = integer(b?.base, '기본액', 0, 999999999),
          rate = integer(b?.rate, '배분율', 0, 10000),
          reason = text(b?.reason, '계약 근거');
        if (start > end) throw invalid('계약 기간');
        const perStudent = integer(b.perStudent ?? 0, '재원생 단가', 0, 999999999),
          perMakeup = integer(b.perMakeup ?? 0, '보강 단가', 0, 999999999),
          perRenewal = integer(b.perRenewal ?? 0, '재등록 단가', 0, 999999999);
        if (b.classIds !== undefined && (!Array.isArray(b.classIds) || b.classIds.length > 200))
          throw invalid('계약 대상 반');
        const classIds = [
          ...new Set<string>(((b.classIds as unknown[]) ?? []).map((v) => text(v, '계약 대상 반'))),
        ].sort();
        if ((perStudent || perRenewal) && !classIds.length) throw invalid('계약 대상 반');
        const rules =
          perStudent || perMakeup || perRenewal || classIds.length
            ? [perStudent, perMakeup, perRenewal, classIds]
            : [];
        return once(
          db,
          id(key),
          ['contract', teacher, start, end, base, baseDay, rate, reason, ...rules],
          async () => {
            await teacherInOrg(db, teacher);
            if (
              (
                await db.query(
                  `SELECT FROM billing.settlement_contracts WHERE teacher=$1 AND starts_on<=$3 AND ends_on>=$2`,
                  [teacher, start, end],
                )
              ).rowCount
            )
              throw new ConflictException('이 강사의 계약 기간이 겹칩니다.');
            if (
              (base || perStudent || perMakeup || perRenewal) &&
              (
                await db.query(
                  `SELECT FROM billing.settlement_closings
          WHERE CASE WHEN $4 THEN month<=$2 AND (month+interval '1 month')>$1 ELSE least((month+interval '1 month - 1 day')::date,month+($3::int-1)) BETWEEN $1 AND $2 END`,
                  [start, end, baseDay, Boolean(perStudent || perMakeup || perRenewal)],
                )
              ).rowCount
            )
              throw locked();
            await db.query(
              `INSERT INTO billing.settlement_contracts(id,teacher,starts_on,ends_on,base_amount,rate_bp,reason,base_day,per_student,per_makeup,per_renewal)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
              [key, teacher, start, end, base, rate, reason, baseDay, perStudent, perMakeup, perRenewal],
            );
            for (const cls of classIds) {
              const result = await db.query(
                `INSERT INTO billing.settlement_contract_classes(contract,class_id)
              SELECT $1,class_id FROM school.assignments WHERE org=$2 AND actor=$3 AND class_id=$4 AND active`,
                [key, org, teacher, cls],
              );
              if (!result.rowCount) throw invalid('계약 강사의 담당 반');
            }
          },
        );
      },
      true,
    );
  }
  @Put('sources/:invoice/allocations/:id')
  allocate(
    @Param('org') org: string,
    @Req() req: StaffRequest,
    @Param('invoice') invoice: string,
    @Param('id') key: string,
    @Body() b: Input,
  ) {
    return this.ops(
      org,
      req,
      async (db) => {
        const item = id(invoice),
          contract = id(b?.contract),
          cls = text(b?.classId, '수강 반'),
          enrollment = date(b?.enrollmentStart);
        const start = date(b?.serviceFrom),
          end = date(b?.serviceTo),
          reason = text(b?.reason, '당시 담당 확인 근거');
        const expected = integer(b?.version, '귀속 버전', 0, 2147483646),
          face = integer(b?.amount, '귀속액', 1, 999999999);
        return once(
          db,
          id(key),
          ['allocation', item, contract, cls, enrollment, start, end, face, reason, expected],
          async () => {
            const original = await source(db, item);
            if (original.version !== expected)
              throw new ConflictException('귀속이 변경되었습니다. 원 청구를 다시 확인하세요.');
            if ((await db.query('SELECT FROM billing.settlement_postings WHERE item=$1', [item])).rowCount)
              throw locked();
            const c = (await contracts(db)).find((c) => c.id === contract);
            const match = original.enrollments.find((e) => e.classId === cls && e.startsOn === enrollment);
            if (
              !c ||
              !match ||
              !match.teachers.includes(c.teacher) ||
              start > end ||
              start < enrollment ||
              (match.endsOn && end >= match.endsOn) ||
              start < c.startsOn ||
              end > c.endsOn ||
              face !== original.amount
            )
              throw new BadRequestException('원 청구 금액, 수강 기간과 당시 담당 강사의 계약을 확인하세요.');
            await db.query(
              `INSERT INTO billing.settlement_allocations(id,invoice,version,student,class_id,enrollment_start,
          service_from,service_to,contract,face_amount,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
              [
                key,
                item,
                expected + 1,
                original.student,
                cls,
                enrollment,
                start,
                end,
                contract,
                face,
                reason,
              ],
            );
          },
        );
      },
      true,
    );
  }
  @Put('periods/:month/extras/:id')
  extra(
    @Param('org') org: string,
    @Req() req: StaffRequest,
    @Param('month') month: string,
    @Param('id') key: string,
    @Body() b: Input,
  ) {
    return this.ops(
      org,
      req,
      async (db) => {
        const teacher = text(b?.teacher, '강사'),
          label = text(b?.label, '항목', 50),
          reason = text(b?.reason, '근거');
        const amount = integer(b?.amount, '금액', -999999999, 999999999);
        if (!amount) throw invalid('금액');
        return once(db, id(key), ['extra', period(month), teacher, label, amount, reason], async () => {
          await writable(db, month);
          await teacherInOrg(db, teacher);
          await db.query(
            `INSERT INTO billing.settlement_extras(id,teacher,month,amount,label,reason) VALUES($1,$2,$3,$4,$5,$6)`,
            [key, teacher, month + '-01', amount, label, reason],
          );
        });
      },
      true,
    );
  }
  @Put('periods/:month/carries/:id')
  carry(
    @Param('org') org: string,
    @Req() req: StaffRequest,
    @Param('month') month: string,
    @Param('id') key: string,
    @Body() b: Input,
  ) {
    return this.ops(
      org,
      req,
      async (db) => {
        const invoice = id(b?.invoice),
          reference = text(b?.reference, '원 거래', 300),
          item = id(b?.item),
          reason = text(b?.reason, '조정 근거');
        return once(db, id(key), ['carry', period(month), invoice, reference, item, reason], async () => {
          await writable(db, month);
          const m = (await movementRows(db, month, true)).find(
            (m) => m.invoice === invoice && m.reference === reference && m.item === item,
          );
          if (!m || !m.allocation) throw new ConflictException('조정할 원 거래와 귀속을 다시 확인하세요.');
          await db.query(
            `INSERT INTO billing.settlement_carries(invoice,reference,item,source_month,month,reason)
          VALUES($1,$2,$3,$4,$5,$6)`,
            [invoice, reference, item, m.sourceMonth + '-01', month + '-01', reason],
          );
        });
      },
      true,
    );
  }
  @Put('periods/:month/close')
  close(
    @Param('org') org: string,
    @Req() req: StaffRequest,
    @Param('month') month: string,
    @Body() b: Input,
  ) {
    return this.ops(
      org,
      req,
      async (db) => {
        const state = await preview(db, period(month));
        if (state.digest !== b?.digest)
          throw new ConflictException('정산 근거가 변경되었습니다. 다시 계산한 금액을 확인하세요.');
        if (state.closed) return state;
        const day = month + '-01';
        await db.query('INSERT INTO billing.settlement_closings(month,digest,report) VALUES($1,$2,$3)', [
          day,
          state.digest,
          state.report,
        ]);
        for (const s of state.report.statements)
          await db.query(
            'INSERT INTO billing.settlement_statements(month,teacher,statement) VALUES($1,$2,$3)',
            [day, s.teacher, s],
          );
        for (const m of state.report.movements) {
          if (m.item && m.allocation)
            await db.query(
              `INSERT INTO billing.settlement_postings(invoice,reference,item,month,allocation,kind)
          VALUES($1,$2,$3,$4,$5,$6)`,
              [m.invoice, m.reference, m.item, day, m.allocation, m.kind],
            );
        }
        return saved(db, month);
      },
      true,
    );
  }
}
