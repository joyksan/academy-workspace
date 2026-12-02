import { ShuttleStopLine } from './ShuttleStopLine';
import { useRef, useState } from 'react';
import { useResource } from './api';
import { Modal, State } from './ui';
import { RecordSkeleton } from './ListLoading';
import { StaffSelect } from './StaffSelect';
import { useStaffCommand } from './useStaffCommand';
import { useProtectedDraft } from './useProtectedDraft';

type Passenger={id:string;student:string;stop:string|null;name:string;reason:string;revision:number;boarded:boolean;academicChanged:boolean;academicToken:string;academicKinds:('absence'|'makeup')[]};
export type Manifest={stops:{id:string;sequence:number;label:string}[];passengers:Passenger[];more:boolean;
  driver:string|null;driverName:string|null;driverRevision:number;closed:boolean};
type Action={kind:'add'} | {kind:'change';passenger:Passenger} | {kind:'assign';driver:string;revision:number} | {kind:'close'};
const OMIT='omit', NONE='none';
type Resource=ReturnType<typeof useResource<Manifest>>;
export function ShuttleManifestDesk({base,trip,day,version,manifest,onBack,onClose}:{
  base:string;trip:{id:string;departure:string;vehicle:string;label:string;version:number};day:string;version:string;
  manifest:Resource;onBack:()=>void;onClose:()=>void;
}) {
  const [action,setAction]=useState<Action|null>(null);
  const returnFocus=useRef<string|null>(null), content=useRef<HTMLDivElement>(null);
  const path=base+'/runs/'+trip.id;
  function edit(value:Action) {
    returnFocus.current=value.kind==='change'?value.passenger.id:value.kind;
    setAction(value);
  }
  function done(){
    setAction(null);
    requestAnimationFrame(()=>{
      const element=Array.from(content.current?.parentElement?.querySelectorAll<HTMLButtonElement>('button[data-shuttle-return]')??[])
        .find(b=>b.dataset.shuttleReturn===returnFocus.current);
      if(element?.isConnected && !element.matches(':disabled'))element.focus({preventScroll:true});
      else content.current?.focus({preventScroll:true});
    });
  }
  if(action && manifest.data) return <ManifestEditor key={action.kind} {...{base,path,version,action}}
    stops={manifest.data.stops} done={done} refresh={async()=>{await manifest.refetch();}}/>;
  return <Modal title="셔틀 탑승 명단" closePlacement="header" onClose={onClose}>
    <div tabIndex={-1} data-initial="" ref={content}>
      <p className="shuttle-dispatch-context">{day} · {trip.departure} · 로컬 가명 검수</p>
      <h3>{trip.label} {trip.version}판</h3><p>{trip.vehicle}</p>
    </div>
    {manifest.error ? <State kind="error" title="명단을 조회하지 못했습니다" action="다시 조회" onAction={()=>void manifest.refetch()}/>
      : !manifest.data ? <RecordSkeleton/> : <div className="shuttle-dispatch-form">
        <div className="shuttle-dispatch-heading"><span>기사 · {manifest.data.driverName??'미배정'}</span>
          {!manifest.data.closed && <button type="button" className="button" data-shuttle-return="assign" onClick={()=>edit({
            kind:'assign',driver:manifest.data!.driver??NONE,revision:manifest.data!.driverRevision,
          })}>기사 배정 변경</button>}</div>
        <ShuttleStopLine stops={manifest.data.stops}/>
        <div className="shuttle-dispatch-heading"><h3>탑승 명단</h3>
          <button type="button" className="button" disabled={manifest.loading}
            onClick={()=>void manifest.refetch()}>명단 다시 조회</button>
          {!manifest.data.closed && <button type="button" className="primary" data-shuttle-return="add" onClick={()=>edit({kind:'add'})}>탑승자 추가</button>}</div>
        {manifest.data.passengers.length ? <ul className="device-intake-list">{manifest.data.passengers.map(p=>
          <li key={p.id}><div><strong>{p.name} · {p.student}</strong><small>
            {manifest.data!.stops.find(s=>s.id===p.stop)?.label??'명단 제외'} · {p.reason}{p.boarded?' · 승차 기록 있음':''}
          </small>
            {(p.academicKinds.length>0||p.academicChanged)&&<small>
              {p.academicKinds.map(k=>k==='absence'?'당일 승인 결석':'당일 보강').join(' · ')}
              {p.academicChanged?' · 학사 변경 확인 필요':''}
            </small>}
          </div>
          {!manifest.data!.closed&&!p.boarded&&<button type="button" className="button" data-shuttle-return={p.id} aria-label={p.name+' '+p.student+' 정정'}
            onClick={()=>edit({kind:'change',passenger:p})}>정정</button>}
          </li>)}</ul> : <p>등록된 탑승자가 없습니다.</p>}
        {manifest.data.more && <p>처음 200명만 표시합니다.</p>}
        <div className="shuttle-dispatch-heading">
          <button type="button" className="button" onClick={onBack}>운행 목록</button>
          {manifest.data.closed?<span>운행 종료</span>:<button type="button" className="button" onClick={()=>edit({kind:'close'})}>운행 종료</button>}
        </div>
      </div>}
  </Modal>;
}

