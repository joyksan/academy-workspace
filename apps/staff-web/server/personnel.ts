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
  Res,
  UseGuards,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import type { PoolClient } from 'pg';
import { isCalendarDay, isCommandId, seoulDay } from '../shared/school.ts';
import { isBillingMonth } from '../shared/billing-period.ts';
import type { ClockRow, ExpenseItem, PersonnelBoard, PersonnelRow } from '../shared/personnel.ts';
import { SchoolGuard, SchoolStore, type StaffRequest, type Member } from './school.ts';
import { decodeEvidence, sendEvidence } from './evidence-records.ts';

type Input = Record<string, unknown>;
const bad = (field: string) => new BadRequestException(field + ' 입력값을 확인하세요.');
const missing = () => new NotFoundException('신청을 열 수 없습니다.');
const changed = () => new ConflictException('원본이 변경되었습니다. 다시 조회하세요.');
function str(v: unknown, field: string, max = 240) {
  if (typeof v !== 'string' || !v.trim() || v.length > max || /[\x00-\x1f]/.test(v)) throw bad(field);
  return v.trim().normalize('NFC');
}
function n(v: unknown, field: string, min: number, max: number) {
  if (!Number.isSafeInteger(v) || Number(v) < min || Number(v) > max) throw bad(field);
  return Number(v);
}
function day(v: unknown) {
  if (typeof v !== 'string' || !isCalendarDay(v)) throw bad('날짜');
  return v;
}
function clockTime(v: unknown) {
  if (typeof v !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad('시각');
  return v;
}
function id(v: unknown) {
  if (!isCommandId(v)) throw bad('작업 번호');
  return v.toLowerCase();
}
function ops(m: Member) {
  if (m.role !== 'operator') throw new ForbiddenException('운영 담당 권한이 필요합니다.');
}
async function active(db: PoolClient, org: string, actor: string, operator = false) {
  const row = await db.query('SELECT school.personnel_lock_member($1,$2) AS allowed', [actor, operator]);
  if (!row.rows[0].allowed) throw new ConflictException('현재 소속과 담당 권한을 다시 확인하세요.');
}
async function clocks(db: PoolClient, employee: string, date: string): Promise<ClockRow[]> {
  return (
    await db.query<ClockRow>(
      `SELECT direction,to_char(at AT TIME ZONE 'Asia/Seoul','HH24:MI:SS') AS time,source FROM school.personnel_clocks
    WHERE employee=$1 AND (at AT TIME ZONE 'Asia/Seoul')::date=$2 ORDER BY at,id`,
      [employee, date],
    )
  ).rows;
}
async function rows(db: PoolClient, from: string | null, key: string | null) {
  return (
    await db.query<PersonnelRow>(
      `SELECT r.id,r.employee,e.name,r.reviewer,v.name AS "reviewerName",r.kind,r.day::text,r.ends::text,r.status,r.version,
    r.reason,r.detail,r.evidence,r.decision,r.decided_by AS "decidedBy",r.decided_at AS "decidedAt",
    school.personnel_can_review(r.org,r.reviewer) AND r.employee<>current_setting('school.actor') AS "canReview"
    FROM school.personnel_requests r JOIN school.employees e ON e.actor=r.employee JOIN school.employees v ON v.actor=r.reviewer
    WHERE ($1::date IS NULL OR (r.day<($1::date+interval '1 month') AND r.ends >= $1)) AND ($2::uuid IS NULL OR r.id=$2)
    ORDER BY day DESC,id`,
      [from, key],
    )
  ).rows;
}

@Controller('api/school/:org/personnel')
@UseGuards(SchoolGuard)
export class PersonnelController {
  constructor(private readonly school: SchoolStore) {}
  private command(
    org: string,
    req: StaffRequest,
    key: string,
    input: unknown,
    write: (db: PoolClient, m: Member) => Promise<void>,
  ) {
    const command = id(key);
    return this.school.scope(
      req.authId,
      org,
      async (db, m) => {
        // Serialize with settlement close as well as approval, withdrawal, delegation and balance changes.
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,72))', [org]);
        await active(db, org, m.actor);
        const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
        const prior = (await db.query('SELECT digest FROM school.personnel_commands WHERE id=$1', [command]))
          .rows[0];
        if (prior) {
          if (prior.digest !== digest)
            throw new ConflictException('이 작업 번호는 다른 변경에 사용했습니다.');
        } else {
          await db.query('INSERT INTO school.personnel_commands(id,digest) VALUES($1,$2)', [command, digest]);
          await write(db, m);
        }
        return { id: command };
      },
      req.requestId,
    );
  }
  @Get()
  board(@Param('org') org: string, @Req() req: StaffRequest, @Query('day') selected?: string) {
    const date = day(selected ?? seoulDay());
    return this.school.scope(
      req.authId,
      org,
      async (db, m): Promise<PersonnelBoard> => ({
        actor: m.actor,
        operator: m.role === 'operator',
        day: date,
        clocks: await clocks(db, m.actor, date),
        effective: (await db.query('SELECT school.personnel_effective_hours($1,$2) AS v', [m.actor, date]))
          .rows[0].v,
        staff: (
          await db.query(
            `SELECT m.actor AS id,e.name,m.role FROM school.memberships m JOIN school.employees e ON e.actor=m.actor
        WHERE org=$1 AND active AND (role='operator' OR m.actor=$2 OR $3::boolean) ORDER BY e.name,m.actor`,
            [org, m.actor, m.role === 'operator'],
          )
        ).rows,
        requests: await rows(db, date.slice(0, 7) + '-01', null),
        grants: (
          await db.query(
            `SELECT id,employee,starts::text,ends::text,days,school.personnel_leave_used(id) AS used
        FROM school.personnel_leave_grants WHERE employee=$1 AND $2 BETWEEN starts AND ends ORDER BY starts`,
            [m.actor, date],
          )
        ).rows,
        delegation:
          (
            await db.query(
              `SELECT delegate,starts::text,ends::text,revision,active FROM school.personnel_delegations
        WHERE reviewer=$1 ORDER BY revision DESC LIMIT 1`,
              [m.actor],
            )
          ).rows[0] ?? null,
      }),
      req.requestId,
    );
  }
  @Get('requests/:id')
  one(@Param('org') org: string, @Req() req: StaffRequest, @Param('id') key: string) {
    return this.school.scope(
      req.authId,
      org,
      async (db) => {
        const row = (await rows(db, null, id(key)))[0];
        if (!row) throw missing();
        return row;
      },
      req.requestId,
    );
  }
  @Get('requests/:id/evidence')
  async evidence(
    @Param('org') org: string,
    @Req() req: StaffRequest,
    @Param('id') key: string,
    @Res() reply: FastifyReply,
  ) {
    const row = await this.school.scope(
      req.authId,
      org,
      async (db) =>
        (
          await db.query(
            'SELECT evidence AS name,format,file_bytes AS bytes FROM school.personnel_requests WHERE id=$1 AND file_bytes IS NOT NULL',
            [id(key)],
          )
        ).rows[0],
      req.requestId,
    );
    if (!row) throw missing();
    return sendEvidence(reply, row, false);
  }
  @Put('clocks/:id')
  clock(@Param('org') org: string, @Req() req: StaffRequest, @Param('id') key: string, @Body() b: Input) {
    return this.command(org, req, key, ['clock', b], async (db, m) => {
      if (b.direction !== 'in' && b.direction !== 'out') throw bad('출퇴근 방향');
      const last = (await clocks(db, m.actor, seoulDay())).at(-1);
      if (last?.direction === b.direction) throw new ConflictException('같은 방향의 출퇴근 기록이 있습니다.');
      await db.query("INSERT INTO school.personnel_clocks(id,direction,source) VALUES($1,$2,'직원 웹')", [
        key,
        b.direction,
      ]);
    });
  }
  @Put('device-clocks/:id')
  device(@Param('org') org: string, @Req() req: StaffRequest, @Param('id') key: string, @Body() b: Input) {
    return this.command(org, req, key, ['device', b], async (db, m) => {
      ops(m);
      const employee = str(b.employee, '직원'),
        source = str(b.source, '기기', 100),
        externalId = str(b.externalId, '기기 기록 번호', 120);
      if (b.direction !== 'in' && b.direction !== 'out') throw bad('기록 방향');
      if (
        typeof b.at !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(Z|[+-]\d{2}:\d{2})$/.test(b.at) ||
        !Number.isFinite(Date.parse(b.at))
      )
        throw bad('원본 시각');
      await active(db, org, employee);
      const prior = (
        await db.query(
          'SELECT employee=$3 AND direction=$4 AND at=$5::timestamptz AS same FROM school.personnel_clocks WHERE source=$1 AND external_id=$2',
          [source, externalId, employee, b.direction, b.at],
        )
      ).rows[0];
      if (prior && !prior.same) throw new ConflictException('기기 원 기록이 기존 내역과 다릅니다.');
      if (!prior)
        await db.query(
          'INSERT INTO school.personnel_clocks(id,employee,direction,at,source,external_id) VALUES($1,$2,$3,$4,$5,$6)',
          [key, employee, b.direction, b.at, source, externalId],
        );
    });
  }
  @Put('grants/:id')
  grant(@Param('org') org: string, @Req() req: StaffRequest, @Param('id') key: string, @Body() b: Input) {
    return this.command(org, req, key, ['grant', b], async (db, m) => {
      ops(m);
      const employee = str(b.employee, '직원'),
        start = day(b.starts),
        end = day(b.ends);
      if (start > end) throw bad('부여 기간');
      await active(db, org, employee);
      if (
        (
          await db.query(
            'SELECT FROM school.personnel_leave_grants WHERE employee=$1 AND starts<=$3 AND ends>=$2',
            [employee, start, end],
          )
        ).rowCount
      )
        throw new ConflictException('휴가 부여 기간이 겹칩니다.');
      await db.query(
        'INSERT INTO school.personnel_leave_grants(id,employee,starts,ends,days,reason) VALUES($1,$2,$3,$4,$5,$6)',
        [key, employee, start, end, n(b.days, '부여 일수', 1, 366), str(b.reason, '부여 근거')],
      );
    });
  }
  @Put('delegations/:id')
  delegate(@Param('org') org: string, @Req() req: StaffRequest, @Param('id') key: string, @Body() b: Input) {
    return this.command(org, req, key, ['delegation', b], async (db, m) => {
      ops(m);
      const delegate = str(b.delegate, '대리 담당'),
        start = day(b.starts),
        end = day(b.ends);
      if (start > end || delegate === m.actor || typeof b.active !== 'boolean') throw bad('위임');
      if (b.active) await active(db, org, delegate, true);
      const latest = (
        await db.query(
          'SELECT coalesce(max(revision),0) AS version FROM school.personnel_delegations WHERE reviewer=$1',
          [m.actor],
        )
      ).rows[0].version;
      if (b.version !== latest) throw changed();
      await db.query(
        'INSERT INTO school.personnel_delegations(delegate,starts,ends,active,revision,reason) VALUES($1,$2,$3,$4,$5,$6)',
        [delegate, start, end, b.active, latest + 1, str(b.reason, '위임 근거')],
      );
    });
  }
  @Put('requests/:id')
  submit(@Param('org') org: string, @Req() req: StaffRequest, @Param('id') key: string, @Body() b: Input) {
    return this.command(org, req, key, ['request', b], async (db, m) => {
      const reviewer = str(b.reviewer, '담당'),
        date = day(b.day),
        reason = str(b.reason, '신청 사유');
      if (reviewer === m.actor) throw bad('다른 결재 담당');
      await active(db, org, reviewer, true);
      let end = date,
        grant = null,
        file = null;
      const detail: PersonnelRow['detail'] = {};
      switch (b.kind) {
        case 'leave': {
          end = day(b.ends);
          if (end < date) throw bad('휴가 기간');
          grant = (
            await db.query(
              'SELECT id FROM school.personnel_leave_grants WHERE employee=$1 AND starts<=$2 AND ends>=$3',
              [m.actor, date, end],
            )
          ).rows[0]?.id;
          if (!grant) throw new ConflictException('신청 기간에 해당하는 휴가 부여 내역이 없습니다.');
          break;
        }
        case 'attendance':
          detail.start = clockTime(b.start);
          detail.end = clockTime(b.end);
          if (detail.start >= detail.end) throw bad('출퇴근 시각');
          detail.original = await clocks(db, m.actor, date);
          detail.previous = (
            await db.query('SELECT school.personnel_effective_hours($1,$2) AS v', [m.actor, date])
          ).rows[0].v;
          break;
        case 'expense': {
          detail.category = str(b.category, '비용 귀속', 80);
          if (!Array.isArray(b.items) || !b.items.length || b.items.length > 30) throw bad('지출 항목');
          detail.items = b.items.map((i: ExpenseItem) => ({
            label: str(i?.label, '항목명', 80),
            amount: n(i?.amount, '청구액', 1, 999999999),
          }));
          n(
            detail.items.reduce((sum, i) => sum + i.amount, 0),
            '청구 합계',
            1,
            999999999,
          );
          if (!b.file || typeof b.file !== 'object') throw bad('영수증');
          file = await decodeEvidence(b.file as Input);
          if (
            (
              await db.query(
                "SELECT FROM school.personnel_requests WHERE employee=$1 AND file_hash=$2 AND status IN ('pending','approved')",
                [m.actor, file.digest],
              )
            ).rowCount
          )
            throw new ConflictException('이 영수증으로 신청한 지출이 있습니다.');
          break;
        }
        default:
          throw bad('신청 종류');
      }
      await db.query(
        `INSERT INTO school.personnel_requests(id,reviewer,kind,day,ends,reason,detail,grant_id,evidence,format,file_bytes,file_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          key,
          reviewer,
          b.kind,
          date,
          end,
          reason,
          detail,
          grant,
          file?.name,
          file?.format,
          file?.bytes,
          file?.digest,
        ],
      );
    });
  }
  @Put('requests/:id/decisions/:command')
  decide(
    @Param('org') org: string,
    @Req() req: StaffRequest,
    @Param('id') key: string,
    @Param('command') command: string,
    @Body() b: Input,
  ) {
    return this.command(org, req, command, ['decide', key, b], async (db, m) => {
      const r = (await rows(db, null, id(key)))[0];
      if (!r) throw missing();
      if (r.status !== 'pending' || b.version !== r.version) throw changed();
      if (b.status === 'withdrawn' ? r.employee !== m.actor : !r.canReview)
        throw new ForbiddenException('이 신청의 처리 권한이 없습니다.');
      if (!['withdrawn', 'approved', 'rejected'].includes(String(b.status))) throw bad('처리 결과');
      await active(db, org, r.employee);
      if (b.status !== 'withdrawn') await active(db, org, r.reviewer, true);
      const decision: NonNullable<PersonnelRow['decision']> = { reason: str(b.reason, '처리 사유') };
      if (b.status === 'approved') {
        if (r.kind === 'leave') {
          const quota = await db.query(
            `SELECT g.days-school.personnel_leave_used(g.id)>=r.ends-r.day+1 AS available,
            school.personnel_overlap(r.id) AS overlap FROM school.personnel_requests r JOIN school.personnel_leave_grants g ON (g.org,g.id)=(r.org,r.grant_id) WHERE r.id=$1`,
            [key],
          );
          if (!quota.rows[0]?.available || quota.rows[0].overlap)
            throw new ConflictException('휴가 잔여일과 승인된 휴가 기간을 확인하세요.');
        }
        if (r.kind === 'expense') {
          const amounts = b.accepted,
            items = r.detail.items!;
          if (!Array.isArray(amounts) || amounts.length !== items.length) throw bad('항목별 인정액');
          decision.accepted = items.map((item, i) => n(amounts[i], '인정액', 0, item.amount));
          await db.query(
            'INSERT INTO school.personnel_expense_postings(id,employee,day,amount,category,evidence,reason) VALUES($1,$2,$3,$4,$5,$6,$7)',
            [
              key,
              r.employee,
              r.day,
              decision.accepted.reduce((s, a) => s + a, 0),
              r.detail.category,
              r.evidence,
              decision.reason,
            ],
          );
        }
        if (r.kind === 'attendance') {
          const raw = await clocks(db, r.employee, r.day);
          if (
            JSON.stringify(raw) !==
            JSON.stringify(
              (r.detail.original ?? []).map((v) => ({
                direction: v.direction,
                time: v.time,
                source: v.source,
              })),
            )
          )
            throw changed();
          const previous = (
            await db.query('SELECT school.personnel_effective_hours($1,$2) AS v', [r.employee, r.day])
          ).rows[0].v;
          if ((previous?.id ?? null) !== (r.detail.previous?.id ?? null)) throw changed();
          decision.adjustment = n(b.adjustment ?? 0, '정산 조정액', -999999999, 999999999);
          if (decision.adjustment) {
            if (typeof b.month !== 'string' || !isBillingMonth(b.month) || b.month < r.day.slice(0, 7))
              throw bad('반영 월');
            if (
              !(
                await db.query(
                  "SELECT FROM school.memberships WHERE org=$1 AND actor=$2 AND role='teacher' AND active",
                  [org, r.employee],
                )
              ).rowCount
            )
              throw bad('정산 대상 강사');
            if (
              (await db.query('SELECT FROM billing.settlement_closings WHERE month=$1', [b.month + '-01']))
                .rowCount
            )
              throw new ConflictException('이미 마감한 월입니다. 이후 반영 월을 선택하세요.');
            decision.month = b.month;
            await db.query(
              `INSERT INTO billing.settlement_extras(id,teacher,month,amount,label,reason,personnel_request,original_day)
              VALUES($1,$2,$3,$4,'승인 근태 조정',$5,$6,$7)`,
              [command, r.employee, b.month + '-01', decision.adjustment, decision.reason, key, r.day],
            );
          }
        }
      }
      await db.query(
        `UPDATE school.personnel_requests SET version=version+1,status=$2,decision=$3,decided_by=current_setting('school.actor'),decided_at=clock_timestamp() WHERE id=$1`,
        [key, b.status, decision],
      );
    });
  }
}
