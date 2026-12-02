import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Param,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { FastifyReply } from 'fastify';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import { isCommandId } from '../shared/school.ts';
import {
  operatingBooks,
  unassignedCampus,
  locationLabels,
  type OperatingKind,
  type OperatingOptions,
} from '../shared/operating-registers.ts';
import { registerText } from './register-records.ts';
import { lockTimetable } from './student-timetable.ts';
import {
  absentRegister,
  bookRights,
  campusScope,
  registerCampuses,
  inspectBook,
  lockBookOrganization,
  latestSources,
  periodScope,
  readSource,
  requireBook,
  validKind,
} from './operating-register-read.ts';
import { operatingPdf } from './operating-register-pdf.ts';

type Input = Record<string, unknown>;
const conflict = () =>
  new ConflictException('장부 원본이나 권한이 변경되었습니다. 현재 원본과 발급판을 다시 확인하세요.');
function expected(n: unknown) {
  if (!Number.isSafeInteger(n) || Number(n) < 0)
    throw new BadRequestException('원본 버전을 확인하세요.');
  return Number(n);
}
function key(v: string) {
  if (!isCommandId(v)) throw absentRegister();
  return v;
}
const issueCols = 'id,kind,campus,starts::text,ends::text,version,issuer,at,reason,digest';
@Controller('api/school/:org/operating-registers')
@UseGuards(SchoolGuard)
export class OperatingRegistersController {
  constructor(private readonly school: SchoolStore) {}
  private run<T>(
    req: StaffRequest,
    org: string,
    write: boolean,
    job: (db: PoolClient, actor: string) => Promise<T>,
  ) {
    return this.school.scope(
      req.authId,
      org,
      async (db, m) => {
        if (m.role !== 'operator') throw new ForbiddenException('운영 장부 열람 권한이 필요합니다.');
        if (write) {
          await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,72))', [org]);
          await lockTimetable(db);
        }
        await lockBookOrganization(db);
        return job(db, m.actor);
      },
      req.requestId,
    );
  }
  @Get('options')
  @Header('Cache-Control', 'private, no-store')
  options(@Req() req: StaffRequest, @Param('org') org: string, @Query('campus') requested?: string) {
    return this.run(req, org, false, async (db, actor) => {
      const campus = campusScope(requested);
      const campuses = await registerCampuses(db);
      const kinds = {} as OperatingOptions['kinds'],
        colleagues: OperatingOptions['colleagues'] = [];
      for (const k of Object.keys(operatingBooks) as OperatingKind[])
        kinds[k] = await bookRights(db, actor, k, campus);
      const accessible: string[] = [];
      for (const branch of [...campuses, unassignedCampus]) {
        const access = await Promise.all(
          (Object.keys(operatingBooks) as OperatingKind[]).map((k) => bookRights(db, actor, k, branch)),
        );
        if (access.some((k) => k.readable)) accessible.push(branch);
      }
      if (campus && campus !== unassignedCampus && !campuses.includes(campus)) throw absentRegister();
      if ((!accessible.length || campus) && !Object.values(kinds).some((k) => k.readable))
        throw new ForbiddenException('운영 장부 열람 권한이 필요합니다.');
      const staff = (
        await db.query(
          `SELECT m.actor AS id,e.name,m.active,m.role FROM school.memberships m JOIN school.employees e USING(actor)
        WHERE m.org=$1 AND ($2 OR (m.active AND m.role='operator')) ORDER BY e.name,m.actor`,
          [org, kinds.staff.readable],
        )
      ).rows;
      for (const m of staff.filter((v) => v.role === 'operator' && v.active && v.id !== actor))
        for (const k of Object.keys(kinds) as OperatingKind[])
          if (kinds[k].printable)
            colleagues.push({
              id: m.id,
              name: m.name,
              kind: k,
              rights: await bookRights(db, m.id, k, campus),
            });
      const canListEmployees = (await bookRights(db, actor, 'staff')).readable;
      const scopedStaff =
        kinds.staff.readable && !canListEmployees
          ? (
              await db.query(`SELECT DISTINCT ON(source) source,data FROM school.operating_register_sources
        WHERE kind='staff' AND nullif(data->>'campusEffective','')::date <= (now() AT TIME ZONE 'Asia/Seoul')::date
        ORDER BY source,(data->>'campusEffective')::date DESC,version DESC`)
            ).rows
              .filter((v) => (v.data.campus || unassignedCampus) === campus)
              .map((v) => v.data.employee)
          : [];
      const classes = kinds.students.readable
        ? (
            await db.query(
              "SELECT id,name,campus FROM school.classes WHERE $1='' OR campus=$1 ORDER BY campus,name,id",
              [campus],
            )
          ).rows
        : [];
      return {
        actor,
        classes,
        campuses: accessible,
        kinds,
        colleagues,
        staff: kinds.staff.readable
          ? staff.filter((v) => canListEmployees || scopedStaff.includes(v.id))
          : [],
        locations: Object.values(kinds).some((v) => v.readable)
          ? await latestSources(db, 'location', campus)
          : [],
      };
    });
  }
  @Put('permissions/:kind/:employee')
  permission(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('kind') k: string,
    @Param('employee') employee: string,
    @Body() b: Input,
  ) {
    const campus = campusScope(b?.campus),
      kind = validKind(k),
      reason = registerText(b?.reason, 240, '권한 변경 근거'),
      prior = expected(b.expected);
    if (
      typeof b.readable !== 'boolean' ||
      typeof b.printable !== 'boolean' ||
      (!b.readable && b.printable)
    )
      throw new BadRequestException('열람·출력 범위를 확인하세요.');
    return this.run(req, org, true, async (db, actor) => {
      if (campus && campus !== unassignedCampus && !(await registerCampuses(db)).includes(campus))
        throw absentRegister();
      await requireBook(db, actor, kind, true, campus);
      if (
        actor === employee ||
        !(
          await db.query(
            "SELECT FROM school.memberships WHERE org=$1 AND actor=$2 AND role='operator' AND active",
            [org, employee],
          )
        ).rowCount
      )
        throw absentRegister();
      const same = (
        await db.query(
          'SELECT readable=$3 AND printable=$4 AND actor=$5 AND reason=$6 AS same,version FROM school.operating_register_permissions WHERE employee=$1 AND kind=$2 AND campus=$7 ORDER BY version DESC LIMIT 1',
          [employee, kind, b.readable, b.printable, actor, reason, campus],
        )
      ).rows[0];
      if (same?.version === prior + 1 && same.same) return { version: same.version };
      if ((same?.version ?? 0) !== prior) throw conflict();
      await db.query(
        'INSERT INTO school.operating_register_permissions(employee,kind,version,readable,printable,reason,campus) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [employee, kind, prior + 1, b.readable, b.printable, reason, campus],
      );
      if (kind === 'students' && !campus)
        await db.query(
          `INSERT INTO school.register_print_permissions(employee,version,allowed,reason)
        SELECT $1,coalesce(max(version),0)+1,$2,$3 FROM school.register_print_permissions WHERE employee=$1`,
          [employee, b.printable, reason],
        );
      return { version: prior + 1 };
    });
  }
  @Put('sources/:kind/:command')
  source(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('kind') kind: string,
    @Param('command') command: string,
    @Body() b: Input,
  ) {
    if (!['receipts', 'staff', 'location'].includes(kind)) throw absentRegister();
    const campus = campusScope(b?.campus),
      sourceCampus = kind === 'location' ? campus : '',
      reason = registerText(b?.reason, 240, '원본 확인 근거'),
      source = registerText(b.source, 1024, '원본 식별자'),
      prior = expected(b.expected),
      data = readSource(kind, b.data) as Record<string, string>;
    key(command);
    return this.run(req, org, true, async (db, actor) => {
      if (kind === 'location') {
        if (
          !Object.hasOwn(locationLabels, source) ||
          (campus && campus !== unassignedCampus && !(await registerCampuses(db)).includes(campus))
        )
          throw absentRegister();
        const rights = await Promise.all(
          (Object.keys(operatingBooks) as OperatingKind[]).map((k) => bookRights(db, actor, k, campus)),
        );
        if (!rights.some((p) => p.printable))
          throw new ForbiddenException('비치 확인 권한이 필요합니다.');
      } else await requireBook(db, actor, kind as OperatingKind, true, campus);
      const replay = (
        await db.query(
          `SELECT version,kind=$3 AND source=$4 AND reason=$5 AND (CASE WHEN kind='receipts' THEN data-'campus' ELSE data END)=$6::jsonb AND campus=$7 AS same FROM school.operating_register_sources WHERE actor=$1 AND command=$2`,
          [actor, command, kind, source, reason, data, sourceCampus],
        )
      ).rows[0];
      const sources = await latestSources(db, kind, sourceCampus),
        current = sources.find((s) => s.source === source);
      let rowCampus = sourceCampus;
      if (kind === 'staff') {
        rowCampus = data.campus;
        if (current)
          await requireBook(db, actor, 'staff', true, current.data.campus || unassignedCampus);
        await requireBook(db, actor, 'staff', true, rowCampus || unassignedCampus);
        if (
          campus &&
          campus !== (rowCampus || unassignedCampus) &&
          campus !== (current?.data.campus || unassignedCampus)
        )
          throw absentRegister();
        if (
          current &&
          !replay &&
          current.data.campus !== data.campus &&
          (!data.campusEffective || data.campusEffective < (current.data.campusEffective || ''))
        )
          throw new BadRequestException('소속 변경 적용일을 확인하세요.');
        if (!source.startsWith('member/') && !isCommandId(source)) throw absentRegister();
        if (source.startsWith('member/') && data.employee !== source.slice(7)) throw absentRegister();
        if (
          data.employee &&
          !(
            await db.query('SELECT FROM school.memberships WHERE org=$1 AND actor=$2', [
              org,
              data.employee,
            ])
          ).rowCount
        )
          throw absentRegister();
        if (
          data.employee &&
          data.hired &&
          sources.some(
            (s) =>
              s.source !== source &&
              s.data.employee === data.employee &&
              s.data.hired &&
              s.data.hired <= (data.left || '9999-12-31') &&
              data.hired <= (s.data.left || '9999-12-31'),
          )
        )
          throw new ConflictException('이 직원의 채용 기간이 겹칩니다.');
      }
      if (kind === 'receipts') {
        let parts: unknown;
        try {
          parts = JSON.parse(source);
        } catch {
          throw absentRegister();
        }
        if (
          !Array.isArray(parts) ||
          ![2, 3].includes(parts.length) ||
          (parts.length === 3 && !isCommandId(parts[2])) ||
          !isCommandId(parts[0]) ||
          typeof parts[1] !== 'string' ||
          JSON.stringify(parts) !== source
        )
          throw absentRegister();
        const e = (
          await db.query(
            `SELECT net AS amount,campus FROM school.operating_receipt_items WHERE invoice=$1 AND reference=$2 AND kind='receipt' AND net>0
              AND (CASE WHEN grouped THEN item END) IS NOT DISTINCT FROM $3::uuid`,
            [parts[0], parts[1], parts[2] ?? null],
          )
        ).rows[0];
        if (!e || (campus && campus !== (e.campus || unassignedCampus))) throw absentRegister();
        rowCampus = e.campus;
        await requireBook(db, actor, 'receipts', true, rowCampus || unassignedCampus);
        if (Number(data.tuition) + Number(data.other) + Number(data.external) > e.amount)
          throw new BadRequestException('원 수납액을 초과했습니다.');
      }
      if (replay) {
        if (!replay.same || replay.version !== prior + 1) throw conflict();
        return { version: replay.version };
      }
      if ((current?.version ?? 0) !== prior) throw conflict();
      if (
        data.serial &&
        sources.some(
          (s) =>
            s.source !== source && s.data.serial === data.serial && (s.data.campus || '') === rowCampus,
        )
      )
        throw new ConflictException('같은 장부에 해당 일련번호가 있습니다.');
      await db.query(
        'INSERT INTO school.operating_register_sources(kind,source,version,data,reason,command,campus) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [
          kind,
          source,
          prior + 1,
          kind === 'receipts' ? { ...data, campus: rowCampus } : data,
          reason,
          command,
          sourceCampus,
        ],
      );
      return { version: prior + 1 };
    });
  }
  @Get(':kind/preview')
  @Header('Cache-Control', 'private, no-store')
  preview(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('kind') k: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('campus') campus?: string,
  ) {
    const scope = periodScope(k, from, to, campus);
    return this.run(req, org, false, async (db, actor) => {
      await requireBook(db, actor, scope.kind, false, scope.campus);
      return inspectBook(db, scope);
    });
  }
  @Put(':kind/issues/:command')
  issue(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('kind') k: string,
    @Param('command') command: string,
    @Body() b: Input,
  ) {
    key(command);
    const scope = periodScope(k, b.from, b.to, b.campus),
      reason = registerText(b.reason, 240, '발급·정정 사유'),
      prior = expected(b.expected);
    return this.run(req, org, true, async (db, actor) => {
      await requireBook(db, actor, scope.kind, true, scope.campus);
      const replay = (
        await db.query(
          `SELECT id,version,kind=$3 AND starts=$4 AND ends=$5 AND reason=$6 AND digest=$7 AND campus=$8 AS same FROM school.operating_register_issues WHERE actor=$1 AND command=$2`,
          [actor, command, k, scope.from, scope.to, reason, b.digest, scope.campus],
        )
      ).rows[0];
      if (replay) {
        if (!replay.same || replay.version !== prior + 1) throw conflict();
        return { id: replay.id, version: replay.version };
      }
      const p = await inspectBook(db, scope);
      if ((p.issues[0]?.version ?? 0) !== prior || p.digest !== b.digest) throw conflict();
      if (p.snapshot.rows.some((r) => r.missing.length))
        throw new ConflictException('누락 항목을 원본에서 확인하세요.');
      if (p.issues[0]?.digest === p.digest)
        throw new ConflictException('같은 원본으로 발급한 판이 있습니다. 해당 판을 내려받으세요.');
      const id = randomUUID(),
        version = prior + 1,
        pdf = await operatingPdf(p.snapshot, version);
      if ((await inspectBook(db, scope)).digest !== p.digest) throw conflict();
      await db.query(
        `INSERT INTO school.operating_register_issues(id,kind,starts,ends,version,issuer,command,reason,snapshot,digest,pdf,campus)
        SELECT $1,$2,$3,$4,$5,name,$6,$7,$8,$9,$10,$12 FROM school.employees WHERE actor=$11`,
        [
          id,
          k,
          scope.from,
          scope.to,
          version,
          command,
          reason,
          p.snapshot,
          p.digest,
          pdf,
          actor,
          scope.campus,
        ],
      );
      await db.query(
        "INSERT INTO school.operating_register_access(id,kind,starts,ends,row_count,action,campus) VALUES($1,$2,$3,$4,$5,'issue',$6)",
        [id, k, scope.from, scope.to, p.snapshot.rows.filter((r) => !r.excluded).length, scope.campus],
      );
      return { id, version };
    });
  }
  private async issued(
    db: PoolClient,
    actor: string,
    id: string,
    kind: string,
    action: 'view' | 'download',
    campus: string,
  ) {
    await requireBook(db, actor, validKind(kind), action === 'download', campus);
    const row = (
      await db.query(
        'SELECT ' +
          issueCols +
          ',snapshot' +
          (action === 'download' ? ',pdf' : '') +
          ' FROM school.operating_register_issues WHERE id=$1 AND kind=$2 AND campus=$3',
        [key(id), kind, campus],
      )
    ).rows[0];
    if (!row) throw absentRegister();
    await db.query(
      'INSERT INTO school.operating_register_access(id,kind,starts,ends,row_count,action,campus) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [
        id,
        kind,
        row.starts,
        row.ends,
        row.snapshot.rows.filter((r: { excluded?: boolean }) => !r.excluded).length,
        action,
        campus,
      ],
    );
    return row;
  }
  @Get(':kind/issues/:id')
  @Header('Cache-Control', 'private, no-store')
  detail(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Query('campus') requested: string,
  ) {
    return this.run(req, org, false, (db, actor) =>
      this.issued(db, actor, id, kind, 'view', campusScope(requested)),
    );
  }
  @Get(':kind/issues/:id/pdf')
  @Header('Cache-Control', 'private, no-store')
  async download(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Query('campus') requested: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const row = await this.run(req, org, true, (db, actor) =>
      this.issued(db, actor, id, kind, 'download', campusScope(requested)),
    );
    reply
      .type('application/pdf')
      .header(
        'Content-Disposition',
        'attachment; filename="' + kind + '-' + row.ends + '-v' + row.version + '.pdf"',
      );
    return row.pdf as Buffer;
  }
}
