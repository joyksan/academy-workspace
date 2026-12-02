import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { PoolClient } from 'pg';
import { isCalendarDay, isCommandId } from '../shared/school.ts';
import {
  bounded,
  caseRow,
  changed,
  dateOrNull,
  evidenceFile,
  hash,
  invalid,
  missing,
  reviewer,
  revise,
  sendEvidence,
  staffCases,
} from './evidence-records.ts';
import { validRecipient } from './exam-access.ts';
import { publicDemoOrg } from './public-demo.ts';
import { SchoolStore, SchoolGuard, type StaffRequest } from './school.ts';
import { Store } from './store.ts';
type Path = { org: string; id: string; role: string; file: string };
const decisions = `SELECT d.decision,d.version,d.kind,d.case_id AS "caseId",d.basis,d.student,d.invoice,d.class_id AS "classId",d.enrollment_start::text AS "enrollmentStart",
 d.policy,d.starts_on::text AS "startsOn",d.ends_on::text AS "endsOn",d.note,d.state,
 (d.state='approved' AND d.basis<>(SELECT max(r.version) FROM school.evidence_revisions r WHERE (r.org,r.case_id)=(d.org,d.case_id))) AS "needsReview"
 FROM school.evidence_decisions d`;
const history = async (db: PoolClient, org: string, id: string, staff: boolean) =>
  (
    await db.query(
      `SELECT r.version,r.action,r.state,r.file,f.name,r.note,r.at,(f.purged_at IS NOT NULL) purged` +
        (staff
          ? ",coalesce(e.name,CASE WHEN r.actor LIKE 'guardian:%' THEN '보호자' WHEN r.actor LIKE 'candidate:%' THEN '지원자' ELSE '학생' END) author"
          : '') +
        ` FROM school.evidence_revisions r LEFT JOIN school.evidence_files f ON(f.org,f.case_id,f.file)=(r.org,r.case_id,r.file)` +
        (staff ? " LEFT JOIN school.employees e ON r.actor='staff:'||e.actor" : '') +
        ' WHERE r.org=$1 AND r.case_id=$2 ORDER BY r.version DESC',
      [org, id],
    )
  ).rows;
