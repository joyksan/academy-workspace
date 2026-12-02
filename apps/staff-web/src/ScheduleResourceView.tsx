import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { LessonScheduleBoard, ScheduledLesson, ScheduleRoom } from '../shared/lesson-schedule';
import { AlertCircle, CalendarDays, ChevronDown, DoorClosed } from 'lucide-react';
import { roomKind } from './ScheduleRoomForm';
import { State } from './ui';
import styles from './ScheduleResourceView.module.css';

export type ScheduleResourceMode = 'rooms' | 'teachers';
const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
const hourLabel = (minute: number) => String(Math.floor(minute / 60)).padStart(2, '0') + ':00';
const minuteHeight = 1.15;
type Resource = { key: string; name: string; campus: string; rows: ScheduledLesson[]; room?: ScheduleRoom };

function buildResources(board: LessonScheduleBoard, day: string, campus: string, mode: ScheduleResourceMode) {
  const columns = new Map<string, Resource>();
  function ensure(key: string, name: string, campus: string) {
    if (!columns.has(key)) columns.set(key, { key, name, campus, rows: [] });
    return columns.get(key)!;
  }
  if (mode === 'teachers') {
    for (const roomClass of board.classes) {
      if (campus && roomClass.campus !== campus) continue;
      for (const teacher of roomClass.teachers) ensure('teacher:' + teacher.id, teacher.name, '');
    }
  }
  if (mode === 'rooms') {
    for (const room of board.roomRegistry?.rooms ?? []) {
      if (campus && room.campus !== campus) continue;
      ensure(JSON.stringify([room.campus, room.name.toLowerCase()]), room.displayName??room.name, room.campus).room = room;
    }
  }
  for (const row of board.lessons) {
    if (campus && row.campus !== campus) continue;
    const unassigned = mode === 'rooms' ? !row.room : !row.teacherId;
    if (unassigned) continue;
    if (mode === 'teachers' && row.day !== day) continue;
    const column = mode === 'rooms'
      ? ensure(JSON.stringify([row.campus, row.room?.toLowerCase() ?? null]), row.room!, row.campus)
      : ensure('teacher:' + (row.teacherId ?? ''), row.teacherName || '강사명 미확인', '');
    if (row.day === day) column.rows.push(row);
  }
  return [...columns.values()].sort((a, b) =>
    a.campus.localeCompare(b.campus, 'ko', { numeric: true }) ||
    a.name.localeCompare(b.name, 'ko', { numeric: true }),
  );
}

function position(rows: ScheduledLesson[]) {
  const laneEnd: number[] = [];
  const cells = rows.map((row) => {
    const start = minutes(row.startsAt);
    // Unknown end is rendered as a compact marker, not as a known booking duration.
    const end = row.endsAt ? minutes(row.endsAt) : start + 26;
    const visualEnd = Math.max(start + 26, end);
    let lane = laneEnd.findIndex((end) => end <= start);
    if (lane === -1) lane = laneEnd.length;
    laneEnd[lane] = visualEnd;
    return { row, start, end, lane };
  });
  return { cells, lanes: Math.max(laneEnd.length, 1) };
}

