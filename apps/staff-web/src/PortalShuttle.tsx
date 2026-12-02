import { useEffect, useState } from 'react';
import { seoulDay } from '../shared/school';
import { isAccessDenied, useResource } from './api';
import { ListLoadStatus, RecordSkeleton } from './ListLoading';
import { StaffCalendar } from './StaffCalendar';

type State = 'unavailable' | 'fresh' | 'stale' | 'closed';
type Trip = {
  route:string; departure:string; stop:string; state:State;
  measuredAt:string|null; position:{latitude:number;longitude:number}|null;
};
const labels: Record<State,string> = {
  unavailable:'위치 미수신', fresh:'최근 위치 수신', stale:'위치 갱신 지연', closed:'운행 종료',
};
const time = new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'short'});

export function PortalShuttle({org,student,revision}:{org:string;student:string;revision:number|string}) {
  const [local,setLocal] = useState(false);
  useEffect(() => { setLocal(['127.0.0.1','localhost'].includes(location.hostname)); }, []);
  const [day,setDay] = useState(seoulDay);
  const [now,setNow] = useState(Date.now);
  useEffect(() => {
    if (!local) return;
    const tick = window.setInterval(()=>setNow(Date.now()),5_000);
    return () => window.clearInterval(tick);
  },[local]);
  const board = useResource<{rows:Trip[]}>(local ? '/portal/shuttle/'+[org,student].map(encodeURIComponent).join('/')+
    '?'+new URLSearchParams({day}) : null,revision);
  if (!local || isAccessDenied(board.error)) return null;
  return <section className="card portal-card" aria-label="가명 셔틀">
    <div className="portal-title">
      <h2>가명 셔틀</h2>
      <StaffCalendar label="셔틀 조회 날짜" value={day} onChange={setDay}/>
    </div>
    <ListLoadStatus fetching={board.loading} ready={!!board.data} />
    {board.error ? <p role="alert">셔틀을 조회하지 못했습니다.</p> : !board.data ? <RecordSkeleton/> :
      board.data.rows.length ? <ul className="portal-list" aria-label="자녀의 셔틀 운행">
        {board.data.rows.map((trip,i)=>{
          const state = trip.state==='fresh' && trip.measuredAt && now-Date.parse(trip.measuredAt)>120_000
            ? 'stale' as const : trip.state;
          return <li key={i}><div><strong>{trip.route} · {trip.departure}</strong>
            <span>배정 정류장 · {trip.stop}</span>
            <span>{labels[state]}{trip.measuredAt ? ' · '+time.format(new Date(trip.measuredAt))+' 측정' : ''}</span>
            {state==='fresh' && trip.position && <span>가명 위치 좌표 · {trip.position.latitude}, {trip.position.longitude}</span>}
          </div></li>;
        })}
      </ul> : <p>선택한 날짜에 배정된 셔틀이 없습니다.</p>}
    <button type="button" className="button" disabled={board.loading} onClick={()=>{
      setNow(Date.now());void board.refetch();
    }}>셔틀 다시 조회</button>
  </section>;
}
