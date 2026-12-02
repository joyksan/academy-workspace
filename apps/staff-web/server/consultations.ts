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
  UseGuards,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import {
  applyConsultationTag,
  consultationBodyLimit,
  consultationTypes,
  followupKinds,
} from '../shared/consultations.ts';
import type {
  Consultation,
  ConsultationCommand,
  ConsultationList,
  ConsultationVersion,
  Followup,
  TagChange,
} from '../shared/consultations.ts';
import { enqueueOutbox } from './outbox.ts';
import { SchoolGuard, SchoolStore, type Member, type StaffRequest } from './school.ts';

const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const missing = () => new NotFoundException('이 상담 기록을 열 수 없습니다.');
const conflict = () => new ConflictException('다른 직원이 먼저 저장했습니다. 최신 상담 기록을 확인하세요.');
const versionFields = `v.version,v.day::text,v.counselor,c.name AS "counselorName",v.body,v.title,v.category,v.followups,v.tags,e.name AS editor,v.at`;
const versionStaff = `JOIN school.employees c ON c.actor=v.counselor JOIN school.employees e ON e.actor=v.actor`;

async function requireStudent(db: PoolClient, student: string) {
  const result = await db.query('SELECT school.consultation_access($1) AS allowed', [student]);
  if (!result.rows[0].allowed) throw missing();
}
export async function followupOwners(db: PoolClient, org: string, student: string) {
  const { rows } = await db.query<{ value: string; label: string }>(
    `SELECT m.actor AS value,p.name AS label
    FROM school.memberships m JOIN school.employees p USING(actor)
    WHERE m.org=$1 AND m.active AND (m.role='operator' OR (m.role='teacher' AND EXISTS(
      SELECT FROM school.assignments a JOIN school.enrollments e USING(org,class_id)
      WHERE a.org=m.org AND a.actor=m.actor AND a.active AND e.student=$2 AND
        e.starts_on<=(now() AT TIME ZONE 'Asia/Seoul')::date AND
        (e.ends_on IS NULL OR (now() AT TIME ZONE 'Asia/Seoul')::date<e.ends_on))))
    ORDER BY p.name,m.actor`,
    [org, student],
  );
  return rows;
}
function dateOK(day: unknown) {
  return (
    typeof day === 'string' &&
    /^\d{4}-\d\d-\d\d$/.test(day) &&
    !day.startsWith('0000') &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  );
}
function structuredFields(command: ConsultationCommand) {
  const { title, category, followups } = command;
  if (
    title !== undefined &&
    (typeof title !== 'string' || /[\r\n\u0000]/.test(title) || title.trim().length > 120)
  )
    throw new BadRequestException('상담 제목을 한 줄, 120자 이내로 입력하세요.');
  if (category !== undefined && (typeof category !== 'string' || !Object.hasOwn(consultationTypes, category)))
    throw new BadRequestException('상담 유형을 확인하세요.');
  if (
    followups !== undefined &&
    (!Array.isArray(followups) ||
      followups.length > 2 ||
      followups.some(
        (f) =>
          !f ||
          !Object.hasOwn(followupKinds, f.kind) ||
          typeof f.owner !== 'string' ||
          !f.owner ||
          f.owner.length > 100 ||
          f.owner.includes('\0') ||
          (f.due !== '' && !dateOK(f.due)) ||
          typeof f.done !== 'boolean',
      ) ||
      new Set(followups.map((f) => f.kind)).size !== followups.length)
  )
    throw new BadRequestException('후속 조치의 종류, 담당자와 기한을 확인하세요.');
  const sorted = followups
    ?.map(({ kind, owner, due, done }) => ({ kind, owner, due, done }))
    .sort((a, b) => a.kind.localeCompare(b.kind));
  return { title: title?.trim(), category, followups: sorted };
}
function validate(id: string, command: ConsultationCommand) {
  if (
    !uuid.test(id) ||
    !command ||
    typeof command.commandId !== 'string' ||
    !uuid.test(command.commandId) ||
    !Number.isSafeInteger(command.expectedVersion) ||
    command.expectedVersion < 0 ||
    command.expectedVersion >= 2147483647
  )
    throw new BadRequestException('저장할 상담 기록을 확인해 주세요.');
  const { day, counselor, body } = command;
  if (
    typeof day !== 'string' ||
    !/^\d{4}-\d\d-\d\d$/.test(day) ||
    day.startsWith('0000') ||
    !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0, 10) !== day
  )
    throw new BadRequestException('상담일을 확인해 주세요.');
  if (typeof counselor !== 'string' || !counselor || counselor.includes('\0') || counselor.length > 100)
    throw new BadRequestException('상담자를 확인해 주세요.');
  if (
    typeof body !== 'string' ||
    !body.trim() ||
    body.includes('\0') ||
    body.trim().length > consultationBodyLimit
  )
    throw new BadRequestException('상담 내용을 1~4,000자로 입력해 주세요.');
}

