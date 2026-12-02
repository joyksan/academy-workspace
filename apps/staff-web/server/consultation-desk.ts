import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import type { PoolClient } from 'pg';
import writeExcelFile, { type SheetData } from 'write-excel-file/node';
import {
  consultationTitle,
  consultationExportName,
  consultationTypes,
  followupKinds,
  followupStatus,
  type DeskPage,
  type ConsultationType,
  type TagChange,
} from '../shared/consultations.ts';
import {
  consultPageSize,
  consultRows,
  overview,
  parseDeskQuery,
  withoutConsultation,
} from './consultation-query.ts';
import { saveConsultation } from './consultations.ts';
import { SchoolGuard, SchoolStore, type Member, type StaffRequest } from './school.ts';

type Selection = { id: string; version: number };
type BatchRequest = { items: Selection[]; commandId: string };
type BatchChange = TagChange | { operation: 'category'; category: ConsultationType };
const uuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(v);

function tagName(value: unknown) {
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!name || name.length > 32 || /[\r\n\0]/.test(name))
    throw new BadRequestException('태그 이름을 1~32자로 입력해 주세요.');
  return name;
}
function parseTagChange(body: { operation?: unknown; tag?: unknown; newTag?: unknown }): TagChange {
  const tag = tagName(body?.tag);
  const operation = body.operation === undefined ? 'add' : body.operation;
  if (operation === 'rename') return { operation, tag, newTag: tagName(body.newTag) };
  if ((operation === 'add' || operation === 'remove') && body.newTag === undefined) return { operation, tag };
  throw new BadRequestException('태그 작업을 확인해 주세요.');
}
@Controller('api/school/:org/consultations')
@UseGuards(SchoolGuard)
export class ConsultationDeskController {
  constructor(private readonly school: SchoolStore) {}
  private scoped<T>(r: StaffRequest, org: string, job: (c: PoolClient, m: Member) => Promise<T>) {
    return this.school.scope(
      r.authId,
      org,
      (c, m) => {
        if (m.role === 'assistant') throw new ForbiddenException('상담을 열 수 없습니다.');
        return job(c, m);
      },
      r.requestId,
    );
  }
  @Get() list(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Query() raw: Record<string, string>,
  ): Promise<DeskPage> {
    return this.scoped(r, org, async (c) => {
      const q = parseDeskQuery(raw);
      const rows = q.view ? [] : await consultRows(c, q),
        students = q.view ? await withoutConsultation(c, q) : [];
      return {
        rows: rows.slice(0, q.limit),
        students: students.slice(0, q.limit),
        more: Math.max(rows.length, students.length) > q.limit,
      };
    });
  }
  @Get('overview') metrics(@Req() r: StaffRequest, @Param('org') org: string) {
    return this.scoped(r, org, (c, m) => overview(c, org, m.actor));
  }
  @Post('export')
  @HttpCode(200)
  async export(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Query() raw: Record<string, string>,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    return this.workbook(r, org, raw, res);
  }
  @Post('export/selected')
  @HttpCode(200)
  exportSelected(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Body() body: { ids?: unknown },
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const ids = body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > consultPageSize || !ids.every(uuid))
      throw new BadRequestException('내려받을 상담을 선택하세요.');
    const normalized = ids.map((id) => id.toLowerCase());
    if (new Set(normalized).size !== ids.length)
      throw new BadRequestException('선택한 상담이 중복됩니다.');
    return this.workbook(r, org, {}, res, normalized);
  }
  private async workbook(
    r: StaffRequest, org: string, raw: Record<string, string>, res: FastifyReply, ids?: string[],
  ) {
    const { buffer, name } = await this.scoped(r, org, async (c) => {
      const q = parseDeskQuery(raw, 'export'),
        missing = q.view === 'missing';
      const data: string[][] = [];
      if (missing) for (const s of await withoutConsultation(c, q, true)) data.push([s.id, s.name, s.campus]);
      else {
        const staff = (
          await c.query(
            'SELECT actor,name FROM school.employees JOIN school.memberships USING(actor) WHERE org=$1',
            [org],
          )
        ).rows;
        const names = new Map(staff.map((s) => [s.actor, s.name]));
        const records = await consultRows(c, q, true, ids);
        if (ids && records.length !== ids.length)
          throw new ForbiddenException('선택한 상담을 내려받을 수 없습니다. 목록을 다시 확인하세요.');
        for (const row of records)
          data.push([
            row.student,
            row.studentName,
            row.day,
            row.counselorName,
            consultationTypes[row.category],
            consultationTitle(row.title, row.body!),
            row.body!,
            followupStatus(row.followups),
            row.followups
              .map((f) =>
                [followupKinds[f.kind], names.get(f.owner) ?? f.owner, f.due, f.done ? '완료' : '대기']
                  .filter(Boolean)
                  .join(' · '),
              )
              .join('\n'),
            row.tags.join(', '),
          ]);
      }
      const headers = missing
        ? ['학번', '학생', '캠퍼스']
        : ['학번', '학생', '상담일', '상담자', '유형', '제목', '상담 내용', '후속 상태', '후속 조치', '태그'];
      const sheet: SheetData = [
        headers.map((value) => ({ type: String, value, fontWeight: 'bold' })),
        ...data.map((row) => row.map((value) => ({ type: String, value }))),
      ];
      const name = ids ? '선택한 상담.xlsx' : consultationExportName(missing, q.range);
      const buffer = await writeExcelFile(sheet, {
        sheet: missing ? '미상담 학생' : '상담 목록',
        stickyRowsCount: 1,
        columns: headers.map((_, i) => ({ width: [12, 16, 16, 16, 12, 44, 66, 20, 42, 22][i] })),
      }).toBuffer();
      await c.query(
        `INSERT INTO school.consultation_exports(org,actor,request_id,view_name,row_count,consulted_days)
         VALUES ($1,current_setting('school.actor'),current_setting('school.request')::uuid,$2,$3,daterange($4::date,$5::date,'[]'))`,
        [org, missing ? 'missing' : 'records', data.length, q.range?.from ?? null, q.range?.to ?? null],
      );
      return { buffer, name };
    });
    res
      .header('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(name))
      .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return buffer;
  }
  @Post('tags')
  @HttpCode(200)
  batch(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Body()
    body: BatchRequest & { tag: unknown; operation?: unknown; newTag?: unknown },
  ) {
    return this.applyBatch(r, org, body, parseTagChange(body));
  }
  @Post('category')
  @HttpCode(200)
  category(@Req() r: StaffRequest, @Param('org') org: string,
    @Body() body: BatchRequest & { category: ConsultationType }) {
    if (typeof body?.category !== 'string' || !Object.hasOwn(consultationTypes, body.category))
      throw new BadRequestException('상담 유형을 선택하세요.');
    return this.applyBatch(r, org, body, { operation: 'category', category: body.category });
  }
  private applyBatch(r: StaffRequest, org: string, body: BatchRequest, change: BatchChange) {
    return this.scoped(r, org, async (c, m) => {
      if (
        !uuid(body?.commandId) ||
        !Array.isArray(body.items) ||
        !body.items.length ||
        body.items.length > consultPageSize ||
        body.items.some((i) => !i || !uuid(i.id) || !Number.isSafeInteger(i.version) || i.version < 1)
      )
        throw new BadRequestException('선택한 상담을 확인하세요.');
      const items = body.items
        .map((i) => ({ id: i.id.toLowerCase(), version: i.version }))
        .sort((a, b) => a.id.localeCompare(b.id));
      const ids = items.map((i) => i.id);
      if (new Set(ids).size !== ids.length) throw new BadRequestException('선택한 상담이 중복됩니다.');
      const { rows } = await c.query(
        `SELECT h.id,h.student,h.version,v.day::text,v.counselor,v.body FROM school.consultations h JOIN school.consultation_versions v
        ON (v.org,v.student,v.consultation,v.version)=(h.org,h.student,h.id,h.version) WHERE h.id=ANY($1::uuid[])`,
        [ids],
      );
      if (rows.length !== ids.length)
        throw new ForbiddenException('선택한 상담을 변경할 수 없습니다. 목록을 새로 확인하세요.');
      // Keep existing add-only request receipts replayable after this upgrade.
      const fingerprint = createHash('sha256')
        .update(JSON.stringify([change.operation === 'add' ? change.tag : change, items]))
        .digest('hex');
      const inserted = await c.query(
        'INSERT INTO school.consultation_batches(org,actor,key,fingerprint) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
        [org, m.actor, body.commandId, fingerprint],
      );
      if (!inserted.rowCount) {
        const previous = (
          await c.query(
            'SELECT fingerprint FROM school.consultation_batches WHERE org=$1 AND actor=$2 AND key=$3',
            [org, m.actor, body.commandId],
          )
        ).rows[0];
        if (previous?.fingerprint !== fingerprint)
          throw new ConflictException('이미 사용한 일괄 변경 요청입니다.');
      } else {
        const byId = new Map(rows.map((row) => [row.id, row]));
        for (const item of items) {
          const row = byId.get(item.id)!;
          // Pass through the note fields only from the exact revision the user reviewed.
          if (row.version !== item.version)
            throw new ConflictException('다른 직원이 먼저 저장했습니다. 최신 상담 기록을 확인하세요.');
          await saveConsultation(
            c,
            m,
            org,
            row.student,
            item.id,
            {
              day: row.day,
              counselor: row.counselor,
              body: row.body,
              ...(change.operation === 'category' && { category: change.category }),
              expectedVersion: item.version,
              commandId: randomUUID(),
            },
            change.operation === 'category' ? undefined : change,
          );
        }
      }
      return { count: items.length };
    });
  }
}
