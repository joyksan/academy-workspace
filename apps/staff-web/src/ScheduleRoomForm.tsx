import type { FormEvent } from 'react';
import type { LessonScheduleBoard } from '../shared/lesson-schedule';
import { StaffSelect } from './StaffSelect';
import { useStaffCommand } from './useStaffCommand';
import { useProtectedDraft } from './useProtectedDraft';

export const roomKind = { classroom: '수업실', study: '자습실', shared: '공용 공간' } as const;

export function ScheduleRoomForm({ base, board, campus, refresh, saved }: {
  base: string; board: LessonScheduleBoard; campus: string; refresh: () => void; saved: () => void;
}) {
  const campuses = [...new Set(board.classes.map((c) => c.campus).filter(Boolean))].sort((a,b) => a.localeCompare(b,'ko'));
  const command = useStaffCommand(refresh);
  const locked = command.busy || command.uncertain;
  const { draft, set, leaving, confirmation, confirming, captureField, retry } = useProtectedDraft(
    { campus: campuses.includes(campus) ? campus : campuses[0] || '', name: '', kind: 'classroom', capacity: '' },
    command.busy, command.uncertain, '공간 정보',
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    if (command.busy || confirming || !draft.campus || !draft.name.trim() || !draft.capacity) return;
    void command.run(base + '/rooms/commands/', { ...draft, capacity: Number(draft.capacity) }, true, () => {
      leaving.current = true;
      refresh();
      saved();
    });
  }
  return <form className="phase-form" onSubmit={submit}>
    <p>등록한 공간은 사용하지 않는 날에도 호실별 시간표에 표시됩니다. 정원은 이 단계에서 안내용입니다.</p>
    <fieldset disabled={locked || confirming} onFocusCapture={captureField}>
      <label>지점<StaffSelect value={draft.campus} name="registry-campus" label="공간 지점" required disabled={locked}
        options={campuses.map((name) => ({ value:name, label:name }))} onChange={(value) => set({ ...draft, campus:value })} /></label>
      <label>공간 이름<input value={draft.name} onChange={(e) => set({ ...draft, name:e.target.value })} maxLength={80} required /></label>
      <label>공간 용도<StaffSelect value={draft.kind} name="registry-kind" label="공간 용도" required disabled={locked}
        options={Object.entries(roomKind).map(([value,label]) => ({ value,label }))} onChange={(value) => set({ ...draft, kind:value })} /></label>
      <label>정원<input type="number" min={1} max={999} value={draft.capacity} required
        onChange={(e) => set({ ...draft, capacity:e.target.value })} /></label>
    </fieldset>
    {!campuses.length && <p>먼저 시간표에서 사용할 지점을 확인하세요.</p>}
    {confirmation}
    {command.error && <p role="alert">{command.error}</p>}
    <button ref={retry} type="submit" className="button primary" disabled={confirming || command.busy || !campuses.length}>
      {command.uncertain ? '같은 요청 확인' : '공간 등록'}
    </button>
  </form>;
}
