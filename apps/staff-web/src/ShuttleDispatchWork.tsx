import { ShuttleManifestDesk, type Manifest } from './ShuttleManifestDesk';
import { useRef, useState } from 'react';
import { ShuttleStopLine } from './ShuttleStopLine';
import { useResource } from './api';
import { DialogLayer, Modal, State } from './ui';
import { RecordSkeleton } from './ListLoading';
import { StaffSelect } from './StaffSelect';
import { useStaffCommand } from './useStaffCommand';
import { useProtectedDraft } from './useProtectedDraft';

type RouteVersion={id:string;route:string;version:number;label:string;stops:{id:string;label:string}[]};
type Trip={id:string;departure:string;vehicle:string;label:string;version:number;passengers:number;closed:boolean};
type View={kind:'route';source?:RouteVersion} | {kind:'run'} | {kind:'manifest';trip:Trip};
type Draft={label:string;stops:string[];routeVersion:string;departure:string;vehicle:string};

export function ShuttleDispatchWork({prefix,version,day}:{prefix:string;version:string;day:string}) {
  const base=prefix+'/shuttle';
  const [open,setOpen]=useState<{view:View;entry:number}|null>(null),[preview,setPreview]=useState('');
  const entry=useRef(0);
  const runs=useResource<{runs:Trip[];more:boolean}>(base+'/runs?'+new URLSearchParams({day}),version);
  const routes=useResource<{routes:RouteVersion[];more:boolean}>(base+'/route-versions',version);
  const routePreview=routes.data?.routes.find(r=>r.id===preview)??routes.data?.routes[0];
  const trigger=useRef<HTMLElement|null>(null);
  function close(){
    setOpen(null);
    requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}));
  }
  function launch(view:View,element:HTMLElement){trigger.current=element;setOpen({view,entry:++entry.current});}
  return <>
    <div className="shuttle-desk">
      <div className="shuttle-desk-lists">
        <section aria-label="일자별 운행" className="shuttle-dispatch-section">
          <div className="shuttle-dispatch-heading"><h3>일자별 운행</h3><button type="button" className="primary"
            disabled={!routes.data?.routes.length} onClick={e=>launch({kind:'run'},e.currentTarget)}>운행 등록</button></div>
          {runs.error ? <State kind="error" title="운행을 조회하지 못했습니다" action="다시 조회" onAction={()=>void runs.refetch()}/>
            : !runs.data ? <RecordSkeleton/> : runs.data.runs.length ? <ul className="device-intake-list">{runs.data.runs.map(trip=>
              <li key={trip.id}><div><strong>{trip.departure} · {trip.label}</strong><small>{trip.vehicle} · {trip.version}판 · {trip.passengers}명{trip.closed?' · 종료':''}</small></div>
              <button type="button" className="button" aria-label={trip.departure+' '+trip.label+' '+trip.vehicle+' 명단 열기'} onClick={e=>launch({kind:'manifest',trip},e.currentTarget)}>명단 열기</button></li>)}</ul>
            : <p>이 날짜에 등록된 운행이 없습니다.</p>}
          {runs.data?.more && <p>처음 50개 운행만 표시합니다.</p>}
        </section>
        <section aria-label="노선" className="shuttle-dispatch-section">
          <div className="shuttle-dispatch-heading"><h3>노선</h3><button type="button" className="button"
            disabled={!routes.data} onClick={e=>launch({kind:'route'},e.currentTarget)}>새 노선</button></div>
          {routes.error ? <State kind="error" title="노선을 조회하지 못했습니다" action="다시 조회" onAction={()=>void routes.refetch()}/>
            : !routes.data ? <RecordSkeleton/> : routes.data.routes.length ? <ul className="device-intake-list">{routes.data.routes.map(route=>
              <li key={route.id}><div><button type="button" className="text-button" aria-pressed={routePreview?.id===route.id}
                onClick={()=>setPreview(route.id)}>{route.label}</button><small>{route.version}판 · 정류장 {route.stops.length}곳</small></div>
              <button type="button" className="button" disabled={route.version>=999} aria-label={route.label+' 새 판본'}
                onClick={e=>launch({kind:'route',source:route},e.currentTarget)}>새 판본</button></li>)}</ul>
            : <p>운행을 등록하려면 먼저 노선을 추가합니다.</p>}
          {routes.data?.more && <p>처음 50개 노선만 표시합니다.</p>}
        </section>
      </div>
      <section className="shuttle-route-card" aria-label="노선도">
        <div><p className="shuttle-dispatch-context">정류장 순서 · 실제 지도가 아닙니다</p><h3>{routePreview?.label??'노선도'}</h3></div>
        {routePreview ? <ShuttleStopLine stops={routePreview.stops}/>:
          <p>{routes.loading?'노선을 불러오는 중입니다.':'등록한 노선의 정류장 순서가 여기에 표시됩니다.'}</p>}
      </section>
    </div>
    <DialogLayer value={open}>
      {({view,entry})=><DispatchDialog key={entry} {...{base,view,version,day}} availableRoutes={routes.data?.routes??[]}
        close={close} refresh={()=>{void routes.refetch();void runs.refetch();}}/>}
    </DialogLayer>
  </>;
}

