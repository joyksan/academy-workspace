import { useId, useRef, useState } from 'react';
import type { LearningItem, LearningRow } from '../shared/learning';
import {
  answerLabels,
  submissionLabels,
  checkLabels,
  type LearningEvidence,
  type QuestionResult,
  type MarkComparison,
} from '../shared/learning-evidence';
import { useResource } from './api';
import { StaffPopover } from './StaffPopover';
import { StaffSelect } from './StaffSelect';
import { ListLoadStatus } from './ListLoading';

const starting: LearningEvidence = {
  questions: [],
  submission: 'unknown',
  check: 'pending',
  privateNote: '',
  share: false,
};
const choices = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));
interface Props {
  item: LearningItem;
  row: LearningRow;
  evidence: LearningEvidence | null;
  attempt: number;
  change: (value: LearningEvidence) => void;
  setAttempt: (attempt: number) => void;
}
export function LearningEvidenceFields({
  item,
  row,
  evidence,
  attempt,
  change,
  setAttempt,
}: Props) {
  const details = evidence ?? starting;
  function patch(fields: Partial<LearningEvidence>) {
    change({ ...details, ...fields });
  }
  function question(index: number, fields: Partial<QuestionResult>) {
    patch({ questions: details.questions.map((q, i) => (i === index ? { ...q, ...fields } : q)) });
  }
  return (
    <details className="learning-evidence">
      <summary>{item.kind === 'assessment' ? '응시·문항별 결과' : '제출·재확인'}</summary>
      {item.kind === 'assessment' ? (
        <>
          <label className="staff-field">
            응시 차수
            <StaffSelect
              label="응시 차수"
              name="analysis-attempt"
              value={String(attempt)}
              options={[
                { value: String(row.attempt ?? 1), label: (row.attempt ?? 1) + '차 응시' },
                ...(row.version > 0 && row.status !== 'unrecorded'
                  ? [
                      {
                        value: String((row.attempt ?? 1) + 1),
                        label: (row.attempt ?? 1) + 1 + '차 재응시',
                      },
                    ]
                  : []),
              ]}
              onChange={(s) => setAttempt(Number(s))}
            />
          </label>
          {details.questions.map((q, i) => (
            <fieldset key={i}>
              <legend>문항 기록 {i + 1}</legend>
              <label className="staff-field">
                문항 번호 또는 이름
                <input
                  required
                  maxLength={60}
                  value={q.question}
                  onChange={(e) => question(i, { question: e.target.value })}
                />
              </label>
              <label className="staff-field">
                단원
                <input
                  maxLength={120}
                  value={q.unit}
                  onChange={(e) => question(i, { unit: e.target.value })}
                />
              </label>
              <label className="staff-field">
                문항 결과
                <StaffSelect
                  label="문항 결과"
                  name={'answer-' + i}
                  value={q.answer}
                  options={choices(answerLabels)}
                  onChange={(s) => question(i, { answer: s as QuestionResult['answer'] })}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={q.revisit}
                  onChange={(e) => question(i, { revisit: e.target.checked })}
                />
                다시 학습할 단원
              </label>
              <button
                className="text-button"
                type="button"
                onClick={() => patch({ questions: details.questions.filter((_, j) => j !== i) })}
              >
                문항 삭제
              </button>
            </fieldset>
          ))}
          <button
            className="button"
            type="button"
            disabled={details.questions.length >= 120}
            onClick={() =>
              patch({
                questions: [
                  ...details.questions,
                  { question: '', unit: '', answer: 'incorrect', revisit: false },
                ],
              })
            }
          >
            문항 추가
          </button>
        </>
      ) : (
        <>
          <label className="staff-field">
            제출 확인
            <StaffSelect
              label="제출 확인"
              name="analysis-submission"
              value={details.submission}
              options={choices(submissionLabels)}
              onChange={(s) => patch({ submission: s as LearningEvidence['submission'] })}
            />
          </label>
          <label className="staff-field">
            검사 상태
            <StaffSelect
              label="검사 상태"
              name="analysis-check"
              value={details.check}
              options={choices(checkLabels)}
              onChange={(s) => patch({ check: s as LearningEvidence['check'] })}
            />
          </label>
        </>
      )}
      <label className="staff-field">
        직원 전용 메모
        <textarea
          maxLength={2000}
          rows={2}
          value={details.privateNote}
          onChange={(e) => patch({ privateNote: e.target.value })}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={details.share}
          onChange={(e) => patch({ share: e.target.checked })}
        />
        {item.kind === 'assessment'
          ? '문항·단원 결과를 발행본에 포함'
          : '제출·검사 상태를 발행본에 포함'}
      </label>
    </details>
  );
}
const percentage = (n: number) => n.toLocaleString('ko-KR', { maximumFractionDigits: 1 });
export function LearningComparison({
  base,
  scope,
  rows,
}: {
  base: string;
  scope: string | number;
  rows: LearningRow[];
}) {
  const [open, setOpen] = useState(false),
    [attempt, setAttempt] = useState('first'),
    ref = useRef<HTMLButtonElement>(null),
    id = useId();
  const result = useResource<MarkComparison>(
    open ? base + '/comparison?attempts=' + attempt : null,
    scope,
  );
  const data = result.data;
  return (
    <>
      <button
        type="button"
        className="button"
        ref={ref}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
      >
        평가 통계
      </button>
      {open && (
        <StaffPopover
          id={id}
          label="평가 통계"
          anchor={ref}
          className="learning-editor"
          dismiss={(restore) => {
            setOpen(false);
            if (restore) ref.current?.focus();
          }}
        >
          <h3>평가 통계</h3>
          <StaffSelect
            label="집계할 응시"
            name="which-attempt"
            value={attempt}
            options={[
              { value: 'first', label: '첫 응시' },
              { value: 'latest', label: '최근 응시' },
            ]}
            onChange={setAttempt}
          />
          <ListLoadStatus fetching={result.loading} ready={!!data} />
          {result.error ? (
            <p role="alert">
              {result.error.message}{' '}
              <button type="button" className="text-button" onClick={() => void result.refetch()}>
                다시 조회
              </button>
            </p>
          ) : (
            data && (
              <>
                <p>
                  명부 {data.roster}명 · 채점 {data.scored}명 · 결시 {data.absent}명 · 미기록{' '}
                  {data.unrecorded}명
                </p>
                <p>
                  반 평균 {data.mean === null ? '—' : percentage(data.mean) + '점'} · 채점{' '}
                  {data.scored}명 기준
                </p>
                <p>누적백분위는 같은 점수 이하 인원을 채점 인원으로 나눈 값입니다.</p>
                <ul>
                  {data.rows
                    .filter((r) => r.score !== null)
                    .map((r) => (
                      <li key={r.student}>
                        {rows.find((s) => s.student === r.student)?.name} · {r.attempt}차 {r.score}
                        점 · {percentage(r.percentile!)}%
                      </li>
                    ))}
                </ul>
                {data.questions.length > 0 && (
                  <>
                    <h4>문항별 결과</h4>
                    <ul>
                      {data.questions.map((q) => (
                        <li key={JSON.stringify([q.question, q.unit])}>
                          {q.question} · {q.unit || '단원 미지정'} · 응답 {q.answered}명 · 오답{' '}
                          {q.incorrect}명 · 무응답 {q.blank}명
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )
          )}
        </StaffPopover>
      )}
    </>
  );
}