export async function saveConsultation(
  db: PoolClient,
  member: Member,
  org: string,
  student: string,
  id: string,
  command: ConsultationCommand,
  tagChange?: TagChange,
) {
  await requireStudent(db, student);
  validate(id, command);
  const { day, counselor, expectedVersion, commandId } = command;
  const body = command.body.trim();
  const extra = structuredFields(command);
  const signature: unknown[] = [student, id.toLowerCase(), expectedVersion, day, counselor, body];
  if (Object.values(extra).some((v) => v !== undefined) || tagChange)
    signature.push(extra, tagChange?.operation === 'add' ? tagChange.tag : tagChange);
  const fingerprint = createHash('sha256').update(JSON.stringify(signature)).digest('hex');
  const claim = await db.query(
    `INSERT INTO school.consultation_commands(org,actor,key,student,consultation,fingerprint)
    VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
    [org, member.actor, commandId, student, id, fingerprint],
  );
  if (!claim.rowCount) {
    const prior = (
      await db.query(
        'SELECT fingerprint,result_version FROM school.consultation_commands WHERE actor=$1 AND key=$2',
        [member.actor, commandId],
      )
    ).rows[0];
    if (prior?.fingerprint !== fingerprint) throw new ConflictException('이미 사용한 저장 요청입니다.');
    return { version: prior.result_version as number };
  }
  // Serialize even the first write, before the note has a head row.
  await db.query(
    `SELECT pg_advisory_xact_lock(hashtextextended(json_build_array($1::text,$2::uuid)::text,0)),
    set_config('school.command',$3,true)`,
    [org, id, commandId],
  );
  const prior = (
    await db.query(
      `SELECT v.version,v.day::text,v.counselor,v.body,v.title,v.category,v.followups,v.tags
    FROM school.consultations h JOIN school.consultation_versions v
    ON (v.org,v.student,v.consultation,v.version)=(h.org,h.student,h.id,h.version)
    WHERE h.student=$1 AND h.id=$2`,
      [student, id],
    )
  ).rows[0];
  if (!prior && expectedVersion > 0) throw missing();
  let version = prior?.version ?? 0;
  if (expectedVersion !== version) throw conflict();

  if (prior?.counselor !== counselor) {
    const valid = await db.query('SELECT school.active_counselor($1) AS allowed', [counselor]);
    if (!valid.rows[0].allowed) throw new BadRequestException('이 학원의 상담자를 선택해 주세요.');
  }
  const title = extra.title ?? prior?.title ?? '',
    category = extra.category ?? prior?.category ?? 'unclassified';
  const followups: Followup[] = extra.followups ?? prior?.followups ?? [];
  const previous: Followup[] = prior?.followups ?? [];
  const reassigned = followups.filter(
    (f) => !previous.some((old) => old.kind === f.kind && old.owner === f.owner),
  );
  if (reassigned.length) {
    const owners = await followupOwners(db, org, student);
    if (reassigned.some((f) => !owners.some((o) => o.value === f.owner)))
      throw new BadRequestException('이 학생의 상담을 열 수 있는 후속 담당자를 선택하세요.');
  }
  const tags: string[] = prior?.tags ?? [];
  const nextTags = tagChange ? applyConsultationTag(tags, tagChange) : tags;
  if (
    !prior ||
    prior.day !== day ||
    prior.body !== body ||
    prior.counselor !== counselor ||
    prior.title !== title ||
    prior.category !== category ||
    !isDeepStrictEqual(previous, followups) ||
    nextTags !== tags
  ) {
    version++;
    if (prior) {
      await db.query('UPDATE school.consultations SET version=$3 WHERE student=$1 AND id=$2', [
        student,
        id,
        version,
      ]);
    } else {
      const inserted = await db.query(
        `INSERT INTO school.consultations(org,student,id,version)
        VALUES ($1,$2,$3,1) ON CONFLICT DO NOTHING`,
        [org, student, id],
      );
      if (!inserted.rowCount) throw conflict();
    }
    await db.query(
      `INSERT INTO school.consultation_versions(org,student,consultation,version,day,counselor,body,title,category,followups,tags)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)`,
      [org, student, id, version, day, counselor, body, title, category, JSON.stringify(followups), nextTags],
    );
    const notifyTargets = followups.filter(
      (f) =>
        !f.done &&
        f.owner !== member.actor &&
        !previous.some((prev) => !prev.done && prev.kind === f.kind && prev.owner === f.owner),
    );
    if (notifyTargets.length) {
      const meta = (
        await db.query<{ name: string; req: string }>(
          `SELECT (SELECT name FROM school.students WHERE id=$1) AS name,
                  coalesce(nullif(current_setting('school.request', true), ''), $2) AS req`,
          [student, randomUUID()],
        )
      ).rows[0];
      const summary = (title || body).trim().replace(/\s+/g, ' ').slice(0, 60);
      for (const f of notifyTargets) {
        await enqueueOutbox(db, {
          org,
          topic: 'inbox.notify',
          dedupeKey: `consult-followup:${id}:${version}:${f.kind}:${f.owner}`,
          payload: {
            recipient: f.owner,
            kind: 'consultation',
            title: `${meta?.name ?? student} · ${followupKinds[f.kind]} 후속 조치 배정 (${summary})`.slice(0, 200),
            targetArea: 'consultations',
            targetStudent: student,
            targetId: id,
          },
          actor: member.actor,
          requestId: meta?.req ?? randomUUID(),
        });
      }
    }
  }
  await db.query('UPDATE school.consultation_commands SET result_version=$3 WHERE actor=$1 AND key=$2', [
    member.actor,
    commandId,
    version,
  ]);
  return { version };
}

@Controller('api/school/:org/students/:student/consultations')
@UseGuards(SchoolGuard)
export class ConsultationsController {
  constructor(private readonly school: SchoolStore) {}

  @Get() list(@Req() req: StaffRequest, @Param('org') org: string, @Param('student') student: string) {
    return this.school.scope(
      req.authId,
      org,
      async (db, member): Promise<ConsultationList> => {
        await requireStudent(db, student);
        const records = await db.query<Consultation>(
          `SELECT h.id,author.name AS "enteredBy",${versionFields}
          FROM school.consultations h JOIN school.consultation_versions v
          ON (v.org,v.student,v.consultation,v.version)=(h.org,h.student,h.id,h.version)
          JOIN school.employees author ON author.actor=h.created_by ${versionStaff}
          WHERE h.student=$1 ORDER BY v.day DESC,h.created_at DESC,h.id`,
          [student],
        );
        const counselors = await db.query<{ value: string; label: string }>(
          `SELECT m.actor AS value,e.name AS label
          FROM school.memberships m JOIN school.employees e USING(actor) WHERE m.org=$1 AND m.active
          AND m.role IN ('teacher','operator') ORDER BY e.name,m.actor`,
          [org],
        );
        return {
          studentName: (await db.query('SELECT name FROM school.students WHERE id=$1', [student])).rows[0].name,
          records: records.rows,
          counselors: counselors.rows,
          owners: await followupOwners(db, org, student),
          currentActor: member.actor,
          canReadHistory: member.role === 'operator',
        };
      },
      req.requestId,
    );
  }

  @Get(':id/history') history(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
    @Param('id') id: string,
  ) {
    return this.school.scope(
      req.authId,
      org,
      async (db, member) => {
        if (member.role !== 'operator') throw new ForbiddenException('상담 정정 이력을 열 수 없습니다.');
        await requireStudent(db, student);
        if (!uuid.test(id)) throw missing();
        const history = await db.query<ConsultationVersion>(
          `SELECT ${versionFields} FROM school.consultation_versions v
          ${versionStaff} WHERE v.student=$1 AND v.consultation=$2 ORDER BY v.version DESC`,
          [student, id],
        );
        if (!history.rowCount) throw missing();
        return history.rows;
      },
      req.requestId,
    );
  }

  @Put(':id') save(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
    @Param('id') id: string,
    @Body() command: ConsultationCommand,
  ) {
    return this.school.scope(
      req.authId,
      org,
      (db, member) => saveConsultation(db, member, org, student, id, command),
      req.requestId,
    );
  }
}