@Controller('api/school/:org/evidence')
@UseGuards(SchoolGuard)
export class AdmissionsEvidenceController {
  constructor(private readonly school: SchoolStore) {}
  private desk<T>(
    req: StaffRequest,
    org: string,
    fn: (db: PoolClient, actor: string) => Promise<T>,
  ) {
    return this.school.scope(
      req.authId,
      org,
      (db, m) => {
        if (m.role !== 'operator')
          throw new ForbiddenException('운영 담당만 증빙 업무를 이용할 수 있습니다.');
        return fn(db, m.actor);
      },
      req.requestId,
    );
  }
  @Get() list(@Req() req: StaffRequest, @Param('org') org: string) {
    return this.desk(req, org, (db) => staffCases(db));
  }
  @Get('options') options(@Req() req: StaffRequest, @Param('org') org: string, @Query('q') q = '') {
    if (typeof q !== 'string' || q.length > 120) throw invalid();
    return this.desk(req, org, async (db) => ({
      students: (
        await db.query(
          "SELECT id,name FROM school.students WHERE position(lower($1) in lower(name||' '||id))>0 ORDER BY name,id LIMIT 60",
          [q.trim()],
        )
      ).rows,
      inquiries: (
        await db.query(
          "SELECT id,name,course FROM school.inquiries WHERE position(lower($1) in lower(name||' '||course))>0 ORDER BY name,id LIMIT 60",
          [q.trim()],
        )
      ).rows,
      reviewers: (
        await db.query(
          "SELECT m.actor AS id,e.name FROM school.memberships m JOIN school.employees e ON e.actor=m.actor WHERE m.org=$1 AND m.role='operator' AND m.active ORDER BY e.name,m.actor",
          [org],
        )
      ).rows,
    }));
  }
  @Put('cases/:id') create(
    @Req() req: StaffRequest,
    @Param() p: Path,
    @Body() b: Record<string, unknown>,
  ) {
    if (
      !isCommandId(p.id) ||
      !b ||
      !['admission', 'scholarship'].includes(String(b.kind)) ||
      !b.inquiry === !b.student ||
      (b.inquiry && !isCommandId(b.inquiry)) ||
      (b.student && !bounded(b.student, 150)) ||
      !bounded(b.title, 160) ||
      !bounded(b.requiredForm, 500) ||
      !bounded(b.reviewer, 150) ||
      !['online', 'onsite', 'either'].includes(String(b.channel)) ||
      !dateOrNull(b.due ?? null) ||
      !dateOrNull(b.keepUntil ?? null)
    )
      throw invalid();
    return this.desk(req, p.org, async (db, actor) => {
      const args = [
        p.id,
        b.kind,
        b.inquiry ?? null,
        b.student ?? null,
        String(b.title).trim(),
        String(b.requiredForm).trim(),
        b.channel,
        b.due ?? null,
        b.keepUntil ?? null,
        b.reviewer,
      ];
      if (
        !(
          await db.query(
            "SELECT FROM school.memberships WHERE org=$1 AND actor=$2 AND role='operator' AND active",
            [p.org, b.reviewer],
          )
        ).rowCount ||
        !(b.student
          ? (await db.query('SELECT FROM school.students WHERE id=$1', [b.student])).rowCount
          : (await db.query('SELECT FROM school.inquiries WHERE id=$1', [b.inquiry])).rowCount)
      )
        throw invalid();
      const inserted = await db.query(
        `INSERT INTO school.evidence_cases(id,kind,inquiry,student,title,required_form,channel,initial_due,keep_until,reviewer)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id`,
        args,
      );
      if (
        !inserted.rowCount &&
        !(
          await db.query(
            `SELECT FROM school.evidence_cases WHERE id=$1 AND kind=$2 AND inquiry IS NOT DISTINCT FROM $3 AND student IS NOT DISTINCT FROM $4
        AND title=$5 AND required_form=$6 AND channel=$7 AND initial_due IS NOT DISTINCT FROM $8 AND keep_until IS NOT DISTINCT FROM $9 AND reviewer=$10 AND creator=$11`,
            [...args, actor],
          )
        ).rowCount
      )
        throw changed();
      return { id: p.id };
    });
  }
  @Get('handoffs') handoffs(@Req() req: StaffRequest, @Param('org') org: string) {
    return this.desk(
      req,
      org,
      async (db) =>
        (
          await db.query(
            decisions +
              " WHERE kind='scholarship' AND NOT EXISTS(SELECT FROM school.evidence_decisions later WHERE (later.org,later.decision)=(d.org,d.decision) AND later.version>d.version) ORDER BY at DESC,decision",
          )
        ).rows,
    );
  }
  @Get('cases/:id') detail(@Req() req: StaffRequest, @Param() p: Path) {
    return this.desk(req, p.org, async (db) => {
      const row = await reviewer(db, p.id);
      const accounts = row.canManage
        ? (
            await db.query(
              'SELECT u.email,g.role,g.allowed,g.version FROM school.evidence_accounts g JOIN staff_auth."user" u ON u.id=g.account WHERE case_id=$1 ORDER BY u.email,g.role',
              [p.id],
            )
          ).rows
        : [];
      const enrollments = row.student
        ? (
            await db.query(
              'SELECT e.class_id AS id,c.name,e.starts_on::text AS start FROM school.enrollments e JOIN school.classes c ON(c.org,c.id)=(e.org,e.class_id) WHERE e.student=$1 ORDER BY e.starts_on DESC,c.name',
              [row.student],
            )
          ).rows
        : [];
      const invoices = row.student
        ? (
            await db.query(
              'SELECT id,title FROM billing.invoices WHERE org=$1 AND student=$2 ORDER BY issued_at DESC',
              [p.org, row.student],
            )
          ).rows
        : [];
      return {
        row,
        accounts,
        custody: (
          await db.query(
            'SELECT previous,successor,reason,at FROM school.evidence_transfers WHERE case_id=$1 ORDER BY at',
            [p.id],
          )
        ).rows,
        enrollments,
        invoices,
        history: await history(db, p.org, p.id, true),
        decisions: (
          await db.query(decisions + ' WHERE d.case_id=$1 ORDER BY d.version DESC,d.at DESC', [
            p.id,
          ])
        ).rows,
      };
    });
  }
  @Put('cases/:id/account') grant(
    @Req() req: StaffRequest,
    @Param() p: Path,
    @Body() b: { email: string; role: string; allowed: boolean; expected: number },
  ) {
    if (
      !validRecipient(b?.role) ||
      !bounded(b.email, 254) ||
      typeof b.allowed !== 'boolean' ||
      !Number.isSafeInteger(b.expected) ||
      b.expected < 0
    )
      throw invalid();
    return this.desk(req, p.org, async (db) => {
      await reviewer(db, p.id, true);
      await db.query('SELECT id FROM school.evidence_cases WHERE id=$1 FOR UPDATE', [p.id]);
      const account = (
        await db.query('SELECT id FROM staff_auth."user" WHERE email=$1', [
          b.email.trim().toLowerCase(),
        ])
      ).rows[0]?.id;
      if (!account) throw invalid();
      const prior = (
        await db.query(
          'SELECT version,allowed,identity_key FROM school.evidence_accounts WHERE org=$1 AND case_id=$2 AND account=$3 AND role=$4',
          [p.org, p.id, account, b.role],
        )
      ).rows[0];
      const identity = b.allowed
        ? (
            await db.query('SELECT school.evidence_recipient($1,$2,$3) AS identity', [
              p.id,
              account,
              b.role,
            ])
          ).rows[0].identity
        : prior?.identity_key;
      if (b.allowed && !identity) throw invalid();
      if (
        (prior?.allowed ?? false) === b.allowed &&
        (!b.allowed || prior?.identity_key === identity)
      )
        return { version: prior?.version ?? 0 };
      if ((prior?.version ?? 0) !== b.expected) throw changed();
      return (
        await db.query(
          `INSERT INTO school.evidence_accounts(org,case_id,account,role,allowed,version,identity_key) VALUES($1,$2,$3,$4,$5,1,$6)
        ON CONFLICT(org,case_id,account,role) DO UPDATE SET allowed=excluded.allowed,identity_key=excluded.identity_key,version=school.evidence_accounts.version+1 RETURNING version`,
          [p.org, p.id, account, b.role, b.allowed, identity],
        )
      ).rows[0];
    });
  }
  @Put('cases/:id/custody') take(
    @Req() req: StaffRequest,
    @Param() p: Path,
    @Body() b: { previous: string; reason: string; command: string },
  ) {
    if (
      !isCommandId(p.id) ||
      !isCommandId(b?.command) ||
      !bounded(b.reason, 500) ||
      !bounded(b.previous, 160)
    )
      throw invalid();
    return this.desk(req, p.org, async (db) => {
      if (
        !(
          await db.query('SELECT school.take_evidence_custody($1,$2,$3,$4) ok', [
            p.id,
            b.previous,
            b.reason.trim(),
            b.command,
          ])
        ).rows[0].ok
      )
        throw changed();
      return { id: p.id };
    });
  }
  @Put('cases/:id/purge') purge(
    @Req() req: StaffRequest,
    @Param() p: Path,
    @Body() body: { confirm: boolean },
  ) {
    if (body?.confirm !== true) throw invalid();
    return this.desk(req, p.org, async (db) => {
      await reviewer(db, p.id, true);
      const removed = (await db.query('SELECT school.purge_expired_evidence($1) removed', [p.id]))
        .rows[0].removed;
      if (removed < 0) throw changed();
      return { removed };
    });
  }
  @Put('cases/:id/revisions') revise(
    @Req() r: StaffRequest,
    @Param() p: Path,
    @Body() b: Record<string, unknown>,
  ) {
    return this.desk(r, p.org, async (db, actor) => {
      await reviewer(db, p.id);
      return revise(db, p.org, p.id, 'staff:' + actor, b, false);
    });
  }
  @Get('cases/:id/files/:file') async file(
    @Req() r: StaffRequest,
    @Param() p: Path,
    @Query('preview') preview: string,
    @Res() reply: FastifyReply,
  ) {
    const f = await this.desk(r, p.org, async (db) => {
      await reviewer(db, p.id);
      return evidenceFile(db, p.org, p.id, p.file);
    });
    return sendEvidence(reply, f, preview === '1');
  }
  @Put('cases/:id/decisions/:decision') decision(
    @Req() r: StaffRequest,
    @Param() p: Path & { decision: string },
    @Body() b: Record<string, unknown>,
  ) {
    if (
      !isCommandId(p.decision) ||
      !isCommandId(b?.command) ||
      !Number.isSafeInteger(b.expected) ||
      !Number.isSafeInteger(b.basis) ||
      !['approved', 'withdrawn'].includes(String(b.state)) ||
      !bounded(b.note, 500) ||
      !bounded(b.policy, 150) ||
      !isCalendarDay(String(b.startsOn)) ||
      !isCalendarDay(String(b.endsOn)) ||
      String(b.startsOn) > String(b.endsOn) ||
      (b.invoice != null && !isCommandId(b.invoice)) ||
      (b.classId != null && !bounded(b.classId, 160)) ||
      !dateOrNull(b.enrollmentStart ?? null) ||
      Boolean(b.classId) !== Boolean(b.enrollmentStart)
    )
      throw invalid();
    return this.desk(r, p.org, async (db, actor) => {
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,328))', [
        JSON.stringify([p.org, p.id]),
      ]);
      const target = await reviewer(db, p.id);
      const signature = hash(
        JSON.stringify([
          p.id,
          p.decision,
          b.state,
          b.expected,
          b.basis,
          b.policy,
          b.startsOn,
          b.endsOn,
          b.note,
          b.invoice ?? null,
          b.classId ?? null,
          b.enrollmentStart ?? null,
        ]),
      );
      const prior = (
        await db.query(
          'SELECT signature,version FROM school.evidence_decisions WHERE org=$1 AND actor=$2 AND command=$3',
          [p.org, actor, b.command],
        )
      ).rows[0];
      if (prior) {
        if (prior.signature !== signature) throw changed();
        return { version: prior.version };
      }
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,329))', [
        JSON.stringify([p.org, p.decision]),
      ]);
      const old = (
        await db.query(
          'SELECT version,case_id,state,basis,kind,student,invoice,class_id,enrollment_start::text,policy,starts_on::text,ends_on::text FROM school.evidence_decisions WHERE decision=$1 ORDER BY version DESC LIMIT 1',
          [p.decision],
        )
      ).rows[0];
      if (
        (old?.version ?? 0) !== b.expected ||
        (old && old.case_id !== p.id) ||
        (b.state === 'withdrawn' && (!old || old.state === 'withdrawn' || old.basis !== b.basis))
      )
        throw changed();
      if (b.state === 'withdrawn') {
        const version = old.version + 1;
        await db.query(
          `INSERT INTO school.evidence_decisions(org,decision,version,kind,case_id,basis,student,invoice,class_id,enrollment_start,policy,starts_on,ends_on,note,state,command,signature)
          SELECT org,decision,$3,kind,case_id,basis,student,invoice,class_id,enrollment_start,policy,starts_on,ends_on,$4,'withdrawn',$5,$6
          FROM school.evidence_decisions WHERE org=$1 AND decision=$2 AND version=$7`,
          [p.org, p.decision, version, b.note, b.command, signature, old.version],
        );
        return { version };
      }
      if (b.state === 'approved' && (target.state !== 'verified' || target.version !== b.basis))
        throw changed();
      if (target.kind === 'scholarship' && (!target.student || (!b.invoice && !b.classId)))
        throw invalid();
      if (
        b.invoice &&
        !(
          await db.query('SELECT FROM billing.invoices WHERE org=$1 AND student=$2 AND id=$3', [
            p.org,
            target.student,
            b.invoice,
          ])
        ).rowCount
      )
        throw invalid();
      if (
        b.classId &&
        !(
          await db.query(
            'SELECT FROM school.enrollments WHERE org=$1 AND student=$2 AND class_id=$3 AND starts_on=$4',
            [p.org, target.student, b.classId, b.enrollmentStart],
          )
        ).rowCount
      )
        throw invalid();
      const version = Number(b.expected) + 1;
      await db.query(
        `INSERT INTO school.evidence_decisions(org,decision,version,kind,case_id,basis,student,invoice,class_id,enrollment_start,policy,starts_on,ends_on,note,state,command,signature)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [
          p.org,
          p.decision,
          version,
          target.kind,
          p.id,
          b.basis,
          target.student,
          b.invoice ?? null,
          b.classId ?? null,
          b.enrollmentStart ?? null,
          b.policy,
          b.startsOn,
          b.endsOn,
          b.note,
          b.state,
          b.command,
          signature,
        ],
      );
      return { version };
    });
  }
}
@Controller('api/portal/evidence')
@UseGuards(SchoolGuard)
export class EvidencePortalController {
  constructor(private readonly store: Store) {}
  @Get('identities/:role') identities(@Req() r: StaffRequest, @Param('role') role: string) {
    if (!validRecipient(role)) throw missing();
    return this.store.pool
      .query(
        `SELECT org,academy,subject student,name FROM school.evidence_subjects($1,$2,$3)
      UNION SELECT org,academy,coalesce(student,inquiry::text),name FROM school.portal_exam_releases($1,$2,$3)
      ORDER BY academy,name,org,student`,
        [r.authId, role, publicDemoOrg()],
      )
      .then((r) => r.rows);
  }
  private async scope<T>(
    r: StaffRequest,
    p: Path,
    query: { student?: string; inquiry?: string },
    fn: (db: PoolClient) => Promise<T>,
  ) {
    if (
      !isCommandId(p.id) ||
      !validRecipient(p.role) ||
      (publicDemoOrg() && p.org !== publicDemoOrg())
    )
      throw missing();
    const target = p.role === 'candidate' ? query.inquiry : query.student;
    if (!bounded(target, 160)) throw missing();
    return this.store.transaction(async (db) => {
      if (
        !(
          await db.query(
            'SELECT FROM school.evidence_subjects($1,$2,$3) WHERE id=$4 AND subject=$5',
            [r.authId, p.role, p.org, p.id, target],
          )
        ).rowCount
      )
        throw missing();
      await db.query(
        "SELECT set_config('evidence.org',$1,true),set_config('evidence.case',$2,true)",
        [p.org, p.id],
      );
      return fn(db);
    });
  }
  @Get(':role') async list(
    @Req() r: StaffRequest,
    @Param('role') role: string,
    @Query() q: { org?: string; student?: string; inquiry?: string },
  ) {
    const subject = role === 'candidate' ? q.inquiry : q.student;
    if (
      !validRecipient(role) ||
      !bounded(q.org, 80) ||
      !bounded(subject, 160) ||
      (publicDemoOrg() && q.org !== publicDemoOrg())
    )
      throw missing();
    return this.store.transaction(async (db) => {
      const targets = (
        await db.query(
          'SELECT org,id,name,academy FROM school.evidence_subjects($1,$2,$3) WHERE subject=$4',
          [r.authId, role, q.org, subject],
        )
      ).rows;
      const rows = [];
      for (const { org, id, name, academy } of targets) {
        await db.query(
          "SELECT set_config('evidence.org',$1,true),set_config('evidence.case',$2,true)",
          [org, id],
        );
        rows.push({ ...(await caseRow(db, org, id)), name, academy });
      }
      return rows;
    });
  }
  @Get(':role/:org/:id') detail(
    @Req() r: StaffRequest,
    @Param() p: Path,
    @Query() q: { student?: string; inquiry?: string },
  ) {
    return this.scope(r, p, q, async (db) => ({
      row: await caseRow(db, p.org, p.id),
      history: await history(db, p.org, p.id, false),
    }));
  }
  @Put(':role/:org/:id/revisions') submit(
    @Req() r: StaffRequest,
    @Param() p: Path,
    @Query() q: { student?: string; inquiry?: string },
    @Body() b: Record<string, unknown>,
  ) {
    return this.scope(r, p, q, (db) => revise(db, p.org, p.id, p.role + ':' + r.authId, b, true));
  }
  @Get(':role/:org/:id/files/:file') async file(
    @Req() r: StaffRequest,
    @Param() p: Path,
    @Query() q: { student?: string; inquiry?: string; preview?: string },
    @Res() reply: FastifyReply,
  ) {
    const f = await this.scope(r, p, q, (db) => evidenceFile(db, p.org, p.id, p.file));
    return sendEvidence(reply, f, q.preview === '1');
  }
}
