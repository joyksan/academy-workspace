import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { isCommandId } from '../shared/school.ts';
import {
  learningStates,
  type LearningItem,
  type LearningRow,
  type MarkRevision,
  type MarkValue,
} from '../shared/learning.ts';
import { validateEvidence, sameEvidence, markComparison } from './learning-evidence.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';

export const learningMissing = () => new NotFoundException('이 학습 기록을 열 수 없습니다.');
const stale = () =>
  new ConflictException('먼저 저장된 기록이 있습니다. 최신 기록을 확인하고 다시 저장하세요.');
const itemColumns = 'i.id,i.lesson,i.kind,i.title,i.maximum';
const markColumns = `COALESCE(v.status,'unrecorded') AS status,v.score,
  COALESCE(v.comment,'') AS comment,COALESCE(v.version,0) AS version`;

export const lessonEnrollment = `EXISTS (SELECT FROM school.lesson_students(l.id) r WHERE r.student=s.id)`;
export const latestMark = `LEFT JOIN LATERAL (SELECT m.* FROM school.learning_marks m
  WHERE (m.org,m.item,m.student)=(i.org,i.id,s.id) ORDER BY m.version DESC LIMIT 1) v ON true`;
export const reportMarkColumns = `${itemColumns},${markColumns},l.day::text,c.name AS "className",p.name AS author,coalesce(v.attempt,1) AS attempt,
  CASE WHEN v.evidence->'share'='true'::jsonb THEN v.evidence-'share'-'privateNote' END AS evidence`;
export const reportMarkTables = `FROM school.learning_items i
  JOIN school.lessons l ON (l.org,l.id)=(i.org,i.lesson)
  JOIN school.classes c ON (c.org,c.id)=(l.org,l.class_id)
  JOIN school.students s ON s.org=l.org AND ${lessonEnrollment}
  ${latestMark} LEFT JOIN school.employees p ON p.actor=v.actor`;

export async function lockLearningKey(db: PoolClient, parts: string[]) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify(parts)]);
}
async function requireLesson(db: PoolClient, lesson: string, lock = false) {
  const { rows } = await db.query('SELECT school.learning_lesson_allowed($1,$2) AS ok', [
    lesson,
    lock,
  ]);
  if (!rows[0].ok) throw learningMissing();
}
async function itemById(db: PoolClient, id: string) {
  if (!isCommandId(id)) throw learningMissing();
  const item = (
    await db.query<LearningItem>(
      `SELECT ${itemColumns} FROM school.learning_items i WHERE i.id=$1`,
      [id],
    )
  ).rows[0];
  if (!item) throw learningMissing();
  return item;
}
async function requireRoster(db: PoolClient, item: LearningItem, student: string) {
  const { rows } = await db.query('SELECT school.lock_roster_member($1,$2) AS ok', [
    item.lesson,
    student,
  ]);
  if (!rows[0].ok) throw learningMissing();
}
function itemInput(body: Partial<LearningItem> | null) {
  if (
    typeof body?.title !== 'string' ||
    !body.title.trim() ||
    body.title.trim().length > 120 ||
    /[\r\n\0]/.test(body.title)
  )
    throw new BadRequestException('이름을 한 줄, 120자 이내로 입력하세요.');
  if (body.kind !== 'assessment' && body.kind !== 'assignment')
    throw new BadRequestException('평가 또는 과제를 선택하세요.');
  const maximum = body.maximum;
  if (body.kind === 'assessment' ? !Number.isFinite(maximum) || maximum! <= 0 : maximum !== null)
    throw new BadRequestException('평가 만점은 0보다 큰 수로 입력하세요.');
  return { kind: body.kind, title: body.title.trim(), maximum: maximum ?? null };
}
interface SaveMark extends Omit<MarkValue, 'version'> {
  commandId: string;
  expectedVersion: number;
  attempt?: number;
  evidence?: unknown;
}
function markInput(body: SaveMark, item: LearningItem) {
  if (
    !body ||
    !isCommandId(body.commandId) ||
    !Number.isSafeInteger(body.expectedVersion) ||
    body.expectedVersion < 0 ||
    body.expectedVersion >= 2147483647
  )
    throw new BadRequestException('저장할 기록과 버전을 확인하세요.');
  const allowed =
    item.kind === 'assessment'
      ? ['unrecorded', 'absent', 'scored']
      : ['unrecorded', 'complete', 'partial', 'incomplete'];
  if (!Object.hasOwn(learningStates, body.status) || !allowed.includes(body.status))
    throw new BadRequestException('수행 상태를 확인하세요.');
  if (
    body.status === 'scored'
      ? !Number.isFinite(body.score) || body.score! < 0 || body.score! > item.maximum!
      : body.score !== null
  )
    throw new BadRequestException('평가 점수와 만점을 확인하세요.');
  if (typeof body.comment !== 'string' || body.comment.length > 4000 || body.comment.includes('\0'))
    throw new BadRequestException('강사 코멘트를 4,000자 이내로 입력하세요.');
}

