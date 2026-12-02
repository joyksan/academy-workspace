import { useQueryClient } from '@tanstack/react-query';
import { useContext, useState } from 'react';
import { Check, Circle } from 'lucide-react';
import {
  followupKinds,
  type Consultation,
  type ConsultationCommand,
  type ConsultationList,
  type Followup,
} from '../shared/consultations';
import { ApiError, send } from './api';
import { ToastContext } from './Toast';
import { schoolDayLabel } from './ui';

/**
 * Optimistically toggles non-monetary consultation follow-up completion in TanStack Query cache
 * and rolls back on server conflict or failure.
 */
export function ConsultationFollowups({
  path,
  scope,
  record,
  counselors,
  subject,
}: {
  path: string;
  scope: string;
  record: Consultation;
  counselors: { value: string; label: string }[];
  subject: string;
}) {
  const cache = useQueryClient();
  const toast = useContext(ToastContext);
  const [pendingKind, setPendingKind] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{ key: string; message: string } | null>(null);

  const stateKey = record.id;
  const errorMessage = errorState?.key === stateKey ? errorState.message : '';

  async function toggleFollowup(target: Followup) {
    if (pendingKind) return;
    const queryKey = ['staff', scope, path];
    const nextDone = !target.done;
    const nextFollowups = record.followups.map((item) =>
      item.kind === target.kind ? { ...item, done: nextDone } : item,
    );
    const command: ConsultationCommand = {
      day: record.day,
      counselor: record.counselor,
      body: record.body,
      title: record.title,
      category: record.category,
      followups: nextFollowups,
      expectedVersion: record.version,
      commandId: crypto.randomUUID(),
    };

    setErrorState(null);
    setPendingKind(target.kind);
    await cache.cancelQueries({ queryKey });
    const snapshot = cache.getQueryData<ConsultationList>(queryKey);
    cache.setQueryData<ConsultationList>(queryKey, (prev) =>
      prev
        ? {
            ...prev,
            records: prev.records.map((r) =>
              r.id === record.id ? { ...r, followups: nextFollowups } : r,
            ),
          }
        : prev,
    );

    try {
      const saved = await send<{ version: number }>(`${path}/${record.id}`, command, 'PUT');
      cache.setQueryData<ConsultationList>(queryKey, (prev) =>
        prev
          ? {
              ...prev,
              records: prev.records.map((r) =>
                r.id === record.id ? { ...r, version: saved.version, followups: nextFollowups } : r,
              ),
            }
          : prev,
      );
      void cache.invalidateQueries({ queryKey: ['staff'] });
      toast({
        message: `${subject} · ${followupKinds[target.kind]} 후속 조치를 ${nextDone ? '완료' : '대기'}로 변경했습니다.`,
      });
    } catch (err) {
      if (snapshot !== undefined) cache.setQueryData(queryKey, snapshot);
      setErrorState({
        key: stateKey,
        message:
          err instanceof ApiError ? err.message : '후속 조치 상태를 변경하지 못했습니다. 다시 시도해 주세요.',
      });
      if (err instanceof ApiError && err.status === 409) {
        void cache.invalidateQueries({ queryKey });
      }
    } finally {
      setPendingKind(null);
    }
  }

  if (!record.followups.length) {
    return <p className="consult-meta">후속 기록 없음</p>;
  }

  return (
    <>
      {errorMessage && (
        <p className="desk-task-error" role="alert">
          {errorMessage}
        </p>
      )}
      <ul className="desk-tasks">
        {record.followups.map((f) => {
          const ownerLabel = counselors.find((o) => o.value === f.owner)?.label ?? f.owner;
          return (
            <li key={f.kind}>
              <button
                type="button"
                className="desk-task-toggle"
                aria-pressed={f.done}
                aria-label={`${followupKinds[f.kind]} 후속 조치 ${f.done ? '완료됨 · 대기로 변경' : '대기 중 · 완료로 변경'}`}
                disabled={Boolean(pendingKind)}
                onClick={() => void toggleFollowup(f)}
              >
                {f.done ? <Check size={16} aria-hidden /> : <Circle size={14} aria-hidden />}
                <div>
                  <strong>{followupKinds[f.kind]}</strong>
                  <small>
                    {ownerLabel}
                    {f.due ? ' · ' + schoolDayLabel(f.due) : ''}
                  </small>
                </div>
                <span className="desk-state" data-tone={f.done ? 'done' : 'pending'}>
                  {f.done ? '완료' : '대기'}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
