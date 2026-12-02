import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type {
  LessonScheduleBoard,
  LessonScheduleChange,
  LessonScheduleInput,
  LessonScheduleResult,
  LessonScheduleSlot,
  ScheduledLesson,
} from '../shared/lesson-schedule';
import { ApiError, isAccessDenied, send, useResource } from './api';
import { ListLoadStatus, ListSkeleton } from './ListLoading';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';
import { useProtectedDraft } from './useProtectedDraft';

interface FormProps {
  base: string;
  version: string;
  day: string;
  selected?: ScheduledLesson;
  board: LessonScheduleBoard;
  saved: (id: string, day: string) => void;
  refresh: () => void;
  reopen: () => void;
}

function describe(slot: LessonScheduleSlot) {
  return [
    slot.day,
    slot.startsAt + ' – ' + (slot.endsAt ?? '미정'),
    slot.teacherName ?? '강사 미배정',
    slot.room ?? '강의실 미배정',
  ].join(' · ');
}

export function ScheduleHistory({
  base,
  version,
  lesson,
}: {
  base: string;
  version: string;
  lesson: string;
}) {
  const [open, setOpen] = useState(false);
  const history = useResource<LessonScheduleChange[]>(
    open ? base + '/' + encodeURIComponent(lesson) + '/history' : null,
    version,
  );
  return (
    <section>
      <button className="button" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        편성 이력
      </button>
      {open && (
        <>
          <ListLoadStatus fetching={history.loading} ready={!!history.data} />
          {history.error ? (
            <p role="alert">
              편성 이력을 열 수 없습니다.{' '}
              <button className="text-button" onClick={() => void history.refetch()}>
                다시 조회
              </button>
            </p>
          ) : !history.data ? (
            <ListSkeleton />
          ) : !history.data.length ? (
            <p>기록된 편성 이력이 없습니다.</p>
          ) : (
            <ol className="exam-entries">
              {history.data.map((entry) => (
                <li key={entry.version}>
                  <strong>
                    {entry.version}차 편성 · {entry.actorName}
                  </strong>
                  <time dateTime={entry.at}>
                    {new Date(entry.at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}
                  </time>
                  {entry.before && <span>변경 전 · {describe(entry.before)}</span>}
                  <span>
                    {entry.before ? '변경 후' : '신규'} · {describe(entry.after)}
                  </span>
                  <span>{entry.reason}</span>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </section>
  );
}

export function ScheduleForm({
  base,
  version,
  day,
  selected,
  board,
  saved,
  refresh,
  reopen,
}: FormProps) {
  const cache = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const mounted = useRef(false);
  const command = useRef({ intent: '', key: '' });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { draft, set, confirmation, confirming, leaving, captureField, retry } = useProtectedDraft<LessonScheduleInput>(
    {
      lessonId: selected?.id ?? null,
      classId: selected?.classId ?? '',
      day: selected?.day ?? day,
      startsAt: selected?.startsAt ?? '',
      endsAt: selected?.endsAt ?? '',
      teacherId: selected?.teacherId ?? '',
      room: selected?.room ?? '',
      reason: '',
      expected: selected?.version ?? 0,
    },
    busy, uncertain, selected ? '수업 변경' : '수업 추가',
  );
  const target = useResource<LessonScheduleBoard>(
    draft.day !== day ? base + '?day=' + draft.day : null,
    version,
  );
  const selectedClass = board.classes.find((c) => c.id === draft.classId);
  const teachers = selectedClass?.teachers ?? [];
  const declaredTeacher = teachers.some((t) => t.id === draft.teacherId);
  const stale = selected && selected.version !== draft.expected;
  const denied = isAccessDenied(target.error);
  const validTime = !!draft.startsAt && draft.endsAt > draft.startsAt;
  const incomplete =
    !selectedClass || !declaredTeacher || !validTime || !draft.room.trim() || !draft.reason.trim() ||
    (draft.makeupCapacity !== undefined && (!Number.isInteger(draft.makeupCapacity) || draft.makeupCapacity < 1));
  const nearby = (draft.day === day ? board : target.data)?.lessons.filter(
    (row) =>
      row.day === draft.day && !row.cancelledAt && row.id !== draft.lessonId &&
      row.startsAt < draft.endsAt &&
      (row.endsAt ? row.endsAt > draft.startsAt : row.startsAt >= draft.startsAt),
  );
  function update<K extends keyof LessonScheduleInput>(key: K, value: LessonScheduleInput[K]) {
    setError('');
    set({ ...draft, [key]: value });
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending.current || denied || confirming || (!uncertain && (incomplete || stale))) return;
    const body = { ...draft, room: draft.room.trim(), reason: draft.reason.trim() };
    const intent = JSON.stringify(body);
    if (command.current.intent !== intent) command.current = { intent, key: crypto.randomUUID() };
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await send<LessonScheduleResult>(
        base + '/commands/' + command.current.key,
        body,
        'PUT',
      );
      if (mounted.current) {
        leaving.current = true;
        saved(result.id, body.day);
      }
    } catch (e) {
      if (!mounted.current) return;
      if (isAccessDenied(e)) {
        await cache.resetQueries({
          predicate: ({ queryKey: [, scope, path] }) =>
            scope === version && typeof path === 'string' && path.startsWith(base),
        });
      } else if (!(e instanceof ApiError) || e.status >= 500) {
        setUncertain(true);
        setError('저장 결과를 확인할 수 없습니다. 같은 편성 내용으로 결과를 다시 확인하세요.');
      } else {
        setUncertain(false);
        setError(e.message);
        if (e.status === 409) {
          refresh();
          if (draft.day !== day) void target.refetch();
        }
      }
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  if (denied) return <p role="alert">선택한 날짜의 시간표를 열 수 없습니다.</p>;
  if (!board.classes.length) return <p>편성할 수 있는 반이 없습니다.</p>;
  return (
    <form className="phase-form schedule-edit-form" onSubmit={submit}>
      {stale && !uncertain && (
        <p role="alert">
          다른 직원이 이 수업을 변경했습니다.{' '}
          <button type="button" className="text-button" onClick={reopen}>
            최신 시간표 열기
          </button>
        </p>
      )}
      <fieldset disabled={busy || uncertain || confirming} onFocusCapture={captureField}>
        {!selected && <label>수업 구분
          <StaffSelect name="scheduleKind" label="수업 구분" value={draft.makeupCapacity === undefined ? 'regular' : 'makeup'}
            options={[{ value: 'regular', label: '정규 수업' }, { value: 'makeup', label: '개별 보강' }]}
            onChange={(kind) => update('makeupCapacity', kind === 'makeup' ? 0 : undefined)} />
        </label>}
        {draft.makeupCapacity !== undefined && <label>보강 정원
          <input type="number" min="1" step="1" required value={draft.makeupCapacity || ''}
            onChange={(e) => update('makeupCapacity', Number(e.target.value))} />
        </label>}
        {selected?.makeupCapacity != null && <p>개별 보강 · 정원 {selected.makeupCapacity}명</p>}
        <label>
          수업 반
          <StaffSelect
            name="scheduleClass"
            label="수업 반"
            value={draft.classId || 'unselected'}
            disabled={!!selected}
            options={[
              { value: 'unselected', label: '반 선택' },
              ...board.classes.map((c) => ({ value: c.id, label: c.name + ' · ' + c.campus })),
            ]}
            onChange={(id) => {
              setError('');
              set({ ...draft, classId: id === 'unselected' ? '' : id, teacherId: '' });
            }}
          />
        </label>
        <div>
          <span>편성일</span>
          <div>
            <StaffCalendar
              label="편성일"
              value={draft.day}
              onChange={(date) => update('day', date)}
            />
          </div>
        </div>
        <label>
          시작 시각
          <input
            type="time"
            required
            value={draft.startsAt}
            onChange={(e) => update('startsAt', e.target.value)}
          />
        </label>
        <label>
          종료 시각
          <input
            type="time"
            required
            value={draft.endsAt}
            onChange={(e) => update('endsAt', e.target.value)}
          />
        </label>
        {draft.endsAt && draft.startsAt && !validTime && (
          <p role="alert">종료 시각은 같은 날의 시작 시각보다 늦게 입력하세요.</p>
        )}
        <label>
          담당 강사
          <StaffSelect
            name="scheduleTeacher"
            label="담당 강사"
            value={declaredTeacher ? draft.teacherId : 'unselected'}
            disabled={!teachers.length}
            options={[
              { value: 'unselected', label: '강사 선택' },
              ...teachers.map((t) => ({ value: t.id, label: t.name })),
            ]}
            onChange={(id) => update('teacherId', id === 'unselected' ? '' : id)}
          />
        </label>
        {selectedClass && !teachers.length && <p>이 반에 배정된 강사가 없습니다.</p>}
        <label>
          강의실
          <input
            required
            maxLength={80}
            value={draft.room}
            onChange={(e) => update('room', e.target.value)}
          />
        </label>
        <label>
          {selected ? '변경 사유' : '편성 사유'}
          <input
            required
            maxLength={500}
            value={draft.reason}
            onChange={(e) => update('reason', e.target.value)}
          />
        </label>
      </fieldset>
      {draft.day !== day && <ListLoadStatus fetching={target.loading} ready={!!target.data} />}
      {target.error && (
        <p role="alert">
          같은 날의 수업을 불러오지 못했습니다.{' '}
          <button type="button" className="text-button" onClick={() => void target.refetch()}>
            다시 조회
          </button>
        </p>
      )}
      {validTime && !!nearby?.length && (
        <section className="schedule-nearby" aria-label="같은 시간대 수업">
          <h3>같은 시간대 수업 <span>{nearby.length}건</span></h3>
          <ul>
            {nearby.map((row) => (
              <li key={row.id}>
                <time>{row.startsAt}{row.endsAt ? '–' + row.endsAt : ''}</time>
                <div><strong>{row.className}</strong>
                  <small>{row.teacherName || '강사 미배정'} · {row.room || '강의실 미배정'}{!row.endsAt && ' · 종료 미정'}</small>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      {confirmation}
      <div className="schedule-save-row"><button ref={retry}
        className="primary"
        type="submit"
        disabled={busy || confirming || (!uncertain && (!!stale || incomplete))}
      >
        {busy ? '저장 중' : uncertain ? '저장 결과 확인' : '시간표 저장'}
      </button></div>
    </form>
  );
}