function ManifestEditor({base,path,version,action,stops,done,refresh}:{
  base:string;path:string;version:string;action:Action;stops:Manifest['stops'];done:()=>void;refresh:()=>Promise<void>;
}) {
  const command=useStaffCommand(()=>{});
  const [settling,setSettling]=useState(false);
  const p=action.kind==='change'?action.passenger:undefined;
  const {draft,set,requestLeave,confirmation,captureField,retry,leaving}=useProtectedDraft({
    student:'',stop:p ? p.stop??OMIT : '',reason:'',driver:action.kind==='assign'?action.driver:'',
  },command.busy||settling,command.uncertain,'셔틀 명단');
  const drivers=useResource<{staff:{id:string;name:string}[];more:boolean}>(action.kind==='assign'?base+'/driver-options':null,version);
  const [search,setSearch]=useState('');
  const students=useResource<{id:string;name:string}[]>(action.kind==='add'&&search.trim()
    ? base.replace(/\/shuttle$/,'')+'/students?'+new URLSearchParams({q:search.trim(),limit:'20'}) : null,version);
  const isPassenger=action.kind==='change'||action.kind==='add';
  const locked=command.busy||command.uncertain||settling;
  const validStop=stops.some(s=>s.id===draft.stop)||(action.kind==='change'&&draft.stop===OMIT);
  const enabled=isPassenger ? validStop && (p? (draft.stop!==(p.stop??OMIT)||p.academicChanged) : !!draft.student) && !!draft.reason.trim()
    : action.kind==='close' || (!!drivers.data && !!draft.driver && draft.driver!==action.driver);
  const title=action.kind==='add'?'셔틀 탑승자 추가':action.kind==='change'?'셔틀 탑승 명단 정정':
    action.kind==='assign'?'셔틀 기사 배정':'셔틀 운행 종료 확인';
  function submit(){
    if(settling||(!enabled&&!command.uncertain))return;
    const [part,body]=action.kind==='add'?['manifest',{student:draft.student,stop:draft.stop,reason:draft.reason}]
      :action.kind==='change'?['manifest-changes',{student:action.passenger.student,stop:draft.stop===OMIT?null:draft.stop,
        reason:draft.reason,expected:action.passenger.revision,academicToken:action.passenger.academicToken}]
      :action.kind==='assign'?['drivers',{driver:draft.driver===NONE?null:draft.driver,expected:action.revision}]:['close',{}];
    void command.run(path+'/'+part+'/',body,true,()=>{
      leaving.current=true;
      setSettling(true);
      void refresh().finally(done);
    });
  }
  return <Modal title={title} onClose={()=>requestLeave(done)} closePlacement="header">
    <form className="shuttle-dispatch-form" onFocus={captureField} onSubmit={e=>{e.preventDefault();submit();}}>
      {action.kind==='close'&&<p>종료하면 기사 화면에서 이 운행을 더 이상 열 수 없습니다. 기존 승하차 기록은 보존합니다.</p>}
      {action.kind==='assign'&&(drivers.error?<State kind="error" title="기사 후보를 조회하지 못했습니다" action="다시 조회" onAction={()=>void drivers.refetch()}/>
        :<><div className="staff-field"><span>배정 직원</span>
          <StaffSelect name="dispatch-driver" label="배정 직원" value={draft.driver} disabled={locked||!drivers.data}
            options={[{value:NONE,label:'미배정'},...(drivers.data?.staff??[]).map(s=>({value:s.id,label:s.name+' · '+s.id}))]}
            onChange={driver=>set({...draft,driver})}/></div>
          {drivers.data?.more&&<p>처음 100명만 표시합니다.</p>}</>)}
      {action.kind==='add'&&<>
        <label className="staff-field">학생 검색<input value={search} maxLength={60} disabled={locked}
          onChange={e=>{setSearch(e.target.value);if(draft.student)set({...draft,student:''});}}/></label>
        {students.error?<State kind="error" title="학생을 조회하지 못했습니다" action="다시 조회" onAction={()=>void students.refetch()}/>
          :<div className="staff-field"><span>탑승 학생</span>
          <StaffSelect name="dispatch-student" label="탑승 학생" placeholder={!search.trim()?'이름 또는 학생 번호로 검색':'학생 선택'}
            value={draft.student} disabled={locked||!students.data?.length} options={(students.data??[]).map(s=>({value:s.id,label:s.name+' · '+s.id}))}
            onChange={student=>set({...draft,student})}/></div>}
        {search.trim()&&students.data?.length===0&&<p>검색 결과가 없습니다.</p>}
      </>}
      {p&&<p>{p.name} · {p.student}</p>}
      {p?.academicChanged&&<p>당일 결석·보강 정보가 바뀌었습니다. 명단을 유지하려면 현재 정류장과 사유를 저장합니다.</p>}
      {isPassenger&&<>
        <div className="staff-field"><span>탑승 정류장</span>
          <StaffSelect name="dispatch-stop" label="탑승 정류장" value={draft.stop} placeholder="정류장 선택" disabled={locked}
            options={[...stops.map(s=>({value:s.id,label:s.sequence+'. '+s.label})),
              ...(p?[{value:OMIT,label:'명단 제외'}]:[])]} onChange={stop=>set({...draft,stop})}/></div>
        <label className="staff-field">변경 사유<input value={draft.reason} maxLength={200} disabled={locked}
          onChange={e=>set({...draft,reason:e.target.value})}/></label>
      </>}
      {command.error&&<p role="alert">{command.error}</p>}
      <div className="shuttle-dispatch-heading">
        <button type="button" className="button" disabled={command.busy||settling} data-initial="" onClick={()=>requestLeave(done)}>명단으로 돌아가기</button>
        {command.uncertain?<button type="button" className="primary" disabled={command.busy} ref={retry} onClick={submit}>같은 요청으로 재확인</button>:
          <button type="submit" className="primary" disabled={locked||!enabled}>{action.kind==='close'?'운행 종료 확정':'저장'}</button>}
      </div>
    </form>
    {confirmation}
  </Modal>;
}
