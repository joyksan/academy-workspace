import { useRef, useState } from 'react';
import { DialogLayer, Modal, State } from './ui';
import { RecordSkeleton } from './ListLoading';
import { useResource } from './api';
import { useStaffCommand } from './useStaffCommand';
import { ShuttleStopLine } from './ShuttleStopLine';

type Trip = {id:string;departure:string;vehicle:string;day:string};
type Stop = {id:string;sequence:number;label:string};
type Roster = {stops:Stop[];passengers:{student:string;stop:string;boarded:boolean;alighted:boolean}[];more:boolean};
export function ShuttleCrewWork({prefix,version,day,showEmpty=true}:{prefix:string;version:string;day:string;showEmpty?:boolean}) {
  const base=prefix+'/shuttle/driver/runs', out=useResource<{runs:Trip[]}>(
    day ? base+'?'+new URLSearchParams({day}) : null,version,
  );
  const trigger=useRef<HTMLButtonElement>(null);
  const [trip,setTrip] = useState<Trip|null>(null);
  async function refresh() { await out.refetch(); }
  if (out.error) return <State kind="error" title="내 운행을 조회하지 못했습니다" action="다시 조회" onAction={()=>void refresh()}/>;
  if (!out.data) return showEmpty?<RecordSkeleton/>:null;
  if (!out.data.runs.length) return showEmpty?<section aria-label="내 운행" className="shuttle-route-card"><h3>내 운행</h3>
    <p>이 날짜에 배정된 운행이 없습니다.</p></section>:null;
  function close() {
    setTrip(null);
    requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}));
  }
  return <section aria-label="내 운행" className="shuttle-route-card"><h3>내 운행</h3>
    <ul className="device-intake-list">{out.data.runs.map(r=><li key={r.id}><div><strong>{r.departure}</strong><small>{r.vehicle}</small></div><button key={r.id} ref={out.data!.runs.length===1?trigger:undefined}
      type="button" className="button" aria-haspopup="dialog" onClick={(e)=>{
        trigger.current=e.currentTarget;setTrip(r);
      }}>{out.data!.runs.length===1?'배정 셔틀':r.departure+' 셔틀'}</button></li>)}</ul>
    <DialogLayer value={trip}>
      {(r)=><CrewManifest key={r.id} prefix={base+'/'+r.id} version={version} trip={r}
        close={close} refresh={refresh}/>}
    </DialogLayer>
  </section>;
}
function CrewManifest({prefix,version,trip,close,refresh}:{
  prefix:string;version:string;trip:Trip;close:()=>void;refresh:()=>Promise<void>;
}) {
  const roster=useResource<Roster>(prefix,version);
  const command=useStaffCommand(()=>{void roster.refetch();});
  const active=useRef<{student:string;stop:string;action:'board'|'alight'}|null>(null);
  const [selected,setSelected]=useState('');
  const current=roster.data?.stops.find((v)=>v.id===selected) ?? roster.data?.stops[0];
  const locked=command.busy || command.uncertain;
  function record(entry:NonNullable<typeof active.current>){
    active.current=entry;
    void command.run(prefix+'/boardings/',entry,true,()=>{
      active.current=null;command.resetIntent();void roster.refetch();
    });
  }
  return <Modal title="배정 셔틀 승하차" closePlacement="header" onClose={()=>{if(!locked)close();}}>
    <p>{trip.day} · {trip.departure} · {trip.vehicle}</p>
    {roster.error ? <State kind="error" title="현재 운행 명단을 열 수 없습니다" action="운행 다시 조회"
      onAction={()=>{close();void refresh();}}/> : !roster.data || !current ? <RecordSkeleton/> : <>
      <ShuttleStopLine stops={roster.data.stops} selected={current.id} onSelect={locked?undefined:setSelected}/>
      <h3>{current.label} 승하차</h3>
      <ul className="device-intake-list" aria-label="탑승 명단">
        {roster.data.passengers.filter((p)=>p.stop===current.id || (p.boarded && !p.alighted)).map(p=>
          <li key={p.student}><div><strong>{p.student}</strong><small>
            {p.alighted?'하차 완료':p.boarded?'탑승 중':'승차 대기'}</small></div>
            {!p.alighted && <button type="button" className="button" disabled={locked || roster.loading}
              aria-label={p.student+(p.boarded?' 하차 기록':' 승차 기록')}
              onClick={()=>record({student:p.student,stop:current.id,action:p.boarded?'alight':'board'})}>
              {p.boarded?'하차':'승차'}</button>}
          </li>)}
      </ul>
      {!roster.data.passengers.some(p=>p.stop===current.id || (p.boarded && !p.alighted)) && <p>표시할 탑승자가 없습니다.</p>}
      {roster.data.more && <p>처음 200명만 표시합니다.</p>}
    </>}
    {command.error && <p role="alert">{command.error}</p>}
    {command.uncertain && <button type="button" className="primary" disabled={command.busy}
      onClick={()=>{if(active.current)record(active.current);}}>같은 요청으로 재확인</button>}
  </Modal>;
}
