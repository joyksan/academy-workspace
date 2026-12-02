import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type {
  AcademicRequest,
  DeskRequest,
  RequestInput,
  RequestLesson,
} from '../shared/academic-requests.ts';
import { isCalendarDay, isCommandId } from '../shared/school.ts';

export const requestMissing = () => new NotFoundException('현재 이 신청 기록을 열 수 없습니다.');
const conflict = () => new ConflictException('신청이 변경됐습니다. 최신 상태를 다시 확인하세요.');
const columns = `a.id,a.student,a.kind,a.day::text,a.lesson,a.reason,a.state,a.result,a.version,a.channel,
  a.created_at AS "createdAt",a.updated_at AS "updatedAt"`;
export async function deskList(c: PoolClient) {
  return (
    await c.query<DeskRequest>(`SELECT ${columns},s.name,a.consultation FROM school.academic_requests a
    JOIN school.students s ON (s.org,s.id)=(a.org,a.student) ORDER BY a.created_at DESC,a.id`)
  ).rows;
}
export async function applicantList(c: PoolClient) {
  return (
    await c.query<AcademicRequest>(
      `SELECT ${columns} FROM school.academic_requests a ORDER BY a.created_at DESC,a.id`,
    )
  ).rows;
}
export async function requestLessons(c: PoolClient, org: string, student: string, day: string) {
  if (!isCalendarDay(day)) throw new BadRequestException('수업일을 확인하세요.');
  return (
    await c.query<RequestLesson>('SELECT * FROM school.applicant_lessons($1,$2,$3)', [
      org,
      student,
      day,
    ])
  ).rows;
}
const textField = (value: unknown, max: number) =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;
export async function writeRequest(
  c: PoolClient,
  org: string,
  student: string,
  id: string,
  actor: string,
  body: RequestInput,
  source: 'student' | 'guardian' | 'staff',
): Promise<AcademicRequest> {
  if (
    !isCommandId(id) ||
    !isCommandId(body?.command) ||
    !Number.isSafeInteger(body.expected) ||
    body.expected < 0 ||
    !['submit', 'amend', 'cancel', 'process'].includes(body.action)
  )
    throw new BadRequestException('신청 대상과 저장 정보를 확인하세요.');
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,291))', [
    JSON.stringify([org, actor, body.command]),
  ]);
  const replay = (
    await c.query<{ same: boolean; record: AcademicRequest }>(
      `SELECT request=$3::uuid AND payload=$4::jsonb AND record->>'student'=$5 AS same,record
    FROM school.academic_request_changes WHERE org=$1 AND actor=$2 AND command=$6`,
      [org, actor, id, body, student, body.command],
    )
  ).rows[0];
  if (replay) {
    if (!replay.same) throw conflict();
    return replay.record;
  }
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,292))', [
    JSON.stringify([org, id]),
  ]);
  const old = (
    await c.query<AcademicRequest>(
      `SELECT ${columns} FROM school.academic_requests a WHERE org=$1 AND id=$2 AND student=$3 FOR UPDATE`,
      [org, id, student],
    )
  ).rows[0];
  if (body.action === 'submit' && (body.expected !== 0 || old)) throw conflict();
  if (body.action !== 'submit' && !old) throw requestMissing();
  if (old && old.version !== body.expected) throw conflict();
  if (body.action === 'submit' || body.action === 'amend') {
    if (old?.state && old.state !== 'submitted') throw conflict();
    if (
      !['absence', 'consultation'].includes(body.kind ?? '') ||
      !isCalendarDay(body.day ?? '') ||
      !textField(body.reason, 1000) ||
      (body.lesson != null && (body.kind !== 'absence' || !textField(body.lesson, 160)))
    )
      throw new BadRequestException('신청 종류, 날짜와 사유를 확인하세요.');
    if (
      body.lesson &&
      !(
        await c.query('SELECT school.lock_request_lesson($1,$2,$3,$4) AS ok', [
          org,
          student,
          body.day,
          body.lesson,
        ])
      ).rows[0].ok
    )
      throw new ConflictException('그날의 학생 명부에서 해당 수업을 찾을 수 없습니다.');
    if (body.action === 'submit') {
      const channel = source === 'staff' ? body.channel : source;
      if (
        !channel ||
        !['student', 'guardian', 'phone', 'visit'].includes(channel) ||
        (source === 'staff' && !['phone', 'visit'].includes(channel))
      )
        throw new BadRequestException('접수 경로를 선택하세요.');
      const saved = await c.query(
        `INSERT INTO school.academic_requests(org,id,student,applicant,channel,kind,day,lesson,reason,state,version)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'submitted',1) ON CONFLICT DO NOTHING RETURNING id`,
        [
          org,
          id,
          student,
          actor,
          channel,
          body.kind,
          body.day,
          body.lesson ?? null,
          body.reason!.trim(),
        ],
      );
      if (!saved.rowCount) throw conflict();
    } else {
      await c.query(
        `UPDATE school.academic_requests SET kind=$4,day=$5,lesson=$6,reason=$7,version=version+1,updated_at=now()
        WHERE org=$1 AND id=$2 AND student=$3`,
        [org, id, student, body.kind, body.day, body.lesson ?? null, body.reason!.trim()],
      );
    }
  } else if (body.action === 'cancel') {
    if (!old || old.state !== 'submitted') throw conflict();
    await c.query(
      `UPDATE school.academic_requests SET state='cancelled',version=version+1,updated_at=now() WHERE org=$1 AND id=$2`,
      [org, id],
    );
  } else {
    if (source !== 'staff') throw requestMissing();
    if (!old || !['submitted', 'accepted'].includes(old.state) || old.state === body.state)
      throw conflict();
    if (
      !['accepted', 'completed', 'declined'].includes(body.state ?? '') ||
      !textField(body.result, 1000)
    )
      throw new BadRequestException('처리 상태와 공개할 결과를 확인하세요.');
    if (
      body.consultation != null &&
      (old.kind !== 'consultation' ||
        !isCommandId(body.consultation) ||
        !(
          await c.query('SELECT FROM school.consultations WHERE org=$1 AND student=$2 AND id=$3', [
            org,
            student,
            body.consultation,
          ])
        ).rowCount)
    )
      throw requestMissing();
    await c.query(
      `UPDATE school.academic_requests SET state=$3,result=$4,consultation=coalesce($5,consultation),version=version+1,updated_at=now()
      WHERE org=$1 AND id=$2`,
      [org, id, body.state, body.result!.trim(), body.consultation ?? null],
    );
  }
  const record = (
    await c.query<AcademicRequest>(
      `SELECT ${columns} FROM school.academic_requests a WHERE org=$1 AND id=$2`,
      [org, id],
    )
  ).rows[0];
  await c.query(
    `INSERT INTO school.academic_request_changes(org,request,revision,actor,command,payload,record) VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [org, id, record.version, actor, body.command, body, record],
  );
  return record;
}
