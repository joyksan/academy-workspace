import { useRef, useState, type FormEvent } from 'react';
import type { RoomCapacityChange, ScheduleRoom } from '../shared/lesson-schedule';
import { seoulDay } from '../shared/school';
import { useResource } from './api';
import { addDays } from './calendarDays';
import { RecordSkeleton } from './ListLoading';
import { StaffCalendar } from './StaffCalendar';
import { DialogLayer, Modal, State } from './ui';
import { StaffSelect } from './StaffSelect';
import { useProtectedDraft } from './useProtectedDraft';
import { useStaffCommand } from './useStaffCommand';

export function ScheduleRoomCapacity({ base, room, day, version, refresh, notify }: {
  base:string; room:string; day:string; version:string; refresh:() => void; notify:(message:string)=>void;
}) {
  const path = base + '/rooms/' + room + '/capacity';
  const result = useResource<{room:ScheduleRoom;day:string;changes:RoomCapacityChange[];more:boolean}>(
    path + '?' + new URLSearchParams({day}),version,
  );
  const tomorrow = addDays(seoulDay(),1);
  const fresh = { effectiveOn:day>tomorrow?day:tomorrow, capacity:'', note:'' };
  const command = useStaffCommand(() => void result.refetch());
  const locked = command.busy || command.uncertain;
  const { draft, set, confirmation, confirming, captureField, retry } = useProtectedDraft(fresh, command.busy, command.uncertain, '정원 변경');
  const [amend,setAmend]=useState<RoomCapacityChange|null>(null);
  const amendmentTrigger=useRef<HTMLButtonElement>(null);
  const [rename,setRename]=useState<ScheduleRoom|null>(null);
  const renameTrigger=useRef<HTMLButtonElement>(null);
  function closeRename(){setRename(null);requestAnimationFrame(()=>renameTrigger.current?.focus({preventScroll:true}));}
  const newDraftDirty=!!draft.note||!!draft.capacity||draft.effectiveOn!==fresh.effectiveOn;
  function closeAmend(){setAmend(null);requestAnimationFrame(()=>amendmentTrigger.current?.focus({preventScroll:true}));}
  function save(e:FormEvent) {
    e.preventDefault();
    if (command.busy || confirming || !draft.note.trim() || (!command.uncertain && draft.effectiveOn<tomorrow)) return;
    void command.run(path + '/', {...draft,capacity:Number(draft.capacity)},true,() => {
      command.resetIntent(); set(fresh); void result.refetch(); refresh(); notify('정원 변경을 기록했습니다.');
    });
  }
  if (result.error) return <State kind="error" title="호실 정원 정보를 열 수 없습니다" action="다시 조회" onAction={() => void result.refetch()} />;
  if (!result.data) return <RecordSkeleton />;
  return <section className="phase-form" aria-label="호실 정원">
    <div className="desk-actions">
      <h3>{result.data.room.displayName??result.data.room.name} · {result.data.room.campus}</h3>
      <button ref={renameTrigger} type="button" className="button" disabled={newDraftDirty||locked}
        onClick={()=>setRename(result.data!.room)}>표시명 정정</button>
    </div>
    {result.data.room.displayName&&result.data.room.displayName!==result.data.room.name&&<p>등록명 · {result.data.room.name}</p>}
    {result.data.room.labelNote&&<p>최근 표시명 정정 · {result.data.room.labelNote}</p>}
    <p>{day} 기준 정원 <strong>{result.data.room.capacity}명</strong></p>
    <form className="phase-form" onSubmit={save}>
      <fieldset disabled={locked || confirming} onFocusCapture={captureField}>
        <legend>새 정원 예약</legend>
        <StaffCalendar label="정원 적용 날짜" value={draft.effectiveOn} disabled={locked}
          onChange={(effectiveOn) => set({ ...draft,effectiveOn })}/>
        {draft.effectiveOn<tomorrow && !command.uncertain && <p role="alert">내일 이후의 적용 날짜를 선택하세요.</p>}
        <label>새 정원<input type="number" min={1} max={999} required value={draft.capacity}
          onChange={(e) => set({ ...draft,capacity:e.target.value })}/></label>
        <label>정원 변경 사유<input required maxLength={200} value={draft.note}
          onChange={(e) => set({ ...draft,note:e.target.value })}/></label>
        <p>적용일부터 다음 변경 전날까지 적용됩니다. 기존 좌석 배정은 자동 취소되지 않습니다.</p>
      </fieldset>
      <button ref={retry} type="submit" className="button primary" disabled={confirming || command.busy || (!command.uncertain && draft.effectiveOn<tomorrow)}>
        {command.uncertain?'같은 요청 확인':'정원 변경 기록'}
      </button>
    </form>
    {command.error && <p role="alert">{command.error}</p>}
    <h4>정원 변경 이력</h4>
    {result.data.changes.length ? <ul aria-label="정원 변경 이력">{result.data.changes.map((change) =>
      <li key={change.id}><strong>{change.effectiveOn}부터 · {change.withdrawn?'철회됨':change.capacity+'명'}</strong><p>{change.note}</p>
        {change.effectiveOn>=tomorrow&&<button type="button" className="button" disabled={newDraftDirty||locked}
          onClick={e=>{amendmentTrigger.current=e.currentTarget;setAmend(change);}}
          aria-label={change.effectiveOn+' 정원 예약 정정'}>{change.withdrawn?'다시 적용':'정정·철회'}</button>}</li>)}</ul> :
      <p>기록된 정원 변경이 없습니다.</p>}
    {result.data.more && <p>적용 날짜가 가장 늦은 변경 30건을 표시합니다.</p>}
    <DialogLayer value={rename}>
      {record=><RoomLabelForm room={record} path={base+'/rooms/'+room+'/label/'} close={closeRename}
        saved={()=>{closeRename();void result.refetch();refresh();notify('공간 표시명을 정정했습니다.');}}/>}
    </DialogLayer>
    <DialogLayer value={amend}>
      {change=><CapacityAmendment change={change} path={path} close={closeAmend} saved={()=>{
        closeAmend();void result.refetch();refresh();notify('정원 예약 이력을 변경했습니다.');
      }}/>}
    </DialogLayer>
    {confirmation}
  </section>;
}