@Controller('api/school/:org/learning')
@UseGuards(SchoolGuard)
export class LearningController {
  constructor(private readonly store: SchoolStore) {}

  @Get('lessons/:lesson/items') list(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('lesson') lesson: string,
  ) {
    return this.store.scope(
      req.authId,
      org,
      async (db) => {
        await requireLesson(db, lesson);
        return (
          await db.query<LearningItem>(
            `SELECT ${itemColumns} FROM school.learning_items i WHERE i.lesson=$1 ORDER BY i.title,i.id`,
            [lesson],
          )
        ).rows;
      },
      req.requestId,
    );
  }
  @Put('lessons/:lesson/items/:id') create(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('lesson') lesson: string,
    @Param('id') id: string,
    @Body() body: Partial<LearningItem>,
  ) {
    return this.store.scope(
      req.authId,
      org,
      async (db) => {
        await requireLesson(db, lesson, true);
        if (!isCommandId(id)) throw new BadRequestException('평가·과제 번호를 확인하세요.');
        const input = itemInput(body);
        const inserted = await db.query(
          `INSERT INTO school.learning_items(id,lesson,kind,title,maximum) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT DO NOTHING RETURNING id,lesson,kind,title,maximum`,
          [id, lesson, input.kind, input.title, input.maximum],
        );
        if (inserted.rowCount) return inserted.rows[0];
        const prior = await itemById(db, id);
        if (
          prior.lesson !== lesson ||
          prior.kind !== input.kind ||
          prior.title !== input.title ||
          prior.maximum !== input.maximum
        )
          throw stale();
        return prior;
      },
      req.requestId,
    );
  }
  @Get('items/:id') detail(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('id') id: string,
  ) {
    return this.store.scope(
      req.authId,
      org,
      async (db) => {
        const item = await itemById(db, id);
        const { rows } = await db.query<LearningRow>(
          `SELECT s.id AS student,s.name,${markColumns},coalesce(v.attempt,1) AS attempt,v.evidence
        FROM school.learning_items i JOIN school.lessons l ON (l.org,l.id)=(i.org,i.lesson)
        JOIN school.students s ON s.org=l.org AND ${lessonEnrollment} ${latestMark}
        WHERE i.id=$1 ORDER BY s.name,s.id`,
          [id],
        );
        return { item, rows };
      },
      req.requestId,
    );
  }
  @Get('items/:id/comparison') compare(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('id') id: string,
    @Query('attempts') attempts: string,
  ) {
    return this.store.scope(
      req.authId,
      org,
      async (db) => {
        const item = await itemById(db, id);
        return markComparison(db, item, attempts);
      },
      req.requestId,
    );
  }
  @Put('items/:id/marks/:student') save(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('id') id: string,
    @Param('student') student: string,
    @Body() body: SaveMark,
  ) {
    return this.store.scope(
      req.authId,
      org,
      async (db, member) => {
        const item = await itemById(db, id);
        await requireRoster(db, item, student);
        markInput(body, item);
        const evidence =
          body.evidence === undefined ? undefined : validateEvidence(body.evidence, item.kind);
        if (
          body.attempt !== undefined &&
          (!Number.isSafeInteger(body.attempt) ||
            body.attempt < 1 ||
            body.attempt > 2147483647 ||
            (item.kind === 'assignment' && body.attempt !== 1))
        )
          throw new BadRequestException('응시 차수를 확인하세요.');
        await lockLearningKey(db, [org, 'mark-command', member.actor, body.commandId]);
        await lockLearningKey(db, [org, 'mark', id, student]);
        const prior = (
          await db.query('SELECT * FROM school.learning_marks WHERE actor=$1 AND command=$2', [
            member.actor,
            body.commandId,
          ])
        ).rows[0];
        if (prior) {
          if (
            prior.item !== item.id ||
            prior.student !== student ||
            prior.version !== body.expectedVersion + 1 ||
            prior.status !== body.status ||
            prior.score !== body.score ||
            prior.comment !== body.comment.trim() ||
            (body.attempt !== undefined && body.attempt !== prior.attempt) ||
            (evidence !== undefined && !sameEvidence(evidence, prior.evidence))
          )
            throw stale();
          return { version: prior.version as number };
        }
        const latest = (
          await db.query(
            'SELECT version,attempt,evidence,status FROM school.learning_marks WHERE item=$1 AND student=$2 ORDER BY version DESC LIMIT 1',
            [id, student],
          )
        ).rows[0];
        if ((latest?.version ?? 0) !== body.expectedVersion) throw stale();
        const nextAttempt = body.attempt ?? latest?.attempt ?? 1,
          priorAttempt = latest?.attempt ?? 1;
        if (
          nextAttempt !== priorAttempt &&
          (nextAttempt !== priorAttempt + 1 ||
            !latest ||
            latest.status === 'unrecorded' ||
            body.status === 'unrecorded')
        )
          throw new BadRequestException('기존 응시를 기록한 뒤 다음 차수를 선택하세요.');
        const nextEvidence =
          evidence === undefined
            ? nextAttempt === priorAttempt
              ? (latest?.evidence ?? null)
              : null
            : evidence;
        if (
          item.kind === 'assessment' &&
          nextEvidence?.questions.length &&
          body.status !== 'scored'
        )
          throw new BadRequestException('문항 결과를 기록하려면 응시 점수를 입력하세요.');
        const version = body.expectedVersion + 1;
        await db.query(
          'INSERT INTO school.learning_marks(item,student,version,status,score,comment,command,attempt,evidence) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [
            id,
            student,
            version,
            body.status,
            body.score,
            body.comment.trim(),
            body.commandId,
            nextAttempt,
            nextEvidence,
          ],
        );
        return { version };
      },
      req.requestId,
    );
  }
  @Get('items/:id/marks/:student/history') history(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('id') id: string,
    @Param('student') student: string,
  ) {
    return this.store.scope(
      req.authId,
      org,
      async (db) => {
        await requireRoster(db, await itemById(db, id), student);
        return (
          await db.query<MarkRevision>(
            `SELECT m.version,m.status,m.score,m.comment,m.at,m.attempt,m.evidence,p.name AS author
        FROM school.learning_marks m JOIN school.employees p ON p.actor=m.actor WHERE m.item=$1 AND m.student=$2 ORDER BY m.version DESC`,
            [id, student],
          )
        ).rows;
      },
      req.requestId,
    );
  }
  @Get('students/:student/report-access') reportAccess(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
  ) {
    return this.store.scope(
      req.authId,
      org,
      async (db, member) => {
        if (member.role === 'operator') return { readOnly: false };
        const { rows } = await db.query('SELECT school.learning_report_reader($1) AS "readOnly"', [
          student,
        ]);
        return rows[0];
      },
      req.requestId,
    );
  }
  @Get('students/:student/items') student(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('student') student: string,
  ) {
    return this.store.scope(
      req.authId,
      org,
      async (db) => {
        if (!(await this.store.students(db, '', student)).length) throw learningMissing();
        return (
          await db.query(
            `SELECT ${reportMarkColumns} ${reportMarkTables} WHERE s.id=$1 ORDER BY l.day DESC,l.starts_at DESC,i.title,i.id`,
            [student],
          )
        ).rows;
      },
      req.requestId,
    );
  }
}
