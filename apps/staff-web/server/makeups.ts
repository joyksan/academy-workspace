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
import type { PoolClient } from 'pg';
import type {
  MakeupBoard,
  MakeupInput,
  MakeupRevision,
  MakeupRow,
  MakeupTarget,
} from '../shared/makeup.ts';
import { isCommandId } from '../shared/school.ts';
import { lockLearningKey } from './learning.ts';
import { SchoolGuard, SchoolStore, type Member, type StaffRequest } from './school.ts';
import { lockTimetable } from './student-timetable.ts';

const missing = () => new NotFoundException('결석 회차나 학생을 찾을 수 없습니다.');
const stale = () =>
  new ConflictException('다른 직원이 보강 기록을 변경했습니다. 최신 내용을 확인하세요.');
const targetColumns = `t.id,cl.name AS "className", t.day::text, to_char(t.starts_at,'HH24:MI') AS "startsAt",
  t.room,t.makeup_capacity AS capacity,(SELECT count(*)::int FROM school.makeup_cases m WHERE
  (m.org,m.target_lesson)=(t.org,t.id) AND m.status<>'cancelled') AS booked`;

function readInput(body: Partial<MakeupInput> | null): MakeupInput {
  if (
    !body ||
    !Number.isSafeInteger(body.expected) ||
    body.expected! < 0 ||
    !['session', 'materials'].includes(body.mode ?? '') ||
    !['planned', 'completed', 'cancelled'].includes(body.status ?? '') ||
    typeof body.note !== 'string' ||
    body.note.includes('\0') ||
    body.note.trim().length > 500
  )
    throw new BadRequestException('보강 방식, 처리 상태와 메모를 확인하세요.');
  if (
    body.mode === 'session'
      ? typeof body.targetLesson !== 'string' ||
        !body.targetLesson.trim() ||
        body.targetLesson.length > 200 ||
        body.targetLesson.includes('\0')
      : body.targetLesson !== null
  )
    throw new BadRequestException('대면 보강의 대상 회차를 선택하세요.');
  return {
    mode: body.mode!,
    status: body.status!,
    targetLesson: body.targetLesson!,
    note: body.note.trim(),
    expected: body.expected!,
  };
}

async function readBoard(db: PoolClient, lesson: string): Promise<MakeupBoard> {
  const source = (
    await db.query<Pick<MakeupBoard, 'lessonId' | 'lessonName' | 'day' | 'startsAt'>>(
      `SELECT l.id AS "lessonId",cl.name AS "lessonName",l.day::text,to_char(l.starts_at,'HH24:MI') AS "startsAt"
     FROM school.lessons l JOIN school.classes cl ON (cl.org,cl.id)=(l.org,l.class_id) WHERE l.id=$1 AND l.cancelled_at IS NULL`,
      [lesson],
    )
  ).rows[0];
  if (!source) throw missing();
  const { rows } = await db.query<MakeupRow>(
    `SELECT a.student,s.name,a.status AS "absenceStatus",m.mode,m.status,m.target_lesson AS "targetLesson",
     coalesce(m.note,'') AS note,coalesce(m.version,0) AS version FROM school.attendance a
     JOIN school.students s ON (s.org,s.id)=(a.org,a.student)
     LEFT JOIN school.makeup_cases m ON (m.org,m.source_lesson,m.student)=(a.org,a.lesson,a.student)
     WHERE a.lesson=$1 AND (a.status='absent' OR m.version IS NOT NULL) ORDER BY s.name,s.id`,
    [lesson],
  );
  const targets = (
    await db.query<MakeupTarget>(
      `SELECT ${targetColumns} FROM school.lessons t JOIN school.classes cl ON (cl.org,cl.id)=(t.org,t.class_id)
     JOIN school.lessons src ON src.org=t.org AND src.id=$1
     WHERE t.cancelled_at IS NULL AND t.makeup_capacity IS NOT NULL AND (t.day,t.starts_at)>(src.day,src.starts_at)
     ORDER BY t.day,t.starts_at,cl.name,t.id`,
      [lesson],
    )
  ).rows;
  return { ...source, rows, targets };
}

