import { useState, type FormEvent } from 'react';
import type { ScheduleRoom, ScheduleRoomBlock } from '../shared/lesson-schedule';
import { useResource } from './api';
import { RecordSkeleton } from './ListLoading';
import { State } from './ui';
import { useProtectedDraft } from './useProtectedDraft';
import { useStaffCommand } from './useStaffCommand';

const empty = { startsAt:'', endsAt:'', note:'', block:'' };
export function ScheduleRoomBlocks({ base, room, day, version, refresh }: {
  base:string; room:string; day:string; version:string; refresh:() => void;
}) {
  const path = base + '/rooms/' + room + '/blocks';
  const board = useResource<{ room:ScheduleRoom; rows:ScheduleRoomBlock[]; more:boolean }>(
    path + '?' + new URLSearchParams({day}), version,
  );
  const command = useStaffCommand(() => void board.refetch());
  const locked = command.busy || command.uncertain;
  const { draft, set, confirmation, confirming, captureField, retry, requestLeave } = useProtectedDraft(empty, command.busy, command.uncertain, '휴실 정보');
  function submit(e:FormEvent) {
    e.preventDefault();
    if (command.busy || confirming || !draft.note.trim() || (!draft.block && (!draft.startsAt || !draft.endsAt))) return;
    const url = draft.block ? path + '/' + draft.block + '/release/' : path + '/';
    void command.run(url,draft.block ? { note:draft.note } : {
      day, startsAt:draft.startsAt, endsAt:draft.endsAt, note:draft.note,
    },true,() => { command.resetIntent(); set(empty); void board.refetch(); refresh(); });
  }
  if (board.error) return <State kind="error" title="휴실 기록을 열 수 없습니다" action="다시 조회" onAction={() => void board.refetch()} />;
  if (!board.data) return <RecordSkeleton />;
  return <section className="phase-form" aria-label="휴실 관리">
    <h3>{board.data.room.displayName??board.data.room.name} · {board.data.room.campus}</h3>
    <p>{day} · 수업이나 좌석이 이미 배정돼 있으면 먼저 해당 배정을 정리하세요.</p>
    {board.data.rows.length ? <ul aria-label="휴실 기록">{board.data.rows.map((v) => <li key={v.id}>
      <strong>{v.startsAt}–{v.endsAt} · {v.released ? '해제됨' : '휴실'}</strong><p>{v.note}</p>
      {v.released ? <p>해제 사유: {v.releaseNote}</p> :
        <button type="button" className="button" disabled={locked} onClick={() => requestLeave(() => set({ ...empty, block:v.id }))}>
          {v.startsAt} 휴실 해제
        </button>}
    </li>)}</ul> : <p>이날 등록된 휴실이 없습니다.</p>}
    {board.data.more && <p>해제되지 않은 기록부터 최대 50건을 표시합니다.</p>}
    <form className="phase-form" onSubmit={submit}>
      <fieldset disabled={locked || confirming} onFocusCapture={captureField}>
        <legend>{draft.block ? '휴실 해제' : '휴실 등록'}</legend>
        {!draft.block && <>
          <label>휴실 시작 시각<input type="time" value={draft.startsAt} required onChange={(e) => set({ ...draft, startsAt:e.target.value })} /></label>
          <label>휴실 종료 시각<input type="time" value={draft.endsAt} required onChange={(e) => set({ ...draft, endsAt:e.target.value })} /></label>
        </>}
        <label>{draft.block ? '휴실 해제 사유' : '휴실 사유'}<input maxLength={200} value={draft.note} required
          onChange={(e) => set({ ...draft, note:e.target.value })} /></label>
      </fieldset>
      {draft.block && <button type="button" className="button" onClick={() => requestLeave(() => set(empty))} disabled={locked}>돌아가기</button>}
      <button ref={retry} type="submit" className="button primary" disabled={confirming || command.busy}>
        {command.uncertain ? '같은 요청 확인' : draft.block ? '휴실 해제 확정' : '휴실 등록'}
      </button>
    </form>
    {confirmation}
    {command.error && <p role="alert">{command.error}</p>}
  </section>;
}
