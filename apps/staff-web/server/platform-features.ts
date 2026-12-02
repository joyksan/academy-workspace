import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { consultationTitle } from '../shared/consultations.ts';
import type { SavedView, UnifiedSearchResult } from '../shared/contracts.ts';
import { escapeLike, ValidationException } from './platform.ts';
import { SchoolGuard, SchoolStore, type Member, type StaffRequest } from './school.ts';

const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const VIEW_AREAS = ['students', 'attendance', 'consultations', 'billing'] as const;
type ViewArea = (typeof VIEW_AREAS)[number];

function requireUuid(value: unknown, field: string, label: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new ValidationException(`${label} 식별자를 확인해 주세요.`, { [field]: `올바른 ${label} ID가 아닙니다.` });
  }
  return value;
}

function parseSavedViewBody(body: unknown): {
  area: ViewArea;
  name: string;
  scope: 'private' | 'org';
  query: Record<string, unknown>;
} {
  const input = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const fieldErrors: Record<string, string> = {};

  const area = input.area;
  if (typeof area !== 'string' || !VIEW_AREAS.includes(area as ViewArea)) {
    fieldErrors.area = '지원하지 않는 업무 영역입니다.';
  }

  const rawName = typeof input.name === 'string' ? input.name.trim().normalize('NFC') : '';
  if (!rawName || rawName.length > 60 || /[\r\n\0]/.test(rawName)) {
    fieldErrors.name = '보기 이름은 1~60자로 입력해 주세요.';
  }

  const scope = input.scope === undefined ? 'private' : input.scope;
  if (scope !== 'private' && scope !== 'org') {
    fieldErrors.scope = '범위는 private 또는 org여야 합니다.';
  }

  const query = input.query === undefined ? {} : input.query;
  if (!query || typeof query !== 'object' || Array.isArray(query)) {
    fieldErrors.query = '필터 조건은 객체 형태여야 합니다.';
  } else if (JSON.stringify(query).length > 4096) {
    fieldErrors.query = '필터 조건 크기가 4KB를 초과했습니다.';
  }

  if (Object.keys(fieldErrors).length) {
    throw new ValidationException('저장할 보기 입력값을 확인해 주세요.', fieldErrors);
  }
  return {
    area: area as ViewArea,
    name: rawName,
    scope: scope as 'private' | 'org',
    query: query as Record<string, unknown>,
  };
}

@Controller('api/school/:org')
@UseGuards(SchoolGuard)
export class PlatformFeaturesController {
  constructor(private readonly school: SchoolStore) {}

  @Put('notices/read-all')
  readAllNotices(@Req() req: StaffRequest, @Param('org') org: string) {
    return this.school.scope(
      req.authId,
      org,
      async (c) => {
        const res = await c.query(
          'UPDATE school.inbox_notifications SET read_at = clock_timestamp() WHERE read_at IS NULL',
        );
        return { ok: true, updated: res.rowCount ?? 0 };
      },
      req.requestId,
    );
  }

  @Put('notices/:id/read')
  readNotice(@Req() req: StaffRequest, @Param('org') org: string, @Param('id') id: string) {
    const noticeId = requireUuid(id, 'id', '알림');
    return this.school.scope(
      req.authId,
      org,
      async (c) => {
        const res = await c.query(
          'UPDATE school.inbox_notifications SET read_at = COALESCE(read_at, clock_timestamp()) WHERE id = $1 RETURNING id',
          [noticeId],
        );
        if (!res.rowCount) throw new NotFoundException('알림을 찾을 수 없습니다.');
        return { ok: true };
      },
      req.requestId,
    );
  }