async function assertRemovable(db: PoolClient, target: string, student: string) {
  const recorded = await db.query(
    `SELECT FROM school.lessons l WHERE l.id=$1 AND
    (EXISTS (SELECT FROM school.attendance a WHERE (a.org,a.lesson,a.student)=(l.org,l.id,$2))
    OR EXISTS (SELECT FROM school.learning_items i JOIN school.learning_marks m ON (m.org,m.item)=(i.org,i.id)
      WHERE (i.org,i.lesson,m.student)=(l.org,l.id,$2))
    OR EXISTS (SELECT FROM school.learning_reports r WHERE (r.org,r.student)=(l.org,$2)
      AND (r.snapshot->'lessons') @> jsonb_build_array(jsonb_build_object('lesson',l.id))))`,
    [target, student],
  );
  if (recorded.rowCount)
    throw new ConflictException(
      '보강 출결·학습 기록이나 발행 리포트가 있어 명부에서 뺄 수 없습니다.',
    );
}

async function reserveSeat(db: PoolClient, source: string, student: string, target: string) {
  const slot = (
    await db.query<MakeupTarget>(
      `SELECT ${targetColumns} FROM school.lessons t JOIN school.classes cl ON (cl.org,cl.id)=(t.org,t.class_id)
     JOIN school.lessons src ON src.org=t.org AND src.id=$1 WHERE t.id=$2 AND t.cancelled_at IS NULL AND t.makeup_capacity IS NOT NULL
     AND (t.day,t.starts_at)>(src.day,src.starts_at)`,
      [source, target],
    )
  ).rows[0];
  if (!slot) throw new ConflictException('결석 회차 뒤에 열리는 개별 보강 회차를 선택하세요.');
  if (slot.booked >= slot.capacity)
    throw new ConflictException('보강 정원이 찼습니다. 다른 회차를 선택하세요.');
  const conflict = await db.query(
    `SELECT FROM school.lessons t CROSS JOIN LATERAL
    school.student_slot_conflicts($2,t.day,t.starts_at,t.ends_at,NULL) overlap WHERE t.id=$1 LIMIT 1`,
    [target, student],
  );
  if (conflict.rowCount)
    throw new ConflictException('학생의 다른 수업이나 자습 좌석 배정과 시간이 겹칩니다. 시간표를 확인하세요.');
}

@Controller('api/school/:org/makeups')
@UseGuards(SchoolGuard)
export class MakeupController {
  constructor(private readonly school: SchoolStore) {}

  private operate<T>(
    r: StaffRequest,
    org: string,
    fn: (db: PoolClient, member: Member) => Promise<T>,
  ) {
    return this.school.scope(
      r.authId,
      org,
      (db, m) => {
        if (m.role !== 'operator')
          throw new ForbiddenException('보강 처리는 운영 담당만 이용할 수 있습니다.');
        return fn(db, m);
      },
      r.requestId,
    );
  }

  @Get(':lesson') board(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('lesson') lesson: string,
  ) {
    return this.operate(r, org, (db) => readBoard(db, lesson));
  }

  @Get(':lesson/students/:student/history')
  history(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('lesson') lesson: string,
    @Param('student') student: string,
  ) {
    return this.operate(r, org, async (db) => {
      if (
        !(
          await db.query(
            `SELECT FROM school.attendance a LEFT JOIN school.makeup_cases m ON
        (m.org,m.source_lesson,m.student)=(a.org,a.lesson,a.student) WHERE a.lesson=$1 AND a.student=$2
        AND (a.status='absent' OR m.version IS NOT NULL)`,
            [lesson, student],
          )
        ).rowCount
      )
        throw missing();
      return (
        await db.query<MakeupRevision>(
          `SELECT c.version,c.at,e.name AS "actorName",c.input->>'mode' AS mode,
        c.input->>'status' AS status,c.input->>'targetLesson' AS "targetLesson",c.input->>'note' AS note
        FROM school.makeup_revisions c JOIN school.employees e ON e.actor=c.actor
        WHERE c.source_lesson=$1 AND c.student=$2 ORDER BY c.version DESC`,
          [lesson, student],
        )
      ).rows;
    });
  }

