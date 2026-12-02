import { useEffect, useRef, useState, type FormEvent } from 'react';
import { attendanceLabels, type AttendanceStatus } from '../shared/school';
import { isAccessDenied, useResource } from './api';
import { RecordSkeleton } from './ListLoading';
import { StaffSelect } from './StaffSelect';
import { DialogLayer, Modal, State } from './ui';
import { useProtectedDraft } from './useProtectedDraft';
import { useStaffCommand } from './useStaffCommand';

type DeviceDecision = 'present' | 'late' | 'ignore';
type Intake = {
  device: string; sourceId: string; student: string; direction: 'in'|'out';
  occurredAt: string; receivedAt: string; decision: DeviceDecision | null;
};
type Candidate = { id:string; name:string; startsAt:string; status:AttendanceStatus|null; version:number };
const label = { present:'출석', late:'지각', ignore:'반영 제외' } as const;
const when = new Intl.DateTimeFormat('ko-KR', {timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'short'});
const eventUrl = (base:string, e:Intake) => base+'/mock-devices/'+e.device+'/events/'+encodeURIComponent(e.sourceId);

export function AttendanceDeviceReview({ prefix, version, refresh }: {
  prefix:string; version:string; refresh:()=>void;
}) {
  const [local,setLocal] = useState(false);
  useEffect(() => { setLocal(['127.0.0.1','localhost'].includes(location.hostname)); }, []);
  const [open,setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  if (!local) return null;
  function close() {
    setOpen(false);
    requestAnimationFrame(() => opener.current?.focus({preventScroll:true}));
  }
  return <>
    <button ref={opener} className="button" type="button" aria-haspopup="dialog" onClick={()=>setOpen(true)}>가명 단말 수신함</button>
    <DialogLayer value={open ? 'device-queue' : null}>
      {() => <DeviceQueue base={prefix+'/attendance-device'} version={version} close={close} refresh={refresh} />}
    </DialogLayer>
  </>;
}

function DeviceQueue({base,version,close,refresh}:{
  base:string;version:string;close:()=>void;refresh:()=>void;
}) {
  const queue = useResource<{simulated:true;events:Intake[]}>(base+'/mock-events',version);
  const [picked,setPicked] = useState<Intake|null>(null);
  const dismiss = useRef(close);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const intro = useRef<HTMLParagraphElement>(null);
  function back() {
    dismiss.current = close;
    setPicked(null);
    requestAnimationFrame(() => (selectedRow.current?.isConnected ? selectedRow.current : intro.current)?.focus({preventScroll:true}));
  }
  return <Modal title="가명 단말 수신함" closePlacement="header" onClose={()=>dismiss.current()}>
    <p ref={intro} tabIndex={-1}>수신 기록은 검토 전까지 수업별 출결에 반영되지 않습니다.</p>
    {picked ? <ReviewForm base={base} version={version} entry={picked} back={back} close={close}
      setDismiss={(fn)=>{dismiss.current=fn;}} afterReview={()=>{void queue.refetch();refresh();back();}} />
      : queue.error ? <State kind="error" title="수신함을 불러오지 못했습니다" action="다시 조회" onAction={()=>void queue.refetch()} />
      : !queue.data ? <RecordSkeleton />
      : !queue.data.events.length ? <div className="device-inbox-empty">
        <p>수신한 가명 기록이 없습니다.</p>
        <button type="button" className="button" onClick={()=>void queue.refetch()}>다시 조회</button>
      </div>
      : <ul className="device-intake-list" aria-label="수신 기록">
        {queue.data.events.map((event)=><li key={event.device+'/'+event.sourceId}>
          <div><strong>{event.student} · {event.direction==='in'?'등원':'하원'}</strong>
            <small>측정 {when.format(new Date(event.occurredAt))} · 수신 {when.format(new Date(event.receivedAt))}</small></div>
          {event.decision ? <span>{label[event.decision]}</span> :
            <button type="button" className="button" aria-label={event.student+' '+event.sourceId+' 검토'} onClick={(e)=>{
              selectedRow.current=e.currentTarget;
              setPicked(event);
            }}>검토</button>}
        </li>)}
      </ul>}
  </Modal>;
}

const empty = { decision:'',lesson:'',note:'' };
function ReviewForm({base,version,entry,back,close,setDismiss,afterReview}:{
  base:string;version:string;entry:Intake;back:()=>void;close:()=>void;
  setDismiss:(fn:()=>void)=>void;afterReview:()=>void;
}) {
  const path = eventUrl(base,entry);
  const candidates = useResource<{lessons:Candidate[]}>(path+'/lessons',version);
  const command = useStaffCommand(()=>void candidates.refetch());
  const locked = command.busy || command.uncertain;
  const { draft,set,requestLeave,confirmation,confirming,captureField } = useProtectedDraft(empty,locked,false,'단말 수신 검토');
  useEffect(() => { setDismiss(()=>requestLeave(close)); }, [setDismiss,requestLeave,close]);
  const options = [
    ...(entry.direction==='in' ? [{value:'present',label:'출석'},{value:'late',label:'지각'}] : []),
    {value:'ignore',label:'반영 제외'},
  ];
  const marking = draft.decision !== '' && draft.decision !== 'ignore';
  const valid = !!draft.note.trim() && !!draft.decision && (!marking || !!draft.lesson);
  function submit(e:FormEvent) {
    e.preventDefault();
    if (!valid || command.busy || confirming) return;
    void command.run(path+'/review/', {...draft,lesson:marking ? draft.lesson : null},true,()=>{
      set(empty);afterReview();
    });
  }
  return <form className="phase-form" onSubmit={submit} onFocusCapture={captureField}>
    <h3>{entry.student} · {entry.sourceId} 검토</h3>
    {isAccessDenied(candidates.error) && <State kind="denied" title="회차를 열 수 없습니다" />}
    <fieldset disabled={locked || confirming}>
      <div className="staff-field"><span>처리 결과</span>
        <StaffSelect label="처리 결과" name="device-review-result" value={draft.decision} placeholder="결과 선택"
          disabled={locked} options={options} onChange={(value)=>set({...draft,decision:value,lesson:''})} />
      </div>
      {marking && <div className="staff-field"><span>반영할 회차</span>
        <StaffSelect label="반영할 회차" name="device-review-lesson" value={draft.lesson} placeholder="회차 선택"
          disabled={locked || !candidates.data} options={(candidates.data?.lessons??[]).filter((v)=>v.version===0).map((v)=>({
            value:v.id,label:v.startsAt+' · '+v.name,
          }))} onChange={(value)=>set({...draft,lesson:value})}/>
        {candidates.data && !candidates.data.lessons.some((row)=>row.version===0) &&
          <p>반영할 미기록 회차가 없습니다. 기존 출결은 바뀌지 않습니다.</p>}
      </div>}
      <label>검토 사유<input value={draft.note} required maxLength={200} onChange={(e)=>set({...draft,note:e.target.value})}/></label>
    </fieldset>
    {command.error && <p role="alert">{command.error}</p>}
    {confirmation}
    <div className="desk-actions">
      <button type="button" className="button" disabled={locked} onClick={()=>requestLeave(back)}>수신함으로</button>
      <button type="submit" className="primary" disabled={command.busy || confirming || !valid}>
        {command.uncertain?'저장 결과 확인':'검토 기록'}
      </button>
    </div>
  </form>;
}
