import { useEffect, useRef, useState, type FormEvent } from 'react';
import { seoulDay } from '../shared/school';
import {
  requestKinds,
  type AcademicRequest,
  type RequestChannel,
  type RequestInput,
  type RequestKind,
  type RequestLesson,
} from '../shared/academic-requests';
import { ApiError, isAccessDenied, send, useResource } from './api';
import { StaffSelect } from './StaffSelect';
import { ListLoadStatus } from './ListLoading';
import { useAdmissionsDraft } from './useAdmissionsDraft';

export function useRequestSave(saved: () => void, denied: () => void) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [uncertain, setUncertain] = useState(false);
  const mounted = useRef(false),
    pending = useRef(false),
    last = useRef<{ path: string; body: object; intent: string } | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function write(path: string, input: Omit<RequestInput, 'command'>) {
    if (pending.current) return;
    const intent = JSON.stringify([path, input]);
    if (!uncertain && last.current?.intent !== intent)
      last.current = { path, body: { ...input, command: crypto.randomUUID() }, intent };
    const operation = last.current;
    if (!operation) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await send(operation.path, operation.body, 'PUT');
      if (mounted.current) {
        setUncertain(false);
        saved();
      }
    } catch (e) {
      if (!mounted.current) return;
      if (isAccessDenied(e)) {
        denied();
        return;
      }
      const unknown = !(e instanceof ApiError) || e.status >= 500;
      setUncertain(unknown);
      setError(
        unknown ? '저장 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인하세요.' : e.message,
      );
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return { write, busy, error, uncertain };
}

export function AcademicRequestForm({
  base,
  version,
  record,
  staff,
  saved,
  denied,
  onCancel,
}: {
  base: string;
  version: string;
  record?: AcademicRequest;
  staff?: boolean;
  saved: () => void;
  denied: () => void;
  onCancel?: () => void;
}) {
  const [id] = useState(() => record?.id ?? crypto.randomUUID());
  const [expected] = useState(record?.version ?? 0);
  const command = useRequestSave(() => {
    leaving.current = true;
    saved();
  }, denied);
  const lastField = useRef<HTMLElement | null>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const { draft, set, leaving, confirmation, confirming, requestLeave } = useAdmissionsDraft(
    {
      kind: record?.kind ?? ('absence' as RequestKind),
      day: record?.day ?? seoulDay(),
      lesson: record?.lesson ?? '',
      reason: record?.reason ?? '',
      channel: 'phone' as Extract<RequestChannel, 'phone' | 'visit'>,
    },
    command.busy,
    onCancel ? {
      subject: record ? '신청 정정' : '신청',
      saveUnconfirmed: command.uncertain,
      returnFocus: () => command.uncertain ? submitButton.current : lastField.current,
    } : undefined,
  );
  const lessons = useResource<RequestLesson[]>(
    draft.kind === 'absence' && draft.day ? base + '/lessons?day=' + draft.day : null,
    version,
  );
  useEffect(() => {
    if (isAccessDenied(lessons.error)) denied();
  }, [lessons.error, denied]);
  const stale = !!record && (record.version !== expected || record.state !== 'submitted');
  function submit(e: FormEvent) {
    e.preventDefault();
    if (confirming) return;
    void command.write(base + '/requests/' + id, {
      expected,
      action: record ? 'amend' : 'submit',
      kind: draft.kind,
      day: draft.day,
      reason: draft.reason.trim(),
      lesson: draft.kind === 'absence' && draft.lesson ? draft.lesson : null,
      ...(staff ? { channel: draft.channel } : {}),
    });
  }
  const locked = command.busy || command.uncertain || stale;
  return (
    <form className="phase-form" onSubmit={submit}>
      <fieldset
        disabled={locked || confirming}
        onFocusCapture={({ target, currentTarget }) => {
          if (target instanceof HTMLElement && currentTarget.contains(target)) lastField.current = target;
        }}
      >
        {staff && !record && (
          <div className="staff-field">
            <span>접수 경로</span>
            <StaffSelect label="접수 경로" name="request-channel" disabled={locked} value={draft.channel}
              options={[{ value: 'phone', label: '전화' }, { value: 'visit', label: '방문' }]}
              onChange={(channel) => set({ ...draft, channel: channel as 'phone' | 'visit' })} />
          </div>
        )}
        <div className="staff-field">
          <span>신청 종류</span>
          <StaffSelect label="신청 종류" name="request-kind" disabled={locked} value={draft.kind}
            options={Object.entries(requestKinds).map(([value, label]) => ({ value, label }))}
            onChange={(kind) => set({ ...draft, kind: kind as RequestKind, lesson: '' })} />
        </div>
        <label>
          {draft.kind === 'absence' ? '결석일' : '상담 희망일'}
          <input
            type="date"
            required
            value={draft.day}
            onChange={(e) => set({ ...draft, day: e.target.value, lesson: '' })}
          />
        </label>
        {draft.kind === 'absence' && (
          <div className="staff-field">
            <span>대상 수업</span>
            <StaffSelect label="대상 수업" name="request-lesson" disabled={locked}
              value={draft.lesson || 'all-day'}
              options={[
                { value: 'all-day', label: '종일' },
                ...(lessons.data?.map((r) => ({ value: r.id, label: r.startsAt + ' · ' + r.name })) ?? []),
              ]}
              onChange={(value) => set({ ...draft, lesson: value === 'all-day' ? '' : value })} />
            <ListLoadStatus fetching={lessons.loading} ready={!!lessons.data} />
            {lessons.error && (
              <button type="button" className="button" onClick={() => void lessons.refetch()}>
                수업 다시 조회
              </button>
            )}
          </div>
        )}
        <label>
          신청 사유
          <textarea
            required
            maxLength={1000}
            value={draft.reason}
            onChange={(e) => set({ ...draft, reason: e.target.value })}
          />
        </label>
      </fieldset>
      {stale && <p role="alert">신청이 변경됐습니다. 최신 기록을 확인하세요.</p>}
      {command.error && <p role="alert">{command.error}</p>}
      {confirmation}
      <button
        ref={submitButton}
        className="primary"
        disabled={
          command.busy ||
          confirming ||
          (!command.uncertain && (stale || !draft.reason.trim() || !draft.day))
        }
      >
        {command.busy
          ? '저장 중'
          : command.uncertain
            ? '저장 결과 확인'
            : record
              ? '신청 정정'
              : '신청 접수'}
      </button>
      {onCancel && (
        <button
          type="button"
          className="button"
          disabled={command.busy || confirming}
          onClick={() => requestLeave(onCancel)}
        >
          {record ? '정정 닫기' : '작성 닫기'}
        </button>
      )}
    </form>
  );
}
