import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  levelTestStates,
  type LevelTestEntry,
  type LevelTestRevision,
  type LevelTestSession,
} from '../shared/level-tests';
import { seoulDay } from '../shared/school';
import { isAccessDenied, send, useResource } from './api';
import { ListLoadStatus, ListSkeleton } from './ListLoading';
import { StaffSelect } from './StaffSelect';
import { useAdmissionsDraft } from './useAdmissionsDraft';

export type ExamContext = { base: string; version: string };

export function useLevelTestCommand({ base, version }: ExamContext) {
  const cache = useQueryClient();
  const pending = useRef(false);
  const last = useRef({ intent: '', key: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  async function submit<T>(url: string, body: object, success: (result: T) => void) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const intent = JSON.stringify([url, body]);
    if (last.current.intent !== intent) last.current = { intent, key: crypto.randomUUID() };
    let permissionsChanged = false;
    try {
      const result = await send<T>(url + '/' + last.current.key, body, 'PUT');
      success(result);
      last.current.intent = '';
    } catch (e) {
      permissionsChanged = isAccessDenied(e);
      setError(e instanceof Error ? e.message : '저장하지 못했습니다. 다시 시도하세요.');
    } finally {
      const admissions = base.slice(0, base.lastIndexOf('/')) + '/admissions';
      const affected = {
        predicate: ({ queryKey: [, scope, path] }: { queryKey: readonly unknown[] }) =>
          scope === version &&
          typeof path === 'string' &&
          (path === base ||
            path.startsWith(base + '/') ||
            (permissionsChanged &&
              (path === admissions ||
                path.startsWith(admissions + '/') ||
                path.startsWith(admissions + '?')))),
      };
      if (permissionsChanged) await cache.resetQueries(affected);
      else await cache.invalidateQueries(affected);
      pending.current = false;
      setBusy(false);
    }
  }
  return { busy, error, notice, setNotice, submit };
}

type SectionDraft = { name: string; max: string };

export function NewLevelTest({
  base,
  version,
  saved,
}: ExamContext & { saved: (row: LevelTestSession) => void }) {
  const command = useLevelTestCommand({ base, version });
  const { draft, set, confirmation, leaving } = useAdmissionsDraft(
    {
      name: '',
      day: seoulDay(),
      time: '',
      capacity: '',
      sections: [{ name: '', max: '' }] as SectionDraft[],
    },
    command.busy,
  );
  function updateSection(index: number, value: Partial<SectionDraft>) {
    set({
      ...draft,
      sections: draft.sections.map((section, i) => (i === index ? { ...section, ...value } : section)),
    });
  }
  function create(event: FormEvent) {
    event.preventDefault();
    if (confirmation) return;
    void command.submit<LevelTestSession>(
      base + '/sessions',
      {
        name: draft.name,
        day: draft.day,
        time: draft.time,
        capacity: Number(draft.capacity),
        sections: draft.sections.map(({ name, max }) => ({ name, max: Number(max) })),
      },
      (session) => {
        leaving.current = true;
        saved(session);
      },
    );
  }
  return (
    <form className="phase-form" onSubmit={create}>
      <fieldset disabled={command.busy || !!confirmation}>
        <label>
          회차명
          <input
            required
            maxLength={120}
            value={draft.name}
            onChange={(e) => set({ ...draft, name: e.target.value })}
          />
        </label>
        <label>
          시험일
          <input
            required
            type="date"
            value={draft.day}
            onChange={(e) => set({ ...draft, day: e.target.value })}
          />
        </label>
        <label>
          시작 시각
          <input
            required
            type="time"
            value={draft.time}
            onChange={(e) => set({ ...draft, time: e.target.value })}
          />
        </label>
        <label>
          정원
          <input
            required
            type="number"
            min="1"
            max={2147483647}
            step="1"
            value={draft.capacity}
            onChange={(e) => set({ ...draft, capacity: e.target.value })}
          />
        </label>
        {draft.sections.map((section, index) => (
          <fieldset key={index} className="level-test-section">
            <legend>평가 영역 {index + 1}</legend>
            <label>
              영역명 {index + 1}
              <input
                required
                maxLength={80}
                value={section.name}
                onChange={(e) => updateSection(index, { name: e.target.value })}
              />
            </label>
            <label>
              만점 {index + 1}
              <input
                required
                type="number"
                min="0"
                step="any"
                value={section.max}
                onChange={(e) => updateSection(index, { max: e.target.value })}
              />
            </label>
            {draft.sections.length > 1 && (
              <button
                type="button"
                className="text-button"
                onClick={() =>
                  set({ ...draft, sections: draft.sections.filter((_, i) => i !== index) })
                }
              >
                영역 {index + 1} 삭제
              </button>
            )}
          </fieldset>
        ))}
        <div className="consult-actions">
          <button
            type="button"
            className="button"
            disabled={draft.sections.length >= 100}
            onClick={() => set({ ...draft, sections: [...draft.sections, { name: '', max: '' }] })}
          >
            영역 추가
          </button>
          <button className="primary">회차 저장</button>
        </div>
      </fieldset>
      {command.error && <p role="alert">{command.error}</p>}
      {confirmation}
    </form>
  );
}

export function scoreText(scores: Record<string, number>) {
  return Object.entries(scores)
    .map(([name, value]) => name + ' ' + value + '점')
    .join(' · ');
}

function History({ base, version, row }: ExamContext & { row: LevelTestEntry }) {
  const history = useResource<LevelTestRevision[]>(
    base + '/sessions/' + row.sessionId + '/inquiries/' + row.inquiryId + '/history',
    version,
  );
  if (history.error)
    return (
      <button className="button" onClick={() => void history.refetch()}>
        기록 이력 다시 조회
      </button>
    );
  return (
    <>
      <ListLoadStatus fetching={history.loading} ready={!!history.data} />
      {history.data ? (
        <ol>
          {history.data.map((rev) => (
            <li key={rev.version}>
              <strong>{levelTestStates[rev.status]}</strong> · {rev.author} ·{' '}
              {new Date(rev.at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}
              {rev.status === 'graded' && <p>{scoreText(rev.scores)}</p>}
              {rev.note && <p>{rev.note}</p>}
            </li>
          ))}
        </ol>
      ) : (
        <ListSkeleton />
      )}
    </>
  );
}

export function GradeForm({
  base,
  version,
  session,
  row,
  outdated,
  done,
}: ExamContext & {
  session: LevelTestSession;
  row: LevelTestEntry;
  outdated: boolean;
  done: () => void;
}) {
  const command = useLevelTestCommand({ base, version });
  const [showHistory, toggleHistory] = useState(false);
  const { draft, set, confirmation, leaving } = useAdmissionsDraft(
    {
      status: row.status === 'reserved' ? 'attended' : row.status,
      scores: Object.fromEntries(Object.entries(row.scores).map(([k, v]) => [k, String(v)])),
      note: '',
    },
    command.busy,
  );
  function save(event: FormEvent) {
    event.preventDefault();
    if (confirmation || outdated) return;
    const scores =
      draft.status === 'graded'
        ? Object.fromEntries(session.sections.map(({ name }) => [name, Number(draft.scores[name])]))
        : {};
    void command.submit<LevelTestEntry>(
      base + '/sessions/' + session.id + '/inquiries/' + row.inquiryId,
      {
        action: 'record',
        expected: row.version,
        status: draft.status,
        scores,
        note: draft.note,
      },
      () => {
        leaving.current = true;
        done();
      },
    );
  }
  return (
    <section>
      <h3>{row.inquiryName} 응시 기록</h3>
      <form className="phase-form" onSubmit={save}>
        <fieldset disabled={command.busy || !!confirmation}>
          <label>
            응시 상태
            <StaffSelect
              name="testStatus"
              label="응시 상태"
              value={draft.status}
              options={(['attended', 'graded', 'absent'] as const).map((value) => ({
                value,
                label: levelTestStates[value],
              }))}
              onChange={(status) => set({ ...draft, status: status as typeof draft.status })}
            />
          </label>
          {draft.status === 'graded' &&
            session.sections.map(({ name, max }) => (
              <label key={name}>
                {name} 점수 ({max}점 만점)
                <input
                  aria-label={name + ' 점수'}
                  required
                  type="number"
                  min="0"
                  max={max}
                  step="any"
                  value={draft.scores[name] ?? ''}
                  onChange={(e) =>
                    set({ ...draft, scores: { ...draft.scores, [name]: e.target.value } })
                  }
                />
              </label>
            ))}
          <label>
            기록 메모
            <input
              maxLength={2000}
              value={draft.note}
              onChange={(e) => set({ ...draft, note: e.target.value })}
            />
          </label>
          <button className="primary" disabled={outdated}>
            결과 저장
          </button>
        </fieldset>
        {confirmation}
        {command.error && <p role="alert">{command.error}</p>}
      </form>
      <button
        type="button"
        className="text-button"
        aria-expanded={showHistory}
        onClick={() => toggleHistory(!showHistory)}
      >
        기록 이력
      </button>
      {showHistory && <History base={base} version={version} row={row} />}
    </section>
  );
}
