import { BadRequestException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import type { LearningItem } from '../shared/learning.ts';
import {
  answerLabels,
  checkLabels,
  submissionLabels,
  type LearningEvidence,
  type MarkComparison,
  type QuestionResult,
} from '../shared/learning-evidence.ts';

function invalid() {
  return new BadRequestException('응시 차수와 문항·과제 상세를 확인하세요.');
}
function stringField(value: unknown, max: number, required = false) {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value) ||
    (required && !value.trim())
  )
    throw invalid();
  return value.trim().normalize('NFC');
}
export function validateEvidence(
  raw: unknown,
  kind: LearningItem['kind'],
): LearningEvidence | null {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid();
  const e = raw as Partial<LearningEvidence>;
  if (
    !Array.isArray(e.questions) ||
    e.questions.length > 120 ||
    typeof e.share !== 'boolean' ||
    !Object.hasOwn(submissionLabels, e.submission ?? '') ||
    !Object.hasOwn(checkLabels, e.check ?? '')
  )
    throw invalid();
  if (
    (kind === 'assignment' && e.questions.length) ||
    (kind === 'assessment' && (e.submission !== 'unknown' || e.check !== 'pending'))
  )
    throw invalid();
  const seen = new Set<string>();
  const questions = e.questions.map((r: QuestionResult) => {
    if (!r || !Object.hasOwn(answerLabels, r.answer) || typeof r.revisit !== 'boolean')
      throw invalid();
    const question = stringField(r.question, 60, true),
      unit = stringField(r.unit, 120);
    if (seen.has(question)) throw new BadRequestException('겹치는 문항 번호나 이름을 확인하세요.');
    seen.add(question);
    return { question, unit, answer: r.answer, revisit: r.revisit };
  });
  return {
    questions,
    submission: e.submission!,
    check: e.check!,
    privateNote: stringField(e.privateNote, 2000),
    share: e.share,
  };
}
export const sameEvidence = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);
export async function markComparison(
  db: PoolClient,
  item: LearningItem,
  which: string,
): Promise<MarkComparison> {
  if (item.kind !== 'assessment' || !['first', 'latest'].includes(which))
    throw new BadRequestException('평가와 집계할 응시를 확인하세요.');
  const { rows } = await db.query(
    `WITH roster AS (
    SELECT r.student FROM school.lesson_students($2) r), selected AS (
    SELECT r.student,coalesce(m.attempt,1) AS attempt,coalesce(m.status,'unrecorded') AS status,m.score,m.evidence
    FROM roster r LEFT JOIN LATERAL (SELECT * FROM school.learning_marks m WHERE m.item=$1 AND m.student=r.student
      AND ($3='latest' OR m.attempt=1) ORDER BY m.version DESC LIMIT 1) m ON true),
    scored AS (SELECT student,100*cume_dist() OVER (ORDER BY score) AS percentile FROM selected WHERE status='scored'),
    questions AS (SELECT q.question,q.unit,count(*) FILTER (WHERE q.answer<>'blank')::int AS answered,
      count(*) FILTER (WHERE q.answer='incorrect')::int AS incorrect,count(*) FILTER (WHERE q.answer='blank')::int AS blank
      FROM selected s CROSS JOIN LATERAL jsonb_to_recordset(s.evidence->'questions') AS q(question text,unit text,answer text)
      WHERE s.status='scored' GROUP BY q.question,q.unit)
    SELECT count(*)::int AS roster,count(*) FILTER(WHERE status='scored')::int AS scored,
      count(*) FILTER(WHERE status='absent')::int AS absent,count(*) FILTER(WHERE status='unrecorded')::int AS unrecorded,
      avg(score) AS mean,coalesce(jsonb_agg(jsonb_build_object('student',s.student,'attempt',s.attempt,'score',s.score,
      'percentile',c.percentile) ORDER BY s.student),'[]') AS rows,
      coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.question,q.unit) FROM questions q),'[]') AS questions
    FROM selected s LEFT JOIN scored c USING(student)`,
    [item.id, item.lesson, which],
  );
  return rows[0];
}
