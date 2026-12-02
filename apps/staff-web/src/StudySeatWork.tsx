import { useState, type FormEvent } from 'react';
import type { StudySeatBoard } from '../shared/lesson-schedule';
import { useResource } from './api';
import { RecordSkeleton } from './ListLoading';
import { seoulDay } from '../shared/school';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';
import { State } from './ui';
import { useProtectedDraft } from './useProtectedDraft';
import { useStaffCommand } from './useStaffCommand';

const defaults = { student:'', seat:'', startsAt:'', endsAt:'', note:'', seating:'fixed', mode:'day', startsOn:'', endsOn:'', cancelNote:'' };

export function StudySeatWork({ base, room, version, day }: { base:string; room:string; version:string; day:string }) {
  const path = base + '/rooms/' + room + '/seats';
  const periods = base + '/rooms/' + room + '/seat-periods';
  const [page,setPage] = useState(1);
  const board = useResource<StudySeatBoard>(path + '?' + new URLSearchParams({ day, page:String(page) }),version);
  const command = useStaffCommand(() => void board.refetch());
  const locked = command.busy || command.uncertain;
  const [cancel,setCancel] = useState<{id:string; end?:string}|null>(null);
  const { draft, set, confirmation, confirming, captureField, retry, requestLeave } = useProtectedDraft(defaults, command.busy, command.uncertain, cancel ? '좌석 취소' : '좌석 배정');
  const [q,setQ] = useState(''), [submitted,setSubmitted] = useState('');
  const [pending,setPending] = useState<{ url:string; body:object }>();
  const students = useResource<{ rows:{ id:string; name:string }[]; more:boolean }>(
    submitted ? base + '/rooms/seat-students?' + new URLSearchParams({ q:submitted }) : null, version,
  );
  function record(url:string,body:object) {
    setPending({url, body});
    void command.run(url,body,true,() => {
      command.resetIntent();
      set(defaults);
      setCancel(null);
      void board.refetch();
    });
  }
  function changeCancellation(next: {id:string;end?:string}|null) {
    requestLeave(() => {
      set(defaults);
      setCancel(next);
      command.clear();
    });
  }
  function assign(e:FormEvent) {
    e.preventDefault();
    if (locked || confirming || !draft.student || (draft.seating==='fixed' && !draft.seat) || !draft.startsAt || !draft.endsAt || !draft.note.trim()) return;
    const { student,seat,startsAt,endsAt,note,mode,startsOn,endsOn } = draft;
    const values = { student,seat:draft.seating==='free'?null:Number(seat),startsAt,endsAt,note };
    if (mode==='period') {
      if (!startsOn || !endsOn || endsOn<startsOn) return;
      record(periods + '/', {...values,startsOn,endsOn});
    } else record(path + '/', {...values,day});
  }
  if (board.error) return <State kind="error" title="좌석 배정을 열 수 없습니다" action="다시 조회" onAction={() => void board.refetch()} />;
  if (!board.data) return <RecordSkeleton />;
  const seatLabel = (seat: number | null) => seat===null?'자유석':seat+'번';
  return <section className="phase-form" aria-label="좌석 배정과 이력">
    <h3>{board.data.room.displayName??board.data.room.name} · {board.data.room.campus}</h3>
    <p>{day} · 정원 {board.data.room.capacity}명. 지정석과 자유석이 같은 시간대 정원을 공유합니다.</p>
    <h4>배정 내역</h4>
    {board.data.rows.length ? <ul aria-label="해당 날짜 좌석 배정">{board.data.rows.map((v) =>
      <li key={v.id}>
        <strong>{seatLabel(v.seat)} · {v.name}</strong> · {v.startsAt}–{v.endsAt} · {v.cancelled ? '취소' : '배정'}
        {v.period && <p>기간 지정석 · {v.period.startsOn}–{v.period.endsOn}. 날짜별 배정</p>}
        <p>{v.cancelled ? v.cancelNote : v.note}</p>
        {!v.cancelled && <button type="button" className="button" disabled={locked} onClick={() => changeCancellation({id:v.id})}>취소: {seatLabel(v.seat)} {v.name}</button>}
        {!v.cancelled && v.period && day>=seoulDay() && <button type="button" className="button" disabled={locked}
          aria-label={seatLabel(v.seat)+' '+v.name+' 남은 기간 취소'} onClick={() => changeCancellation({id:v.period!.id,end:v.period!.endsOn})}>남은 기간 취소</button>}
      </li>)}</ul> : <p>이 날짜에 배정된 좌석이 없습니다.</p>}
    {(page>1 || board.data.more) && <div className="work-paging">
      <button type="button" className="button" disabled={locked || page===1} onClick={() => setPage(page-1)}>이전</button>
      <span>{page}페이지</span>
      <button type="button" className="button" disabled={locked || !board.data.more} onClick={() => setPage(page+1)}>다음</button>
    </div>}
    {cancel ? <form className="phase-form" onFocusCapture={captureField} onSubmit={(e) => {
      e.preventDefault();
      if (locked || confirming || !draft.cancelNote.trim()) return;
      if (cancel.end) record(periods + '/' + cancel.id + '/cancel/', { startsOn:day,note:draft.cancelNote });
      else record(path + '/' + cancel.id + '/cancel/', { note:draft.cancelNote });
    }}>
      {cancel.end && <p><strong>{day}–{cancel.end}</strong>의 남은 배정을 취소합니다. 그 전의 배정 기록은 유지합니다.</p>}
      <label>좌석 배정 취소 사유<input maxLength={200} required readOnly={locked} value={draft.cancelNote} onChange={(e) => set({ ...draft, cancelNote:e.target.value })} /></label>
      <button type="button" className="button" disabled={locked} onClick={() => changeCancellation(null)}>돌아가기</button>
      <button type="submit" className="button" disabled={locked}>{cancel.end?'남은 기간 취소 확정':'좌석 배정 취소 확정'}</button>
    </form> : <>
      <h4>새 좌석 배정</h4>
      <form className="phase-form" onSubmit={(e) => {
        e.preventDefault();
        if (locked || !q.trim()) return;
        set({ ...draft, student:'' });
        setSubmitted(q.trim());
      }}>
        <label>학생 이름 또는 학번<input type="search" value={q} maxLength={80} required disabled={locked} onChange={(e) => setQ(e.target.value)} /></label>
        <button className="button" type="submit" disabled={locked}>학생 검색</button>
      </form>
      {students.error && <p role="alert">학생을 조회할 수 없습니다.</p>}
      {students.data && <p>{students.data.rows.length ? students.data.more ? '처음 30명만 표시합니다. 이름이나 학번으로 검색 범위를 좁히세요.' : ''
        : '검색 조건에 맞는 학생이 없습니다.'}</p>}
      <form className="phase-form" onSubmit={assign}>
        <fieldset disabled={locked || confirming} onFocusCapture={captureField}>
          <div role="group" aria-label="좌석 배정 방식" className="mark-actions">
            <button type="button" className="button" aria-pressed={draft.mode==='day'}
              onClick={() => set({...draft,mode:'day',startsOn:'',endsOn:''})}>당일</button>
            <button type="button" className="button" aria-pressed={draft.mode==='period'} onClick={() => {
              if (draft.mode==='period') return;
              const first = day>=seoulDay()?day:seoulDay();
              set({...draft,mode:'period',startsOn:first,endsOn:first});
            }}>기간 지정</button>
          </div>
          {draft.mode==='period' && <>
            <StaffCalendar label="배정 시작일" value={draft.startsOn} disabled={locked}
              onChange={(startsOn) => set({...draft,startsOn})}/>
            <StaffCalendar label="배정 종료일" value={draft.endsOn} disabled={locked}
              onChange={(endsOn) => set({...draft,endsOn})}/>
            <p>두 날짜를 포함해 매일 배정합니다. 하루라도 충돌하면 어느 날짜도 저장되지 않습니다.</p>
            {draft.endsOn<draft.startsOn && <p role="alert">종료일은 시작일 이후로 선택하세요.</p>}
          </>}
          <label>배정할 학생<StaffSelect name="seat-student" label="배정할 학생" value={draft.student}
            placeholder="검색 결과에서 학생 선택" options={(students.data?.rows ?? []).map(({ id,name }) => ({ value:id,label:name + ' · ' + id }))}
            onChange={(student) => set({ ...draft, student })} required disabled={locked || !students.data?.rows.length} /></label>
          <div role="group" aria-label="좌석 종류" className="mark-actions">
            <button type="button" className="button" aria-pressed={draft.seating==='fixed'}
              onClick={() => set({...draft,seating:'fixed'})}>번호 지정</button>
            <button type="button" className="button" aria-pressed={draft.seating==='free'}
              onClick={() => set({...draft,seating:'free',seat:''})}>자유석</button>
          </div>
          {draft.seating==='fixed' ? <label>좌석 번호<input type="number" min={1} max={draft.mode==='period'?999:board.data.room.capacity}
            value={draft.seat} required onChange={(e) => set({ ...draft, seat:e.target.value })} /></label> :
            <p>번호는 지정하지 않고 해당 시간의 이용 인원에 포함합니다.</p>}
          <label>시작 시각<input type="time" value={draft.startsAt} required onChange={(e) => set({ ...draft, startsAt:e.target.value })} /></label>
          <label>종료 시각<input type="time" value={draft.endsAt} required onChange={(e) => set({ ...draft, endsAt:e.target.value })} /></label>
          <label>좌석 배정 사유<input maxLength={200} required value={draft.note} onChange={(e) => set({ ...draft,note:e.target.value })} /></label>
        </fieldset>
        <button type="submit" className="button primary" disabled={locked || !draft.student || (draft.mode==='period' && draft.endsOn<draft.startsOn)}>
          {draft.mode==='period'?'기간 지정석 배정':'좌석 배정'}
        </button>
      </form>
    </>}
    {confirmation}
    {command.error && <p role="alert">{command.error}</p>}
    {command.uncertain && <button ref={retry} type="button" className="button primary" disabled={command.busy || confirming || !pending}
      onClick={() => { if (pending) record(pending.url,pending.body); }}>같은 요청 확인</button>}
  </section>;
}