  @Get('search')
  search(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Query('q') q?: unknown,
  ): Promise<UnifiedSearchResult> {
    if (q !== undefined && (typeof q !== 'string' || q.length > 200 || q.includes('\0'))) {
      throw new ValidationException('검색어를 확인해 주세요.', { q: '검색어는 200자 이하 문자열이어야 합니다.' });
    }
    const trimmed = String(q ?? '').trim().normalize('NFC');
    return this.school.scope(
      req.authId,
      org,
      async (c: PoolClient, m: Member): Promise<UnifiedSearchResult> => {
        if (!trimmed) return { students: [], consultations: [], invoices: [] };
        const like = escapeLike(trimmed.toLowerCase());
        const students = await this.school.students(c, trimmed, null, {
          sortBy: 'name',
          sortDir: 'asc',
          limit: 8,
          cursor: null,
        });

        let consultations: UnifiedSearchResult['consultations'] = [];
        if (m.role !== 'assistant') {
          const { rows } = await c.query<{
            id: string;
            student: string;
            studentName: string;
            day: string;
            title: string;
            body: string;
            category: string;
          }>(
            `SELECT h.id::text, h.student, s.name AS "studentName", v.day::text, v.title, left(v.body, 80) AS body, v.category
             FROM school.consultations h
             JOIN school.consultation_versions v
               ON (v.org, v.student, v.consultation, v.version) = (h.org, h.student, h.id, h.version)
             JOIN school.students s ON (s.org, s.id) = (h.org, h.student)
             JOIN school.employees p ON p.actor = v.counselor
             WHERE (
               lower(v.title || ' ' || v.body) LIKE '%' || $1 || '%' ESCAPE '\\'
               OR lower(s.name || ' ' || s.id) LIKE '%' || $1 || '%' ESCAPE '\\'
               OR lower(p.name) LIKE '%' || $1 || '%' ESCAPE '\\'
               OR lower(array_to_string(v.tags, ' ')) LIKE '%' || $1 || '%' ESCAPE '\\'
             )
             ORDER BY v.day DESC, h.created_at DESC, h.id
             LIMIT 8`,
            [like],
          );
          consultations = rows.map((r) => ({
            id: r.id,
            student: r.student,
            studentName: r.studentName,
            day: r.day,
            title: consultationTitle(r.title, r.body).slice(0, 120),
            category: r.category,
          }));
        }

        let invoices: UnifiedSearchResult['invoices'] = [];
        if (m.role === 'operator') {
          const { rows } = await c.query<UnifiedSearchResult['invoices'][number]>(
            `SELECT i.id::text, i.student, s.name AS "studentName", i.title, i.amount,
                    (i.issued_at AT TIME ZONE 'Asia/Seoul')::date::text AS day
             FROM billing.invoices i
             JOIN school.students s ON (s.org, s.id) = (i.org, i.student)
             WHERE NOT EXISTS (SELECT FROM billing.inactive_invoices x WHERE x.id = i.id)
               AND (
                 lower(i.title) LIKE '%' || $1 || '%' ESCAPE '\\'
                 OR lower(s.name || ' ' || s.id) LIKE '%' || $1 || '%' ESCAPE '\\'
               )
             ORDER BY i.issued_at DESC, i.id
             LIMIT 8`,
            [like],
          );
          invoices = rows;
        }
        return { students, consultations, invoices };
      },
      req.requestId,
    );
  }

  @Get('views')
  listViews(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Query('area') area?: unknown,
  ): Promise<SavedView[]> {
    let filterArea = '';
    if (area !== undefined && area !== '') {
      if (typeof area !== 'string' || !VIEW_AREAS.includes(area as ViewArea)) {
        throw new ValidationException('조회할 보기 영역을 확인해 주세요.', { area: '지원하지 않는 업무 영역입니다.' });
      }
      filterArea = area;
    }
    return this.school.scope(
      req.authId,
      org,
      async (c, m) => {
        if (filterArea === 'billing' && m.role !== 'operator') {
          throw new ForbiddenException('재무 보기를 열 수 없습니다.');
        }
        const { rows } = await c.query<SavedView>(
          `SELECT id::text, org, area, name, scope, owner, query,
                  created_at AS "createdAt", updated_at AS "updatedAt"
           FROM school.saved_views
           WHERE ($1::text = '' OR area = $1)
             AND ($2 OR area <> 'billing')
           ORDER BY scope DESC, name ASC, id ASC`,
          [filterArea, m.role === 'operator'],
        );
        return rows;
      },
      req.requestId,
    );
  }

  @Post('views')
  createView(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Body() body: unknown,
  ): Promise<SavedView> {
    const parsed = parseSavedViewBody(body);
    return this.school.scope(
      req.authId,
      org,
      async (c, m) => {
        if (parsed.area === 'billing' && m.role !== 'operator') {
          throw new ForbiddenException('재무 보기를 저장할 수 없습니다.');
        }
        if (parsed.area === 'consultations' && m.role === 'assistant') {
          throw new ForbiddenException('상담 보기를 저장할 수 없습니다.');
        }
        if (parsed.scope === 'org' && m.role !== 'operator') {
          throw new ForbiddenException('조직 공유 보기는 운영 담당만 저장할 수 있습니다.');
        }
        const { rows } = await c.query<SavedView>(
          `INSERT INTO school.saved_views(org, owner, area, name, scope, query)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)
           RETURNING id::text, org, area, name, scope, owner, query,
                     created_at AS "createdAt", updated_at AS "updatedAt"`,
          [org, m.actor, parsed.area, parsed.name, parsed.scope, JSON.stringify(parsed.query)],
        );
        return rows[0];
      },
      req.requestId,
    );
  }

  @Delete('views/:id')
  deleteView(@Req() req: StaffRequest, @Param('org') org: string, @Param('id') id: string) {
    const viewId = requireUuid(id, 'id', '저장된 보기');
    return this.school.scope(
      req.authId,
      org,
      async (c) => {
        const res = await c.query('DELETE FROM school.saved_views WHERE id = $1 RETURNING id', [viewId]);
        if (!res.rowCount) throw new NotFoundException('저장된 보기를 찾을 수 없습니다.');
        return { ok: true };
      },
      req.requestId,
    );
  }
}
