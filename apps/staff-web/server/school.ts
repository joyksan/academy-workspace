import { localShuttleEnabled } from './shuttle-config.ts';
import {
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Put,
  Query,
  Req,
  Res,
  Body,
  UseGuards,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { AcademicAuth, checkOrigin } from './login.ts';
import { encodeCursor, escapeLike, parseListParams, ValidationException } from './platform.ts';
import { Store } from './store.ts';
import { publicDemoOrg } from './public-demo.ts';
import type { Area, Notice } from '../shared/contracts.ts';
import { won } from '../shared/billing.ts';
import { noticeStates, type NoticeState } from '../shared/billing-notice.ts';
import { attendanceLabels, isCalendarDay, seoulDay } from '../shared/school.ts';
import type {
  AttendanceChange,
  AttendanceStatus,
  MarkCommand,
  LessonDay,
  LessonRow,
  Roster,
  RosterRow,
  StudentRow,
  StudentDetail,
  StudentTimelineEvent,
} from '../shared/school.ts';

export interface StaffRequest extends FastifyRequest {
  authId: string;
  requestId?: string;
}
export interface Member {
  actor: string;
  role: 'teacher' | 'operator' | 'assistant';
}
const STUDENT_SORT_COLUMNS = {
  name: 's.name',
  id: 's.id',
  campus: 's.campus',
} as const;
type StudentSort = keyof typeof STUDENT_SORT_COLUMNS;

const LESSON_SORT_COLUMNS = {
  day: 'l.day',
  name: 'c.name',
} as const;
type LessonSort = keyof typeof LESSON_SORT_COLUMNS;
const unavailable = () => new NotFoundException('이 기록을 열 수 없습니다.');
const assigned = `(current_setting('school.role')='operator' OR (current_setting('school.role')='teacher' AND EXISTS
  (SELECT FROM school.assignments a WHERE a.class_id=c.id AND a.actor=current_setting('school.actor') AND a.active)))`;
const enrolled = (day: string) => `e.starts_on<=${day} AND (e.ends_on IS NULL OR ${day}<e.ends_on)`;
const today = "(now() AT TIME ZONE 'Asia/Seoul')::date";
const visibleStudentClasses = `FROM school.enrollments e JOIN school.classes c ON c.id=e.class_id
  WHERE e.student=s.id AND ${enrolled(today)} AND ${assigned}`;
const studentLike = (query: string) => escapeLike(query.trim().normalize('NFC').toLowerCase());
function studentSearch(q: unknown): string {
  if (q === undefined) return '';
  if (typeof q !== 'string' || q.length > 200 || q.includes('\0'))
    throw new ValidationException('검색어를 확인해 주세요.', { q: '검색어는 200자 이하 문자열이어야 합니다.' });
  return q;
}

@Injectable()
export class SchoolGuard implements CanActivate {
  constructor(private readonly auth: AcademicAuth) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<StaffRequest>();
    ctx.switchToHttp().getResponse<FastifyReply>().header('Cache-Control', 'private, no-store');
    if (req.method !== 'GET') checkOrigin(req);
    req.authId = await this.auth.identify(req);
    return true;
  }
}