  @Put(':lesson/students/:student/commands/:key')
  save(
    @Req() r: StaffRequest,
    @Param('org') org: string,
    @Param('lesson') lesson: string,
    @Param('student') student: string,
    @Param('key') key: string,
    @Body() body: MakeupInput,
  ) {
    return this.operate(r, org, async (db, member) => {
      if (!isCommandId(key)) throw new BadRequestException('요청 번호를 확인하세요.');
      const input = readInput(body);
      await lockTimetable(db);
      await lockLearningKey(db, [org, 'makeup-command', member.actor, key]);
      const replay = (
        await db.query<{ version: number; same: boolean }>(
          `SELECT version,(source_lesson=$3 AND student=$4 AND input=$5::jsonb) AS same FROM school.makeup_revisions
         WHERE actor=$1 AND command=$2`,
          [member.actor, key, lesson, student, input],
        )
      ).rows[0];
      if (replay) {
        if (!replay.same) throw new ConflictException('다른 보강 처리에 사용한 요청 번호입니다.');
        return { version: replay.version };
      }
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [org + ':' + student]);
      const source = (
        await db.query<{ status: string }>(
          'SELECT status FROM school.attendance WHERE lesson=$1 AND student=$2 FOR UPDATE',
          [lesson, student],
        )
      ).rows[0];
      if (!source) throw missing();
      const old = (
        await db.query<Pick<MakeupRow, 'mode' | 'status' | 'version' | 'targetLesson'>>(
          'SELECT mode,status,version,target_lesson AS "targetLesson" FROM school.makeup_cases WHERE source_lesson=$1 AND student=$2',
          [lesson, student],
        )
      ).rows[0];
      if (input.expected !== (old?.version ?? 0)) throw stale();
      if (
        input.status === 'cancelled' &&
        (!old || old.mode !== input.mode || old.targetLesson !== input.targetLesson)
      )
        throw new ConflictException('기존 보강 방식을 확인한 뒤 취소하세요.');
      if (source.status !== 'absent' && input.status !== 'cancelled')
        throw new ConflictException('원 회차 출결이 결석인지 확인하세요.');

      const oldSeat = old && old.status !== 'cancelled' ? old.targetLesson : null;
      const nextSeat = input.status !== 'cancelled' ? input.targetLesson : null;
      // Consistent target lock order also serializes seat removal with marks and report publication.
      if (oldSeat || nextSeat)
        await db.query(
          'SELECT id FROM school.lessons WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE',
          [[oldSeat, nextSeat].filter(Boolean)],
        );
      if (oldSeat !== nextSeat) {
        if (oldSeat) await assertRemovable(db, oldSeat, student);
        if (nextSeat) await reserveSeat(db, lesson, student, nextSeat);
      }
      if (input.mode === 'session' && input.status === 'completed') {
        const attended = await db.query(
          "SELECT FROM school.attendance WHERE lesson=$1 AND student=$2 AND status IN ('present','late') FOR SHARE",
          [nextSeat, student],
        );
        if (!attended.rowCount)
          throw new ConflictException('보강 회차에서 출석이나 지각을 기록한 뒤 완료하세요.');
      }
      const version = input.expected + 1;
      await db.query(
        `INSERT INTO school.makeup_cases(source_lesson,student,mode,status,target_lesson,note,version)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(org,source_lesson,student) DO UPDATE
        SET mode=excluded.mode,status=excluded.status,target_lesson=excluded.target_lesson,note=excluded.note,version=excluded.version`,
        [lesson, student, input.mode, input.status, input.targetLesson, input.note, version],
      );
      await db.query(
        'INSERT INTO school.makeup_revisions(source_lesson,student,version,command,input) VALUES($1,$2,$3,$4,$5)',
        [lesson, student, version, key, input],
      );
      return { version };
    }).catch((e: unknown) => {
      const code = (e as { code?: string }).code;
      if (code === '40P01' || code === '40001')
        throw new ConflictException(
          '동시에 명부가 변경됐습니다. 새 명부를 확인하고 다시 처리하세요.',
        );
      throw e;
    });
  }
}