export function ScheduleResourceView({
  board,
  day,
  campus,
  mode,
  selected,
  busy,
  open,
}: {
  board: LessonScheduleBoard;
  day: string;
  campus: string;
  mode: ScheduleResourceMode;
  selected: string;
  busy: boolean;
  open: (id: string) => void;
}) {
  const columns = buildResources(board, day, campus, mode);
  const dayRows = board.lessons.filter((row) => row.day === day && (!campus || row.campus === campus));
  const rooms = new Set(columns.flatMap((column) => column.room ? [column.room.id] : []));
  const visibleBlocks = mode === 'rooms' ? (board.roomBlocks ?? []).filter((block) => rooms.has(block.room)) : [];
  const scope = day + '/' + mode + '/' + campus;
  const [expanded, setExpanded] = useState('');
  const [whole, setWhole] = useState('');
  const issuesOpen = expanded === scope || dayRows.some((r) => r.id === selected && !(mode === 'rooms' ? r.room : r.teacherId));
  const wholeDay = whole === scope;
  const pending = dayRows.filter((row) => !(mode === 'rooms' ? row.room : row.teacherId));
  const assigned = dayRows.filter((row) => mode === 'rooms' ? row.room : row.teacherId);
  const activity = [...assigned.map((row) => minutes(row.startsAt)), ...visibleBlocks.map((b) => minutes(b.startsAt))];
  const lastActivity = Math.max(...assigned.map((row) => minutes(row.endsAt ?? row.startsAt) + (row.endsAt ? 0 : 26)), ...visibleBlocks.map((b) => minutes(b.endsAt)));
  const firstHour = activity.length ? Math.max(0, Math.floor(Math.min(...activity)/60)*60-60) : 480;
  const lastHour = activity.length ? Math.min(1440, Math.ceil(lastActivity/60)*60+60) : 1320;
  const first = wholeDay ? 0 : firstHour;
  const last = wholeDay ? 1440 : lastHour;
  const hours = Array.from({ length: (last - first) / 60 }, (_, index) => first + index * 60);
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (viewport.current) viewport.current.scrollTop = wholeDay && matchMedia('(min-width: 768px)').matches
      ? firstHour * minuteHeight : 0;
  }, [scope, firstHour, wholeDay]);
  const label = mode === 'rooms' ? '호실별 시간표' : '강사별 시간표';
  const dateLabel = new Intl.DateTimeFormat('ko-KR',{ month:'long',day:'numeric',weekday:'short',timeZone:'Asia/Seoul' }).format(new Date(day + 'T12:00:00+09:00'));

  return (<>
    <div className={styles.overview}>
      <div className={styles.dayHeading}><CalendarDays size={17} aria-hidden="true" /><div><strong>{dateLabel}</strong><small>{campus || '전체 지점'} · {label}</small></div></div>
      <div className={styles.overviewStats}>
        <span><i data-tone="lesson" />배정 수업 <strong>{assigned.filter((r) => !r.cancelledAt).length}건</strong></span>
        {visibleBlocks.length > 0 && <span><i data-tone="closed" />휴실 <strong>{visibleBlocks.length}건</strong></span>}
        {pending.length > 0 && <button type="button" className={styles.issueToggle} aria-expanded={issuesOpen}
          onClick={() => setExpanded(issuesOpen ? '' : scope)}><AlertCircle size={14} aria-hidden="true" /> 미배정 {pending.length}건 <ChevronDown size={13} aria-hidden="true" /></button>}
      </div>
      {activity.length > 0 && <button type="button" className="button" aria-pressed={wholeDay} onClick={() => setWhole(wholeDay ? '' : scope)}>
        {wholeDay ? '일정 시간대만' : '하루 전체 보기'}
      </button>}
    </div>
    {issuesOpen && pending.length > 0 && <section aria-label="미배정 회차" className={styles.issues}>
      {pending.map((row) => <button key={row.id} type="button" className={styles.issue} data-resource-lesson={row.id}
        data-focus={'schedule-row-' + row.id} data-end-unknown={!row.endsAt}
        aria-label={row.className + ' · ' + row.startsAt + '–' + (row.endsAt ?? '종료 미정') + ' · ' + (row.cancelledAt ? '휴강' : '미배정') + ' 편성 열기'}
        onClick={() => open(row.id)}><span>{row.startsAt}</span><strong>{row.className}</strong><small>{row.cancelledAt ? '휴강' : row.endsAt ? '미배정' : '종료 미정'}</small></button>)}
    </section>}
    {!columns.length ? <State illustrated title={mode === 'rooms' ? '등록되거나 편성된 호실이 없습니다' : '표시할 강사가 없습니다'} /> : <div
      ref={viewport}
      className={'table-scroll ' + styles.scroll}
      role="region"
      aria-label={label}
      aria-busy={busy}
      tabIndex={0}
      style={{ '--time-height': ((last - first) * minuteHeight) + 'px', '--hour-height': (60 * minuteHeight) + 'px' } as CSSProperties}
    >
      <div className={styles.timeline}>
        <div className={styles.axis} aria-hidden="true">
          <div className={styles.header}>시각</div>
          {hours.map((minute) => <div key={minute} className={styles.tick}>{hourLabel(minute)}</div>)}
        </div>
        {columns.map((column) => {
          const { cells, lanes } = position(column.rows);
          const blocked = column.room ? visibleBlocks.filter((b) => b.room === column.room?.id) : [];
          const name = column.campus ? `${column.name} · ${column.campus}` : column.name;
          return (
            <section
              className={styles.column}
              key={column.key}
              aria-label={name}
              style={{ '--lanes': lanes } as CSSProperties}
            >
              <div className={styles.header}>
                <h2 className={styles.resourceName}><span title={name}>{column.name}</span>{(column.room || (!campus && column.campus)) &&
                  <small className={styles.roomMeta}>{[
                    column.room ? roomKind[column.room.kind] + ' · ' + column.room.capacity + '명' : '',
                    !campus ? column.campus : '',
                  ].filter(Boolean).join(' · ')}</small>}
                </h2>
                {column.room && <div className={styles.roomActions}><button type="button" className="text-button"
                  aria-label={name + ' 휴실 관리 열기'} data-focus={'schedule-block-' + column.room.id}
                  onClick={() => open('block:' + column.room!.id)}>휴실</button>
                <button type="button" className="text-button" aria-label={name + ' 정원 관리 열기'}
                  data-focus={'schedule-capacity-' + column.room.id} onClick={() => open('capacity:' + column.room!.id)}>정원</button>
                {column.room.kind !== 'classroom' && <button type="button" className="text-button"
                  aria-label={name + ' 좌석 배정 열기'} data-focus={'schedule-seats-' + column.room.id}
                  onClick={() => open('seat:' + column.room!.id)}>좌석</button>}
                </div>}
              </div>
              <div className={styles.slots}>
                {!cells.length && !blocked.length && <p className={styles.empty}>편성 없음</p>}
                {blocked.map((b) => <button key={b.id} type="button" className={styles.lesson + ' ' + styles.block}
                  data-compact="true" aria-label={b.startsAt + '–' + b.endsAt + ' 휴실 ' + b.note}
                  title={b.note} onClick={() => open('block:' + b.room)} style={{
                    '--slot-top': ((minutes(b.startsAt) - first) * minuteHeight) + 'px',
                    '--slot-height': (Math.max(26, (minutes(b.endsAt) - minutes(b.startsAt)) * minuteHeight)) + 'px',
                    '--lane': 0,
                  } as CSSProperties}><span className={styles.compactTime}>{b.startsAt}–{b.endsAt}</span><strong><DoorClosed size={12} aria-hidden="true" /> 휴실</strong></button>)}
                {cells.map(({ row, start, end, lane }) => {
                  const secondary = mode === 'rooms' ? row.teacherName || '강사 미배정' : row.room || '호실 미배정';
                  const time = row.startsAt + '–' + (row.endsAt ?? '종료 미정');
                  const compact = !row.endsAt || (end - start) * minuteHeight < 57;
                  const title = [row.className, row.cancelledAt ? '휴강' : row.kind, time, secondary].join(' · ');
                  return (
                    <button
                      type="button"
                      className={styles.lesson}
                      key={row.id}
                      data-focus={'schedule-row-' + row.id}
                      data-resource-lesson={row.id}
                      data-cancelled={!!row.cancelledAt}
                      data-kind={row.kind === '보강' ? 'makeup' : 'lesson'}
                      data-compact={compact}
                      data-end-unknown={!row.endsAt}
                      data-selected={row.id === selected}
                      title={title}
                      aria-label={title + ' 편성 열기'}
                      onClick={() => open(row.id)}
                      style={{
                        '--slot-top': ((start - first) * minuteHeight) + 'px',
                        '--slot-height': (Math.max(26, end - start) * minuteHeight) + 'px',
                        '--lane': lane,
                      } as CSSProperties}
                    >
                      {compact ? <>
                        <span className={styles.compactTime}>{row.endsAt ? time : row.startsAt}</span>
                        <strong>{row.className}</strong>
                        {row.cancelledAt && <span className={styles.eventMarker}>휴강</span>}
                        {!row.cancelledAt && !row.endsAt && <span className={styles.eventMarker}>종료 미정</span>}
                      </> : <>
                        <span className={styles.time}>{time}{row.cancelledAt ? ' · 휴강' : ''}</span>
                        <strong>{row.className} · {row.kind}</strong>
                        <span>{secondary}</span>
                      </>}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>}
  </>);
}