@Injectable()
export class SchoolStore {
  constructor(private readonly db: Store) {}
  async scope<T>(
    authId: string,
    org: string,
    job: (c: PoolClient, m: Member) => Promise<T>,
    requestId?: string,
  ) {
    const publicOrg = publicDemoOrg();
    if (publicOrg && org !== publicOrg) throw new ForbiddenException('이 학원을 이용할 수 없습니다.');
    return this.db.transaction(async (c) => {
      const { rows } = await c.query<Member>('SELECT * FROM school.membership_for($1,$2)', [authId, org]);
      const member = rows[0];
      if (!member) throw new ForbiddenException('이 학원을 이용할 수 없습니다.');
      await c.query(
        `SELECT set_config('school.org',$1,true), set_config('school.actor',$2,true),
        set_config('school.role',$3,true),set_config('school.request',$4,true)`,
        [org, member.actor, member.role, requestId ?? randomUUID()],
      );
      return job(c, member);
    });
  }
  async students(
    c: PoolClient,
    query: string,
    id: string | null = null,
    opts?: {
      sortBy?: StudentSort;
      sortDir?: 'asc' | 'desc';
      limit?: number;
      cursor?: { v: string; id: string } | null;
    },
  ): Promise<StudentRow[]> {
    const like = studentLike(query);
    const sortBy: StudentSort = opts?.sortBy ?? 'name';
    const dir = opts?.sortDir === 'desc' ? 'DESC' : 'ASC';
    const cmp = dir === 'DESC' ? '<' : '>';
    const col = STUDENT_SORT_COLUMNS[sortBy];
    const orderBy = sortBy === 'id' ? `s.id ${dir}` : `${col} ${dir}, s.id ${dir}`;
    const cursorClause =
      sortBy === 'id'
        ? `($3::text IS NULL OR s.id ${cmp} $4::text)`
        : `($3::text IS NULL OR (${col}, s.id) ${cmp} ($3::text, $4::text))`;
    const params: unknown[] = [id, like, opts?.cursor?.v ?? null, opts?.cursor?.id ?? null];
    let limitSql = '';
    if (opts?.limit) {
      params.push(opts.limit + 1);
      limitSql = `LIMIT $${params.length}`;
    }
    const { rows } = await c.query<StudentRow>(
      `SELECT s.id,s.name,s.campus,visible.classes
      FROM school.students s CROSS JOIN LATERAL (
        SELECT ARRAY(SELECT DISTINCT c.name ${visibleStudentClasses} ORDER BY c.name) AS classes
      ) visible WHERE (current_setting('school.role')='operator' OR cardinality(visible.classes)>0)
        AND ($1::text IS NULL OR s.id=$1)
        AND ($2::text='' OR lower(s.name || ' ' || s.id) LIKE '%' || $2 || '%' ESCAPE '\\')
        AND ${cursorClause}
      ORDER BY ${orderBy}
      ${limitSql}`,
      params,
    );
    return rows;
  }
  async studentCount(c: PoolClient, query: string) {
    const { rows } = await c.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM school.students s
       WHERE (current_setting('school.role')='operator' OR EXISTS (SELECT 1 ${visibleStudentClasses}))
         AND ($1::text='' OR lower(s.name || ' ' || s.id) LIKE '%' || $1 || '%' ESCAPE '\\')`,
      [studentLike(query)],
    );
    return rows[0];
  }
  async student(c: PoolClient, m: Member, id: string, date?: string): Promise<StudentDetail> {
    const [student] = await this.students(c, '', id);
    if (!student) throw unavailable();
    const asOf = date || seoulDay();
    if (
      !/^\d{4}-\d\d-\d\d$/.test(asOf) ||
      !Number.isFinite(Date.parse(asOf)) ||
      new Date(asOf).toISOString().slice(0, 10) !== asOf
    )
      throw new BadRequestException('기준일을 확인해 주세요.');
    if (m.role !== 'operator' && asOf !== seoulDay())
      throw new ForbiddenException('현재 보호자 관계만 볼 수 있습니다.');
    const guardians = await c.query(
      `SELECT g.id,g.name,k.learning,CASE WHEN $3 THEN k.billing END AS billing,k.starts_on::text AS since,
       k.ends_on::text AS "endsOn"
      FROM school.guardian_links k JOIN school.guardians g ON g.id=k.guardian WHERE k.student=$1
      AND k.starts_on<=$2::date AND (k.ends_on IS NULL OR $2::date<k.ends_on) AND ($3 OR k.learning)
      ORDER BY g.id`,
      [id, asOf, m.role === 'operator'],
    );
    const attendance = await c.query(
      `SELECT a.lesson,c.name,l.day::text,a.status,a.version FROM school.attendance a
      JOIN school.lessons l ON l.id=a.lesson JOIN school.classes c ON c.id=l.class_id
      WHERE a.student=$1 AND ${assigned} ORDER BY l.day DESC,l.starts_at DESC,l.id`,
      [id],
    );
    const historyRows =
      m.role === 'operator'
        ? (
            await c.query<{
              id: string;
              version: number;
              actor: string;
              at: Date | string;
              lessonName: string;
              day: string;
              before: AttendanceStatus | null;
              after: AttendanceStatus;
            }>(
              `SELECT a.id::text,a.version,e.name AS actor,a.at,c.name AS "lessonName",
      l.day::text,a.before_status AS before,a.after_status AS after FROM school.attendance_audit a
      JOIN school.employees e ON e.actor=a.actor JOIN school.lessons l ON l.id=a.lesson
      JOIN school.classes c ON c.id=l.class_id WHERE a.student=$1 ORDER BY a.id DESC`,
              [id],
            )
          ).rows
        : null;
    const history: AttendanceChange[] | null = historyRows
      ? historyRows.map(({ id: _id, at, ...row }) => ({
          ...row,
          at: at instanceof Date ? at.toISOString() : String(at),
        }))
      : null;
    const timeline = m.role === 'operator' ? await this.studentTimeline(c, id, historyRows ?? []) : null;
    const inquiries = m.role === 'operator' ? (await c.query(
      'SELECT id,course FROM school.inquiries WHERE student=$1 ORDER BY course,id', [id],
    )).rows : [];
    return { ...student, inquiries, asOf, guardians: guardians.rows, attendance: attendance.rows, history, timeline };
  }
  private async studentTimeline(
    c: PoolClient,
    id: string,
    attendanceRows: {
      id: string;
      actor: string;
      at: Date | string;
      lessonName: string;
      day: string;
      before: AttendanceStatus | null;
      after: AttendanceStatus;
    }[],
  ): Promise<StudentTimelineEvent[]> {
    const iso = (value: Date | string) => (value instanceof Date ? value.toISOString() : String(value));
    const [reg, consult, billEntries, billChanges, notices] = await Promise.all([
      c.query<{
        id: string;
        entity: string;
        at: Date | string;
        actor: string;
        before_record: Record<string, unknown> | null;
        after_record: Record<string, unknown>;
        class_name: string | null;
        guardian_name: string | null;
      }>(
        `SELECT ra.id::text,ra.entity,ra.at,e.name AS actor,ra.before_record,ra.after_record,
         cl.name AS class_name,g.name AS guardian_name
         FROM school.registration_audit ra
         JOIN school.employees e ON e.actor=ra.actor
         LEFT JOIN school.classes cl ON cl.org=ra.org AND ra.entity='enrollments' AND cl.id=ra.after_record->>'class_id'
         LEFT JOIN school.guardians g ON g.org=ra.org AND ra.entity='guardian_links' AND g.id=ra.after_record->>'guardian'
         WHERE ra.subject=$1 ORDER BY ra.id DESC`,
        [id],
      ),
      c.query<{
        consultation: string;
        version: number;
        at: Date | string;
        actor: string;
        title: string;
        day: string;
      }>(
        `SELECT ca.consultation::text,ca.version,ca.at,e.name AS actor,cv.title,cv.day::text
         FROM school.consultation_audit ca
         JOIN school.consultation_versions cv
           ON (cv.org,cv.student,cv.consultation,cv.version)=(ca.org,ca.student,ca.consultation,ca.version)
         JOIN school.employees e ON e.actor=ca.actor
         WHERE ca.student=$1 ORDER BY ca.at DESC,ca.version DESC`,
        [id],
      ),
      c.query<{
        invoice: string;
        reference: string;
        kind: 'charge' | 'receipt' | 'refund';
        amount: number;
        at: Date | string;
        actor: string;
        title: string;
        target_title: string | null;
      }>(
        `SELECT be.invoice::text,be.reference,be.kind,be.amount,ba.at,
         COALESCE(e.name,CASE ba.source WHEN 'webhook' THEN 'PG 웹훅' WHEN 'payer' THEN '납부자 링크' ELSE '시스템' END) AS actor,
         bi.title, ti.title AS target_title
         FROM billing.entries be
         JOIN billing.invoices bi ON bi.org=be.org AND bi.id=be.invoice
         JOIN billing.audit ba ON (ba.invoice,ba.reference)=(be.invoice,be.reference)
         LEFT JOIN billing.operations bo ON bo.id=be.operation
         LEFT JOIN billing.invoices ti ON ti.org=bo.org AND ti.id=bo.target_invoice
         LEFT JOIN school.employees e ON e.actor=ba.actor
         WHERE bi.student=$1 ORDER BY ba.at DESC`,
        [id],
      ),
      c.query<{
        command: string;
        reason: string;
        at: Date | string;
        actor: string;
        title: string | null;
        is_group: boolean;
      }>(
        `SELECT ic.command::text,ic.reason,ic.at,e.name AS actor,bi.title,ic.group_id IS NOT NULL AS is_group
         FROM billing.invoice_changes ic
         LEFT JOIN billing.invoices bi ON bi.org=ic.org AND bi.id=ic.replacement
         JOIN school.employees e ON e.actor=ic.actor
         WHERE bi.student=$1
            OR (ic.group_id IS NOT NULL AND EXISTS (
              SELECT FROM billing.invoice_group_items igi JOIN billing.invoices gi ON gi.org=igi.org AND gi.id=igi.invoice
              WHERE igi.org=ic.org AND igi.group_id=ic.group_id AND gi.student=$1
            ))
         ORDER BY ic.at DESC`,
        [id],
      ),
      c.query<{
        invoice: string;
        state: NoticeState;
        at: Date | string;
        actor: string;
        title: string;
      }>(
        `SELECT na.invoice::text,na.state,na.at,e.name AS actor,bi.title
         FROM billing.notice_audit na
         JOIN billing.invoices bi ON bi.org=na.org AND bi.id=na.invoice
         JOIN school.employees e ON e.actor=na.actor
         WHERE bi.student=$1 ORDER BY na.at DESC`,
        [id],
      ),
    ]);
    const events: StudentTimelineEvent[] = [];
    for (const r of attendanceRows) {
      events.push({
        id: 'att-' + r.id,
        kind: 'attendance',
        at: iso(r.at),
        actor: r.actor,
        summary: `${r.before ? attendanceLabels[r.before] : '미기록'} → ${attendanceLabels[r.after]}`,
        detail: `${r.lessonName} · ${r.day} 수업`,
      });
    }
    for (const r of reg.rows) {
      const after = r.after_record;
      let summary = '학적 정보 변경';
      let detail = '';
      if (r.entity === 'students') {
        summary = '학생 등록';
        detail = [after.name, after.campus].filter(Boolean).join(' · ');
      } else if (r.entity === 'guardians') {
        summary = '보호자 등록';
        detail = String(after.name ?? '');
      } else if (r.entity === 'guardian_links') {
        const who = r.guardian_name || String(after.guardian ?? '');
        if (r.before_record) {
          summary = '보호자 관계 종료일 설정';
          detail = `${who}${after.ends_on ? ' · ' + String(after.ends_on) + '부터 종료' : ''}`;
        } else {
          const perms = [after.learning ? '학습 열람' : '', after.billing ? '청구 수신' : '']
            .filter(Boolean)
            .join(' · ');
          summary = '보호자 관계 연결';
          detail = [who, perms || '권한 없음'].filter(Boolean).join(' · ');
        }
      } else if (r.entity === 'enrollments') {
        summary = '수강 반 배정';
        detail = [r.class_name || String(after.class_id ?? ''), after.starts_on ? String(after.starts_on) + ' 시작' : '']
          .filter(Boolean)
          .join(' · ');
      }
      events.push({
        id: 'reg-' + r.id,
        kind: 'registration',
        at: iso(r.at),
        actor: r.actor,
        summary,
        detail,
      });
    }
    for (const r of consult.rows) {
      events.push({
        id: `con-${r.consultation}-${r.version}`,
        kind: 'consultation',
        at: iso(r.at),
        actor: r.actor,
        summary: r.version === 1 ? '상담 작성' : `상담 정정 (v${r.version})`,
        detail: `${r.title || '제목 없음'} · ${r.day}`,
      });
    }
    const billingKindLabel = { charge: '청구 발행', receipt: '수납 완료', refund: '환불 기록' } as const;
    for (const r of billEntries.rows) {
      events.push({
        id: `bil-${r.invoice}-${r.reference}`,
        kind: 'billing',
        at: iso(r.at),
        actor: r.actor,
        summary: billingKindLabel[r.kind],
        detail: `${r.kind === 'refund' && r.target_title ? `${r.title} (${r.target_title})` : r.title} · ${won(r.amount)}`,
      });
    }
    for (const r of billChanges.rows) {
      events.push({
        id: 'bchg-' + r.command,
        kind: 'billing',
        at: iso(r.at),
        actor: r.actor,
        summary: r.is_group ? '묶음 해제' : '청구 정정',
        detail: [r.title, r.reason].filter(Boolean).join(' · '),
      });
    }
    for (const r of notices.rows) {
      events.push({
        id: `not-${r.invoice}-${r.state}`,
        kind: 'notice',
        at: iso(r.at),
        actor: r.actor,
        summary: '청구 안내 · ' + noticeStates[r.state],
        detail: r.title,
      });
    }
    events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id.localeCompare(a.id));
    return events.slice(0, 200);
  }
  async lessonDays(c: PoolClient): Promise<LessonDay[]> {
    const { rows } = await c.query<LessonDay>(
      `SELECT l.day::text, count(*)::int AS total
       FROM school.lessons l JOIN school.classes c ON (c.org,c.id)=(l.org,l.class_id)
       WHERE l.cancelled_at IS NULL AND ${assigned} GROUP BY l.day ORDER BY l.day DESC`,
    );
    return rows;
  }
  async lessons(
    c: PoolClient,
    id: string | null = null,
    opts?: { day?: string; sortBy?: LessonSort; sortDir?: 'asc' | 'desc'; limit?: number },
  ): Promise<LessonRow[]> {
    const sortBy: LessonSort = opts?.sortBy ?? 'day';
    const dir = opts?.sortDir === 'asc' ? 'ASC' : 'DESC';
    const orderBy =
      sortBy === 'name'
        ? `c.name ${dir}, l.day DESC, l.starts_at ASC, l.id ASC`
        : `l.day ${dir}, l.starts_at ASC, c.name ASC, l.id ASC`;
    const limitSql = opts?.limit ? 'LIMIT $3' : '';
    const params: unknown[] = [id, opts?.day ?? null];
    if (opts?.limit) params.push(opts.limit);
    const { rows } = await c.query<LessonRow>(
      `SELECT l.id,l.class_id AS "classId",c.name,c.campus,l.day::text,to_char(l.starts_at,'HH24:MI') AS "startsAt",l.kind,
      count(DISTINCT e.student)::int AS total,count(DISTINCT a.student)::int AS marked FROM school.lessons l
      JOIN school.classes c ON c.id=l.class_id LEFT JOIN LATERAL school.lesson_students(l.id) e ON true
      LEFT JOIN school.attendance a ON a.lesson=l.id AND a.student=e.student WHERE l.cancelled_at IS NULL AND ${assigned} AND ($1::text IS NULL OR l.id=$1) AND ($2::date IS NULL OR l.day=$2::date)
      GROUP BY l.org,l.id,c.org,c.id ORDER BY ${orderBy} ${limitSql}`,
      params,
    );
    return rows;
  }
  async roster(c: PoolClient, id: string): Promise<Roster> {
    const [lesson] = await this.lessons(c, id);
    if (!lesson) throw unavailable();
    const { rows } = await c.query<RosterRow>(
      `SELECT DISTINCT s.id,s.name,s.campus,a.status,coalesce(a.version,0) AS version
      FROM school.lessons l JOIN school.classes c ON c.id=l.class_id JOIN LATERAL school.lesson_students(l.id) e ON true
      JOIN school.students s ON s.id=e.student LEFT JOIN school.attendance a ON a.lesson=l.id AND a.student=s.id
      WHERE l.id=$1 AND ${assigned} ORDER BY s.name,s.id`,
      [id],
    );
    return { lesson, rows };
  }
  async mark(c: PoolClient, m: Member, org: string, lesson: string, student: string, body: MarkCommand) {
    if (
      !body ||
      typeof body.status !== 'string' ||
      !Object.hasOwn(attendanceLabels, body.status) ||
      !Number.isSafeInteger(body.expectedVersion) ||
      body.expectedVersion < 0 ||
      body.expectedVersion > 2147483646 ||
      typeof body.commandId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(body.commandId)
    )
      throw new BadRequestException('출결 상태와 저장할 기록을 확인해 주세요.');
    const allowed = await c.query('SELECT school.lock_roster_member($1,$2) AS allowed', [lesson, student]);
    if (!allowed.rows[0].allowed) throw unavailable();
    const claim = await c.query(
      `INSERT INTO school.commands(org,actor,key,lesson,student,status,expected)
      VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
      [org, m.actor, body.commandId, lesson, student, body.status, body.expectedVersion],
    );
    if (!claim.rowCount) {
      const prev = (
        await c.query('SELECT * FROM school.commands WHERE actor=$1 AND key=$2', [m.actor, body.commandId])
      ).rows[0];
      if (
        prev.lesson !== lesson ||
        prev.student !== student ||
        prev.status !== body.status ||
        prev.expected !== body.expectedVersion
      )
        throw new ConflictException('이미 사용한 저장 요청입니다.');
      return { status: prev.status, version: prev.result_version };
    }
    await c.query(
      `SELECT pg_advisory_xact_lock(hashtextextended(json_build_array($1::text,$2::text,$3::text)::text,0)),
      set_config('school.command',$4,true)`,
      [org, lesson, student, body.commandId],
    );
    const old = (
      await c.query(
        'SELECT status,version FROM school.attendance WHERE lesson=$1 AND student=$2 FOR UPDATE',
        [lesson, student],
      )
    ).rows[0];
    let version = old?.version ?? 0;
    if (version !== body.expectedVersion)
      throw new ConflictException('다른 직원이 출결을 변경했습니다. 최신 상태를 확인해 주세요.');
    if (old?.status !== body.status) {
      version++;
      await c.query(
        `INSERT INTO school.attendance(org,lesson,student,status,version) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT(org,lesson,student) DO UPDATE SET status=excluded.status,version=excluded.version`,
        [org, lesson, student, body.status, version],
      );
    }
    await c.query('UPDATE school.commands SET result_version=$3 WHERE actor=$1 AND key=$2', [
      m.actor,
      body.commandId,
      version,
    ]);
    return { status: body.status, version };
  }
}

