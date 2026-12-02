import { useState } from 'react';
import type { PortalSeatResults } from '../shared/lesson-schedule';
import { seoulDay } from '../shared/school';
import { isAccessDenied, useResource } from './api';
import { RecordSkeleton } from './ListLoading';
import { StaffCalendar } from './StaffCalendar';
import { State } from './ui';

export function PortalStudySeats({ role, org, student, revision }: {
  role:'student'|'guardian'; org:string; student:string; revision:number|string;
}) {
  const [day,setDay] = useState(seoulDay);
  const path = '/portal/study-seats/' + [role,org,student].map(encodeURIComponent).join('/') +
    '?' + new URLSearchParams({day});
  const board = useResource<PortalSeatResults>(path,revision);
  return <section className="card portal-card" aria-label="자습 좌석">
    <div className="portal-title">
      <h2>자습 좌석</h2>
      <StaffCalendar label="좌석 조회 날짜" value={day} onChange={setDay}/>
    </div>
    {board.error ? <State kind="error" title={isAccessDenied(board.error) ?
      '현재 이 좌석 배정을 열 수 없습니다' : '좌석 배정을 조회하지 못했습니다'}
      action="다시 조회" onAction={() => void board.refetch()}/> :
      !board.data ? <RecordSkeleton/> :
      board.data.rows.length ? <ul className="portal-list">{board.data.rows.map((r,i) =>
        <li key={i}><div><strong>{r.room} · {r.seat===null?'자유석':r.seat+'번'}</strong>
          <span>{r.campus} · {r.startsAt}–{r.endsAt}</span></div></li>)}</ul> :
      <p>이 날짜에 배정된 자습 좌석이 없습니다.</p>}
    {board.data?.more && <p>처음 50건을 표시합니다.</p>}
  </section>;
}