function DispatchDialog({base,version,day,view,availableRoutes,close,refresh}:{
  base:string;version:string;day:string;view:View;availableRoutes:RouteVersion[];close:()=>void;refresh:()=>void;
}) {
  const manifest=useResource<Manifest>(view.kind==='manifest'?base+'/runs/'+view.trip.id+'/manifest':null,version);
  const bail=close;
  const command=useStaffCommand(refresh);
  const source=view.kind==='route'?view.source:undefined;
  const {draft,set,requestLeave,confirmation,confirming,captureField,retry,leaving}=useProtectedDraft<Draft>({
    label:source?.label??'',stops:source?.stops.map((s)=>s.label)??['',''],routeVersion:'',
    departure:'',vehicle:'',
  },command.busy,command.uncertain,'셔틀 편성');
  const proposal=useRef<{path:string;body:object}|null>(null), finishing=useRef(false);
  const routeId=useRef<string|null>(null);
  const locked=command.busy || command.uncertain;
  const routeChoice=availableRoutes.find(r=>r.id===draft.routeVersion);
  const canSave=view.kind==='route' ? Boolean(draft.label.trim() && draft.stops.every(x=>x.trim()) && (!source || source.version<999))
    : Boolean(routeChoice && draft.vehicle.trim() && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(draft.departure));
  function submit(){
    if(!command.uncertain){
      if(!canSave)return;
      if(view.kind==='route'){
        routeId.current??=source?.route??crypto.randomUUID();
        proposal.current={path:base+'/route-versions/',body:{
          route:routeId.current,version:(source?.version??0)+1,label:draft.label,
          stops:draft.stops.map(label=>({id:crypto.randomUUID(),label})),
        }};
      }else if(view.kind==='run'){
        proposal.current={path:base+'/runs/',body:{routeVersion:draft.routeVersion,day,departure:draft.departure,vehicle:draft.vehicle}};
      }
    }
    const saved=proposal.current;
    if(saved)void command.run(saved.path,saved.body,true,()=>{
      finishing.current=true;
      leaving.current=true;
      command.resetIntent();
      bail();
      refresh();
    });
  }
  const finishDetail=()=>{close();refresh();};
  if(view.kind==='manifest')return <ShuttleManifestDesk base={base} trip={view.trip} {...{version,day,manifest}}
    onBack={finishDetail} onClose={finishDetail}/>;
  return <Modal title={view.kind==='route'?'셔틀 노선 등록':'셔틀 운행 등록'}
    closePlacement="header" onClose={()=>{if(finishing.current)return;requestLeave(bail);}}>
    <p className="shuttle-dispatch-context" tabIndex={-1} data-initial="">{day} · 로컬 가명 검수</p>
    <form className="shuttle-dispatch-form" onFocus={captureField} onSubmit={(event)=>{event.preventDefault();submit();}}>
      {view.kind==='route' ? <>
        {source && <p>새 판본을 등록해도 이미 편성된 운행은 {source.version}판을 유지합니다.</p>}
        <label className="staff-field">노선명<input value={draft.label} maxLength={100} disabled={locked}
          onChange={e=>set({...draft,label:e.target.value})}/></label>
        {draft.stops.map((stop,index)=><div className="shuttle-dispatch-heading" key={index}>
          <label className="staff-field">정류장 {index+1}<input value={stop} maxLength={100} disabled={locked}
            onChange={e=>set({...draft,stops:draft.stops.map((v,i)=>i===index?e.target.value:v)})}/></label>
          {draft.stops.length>2 && <button type="button" className="button" disabled={locked} aria-label={`정류장 ${index+1} 제거`}
            onClick={()=>set({...draft,stops:draft.stops.filter((_,i)=>i!==index)})}>제거</button>}
        </div>)}
        <button type="button" className="button" disabled={locked||draft.stops.length>=30} onClick={()=>set({...draft,stops:[...draft.stops,'']})}>정류장 추가</button>
      </> : <>
        <div className="staff-field"><span>노선</span>
          <StaffSelect name="dispatch-route" label="노선" placeholder="노선 선택" value={draft.routeVersion} disabled={locked}
            options={availableRoutes.map(r=>({value:r.id,label:r.label+' '+r.version+'판'}))}
            onChange={routeVersion=>set({...draft,routeVersion})}/></div>
        {routeChoice && <ShuttleStopLine stops={routeChoice.stops}/>}
        <label className="staff-field">출발 시각<input type="time" value={draft.departure}
          disabled={locked} onChange={e=>set({...draft,departure:e.target.value})}/></label>
        <label className="staff-field">차량 표시명<input value={draft.vehicle} maxLength={80}
          disabled={locked} onChange={e=>set({...draft,vehicle:e.target.value})}/></label>
      </>}
      {command.error && <p role="alert">{command.error}</p>}
      <div className="shuttle-dispatch-heading">
        <button type="button" className="button" disabled={command.busy} onClick={()=>{
          if(!confirming)requestLeave(bail);
        }}>운행 목록</button>
        {command.uncertain ? <button type="button" className="primary" ref={retry} disabled={command.busy}
          onClick={submit}>같은 요청으로 재확인</button> : <button type="submit" className="primary" disabled={!canSave||locked}>등록</button>}
      </div>
    </form>
    {confirmation}
  </Modal>;
}
