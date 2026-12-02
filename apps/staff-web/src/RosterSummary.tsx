import { CalendarDays } from 'lucide-react';
import type { Roster } from '../shared/school';
import { SkeletonLine } from './ListLoading';

const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  month: 'long', day: 'numeric', weekday: 'short', timeZone: 'Asia/Seoul',
});
export const dayLabel = (day: string) => dateFormat.format(new Date(day + 'T12:00:00+09:00'));

export function RosterSummary({ data }: { data?: Roster }) {
  const lesson = data?.lesson;
  return (
    <>
      <div className="roster-title" aria-hidden={!data || undefined}>
        <small>{lesson ? lesson.campus + ' · ' + lesson.kind + ' 수업' : <SkeletonLine />}</small>
        <h2 tabIndex={data ? -1 : undefined} data-focus={data ? 'roster-heading' : undefined}>
          {lesson?.name ?? <SkeletonLine />}
        </h2>
        <p>
          <CalendarDays size={15} aria-hidden />
          {lesson ? <>{dayLabel(lesson.day)}<span>·</span>{lesson.startsAt}</> : <SkeletonLine />}
        </p>
      </div>
      <div className="roster-count" aria-hidden={!data || undefined}>
        <strong>학생 명부 <span>{data ? data.rows.length + '명' : '—'}</span></strong>
        <small>출결 기록 {lesson ? lesson.marked + '/' + lesson.total : '—'}</small>
      </div>
    </>
  );
}

export function RosterPendingRows() {
  return (
    <div aria-hidden="true">
      {[0, 1, 2].map((row) => (
        <div className="mark-row" key={row}>
          <div className="mark-person"><strong><SkeletonLine /></strong><small><SkeletonLine /></small></div>
          <div className="mark-cell"><SkeletonLine /></div>
        </div>
      ))}
    </div>
  );
}
