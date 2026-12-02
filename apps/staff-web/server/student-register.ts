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
import type { FastifyReply } from 'fastify';
import type { PoolClient } from 'pg';
import type {
  RegisterOptions,
  RegisterProfile,
  RegisterScope,
} from '../shared/student-register.ts';
import { isCommandId } from '../shared/school.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import { lockTimetable } from './student-timetable.ts';
import {
  issueColumns,
  previewRegister,
  readProfile,
  registerConflict,
  registerMissing,
  registerScope,
  registerStudentSource,
  registerText,
} from './register-records.ts';
import { unassignedCampus } from '../shared/operating-registers.ts';
import { bookRights, lockBookOrganization, requireBook } from './operating-register-read.ts';
import { registerPdf } from './register-pdf.ts';

async function printPermission(db: PoolClient, actor: string) {
  return (
    (
      await db.query(
        `SELECT allowed,version,actor,reason FROM school.register_print_permissions WHERE employee=$1 ORDER BY version DESC LIMIT 1`,
        [actor],
      )
    ).rows[0] ?? { allowed: true, version: 0 }
  );
}
const noPrint = () => new ForbiddenException('발급·출력 권한이 필요합니다.');
const versionValid = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0;
@Controller('api/school/:org/student-register')
@UseGuards(SchoolGuard)
export class StudentRegisterController {
  constructor(private readonly school: SchoolStore) {}
  private run<T>(
    req: StaffRequest,
    org: string,
    write: boolean,
    job: (db: PoolClient, actor: string) => Promise<T>,
    scope?: { classId?: string; student?: string; issue?: string; options?: boolean },
  ) {
    return this.school.scope(
      req.authId,
      org,
      async (db, member) => {
        if (member.role !== 'operator')
          throw new ForbiddenException('수강생 대장은 운영 담당만 열 수 있습니다.');
        if (write) {
          await lockTimetable(db);
          if (!(await printPermission(db, member.actor)).allowed) throw noPrint();
        }
        await lockBookOrganization(db);
        if (!scope?.options) {
          let campuses = [''];
          if (scope?.classId) {
            const selected = await db.query('SELECT campus FROM school.classes WHERE id=$1', [scope.classId]);
            if (!selected.rowCount) throw registerMissing();
            campuses = [selected.rows[0].campus || unassignedCampus];
          } else if (scope?.student) {
            const enrolled = await db.query(
              `SELECT DISTINCT c.campus FROM school.enrollments e JOIN school.classes c
              ON (c.org,c.id)=(e.org,e.class_id) WHERE e.student=$1`,
              [scope.student],
            );
            campuses = enrolled.rowCount ? enrolled.rows.map((r) => r.campus || unassignedCampus) : [unassignedCampus];
          } else if (scope?.issue) {
            if (!isCommandId(scope.issue)) throw registerMissing();
            const issued = await db.query(
              `SELECT coalesce(i.snapshot->>'campus',c.campus) AS campus FROM school.register_issues i
              JOIN school.classes c ON (c.org,c.id)=(i.org,i.class_id) WHERE i.id=$1`,
              [scope.issue],
            );
            if (!issued.rowCount) throw registerMissing();
            campuses = [issued.rows[0].campus || unassignedCampus];
          }
          for (const campus of campuses) await requireBook(db, member.actor, 'students', write, campus);
        }
        return job(db, member.actor);
      },
      req.requestId,
    );
  }
  @Get('options')
  @Header('Cache-Control', 'private, no-store')
  options(@Req() r: StaffRequest, @Param('org') org: string, @Query('classId') selected?: string) {
    return this.run(r, org, false, async (db, actor): Promise<RegisterOptions> => {
      const all = (
        await db.query('SELECT id,name,campus FROM school.classes ORDER BY campus,name,id')
      ).rows;
      const whole = await bookRights(db, actor, 'students');
      const classes = [];
      for (const c of all) {
        if ((await bookRights(db, actor, 'students', c.campus || unassignedCampus)).readable)
          classes.push(c);
      }
      if (!whole.readable && !classes.length) throw new ForbiddenException('수강생 대장 열람 권한이 필요합니다.');
      const cls = selected ? classes.find((c) => c.id === selected) : null;
      const canPrint = cls ? (await bookRights(db, actor, 'students', cls.campus || unassignedCampus)).printable : whole.printable;
      const colleagues = whole.printable
        ? (
            await db.query(
              `SELECT m.actor AS id,e.name,coalesce(v.allowed,true) AS "canPrint",coalesce(v.version,0) AS version
        FROM school.memberships m JOIN school.employees e USING(actor) LEFT JOIN LATERAL (SELECT allowed,version FROM school.register_print_permissions p
          WHERE (p.org,p.employee)=(m.org,m.actor) ORDER BY version DESC LIMIT 1) v ON true
        WHERE m.org=$1 AND m.active AND m.role='operator' AND m.actor<>$2 ORDER BY e.name,m.actor`,
              [org, actor],
            )
          ).rows
        : [];
      return { classes, canPrint, colleagues };
    }, { options: true });
  }
  @Put('permissions/:employee')
  permission(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('employee') employee: string,
    @Body() b: { expected: number; allowed: boolean; reason: string },
  ) {
    if (!b || typeof b.allowed !== 'boolean' || !versionValid(b.expected))
      throw new BadRequestException('출력 설정을 확인하세요.');
    const reason = registerText(b.reason, 500, '권한 변경 사유');
    return this.run(r, org, true, async (db, actor) => {
      if (
        actor === employee ||
        !(
          await db.query(
            "SELECT FROM school.memberships WHERE org=$1 AND actor=$2 AND active AND role='operator'",
            [org, employee],
          )
        ).rowCount
      )
        throw registerMissing();
      const prior = await printPermission(db, employee);
      if (
        prior.version === b.expected + 1 &&
        prior.allowed === b.allowed &&
        prior.actor === actor &&
        prior.reason === reason
      )
        return { version: prior.version };
      if (prior.version !== b.expected) throw registerConflict();
      await db.query(
        'INSERT INTO school.register_print_permissions(employee,version,allowed,reason) VALUES($1,$2,$3,$4)',
        [employee, b.expected + 1, b.allowed, reason],
      );
      return { version: b.expected + 1 };
    });
  }
  @Get('students/:student')
  @Header('Cache-Control', 'private, no-store')
  source(@Req() r: StaffRequest, @Param('org') org: string, @Param('student') student: string) {
    return this.run(r, org, false, async (db) => {
      const profile = await registerStudentSource(db, student);
      await db.query("INSERT INTO school.register_access(student,action) VALUES($1,'source')", [
        student,
      ]);
      return profile;
    }, { student });
  }
  @Get('students/:student/history')
  @Header('Cache-Control', 'private, no-store')
  profileHistory(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
  ) {
    return this.run(r, org, false, async (db) => {
      if (!(await db.query('SELECT FROM school.students WHERE id=$1', [student])).rowCount)
        throw registerMissing();
      await db.query("INSERT INTO school.register_access(student,action) VALUES($1,'source')", [
        student,
      ]);
      return (
        await db.query(
          `SELECT p.version,p.at,e.name AS actor,p.reason FROM school.register_profiles p JOIN school.employees e ON e.actor=p.actor
        WHERE p.student=$1 ORDER BY p.version DESC`,
          [student],
        )
      ).rows;
    }, { student });
  }

