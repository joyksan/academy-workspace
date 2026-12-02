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
  Req,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { isCommandId } from '../shared/school.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import { Store } from './store.ts';
import { publicDemoOrg } from './public-demo.ts';
export const validRecipient = (role: unknown) =>
  role === 'student' || role === 'guardian' || role === 'candidate';
export const examInput = () => new BadRequestException('대상·권한과 선택한 판을 확인하세요.');
const changed = () => new ConflictException('기록이 변경됐습니다. 최신 판을 확인하세요.');
@Controller('api/school/:org/exam-access')
@UseGuards(SchoolGuard)
export class ExamAccessController {
  constructor(private readonly school: SchoolStore) {}
  private desk<T>(req: StaffRequest, org: string, id: string, fn: (db: PoolClient) => Promise<T>) {
    if (!isCommandId(id)) throw examInput();
    return this.school.scope(
      req.authId,
      org,
      async (db, m) => {
        if (m.role !== 'operator')
          throw new ForbiddenException('운영 담당이 공개 범위를 정합니다.');
        if (
          !(
            await db.query('SELECT id FROM school.level_test_sessions WHERE id=$1 FOR UPDATE', [id])
          ).rowCount
        )
          throw new NotFoundException('시험 회차를 찾을 수 없습니다.');
        return fn(db);
      },
      req.requestId,
    );
  }
  @Get(':id/assignees') assignees(@Req() r: StaffRequest, @Param() p: { org: string; id: string }) {
    return this.desk(
      r,
      p.org,
      p.id,
      async (db) =>
        (
          await db.query(
            `SELECT e.name,m.actor,(m.active AND m.role IN ('teacher','assistant')) AS "canAssign",
                    coalesce(a.allowed,false) allowed,coalesce(a.version,0) version
               FROM school.memberships m JOIN school.employees e ON e.actor=m.actor
               LEFT JOIN school.exam_assignments a ON (a.org,a.actor)=(m.org,m.actor) AND a.session_id=$2
              WHERE m.org=$1 AND ((m.active AND m.role IN ('teacher','assistant')) OR a.allowed)
              ORDER BY e.name,m.actor`,
            [p.org, p.id],
          )
        ).rows,
    );
  }
  @Put(':id/assignees/:actor') assign(
    @Req() r: StaffRequest,
    @Param() p: { org: string; id: string; actor: string },
    @Body() b: { allowed: boolean; expected: number },
  ) {
    if (typeof b?.allowed !== 'boolean' || !Number.isSafeInteger(b.expected) || b.expected < 0)
      throw examInput();
    return this.desk(r, p.org, p.id, async (db) => {
      const old = (
        await db.query(
          'SELECT allowed,version FROM school.exam_assignments WHERE org=$1 AND session_id=$2 AND actor=$3',
          [p.org, p.id, p.actor],
        )
      ).rows[0];
      if (b.allowed || !old) {
        const eligible = await db.query(
          `SELECT FROM school.employees e CROSS JOIN LATERAL school.membership_for(e.auth_id,$1) m
            WHERE e.actor=$2 AND m.role IN ('teacher','assistant')`,
          [p.org, p.actor],
        );
        if (!eligible.rowCount) throw examInput();
      }
      if ((old?.allowed ?? false) === b.allowed) return { version: old?.version ?? 0 };
      if ((old?.version ?? 0) !== b.expected) throw changed();
      return (
        await db.query(
          `INSERT INTO school.exam_assignments(session_id,actor,allowed,version) VALUES($1,$2,$3,1)
        ON CONFLICT(org,session_id,actor) DO UPDATE SET allowed=excluded.allowed,version=school.exam_assignments.version+1 RETURNING version`,
          [p.id, p.actor, b.allowed],
        )
      ).rows[0];
    });
  }
  @Get(':id/releases') releases(@Req() r: StaffRequest, @Param() p: { org: string; id: string }) {
    return this.desk(
      r,
      p.org,
      p.id,
      async (db) =>
        (
          await db.query(
            `SELECT DISTINCT ON(x.inquiry,x.account,x.role) u.email,x.inquiry,x.role,x.version,x.source,x.allowed,x.scores
      FROM school.exam_releases x JOIN staff_auth."user" u ON u.id=x.account WHERE x.session_id=$1 ORDER BY x.inquiry,x.account,x.role,x.version DESC`,
            [p.id],
          )
        ).rows,
    );
  }
  @Put(':id/releases/:inquiry/:command') release(
    @Req() r: StaffRequest,
    @Param() p: { org: string; id: string; inquiry: string; command: string },
    @Body()
    b: {
      role: string;
      email: string;
      sections: string[];
      expected: number;
      source: number;
      allowed: boolean;
    },
  ) {
    if (
      !isCommandId(p.inquiry) ||
      !isCommandId(p.command) ||
      !validRecipient(b?.role) ||
      typeof b.email !== 'string' ||
      b.email.length > 254 ||
      typeof b.allowed !== 'boolean' ||
      !Number.isSafeInteger(b.expected) ||
      b.expected < 0 ||
      !Number.isSafeInteger(b.source) ||
      !Array.isArray(b.sections) ||
      b.sections.some((x) => typeof x !== 'string') ||
      new Set(b.sections).size !== b.sections.length ||
      (b.allowed ? !b.sections.length : !!b.sections.length)
    )
      throw examInput();
    return this.desk(r, p.org, p.id, async (db) => {
      const account = (
        await db.query('SELECT id FROM staff_auth."user" WHERE email=$1', [
          b.email.trim().toLowerCase(),
        ])
      ).rows[0]?.id;
      if (!account) throw examInput();
      const result = (
        await db.query(
          'SELECT scores,status,version FROM school.level_test_entries WHERE session_id=$1 AND inquiry=$2 AND version=$3',
          [p.id, p.inquiry, b.source],
        )
      ).rows[0];
      if (
        !result ||
        result.status !== 'graded' ||
        b.sections.some((k) => !Object.hasOwn(result.scores, k))
      )
        throw examInput();
      const scores = Object.fromEntries(b.sections.map((k) => [k, result.scores[k]]));
      const args = [
        p.id,
        p.inquiry,
        b.expected + 1,
        b.source,
        account,
        b.role,
        b.allowed,
        scores,
        p.command,
      ];
      const prior = (
        await db.query(
          `SELECT version,(session_id=$1 AND inquiry=$2 AND version=$3 AND source=$4 AND account=$5 AND role=$6 AND allowed=$7 AND scores=$8::jsonb) same
        FROM school.exam_releases WHERE actor=current_setting('school.actor') AND command=$9`,
          args,
        )
      ).rows[0];
      if (prior) {
        if (!prior.same) throw changed();
        return { version: prior.version };
      }
      const old = (
        await db.query(
          'SELECT version,allowed FROM school.exam_releases WHERE session_id=$1 AND inquiry=$2 AND account=$3 AND role=$4 ORDER BY version DESC LIMIT 1',
          [p.id, p.inquiry, account, b.role],
        )
      ).rows[0];
      if ((old?.version ?? 0) !== b.expected || (!b.allowed && !old?.allowed)) throw changed();
      let identity = '';
      if (b.allowed) {
        const now = (
          await db.query(
            'SELECT version FROM school.current_level_test_entries WHERE session_id=$1 AND inquiry=$2',
            [p.id, p.inquiry],
          )
        ).rows[0];
        if (now?.version !== b.source) throw changed();
        identity = (
          await db.query('SELECT school.exam_release_target($1,$2,$3) ok', [
            p.inquiry,
            account,
            b.role,
          ])
        ).rows[0].ok;
        if (!identity) throw examInput();
      }
      return (
        await db.query(
          `INSERT INTO school.exam_releases(session_id,inquiry,version,source,account,role,allowed,scores,command,identity_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING version`,
          [...args, identity],
        )
      ).rows[0];
    });
  }
}
@Controller('api/portal/exam-results')
@UseGuards(SchoolGuard)
export class ExamResultPortalController {
  constructor(private readonly store: Store) {}
  @Get(':role') result(
    @Req() req: StaffRequest,
    @Param('role') role: string,
    @Query() q: { org?: string; student?: string; inquiry?: string },
  ) {
    const target = role === 'candidate' ? q.inquiry : q.student;
    if (
      !validRecipient(role) ||
      typeof q.org !== 'string' ||
      !q.org ||
      typeof target !== 'string' ||
      !target ||
      (publicDemoOrg() && q.org !== publicDemoOrg())
    )
      throw new NotFoundException('현재 이 시험 결과를 열 수 없습니다.');
    return this.store.pool
      .query(
        'SELECT * FROM school.portal_exam_releases($1,$2,$3) WHERE coalesce(student,inquiry::text)=$4',
        [req.authId, role, q.org, target],
      )
      .then((r) => r.rows);
  }
}