@Controller('api/school/:org')
@UseGuards(SchoolGuard)
export class SchoolController {
  constructor(private readonly db: SchoolStore) {}
  @Get('space') space(@Req() req: StaffRequest, @Param('org') org: string) {
    return this.db.scope(
      req.authId,
      org,
      async (c, m) => {
        const { rows } = await c.query<{
          id: string;
          title: string;
          kind: NonNullable<Notice['kind']>;
          targetArea: Area;
          targetStudent: string | null;
          targetId: string | null;
          date: string;
          read: boolean;
        }>(
          `SELECT id::text, title, kind, target_area AS "targetArea", target_student AS "targetStudent",
                  target_id AS "targetId",
                  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS date,
                  (read_at IS NOT NULL) AS read
           FROM school.inbox_notifications
           ORDER BY created_at DESC, id DESC
           LIMIT 30`,
        );
        const assignedExams = m.role !== 'operator' && (await c.query(
          'SELECT 1 FROM school.exam_assignments WHERE org=$1 AND actor=$2 AND allowed LIMIT 1',
          [org, m.actor],
        )).rowCount === 1;
        return {
          org,
          assignedExams,
          areas: [
            'work',
            'chat',
            'students',
            'attendance',
            'personnel',
            ...(localShuttleEnabled() ? ['shuttle'] : []),
            ...(m.role === 'assistant' ? (assignedExams ? ['learning'] : []) : ['consultations','learning']),
            ...(m.role === 'teacher' ? ['statements'] : []),
            ...(m.role === 'operator' ? ['admissions', 'reports', 'billing', 'settlements', 'settings', 'inventory'] : []),
          ],
          files: [],
          folders: [],
          notices: rows.map((row) => ({ ...row, file: null })),
        };
      },
      req.requestId,
    );
  }
  @Get('students') students(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Query() raw: Record<string, unknown>,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const q = studentSearch(raw.q);
    const parsed = parseListParams(raw, {
      allowedSort: ['name', 'id', 'campus'] as const,
      defaultSort: 'name',
      defaultDir: 'asc',
      defaultLimit: 100,
      maxLimit: 200,
    });
    return this.db.scope(
      req.authId,
      org,
      async (c) => {
        const rows = await this.db.students(c, q, null, parsed);
        if (rows.length > parsed.limit) {
          const page = rows.slice(0, parsed.limit);
          const last = page[page.length - 1];
          const cursorVal =
            parsed.sortBy === 'campus' ? last.campus : parsed.sortBy === 'id' ? last.id : last.name;
          res.header('X-Next-Cursor', encodeCursor(cursorVal, last.id));
          return page;
        }
        return rows;
      },
      req.requestId,
    );
  }
  @Get('student-count') studentCount(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Query('q') raw: unknown,
  ) {
    const q = studentSearch(raw);
    return this.db.scope(req.authId, org, (c) => this.db.studentCount(c, q), req.requestId);
  }
  @Get('students/:id') student(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('id') id: string,
    @Query('asOf') asOf?: string,
  ) {
    return this.db.scope(req.authId, org, (c, m) => this.db.student(c, m, id, asOf), req.requestId);
  }
  @Get('lesson-days') lessonDays(@Req() req: StaffRequest, @Param('org') org: string) {
    return this.db.scope(req.authId, org, (c) => this.db.lessonDays(c), req.requestId);
  }
  @Get('lessons') lessons(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Query() raw: Record<string, unknown>,
  ) {
    const parsed = parseListParams(raw, {
      allowedSort: ['day', 'name'] as const,
      defaultSort: 'day',
      defaultDir: 'desc',
      defaultLimit: 100,
      maxLimit: 200,
    });
    const day = raw.day;
    if (day !== undefined && (typeof day !== 'string' || !isCalendarDay(day))) {
      throw new ValidationException('수업 조회일을 확인하세요.', { day: '유효한 수업일을 선택하세요.' });
    }
    const limit = day && raw.limit === undefined ? undefined : parsed.limit;
    return this.db.scope(
      req.authId,
      org,
      (c) => this.db.lessons(c, null, { ...parsed, day, limit }),
      req.requestId,
    );
  }
  @Get('lessons/:id') roster(@Req() req: StaffRequest, @Param('org') org: string, @Param('id') id: string) {
    return this.db.scope(req.authId, org, (c) => this.db.roster(c, id), req.requestId);
  }
  @Put('lessons/:lesson/attendance/:student') mark(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('lesson') lesson: string,
    @Param('student') student: string,
    @Body() body: MarkCommand,
  ) {
    return this.db.scope(
      req.authId,
      org,
      (c, m) => this.db.mark(c, m, org, lesson, student, body),
      req.requestId,
    );
  }
}
