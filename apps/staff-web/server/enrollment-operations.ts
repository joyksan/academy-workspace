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
import {
  enrollmentActions,
  reviewBases,
  reviewStatuses,
  type EnrollmentInput,
  type FamilyInput,
  type ReviewInput,
} from '../shared/enrollment-operations.ts';
import { isCalendarDay, isCommandId } from '../shared/school.ts';
import { assignClasses, claimRegistration } from './student-registration.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import { enrollmentBoard, enrollmentDetail } from './enrollment-operations-read.ts';

const conflict = (message: string) => new ConflictException(message);
function text(s: unknown, limit = 200) {
  if (typeof s !== 'string' || !s.trim() || s.length > limit || /[\u0000-\u001f\u007f]/u.test(s))
    throw new BadRequestException('입력한 값과 사유를 확인하세요.');
  return s.trim().normalize('NFC');
}
function key(s: unknown) {
  if (!isCommandId(s)) throw new BadRequestException('저장 요청 번호를 확인하세요.');
  return s;
}
function day(s: unknown) {
  if (typeof s !== 'string' || !isCalendarDay(s))
    throw new BadRequestException('효력일과 수강 시작일을 확인하세요.');
  return s;
}
function version(n: unknown) {
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n >= 2147483647)
    throw new BadRequestException('기록 판을 확인하세요.');
  return n;
}
function enumValue<T extends string>(value: unknown, labels: Record<T, string>): T {
  if (typeof value !== 'string' || !Object.hasOwn(labels, value))
    throw new BadRequestException('처리 종류를 확인하세요.');
  return value as T;
}
function inputOf(body: EnrollmentInput): EnrollmentInput {
  const input = {
    action: enumValue(body?.action, enrollmentActions),
    classId: text(body.classId),
    startsOn: day(body.startsOn),
    effective: day(body.effective),
    expected: version(body.expected),
    reason: text(body.reason, 500),
    targetClass: body.targetClass == null ? null : text(body.targetClass),
    plannedReturn: body.plannedReturn == null ? null : day(body.plannedReturn),
  };
  if (
    (input.action === 'transfer') !== (input.targetClass !== null) ||
    input.targetClass === input.classId
  )
    throw new BadRequestException('반 변경 시 원래 반과 다른 다음 반을 선택하세요.');
  if (
    input.plannedReturn &&
    (!['pause', 'plan-return'].includes(input.action) || input.plannedReturn < input.effective)
  )
    throw new BadRequestException('복귀 예정일과 휴원일을 확인하세요.');
  return input;
}
async function lockStudent(db: PoolClient, org: string, student: string) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [org + ':' + student]);
  if (!(await db.query('SELECT FROM school.students WHERE id=$1', [student])).rowCount)
    throw new NotFoundException('학생을 찾을 수 없습니다.');
}
async function protectRecords(db: PoolClient, student: string, input: EnrollmentInput) {
  const records = await db.query(
    `SELECT EXISTS(
    SELECT FROM school.lessons l WHERE l.class_id=$2 AND l.day>=$3 AND (
      EXISTS(SELECT FROM school.attendance a WHERE (a.org,a.lesson,a.student)=(l.org,l.id,$1)) OR
      EXISTS(SELECT FROM school.learning_items i JOIN school.learning_marks m ON (m.org,m.item)=(i.org,i.id)
         WHERE (i.org,i.lesson,m.student)=(l.org,l.id,$1)) OR
      EXISTS(SELECT FROM school.learning_reports r WHERE r.student=$1 AND (r.snapshot->'lessons') @> jsonb_build_array(jsonb_build_object('lesson',l.id)))
    )) OR EXISTS (SELECT FROM billing.settlement_allocations a WHERE a.student=$1 AND a.class_id=$2 AND a.enrollment_start=$4 AND a.service_to>=$3) AS used`,
    [student, input.classId, input.effective, input.startsOn],
  );
  if (records.rows[0].used)
    throw conflict(
      '효력일 이후에 원 수강의 출결·학습·정산 기록이 있습니다. 기록과 효력일을 확인하세요.',
    );
}
async function change(
  db: PoolClient,
  org: string,
  student: string,
  command: string,
  input: EnrollmentInput,
) {
  await db.query('SELECT school.lock_timetable()');
  await lockStudent(db, org, student);
  const claim = await claimRegistration(db, key(command), 'enrollment-change', input, student);
  if (claim.replay) return { version: input.expected + 1 };
  // All enrollment writers lock the same classes in a stable order before allocating a seat.
  await db.query(
    'SELECT id FROM school.classes WHERE id=ANY($1::text[]) ORDER BY id FOR NO KEY UPDATE',
    [[input.classId, ...(input.targetClass ? [input.targetClass] : [])]],
  );
  const ref = [student, input.classId, input.startsOn];
  const old = (
    await db.query(
      `SELECT e.ends_on::text AS until FROM school.enrollments e WHERE student=$1 AND class_id=$2 AND starts_on=$3 FOR UPDATE`,
      ref,
    )
  ).rows[0];
  if (!old) throw new NotFoundException('수강 원본을 찾을 수 없습니다.');
  const history = (
    await db.query(
      `SELECT version,action,effective::text,target_start FROM school.enrollment_changes
    WHERE student=$1 AND class_id=$2 AND starts_on=$3 ORDER BY version DESC`,
      ref,
    )
  ).rows;
  const latest = history[0];
  if (input.expected !== (latest?.version ?? 0) || history.some((h) => h.target_start))
    throw conflict('다른 직원이 수강을 처리했습니다. 최신 수강을 다시 확인하세요.');
  if (input.effective < input.startsOn)
    throw new BadRequestException('효력일은 해당 수강 시작일 이후로 선택하세요.');
  const returning = input.action === 'resume' || input.action === 'readmit';
  const planned = input.action === 'plan-return';
  if (returning || planned) {
    if (!old.until || input.effective < old.until)
      throw conflict('수강 종료·휴원 효력일을 확인하세요.');
    const paused = ['pause', 'plan-return'].includes(latest?.action);
    if ((input.action !== 'readmit') !== paused)
      throw conflict('휴원한 과정은 복귀, 종료된 과정은 새 과정 재입학을 선택하세요.');
    if (planned && input.effective !== old.until)
      throw conflict('원래 휴원 효력일에서 복귀 예정일을 정정하세요.');
  } else {
    if (old.until) throw conflict('이미 종료된 수강입니다. 복귀 또는 새 과정 등록을 확인하세요.');
    if (input.action !== 'unanswered') {
      if (input.effective === input.startsOn)
        throw conflict('수강 시작일과 다른 종료 효력일을 선택하세요.');
      await protectRecords(db, student, input);
      await db.query(
        'UPDATE school.enrollments SET ends_on=$4 WHERE student=$1 AND class_id=$2 AND starts_on=$3',
        [...ref, input.effective],
      );
    }
  }
  let nextClass: string | null = null;
  if (returning || input.action === 'renew' || input.action === 'transfer') {
    nextClass = input.targetClass ?? input.classId;
    await assignClasses(db, org, student, [nextClass], input.effective, true);
    const lineage = (
      await db.query(
        'SELECT origin_class,origin_start::text FROM school.enrollment_lineages WHERE student=$1 AND class_id=$2 AND starts_on=$3',
        ref,
      )
    ).rows[0];
    if (input.action !== 'readmit')
      await db.query(
        `INSERT INTO school.enrollment_lineages(student,class_id,starts_on,origin_class,origin_start)
      VALUES($1,$2,$3,$4,$5)`,
        [
          student,
          nextClass,
          input.effective,
          lineage?.origin_class ?? input.classId,
          lineage?.origin_start ?? input.startsOn,
        ],
      );
  }
  await db.query(
    `INSERT INTO school.enrollment_changes(command,student,class_id,starts_on,version,action,effective,planned_return,target_class,target_start,reason)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      command,
      ...ref,
      input.expected + 1,
      input.action,
      input.effective,
      input.plannedReturn,
      nextClass,
      nextClass ? input.effective : null,
      input.reason,
    ],
  );
  return { version: input.expected + 1 };
}
async function review(
  db: PoolClient,
  org: string,
  student: string,
  command: string,
  body: ReviewInput,
) {
  const input: ReviewInput = {
    task: key(body?.task),
    expected: version(body.expected),
    classId: text(body.classId),
    startsOn: day(body.startsOn),
    basis: enumValue(body.basis, reviewBases),
    due: day(body.due),
    owner: text(body.owner),
    status: enumValue(body.status, reviewStatuses),
    reason: text(body.reason, 500),
    consultation: body.consultation == null ? null : key(body.consultation),
  };
  await lockStudent(db, org, student);
  const prev = await db.query(
    `SELECT student,id,version,payload=$2::jsonb AS same FROM school.enrollment_followups
     WHERE actor=current_setting('school.actor') AND command=$1`,
    [key(command), input],
  );
  if (prev.rowCount) {
    const prior = prev.rows[0];
    if (prior.student !== student || !prior.same)
      throw conflict('다른 요청에 사용된 상담 처리 번호입니다.');
    return { id: prior.id, version: prior.version };
  }
  if (
    !(
      await db.query(
        `SELECT FROM school.memberships WHERE org=$1 AND actor=$2 AND active AND role='operator'`,
        [org, input.owner],
      )
    ).rowCount
  )
    throw conflict('현재 학원 운영 담당을 선택하세요.');
  const previous = (
    await db.query(
      'SELECT student,version,origin_class,origin_start::text,basis,due::text FROM school.enrollment_followups WHERE id=$1 ORDER BY version DESC LIMIT 1',
      [input.task],
    )
  ).rows[0];
  if (
    previous &&
    (previous.student !== student ||
      previous.version !== input.expected ||
      previous.origin_class !== input.classId ||
      previous.origin_start !== input.startsOn ||
      previous.basis !== input.basis ||
      previous.due !== input.due)
  )
    throw conflict('최신 상담 업무를 열어 대상·기준일을 확인하세요.');
  if (!previous) {
    if (input.expected !== 0 || input.status !== 'assigned')
      throw conflict('새 상담 업무의 담당을 먼저 확인하세요.');
    const period = (
      await db.query(
        'SELECT FROM school.enrollments WHERE student=$1 AND class_id=$2 AND starts_on=$3',
        [student, input.classId, input.startsOn],
      )
    ).rowCount;
    if (!period) throw new NotFoundException('상담의 원 수강을 찾을 수 없습니다.');
    if (input.basis !== 'manual') {
      const detail = await enrollmentDetail(db, student, input.due);
      const matching = detail.periods.filter(
        (p) => p.originClass === input.classId && p.originStart === input.startsOn,
      );
      if (input.basis === 'two-lessons' && !matching.some((p) => p.secondLesson === input.due))
        throw conflict('두 번째로 이수한 정규 수업일을 다시 확인하세요.');
      if (
        input.basis === 'return' &&
        !matching.some(
          (p) =>
            p.startsOn === input.due &&
            detail.history.some(
              (h) => h.action === 'resume' && h.effective === input.due && h.classId === p.classId,
            ),
        )
      )
        throw conflict('확정된 복귀 수강일을 다시 확인하세요.');
    }
    const existing = (
      await db.query(
        `SELECT id FROM school.enrollment_followups WHERE student=$1 AND origin_class=$2 AND origin_start=$3
      AND basis=$4 AND due=$5 AND version=1`,
        [student, input.classId, input.startsOn, input.basis, input.due],
      )
    ).rows[0];
    if (existing) throw conflict('이 기준일의 상담 업무가 있습니다. 기존 업무를 열어 주세요.');
  }
  if (
    input.consultation &&
    !(
      await db.query('SELECT FROM school.consultations WHERE student=$1 AND id=$2', [
        student,
        input.consultation,
      ])
    ).rowCount
  )
    throw new NotFoundException('이 학생의 상담 원본을 선택하세요.');
  await db.query(
    `INSERT INTO school.enrollment_followups(id,version,command,payload,student,origin_class,origin_start,basis,due,owner,status,reason,consultation)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      input.task,
      input.expected + 1,
      command,
      input,
      student,
      input.classId,
      input.startsOn,
      input.basis,
      input.due,
      input.owner,
      input.status,
      input.reason,
      input.consultation,
    ],
  );
  return { id: input.task, version: input.expected + 1 };
}
async function family(
  db: PoolClient,
  org: string,
  student: string,
  command: string,
  body: FamilyInput,
) {
  const input = {
    kind: enumValue(body?.kind, { sibling: '형제', guardian: '보호자' }),
    target: text(body.target),
    linked: body.linked,
    expected: version(body.expected),
    since: day(body.since),
    learning: body.learning,
    billing: body.billing,
    reason: text(body.reason, 500),
  };
  if ([input.linked, input.learning, input.billing].some((v) => typeof v !== 'boolean'))
    throw new BadRequestException('연결과 목적별 권한을 확인하세요.');
  if (input.kind === 'sibling' && student === input.target)
    throw new BadRequestException('다른 학생을 선택하세요.');
  const locks = input.kind === 'sibling' ? [student, input.target].sort() : [student];
  for (const id of locks) await lockStudent(db, org, id);
  const claim = await claimRegistration(db, key(command), 'family-change', input, student);
  if (claim.replay) return { ok: true };
  if (input.kind === 'sibling') {
    const latest = (
      await db.query(
        `SELECT version,linked FROM school.sibling_changes
      WHERE first_student=least($1::text,$2::text) AND second_student=greatest($1::text,$2::text) ORDER BY version DESC LIMIT 1`,
        [student, input.target],
      )
    ).rows[0];
    if ((latest?.version ?? 0) !== input.expected || (latest?.linked ?? false) === input.linked)
      throw conflict('최신 형제 관계를 확인하세요.');
    await db.query(
      `INSERT INTO school.sibling_changes(first_student,second_student,version,linked,reason,command)
      VALUES(least($1::text,$2::text),greatest($1::text,$2::text),$3,$4,$5,$6)`,
      [student, input.target, input.expected + 1, input.linked, input.reason, command],
    );
  } else {
    if (!input.linked)
      throw new BadRequestException('관계 종료는 학생 상세의 보호자 관계 종료에서 처리하세요.');
    if (!(await db.query('SELECT FROM school.guardians WHERE id=$1', [input.target])).rowCount)
      throw new NotFoundException('학원의 보호자를 찾을 수 없습니다.');
    if (
      (
        await db.query(
          `SELECT FROM school.guardian_links WHERE student=$1 AND guardian=$2 AND (ends_on IS NULL OR ends_on>$3) FOR UPDATE`,
          [student, input.target, input.since],
        )
      ).rowCount
    )
      throw conflict('해당 기간의 보호자 관계가 있습니다. 자녀별 권한과 종료일을 확인하세요.');
    await db.query(
      `INSERT INTO school.guardian_links(org,student,guardian,learning,billing,starts_on)
      VALUES($1,$2,$3,$4,$5,$6)`,
      [org, student, input.target, input.learning, input.billing, input.since],
    );
  }
  return { ok: true };
}
@Controller('api/school/:org/enrollment-operations')
@UseGuards(SchoolGuard)
export class EnrollmentOperationsController {
  constructor(private readonly school: SchoolStore) {}
  private operate<T>(req: StaffRequest, org: string, run: (db: PoolClient) => Promise<T>) {
    return this.school.scope(
      req.authId,
      org,
      (db, member) => {
        if (member.role !== 'operator')
          throw new ForbiddenException('수강 변경과 상담 인계는 운영 담당만 이용할 수 있습니다.');
        return run(db);
      },
      req.requestId,
    );
  }
  @Get() board(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Query('day') at: string,
    @Query('q') q?: string,
  ) {
    return this.operate(req, org, (db) =>
      enrollmentBoard(
        db,
        day(at),
        String(q ?? '')
          .slice(0, 100)
          .trim(),
      ),
    );
  }
  @Get(':student') detail(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
    @Query('day') at: string,
  ) {
    return this.operate(req, org, (db) => enrollmentDetail(db, student, day(at)));
  }
  @Put(':student/changes/:key') change(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
    @Param('key') k: string,
    @Body() body: EnrollmentInput,
  ) {
    return this.operate(req, org, (db) => change(db, org, student, k, inputOf(body)));
  }
  @Put(':student/reviews/:key') review(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
    @Param('key') k: string,
    @Body() body: ReviewInput,
  ) {
    return this.operate(req, org, (db) => review(db, org, student, k, body));
  }
  @Put(':student/family/:key') family(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
    @Param('key') k: string,
    @Body() body: FamilyInput,
  ) {
    return this.operate(req, org, (db) => family(db, org, student, k, body));
  }
}
