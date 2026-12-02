import { BadRequestException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import {
  consultationTypes,
  consultationMonthRange,
  clearDeskFilters,
  deskFilterKeys,
  type ConsultationRow,
  type ConsultationDateRange,
  type DeskFilters,
  type MissingStudent,
  type DeskOverview,
} from '../shared/consultations.ts';
import { isCalendarDay, seoulDay } from '../shared/school.ts';
import { escapeLike, parseListParams, ValidationException } from './platform.ts';

export const consultPageSize = 30;
const CONSULT_SORTS = ['day', 'student', 'title'] as const;
export type ConsultSort = (typeof CONSULT_SORTS)[number];
export type DeskQuery = DeskFilters & {
  q: string;
  page: number;
  range: ConsultationDateRange | null;
  sortBy: ConsultSort;
  sortDir: 'asc' | 'desc';
  limit: number;
};
export function parseDeskQuery(raw: Record<string, unknown>, purpose: 'list' | 'export' = 'list'): DeskQuery {
  const fields = { ...clearDeskFilters, q: '' };
  for (const key of [...deskFilterKeys, 'q'] as const) {
    const v = raw[key] ?? '';
    if (typeof v !== 'string' || v.length > 200 || v.includes('\0'))
      throw new ValidationException('검색 조건을 확인하세요.', { [key]: '검색 조건을 확인하세요.' });
    fields[key] = v.trim().normalize('NFC');
  }
  const page = raw.page ?? '1';
  if (
    typeof page !== 'string' ||
    !/^[1-9]\d{0,5}$/.test(page) ||
    !['', 'month', 'last'].includes(fields.period) ||
    (fields.category && !Object.hasOwn(consultationTypes, fields.category)) ||
    !['', 'pending', 'contact', 'share', 'done', 'none'].includes(fields.follow) ||
    !['', 'missing'].includes(fields.view)
  )
    throw new BadRequestException('상담 목록 조건을 확인하세요.');
  const { sortBy, sortDir, limit } = parseListParams(raw, {
    allowedSort: CONSULT_SORTS,
    defaultSort: 'day',
    defaultDir: 'desc',
    defaultLimit: consultPageSize,
    maxLimit: 100,
  });
  const period = fields.view === 'missing' ? 'month' : fields.period;
  let range: ConsultationDateRange | null = null;
  if (raw.from !== undefined || raw.to !== undefined) {
    const { from, to } = raw;
    if (
      purpose !== 'export' ||
      typeof from !== 'string' ||
      typeof to !== 'string' ||
      !isCalendarDay(from) ||
      !isCalendarDay(to) ||
      from > to
    )
      throw new BadRequestException('상담일의 시작일과 종료일을 확인해 주세요.');
    range = { from, to };
  } else if (period === 'month' || period === 'last') {
    range = consultationMonthRange(seoulDay().slice(0, 7), period);
  }
  return { ...fields, page: Number(page), range, sortBy, sortDir, limit };
}

const today = "(now() AT TIME ZONE 'Asia/Seoul')::date";
const month = "date_trunc('month',now() AT TIME ZONE 'Asia/Seoul')::date";
const thisMonth = `v.day>=${month} AND v.day<${month}+interval '1 month'`;
const head = `FROM school.consultations h JOIN school.consultation_versions v
  ON (v.org,v.student,v.consultation,v.version)=(h.org,h.student,h.id,h.version)`;
const pending = `EXISTS(SELECT FROM jsonb_array_elements(v.followups) f WHERE f->>'done'='false')`;
const missingStudents = (
  consultedDuring: string,
) => `FROM school.students s WHERE school.consultation_access(s.id)
  AND EXISTS(SELECT FROM school.enrollments e WHERE (e.org,e.student)=(s.org,s.id) AND e.starts_on<=${today} AND (e.ends_on IS NULL OR e.ends_on>${today}))
  AND NOT EXISTS(SELECT 1 ${head} WHERE (h.org,h.student)=(s.org,s.id) AND ${consultedDuring})`;

export async function overview(c: PoolClient, org: string, actor: string): Promise<DeskOverview> {
  const {
    rows: [counts],
  } = await c.query(`SELECT to_char(${month},'YYYY-MM') AS month,
    count(*) FILTER(WHERE ${thisMonth})::int AS monthly,count(*) FILTER(WHERE ${pending})::int AS pending,
    (SELECT count(*)::int ${missingStudents(thisMonth)}) AS missing ${head}`);
  const { rows: staff } = await c.query(
    `SELECT m.actor AS value,p.name AS label FROM school.memberships m JOIN school.employees p USING(actor)
    WHERE m.org=$1 AND m.role IN ('teacher','operator') ORDER BY p.name,m.actor`,
    [org],
  );
  return { ...counts, actor, staff } as DeskOverview;
}

export type DeskRecord = ConsultationRow & { body?: string };
export async function consultRows(c: PoolClient, query: DeskQuery, all = false, ids?: string[]) {
  const { q, range, category, follow, counselor, owner, page, sortBy, sortDir, limit } = query;
  const dir = sortDir === 'asc' ? 'ASC' : 'DESC';
  const orderClause =
    sortBy === 'student'
      ? `s.name ${dir}, h.student ${dir}, v.day DESC, h.id`
      : sortBy === 'title'
        ? `coalesce(nullif(v.title,''),left(v.body,120)) ${dir}, v.day DESC, h.id`
        : `v.day ${dir}, h.created_at ${dir}, h.id`;
  const like = escapeLike(q.toLowerCase());
  // Match owner and action on the same follow-up, even when a consultation has two.
  const { rows } = await c.query<DeskRecord>(
    `SELECT h.id,h.student,s.name AS "studentName",v.day::text,p.name AS "counselorName",
    v.title,v.category,v.tags,v.followups,left(v.body,480) AS preview,h.version ${all ? ',v.body' : ''} ${head}
    JOIN school.students s ON (s.org,s.id)=(h.org,h.student) JOIN school.employees p ON p.actor=v.counselor
    WHERE ($1::text='' OR lower(v.title||' '||v.body) LIKE '%'||$1||'%' ESCAPE '\\'
      OR lower(s.name||' '||s.id) LIKE '%'||$1||'%' ESCAPE '\\'
      OR lower(p.name) LIKE '%'||$1||'%' ESCAPE '\\'
      OR lower(array_to_string(v.tags,' ')) LIKE '%'||$1||'%' ESCAPE '\\')
    AND v.day BETWEEN COALESCE($2::date,'-infinity') AND COALESCE($3::date,'infinity')
    AND ($10::uuid[] IS NULL OR h.id=ANY($10))
    AND ($4='' OR v.category=$4) AND ($5='' OR v.counselor=$5)
    AND ($6<>'done' OR (v.followups<>'[]'::jsonb AND NOT ${pending}))
    AND ($6<>'none' OR v.followups='[]'::jsonb)
    AND (($6 IN ('','done','none') AND $7='') OR EXISTS(SELECT FROM jsonb_array_elements(v.followups) f
        WHERE ($7='' OR f->>'owner'=$7) AND ($6 IN ('','done') OR
          (f->>'done'='false' AND ($6='pending' OR f->>'kind'=$6)))))
    ORDER BY ${orderClause} LIMIT $8 OFFSET $9`,
    [
      like,
      range?.from ?? null,
      range?.to ?? null,
      category,
      counselor,
      follow,
      owner,
      all ? null : limit + 1,
      all ? 0 : (page - 1) * limit,
      ids ?? null,
    ],
  );
  return rows;
}
export async function withoutConsultation(c: PoolClient, query: DeskQuery, all = false) {
  if (!query.range) throw new BadRequestException('미상담 학생의 조회 기간을 확인해 주세요.');
  const like = escapeLike(query.q.toLowerCase());
  const dir = query.sortBy === 'student' && query.sortDir === 'desc' ? 'DESC' : 'ASC';
  return (
    await c.query<MissingStudent>(
      `SELECT s.id,s.name,s.campus ${missingStudents('v.day BETWEEN $4::date AND $5::date')}
    AND ($1::text='' OR lower(s.name||' '||s.id) LIKE '%'||$1||'%' ESCAPE '\\')
    ORDER BY s.name ${dir},s.id ${dir} LIMIT $2 OFFSET $3`,
      [
        like,
        all ? null : query.limit + 1,
        all ? 0 : (query.page - 1) * query.limit,
        query.range.from,
        query.range.to,
      ],
    )
  ).rows;
}