function CapacityAmendment({change,path,close,saved}:{change:RoomCapacityChange;path:string;close:()=>void;saved:()=>void}){
  const command=useStaffCommand(()=>{});
  const {draft,set,confirmation,captureField,requestLeave,retry,leaving}=useProtectedDraft({
    operation:'replace',capacity:String(change.capacity),note:'',
  },command.busy,command.uncertain,'정원 예약 정정');
  const locked=command.busy||command.uncertain;
  const parsed=Number(draft.capacity);
  const enabled=!!draft.note.trim()&&(draft.operation==='withdraw'||(Number.isInteger(parsed)&&parsed>=1&&parsed<=999
    && (change.withdrawn||parsed!==change.capacity)));
  function save(e:FormEvent){
    e.preventDefault();
    if(!enabled)return;
    const body={expected:change.revision,capacity:draft.operation==='withdraw'?null:parsed,note:draft.note};
    void command.run(path+'/'+change.id+'/amendments/',body,true,()=>{leaving.current=true;saved();});
  }
  return <Modal title="정원 예약 정정" closePlacement="header" onClose={()=>requestLeave(close)}>
    <p>{change.effectiveOn} 적용 · {change.withdrawn?'철회됨':change.capacity+'명'}</p>
    <form className="phase-form" onSubmit={save} onFocus={captureField}>
      <label>처리<StaffSelect name="capacity-amendment-kind" label="정원 예약 처리" value={draft.operation}
        disabled={locked} onChange={operation=>set({...draft,operation})}
        options={[{value:'replace',label:change.withdrawn?'다시 적용':'새 정원으로 정정'},
          ...(!change.withdrawn?[{value:'withdraw',label:'예약 철회'}]:[])]}/></label>
      {draft.operation==='replace'?<label>정정 정원<input type="number" min={1} max={999} required disabled={locked} value={draft.capacity}
        onChange={e=>set({...draft,capacity:e.target.value})}/></label>:<p>철회하면 직전 유효 정원이 이어집니다. 기존 좌석 배정은 자동 취소되지 않습니다.</p>}
      <label>정정·철회 사유<input maxLength={200} value={draft.note} disabled={locked} onChange={e=>set({...draft,note:e.target.value})}/></label>
      {command.error&&<p role="alert">{command.error}</p>}
      <div className="desk-actions"><button type="button" className="button" onClick={()=>requestLeave(close)} disabled={command.busy}>취소</button>
        <button type="submit" ref={retry} className="primary" disabled={command.busy||!enabled}>
          {command.uncertain?'같은 요청으로 재확인':draft.operation==='withdraw'?'예약 철회 확정':'정정 저장'}</button></div>
    </form>
    {confirmation}
  </Modal>;
}


function RoomLabelForm({room,path,close,saved}:{room:ScheduleRoom;path:string;close:()=>void;saved:()=>void}){
  const command=useStaffCommand(()=>{});
  const name=room.displayName??room.name;
  const {draft,set,confirmation,requestLeave,captureField,retry,leaving}=useProtectedDraft({
    name,note:'',
  },command.busy,command.uncertain,'공간 표시명');
  const locked=command.busy||command.uncertain;
  const label=draft.name.trim().normalize('NFC').replace(/\s+/gu,' ');
  const enabled=!!label&&label!==name&&!!draft.note.trim();
  function submit(e:FormEvent){
    e.preventDefault();
    if(!enabled)return;
    void command.run(path,{name:label,note:draft.note,expected:room.labelVersion},true,()=>{
      leaving.current=true;saved();
    });
  }
  return <Modal title="공간 표시명 정정" closePlacement="header" onClose={()=>requestLeave(close)}>
    <p>등록명 {room.name}과 기존 수업·좌석 배정은 그대로 유지합니다.</p>
    <form className="phase-form" onSubmit={submit} onFocus={captureField}>
      <label>공간 표시명<input value={draft.name} maxLength={80} disabled={locked} onChange={e=>set({...draft,name:e.target.value})}/></label>
      <label>정정 사유<input value={draft.note} maxLength={200} disabled={locked} onChange={e=>set({...draft,note:e.target.value})}/></label>
      {command.error&&<p role="alert">{command.error}</p>}
      <div className="desk-actions">
        <button className="button" type="button" disabled={command.busy} onClick={()=>requestLeave(close)}>취소</button>
        <button className="primary" type="submit" disabled={!enabled||command.busy} ref={retry}>
          {command.uncertain?'같은 요청으로 재확인':'정정 저장'}</button>
      </div>
    </form>
    {confirmation}
  </Modal>;
}