  @Put('students/:student/commands/:key')
  saveSource(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
    @Param('key') key: string,
    @Body() b: { expected: number; reason: string; profile: RegisterProfile },
  ) {
    if (!isCommandId(key) || !b || !versionValid(b.expected))
      throw new BadRequestException('원본 버전과 저장 요청을 확인하세요.');
    const reason = registerText(b.reason, 500, '정정 사유'),
      profile = readProfile(b.profile);
    return this.run(r, org, true, async (db, actor) => {
      const previous = await db.query(
        'SELECT student,version,profile=$3::jsonb AND reason=$4 AS same FROM school.register_profiles WHERE actor=$1 AND command=$2',
        [actor, key, profile, reason],
      );
      if (previous.rowCount) {
        const v = previous.rows[0];
        if (!v.same || v.student !== student || v.version !== b.expected + 1)
          throw registerConflict();
        return { version: v.version };
      }
      const current = await registerStudentSource(db, student);
      if (current.version !== b.expected) throw registerConflict();
      if (
        profile.subjects.some(
          (e) =>
            !current.enrollments.some((v) => v.classId === e.classId && v.startsOn === e.startsOn),
        )
      )
        throw new BadRequestException('학생의 수강 원본을 다시 확인하세요.');
      await db.query(
        'INSERT INTO school.register_profiles(student,version,command,reason,profile) VALUES($1,$2,$3,$4,$5)',
        [student, b.expected + 1, key, reason, profile],
      );
      return { version: b.expected + 1 };
    }, { student });
  }
  @Get('preview')
  @Header('Cache-Control', 'private, no-store')
  preview(@Req() r: StaffRequest, @Param('org') org: string, @Query() q: RegisterScope) {
    const scope = registerScope(q.classId, q.day, q.subject);
    return this.run(r, org, false, async (db) => {
      const result = await previewRegister(db, scope);
      await db.query(
        "INSERT INTO school.register_access(class_id,day,subject,action) VALUES($1,$2,$3,'preview')",
        [scope.classId, scope.day, scope.subject],
      );
      return result;
    }, { classId: scope.classId });
  }
  @Put('issues/commands/:key')
  issue(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('key') key: string,
    @Body() b: RegisterScope & { expected: number; digest: string; reason: string },
  ) {
    if (
      !isCommandId(key) ||
      !b ||
      !versionValid(b.expected) ||
      typeof b.digest !== 'string' ||
      !/^[0-9a-f]{64}$/.test(b.digest)
    )
      throw new BadRequestException('발급할 판과 원본을 확인하세요.');
    const scope = registerScope(b.classId, b.day, b.subject),
      reason = registerText(b.reason, 500, '발급·정정 사유');
    return this.run(r, org, true, async (db, actor) => {
      const prev = await db.query(
        'SELECT id,version, class_id=$3 AND day=$4 AND subject=$5 AND digest=$6 AND reason=$7 AS same FROM school.register_issues WHERE actor=$1 AND command=$2',
        [actor, key, scope.classId, scope.day, scope.subject, b.digest, reason],
      );
      if (prev.rowCount) {
        const v = prev.rows[0];
        if (!v.same || v.version !== b.expected + 1) throw registerConflict();
        return { id: v.id, version: v.version };
      }
      const p = await previewRegister(db, scope);
      if ((p.issues[0]?.version ?? 0) !== b.expected || p.digest !== b.digest)
        throw registerConflict();
      if (
        !scope.subject ||
        !p.snapshot.rows.length ||
        p.snapshot.rows.some((v) => v.missing.length)
      )
        throw new ConflictException(
          '교습과목을 선택하고 대상 학생의 누락 항목을 확인해야 정식 대장을 발급할 수 있습니다.',
        );
      const id = randomUUID(),
        version = b.expected + 1;
      const pdf = await registerPdf(p.snapshot, version);
      await db.query(
        `INSERT INTO school.register_issues(id,class_id,subject,day,version,command,reason,snapshot,digest,pdf,issuer_name)
        SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,e.name FROM school.employees e WHERE e.actor=$11`,
        [
          id,
          scope.classId,
          scope.subject,
          scope.day,
          version,
          key,
          reason,
          p.snapshot,
          p.digest,
          pdf,
          actor,
        ],
      );
      return { id, version };
    }, { classId: scope.classId });
  }
  @Get('issues/:id')
  @Header('Cache-Control', 'private, no-store')
  detail(@Req() r: StaffRequest, @Param('org') org: string, @Param('id') id: string) {
    return this.run(r, org, false, async (db) => {
      if (!isCommandId(id)) throw registerMissing();
      const result = await db.query(
        `SELECT ${issueColumns},i.snapshot FROM school.register_issues i WHERE i.id=$1`,
        [id],
      );
      if (!result.rowCount) throw registerMissing();
      await db.query("INSERT INTO school.register_access(issue,action) VALUES($1,'view')", [id]);
      return result.rows[0];
    }, { issue: id });
  }
  @Get('issues/:id/access')
  @Header('Cache-Control', 'private, no-store')
  access(@Req() r: StaffRequest, @Param('org') org: string, @Param('id') id: string) {
    return this.run(r, org, true, async (db) => {
      if (
        !isCommandId(id) ||
        !(await db.query('SELECT FROM school.register_issues WHERE id=$1', [id])).rowCount
      )
        throw registerMissing();
      return (
        await db.query(
          `SELECT a.at,e.name AS actor,a.action FROM school.register_access a JOIN school.employees e ON e.actor=a.actor
        WHERE a.issue=$1 ORDER BY a.at DESC,a.request_id DESC`,
          [id],
        )
      ).rows;
    }, { issue: id });
  }
  @Get('issues/:id/pdf')
  @Header('Cache-Control', 'private, no-store')
  async pdf(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const bytes = await this.run(r, org, true, async (db) => {
      if (!isCommandId(id)) throw registerMissing();
      const out = await db.query(
        'SELECT pdf,day::text,version FROM school.register_issues WHERE id=$1',
        [id],
      );
      if (!out.rowCount) throw registerMissing();
      await db.query("INSERT INTO school.register_access(issue,action) VALUES($1,'download')", [
        id,
      ]);
      return out.rows[0];
    }, { issue: id });
    reply
      .type('application/pdf')
      .header(
        'Content-Disposition',
        'attachment; filename="student-register-' + bytes.day + '-v' + bytes.version + '.pdf"',
      );
    return bytes.pdf as Buffer;
  }
}
