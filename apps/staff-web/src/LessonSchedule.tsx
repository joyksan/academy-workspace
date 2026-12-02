import { useLayoutEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import type { LessonScheduleBoard, ScheduledLesson } from '../shared/lesson-schedule';
import { seoulDay } from '../shared/school';
import { useResource } from './api';
import { DataSheet, SheetFillerCell } from './DataSheet';
import { DispositionForm, ScheduleSeriesForm } from './ScheduleSeriesForm';
import { ScheduleForm, ScheduleHistory } from './LessonScheduleForm';
import { ListLoadStatus, RecordSkeleton } from './ListLoading';
import { PageHeading } from './PageHeading';
import { RecordWorkspace } from './RecordWorkspace';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';
import { ScheduleRoomCapacity } from './ScheduleRoomCapacity';
import { ScheduleRoomBlocks } from './ScheduleRoomBlocks';
import { ScheduleRoomForm } from './ScheduleRoomForm';
import { ScheduleResourceView } from './ScheduleResourceView';
import { WorkFrame } from './WorkFrame';
import { requestDraftLeave } from './useDraftLeave';
import type { Navigate, Route } from './navigation';
import { StudySeatWork } from './StudySeatWork';
import { State } from './ui';
import styles from './ScheduleResourceView.module.css';

interface ScheduleProps {
  prefix: string;
  version: string;
  route: Route;
  go: Navigate;
  restore: (deferMissing?: boolean) => void;
  notify: (message: string) => void;
}

const columns = [
  { key: 'class', label: '반 · 수업', width: 180, sticky: 'primary' as const },
  { key: 'time', label: '시간', width: 132 },
  { key: 'teacher', label: '담당 강사', width: 120 },
  { key: 'room', label: '강의실', width: 112 },
  { key: 'campus', label: '캠퍼스', width: 112 },
  { key: 'roster', label: '출결', width: 96 },
];
const rowFocus = (record: string) =>
  record === 'new' ? 'schedule-create' : record === 'series' ? 'schedule-series' : record === 'room-register' ? 'schedule-room-register' : record.startsWith('seat:') ? 'schedule-seats-' + record.slice(5) : record.startsWith('capacity:') ? 'schedule-capacity-' + record.slice(9) : record.startsWith('block:') ? 'schedule-block-' + record.slice(6) : 'schedule-row-' + record.replace(/^adjust:/,'');

export function LessonSchedule({ prefix, version, route, go, restore, notify }: ScheduleProps) {
  const day = route.day || seoulDay();
  const base = prefix + '/lesson-schedule';
  const weekly = route.tab === 'week';
  const mode = route.tab === 'rooms' || route.tab === 'teachers' ? route.tab : null;
  const board = useResource<LessonScheduleBoard>(base + '?day=' + day + (weekly || mode ? '&range=week' : '') + (mode === 'rooms' || route.record === 'room-register' ? '&resources=rooms' : ''), version, true);
  const campuses = [...new Set([...(board.data?.classes ?? []), ...(board.data?.lessons ?? []), ...(board.data?.roomRegistry?.rooms ?? [])].map((item) => item.campus))].sort((a, b) => a.localeCompare(b, 'ko'));
  const visibleLessons = board.data?.lessons.filter((row) => !weekly || (route.q !== '' && row.classId === route.q)) ?? [];
  const { record, full } = route;
  const adjusting=record.startsWith('adjust:');
  const series=record==='series';
  const selected = board.data?.lessons.find((row) => row.id === (adjusting?record.slice(7):record));
  const [reload, setReload] = useState(0);
  const creating = record === 'new';
  const closedRoom = record.startsWith('block:') ? record.slice(6) : '';
  const capacityRoom = record.startsWith('capacity:') ? record.slice(9) : '';
  const seatRoom = record.startsWith('seat:') ? record.slice(5) : '';
  const panel = !!record;
  const list = { ...route, day, record: '', selected: '', full: false };
  const attendance = { ...list, section: '', tab: '', q: '' };
  useLayoutEffect(() => {
    restore(!board.error);
  }, [board.data, board.error, record, restore]);
  function open(id: string,selectedDay=day) {
    go({ ...list, day:selectedDay, record: id }, { replace: panel, from: rowFocus(id), target: 'work-detail' });
  }
  function close() {
    if (
      history.state?.fromOrg === route.org &&
      history.state.fromAcademicList &&
      history.state.fromArea === 'attendance'
    ) {
      history.back();
      return;
    }
    go(list, { replace: true, target: rowFocus(record) });
  }
  function saved(id: string, savedDay: string) {
    void board.refetch();
    notify('수업 시간표를 저장했습니다.');
    go({ ...list, day: savedDay }, { replace: true, target: rowFocus(id) });
  }
  function openRoster(row: ScheduledLesson) {
    go(
      { ...attendance, day:row.day, selected: row.id },
      { from: 'schedule-roster-' + row.id, target: 'roster-heading' },
    );
  }
  const retry = () => void board.refetch();
  const failure = <State kind="error" title="시간표를 열 수 없습니다" action="다시 조회" onAction={retry} />;
  return (
    <div className="school-page sheet-page">
      {!(panel && full) && (
        <PageHeading
          title="시간표 편성"
          status={<ListLoadStatus fetching={board.loading} ready={!!board.data} />}
        />
      )}
      <RecordWorkspace route={route} open={panel} full={panel && full}>
        <section className="school-list sheet-surface" aria-label="시간표" data-split-pane="list">
          <div className={styles.scheduleToolbar}>
            <div className={styles.toolbarGroup} data-toolbar-controls aria-label="시간표 조회 조건" role="group">
              <StaffCalendar label="시간표 조회일" value={day} onChange={(picked) => {
                if (picked !== day) go({ ...list, day: picked }, { edit: !panel, replace: panel, target: 'heading' });
              }} />
              {mode && <StaffSelect label="시간표 지점" name="schedule-campus" disabled={!board.data}
                value={route.q ? 'campus:' + route.q : 'all'}
                options={[{ value:'all', label:'전체 지점' }, ...campuses.map((name) => ({ value:'campus:' + name, label:name }))]}
                onChange={(value) => go({ ...list, q:value === 'all' ? '' : value.slice(7) }, { edit:true, motion:false })} />}
            </div>
            <div className={styles.toolbarGroup} data-toolbar-controls aria-label="시간표 보기" role="group">
              {([['rooms', '호실별'], ['teachers', '강사별'], ['', '수업 목록']] as const).map(([key,label]) =>
                <button key={key} type="button" className="button" aria-pressed={route.tab === key}
                  onClick={() => { if (route.tab !== key) go({ ...list, day, tab:key, q: mode && (key === 'rooms' || key === 'teachers') ? route.q : '' }, { edit:!panel, motion:false }); }}>{label}</button>)}
            </div>
            <div className={styles.toolbarGroup + " " + styles.weeklyGroup} data-toolbar-controls aria-label="반별 일정" role="group">
              <button type="button" className="button" aria-pressed={weekly} onClick={() => {
                go({ ...list, tab:weekly ? 'rooms' : 'week', q:'' }, { edit:!panel, motion:false });
              }}>반별 주간 보기</button>
              {weekly && <StaffSelect label="주간 조회 반" name="schedule-week-class" value={route.q} placeholder="조회할 반 선택"
                options={(board.data?.classes ?? []).map((c) => ({ value:c.id,label:c.name + (c.campus ? ' · ' + c.campus : '') }))}
                onChange={(q) => go({ ...list,q },{ edit:true,motion:false })} />}
            </div>
            <div className={styles.toolbarActions + ' ' + styles.toolbarGroup} data-toolbar-controls aria-label="시간표 작업" role="group">
              {mode === 'rooms' && <button className="button" type="button" data-focus="schedule-room-register"
                disabled={!board.data || record === 'room-register'} onClick={() => open('room-register')}>공간 추가</button>}
              <button className="button" type="button" data-focus="schedule-series" disabled={!board.data || series}
                onClick={() => open('series')}>학기·특강 편성</button>
              <button type="button" className="primary" data-focus="schedule-create" disabled={!board.data || creating} onClick={() => open('new')}>
                <Plus size={14} aria-hidden />수업 추가
              </button>
            </div>
          </div>
          {mode === 'rooms' && board.data?.roomRegistry?.more && <p className="list-caption">등록 공간은 지점과 이름 순으로 200곳까지 표시합니다.</p>}
          {mode && board.data && !board.error ? (
            <ScheduleResourceView
              board={board.data}
              day={day}
              campus={route.q}
              mode={mode}
              busy={board.loading}
              selected={record.replace(/^adjust:/, '')}
              open={open}
            />
          ) : (
            <DataSheet
              columns={columns}
              tableClassName="academic-table"
              tableLabel="수업 시간표"
              tableBusy={board.loading}
              pending={!board.data && !board.error}
              afterTable={
                board.error ? (
                  failure
                ) : !visibleLessons.length && board.data ? (
                  <State title={weekly && !route.q ? "반을 선택하면 이번 주 일정이 나와요" : "편성된 수업이 없습니다"} />
                ) : null
              }
            >
              {visibleLessons.map((row) => (
                <tr key={row.id} data-selected={row.id === record}>
                  <td className="sheet-sticky-primary">
                    <button
                      type="button"
                      className="register-link"
                      data-focus={rowFocus(row.id)}
                      aria-current={row.id === record ? 'true' : undefined}
                      aria-label={row.className + ' ' + row.startsAt + ' 편성 열기'}
                      onClick={() => open(row.id,row.day)}
                    >
                      {row.className} · {row.cancelledAt ? '휴강' : row.kind}{row.seriesName && ' · '+row.seriesName}
                    </button>
                  </td>
                  <td>
                    {weekly && <span>{row.day} · </span>}{row.startsAt} – {row.endsAt ?? '미정'}
                  </td>
                  <td>{row.teacherName ?? '미배정'}</td>
                  <td>{row.room ?? '미배정'}</td>
                  <td>{row.campus}</td>
                  <td>
                    <button
                      type="button"
                      className="text-button"
                      data-focus={'schedule-roster-' + row.id}
                      aria-label={row.className + ' ' + row.startsAt + ' 출결 명부 열기'}
                      disabled={!!row.cancelledAt}
                      onClick={() => openRoster(row)}
                    >
                      명부 열기
                    </button>
                  </td>
                  <SheetFillerCell />
                </tr>
              ))}
            </DataSheet>
          )}
        </section>
        {panel && (
          <div className="registration-panel" data-split-pane="detail">
            <WorkFrame
              title={capacityRoom?'호실 정원 관리':closedRoom?'호실 휴실 관리':seatRoom?'자습 좌석 배정':record==='room-register'?'시간표 공간 추가':series?'학기·특강 편성':adjusting?'휴강·대체 처리':creating ? '수업 추가' : '수업 편성 변경'}
              full={full}
              close={close}
              expand={() => go({ ...route, full: !full }, { edit: true })}
            >
              <ListLoadStatus fetching={board.loading} ready={!!board.data} />
              {!board.data ? (
                board.error ? (
                  failure
                ) : (
                  <RecordSkeleton />
                )
              ) : capacityRoom ? (
                <ScheduleRoomCapacity key={capacityRoom + '/' + day} base={base} room={capacityRoom} day={day} version={version} refresh={retry} notify={notify} />
              ) : closedRoom ? (
                <ScheduleRoomBlocks key={closedRoom + '/' + day} base={base} room={closedRoom} day={day} version={version} refresh={retry} />
              ) : seatRoom ? (
                <StudySeatWork key={seatRoom + '/' + day} base={base} room={seatRoom} version={version} day={day} />
              ) : record==='room-register' ? (
                <ScheduleRoomForm base={base} board={board.data} campus={route.q} refresh={retry} saved={() => {
                  notify('공간을 등록했습니다.'); close();
                }} />
              ) : series ? (
                <ScheduleSeriesForm key={day} {...{base,day,saved}} board={board.data} refresh={retry}/>
              ) : !creating && !selected ? (
                <State
                  title="이 날짜에 해당 회차가 없습니다"
                  action="시간표로 돌아가기"
                  onAction={() => go(list, { replace: true, target: 'heading' })}
                />
              ) : (
                <>
                  {selected && (
                    <p>
                      {selected.className} · {selected.kind} · {selected.day} {selected.startsAt}
                      {selected.endsAt && ' – ' + selected.endsAt}
                    </p>
                  )}
                  {selected?.seriesName && <p>{selected.seriesName}</p>}
                  {selected?.replaces && <button className="text-button" onClick={()=>go({...list,day:selected.replaces!.day,record:selected.replaces!.id},{replace:true,target:'work-detail'})}>원 회차 열기 · {selected.replaces.day}</button>}
                  {selected?.cancelledAt ? (
                    <section aria-label="휴강 기록"><h3>휴강 기록</h3><p>{selected.dispositionReason} · {selected.dispositionActor} · {new Date(selected.cancelledAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}</p>
                    {selected.replacement && <button className="text-button" onClick={()=>go({...list,day:selected.replacement!.day,record:selected.replacement!.id},{replace:true,target:'work-detail'})}>대체 회차 열기 · {selected.replacement.day}</button>}</section>
                  ) : selected?.locked ? (
                    <p role="status">
                      업무 기록이 연결된 회차입니다. 출결 명부와 편성 이력을 확인할 수 있습니다.
                    </p>
                  ) : adjusting && selected ? (
                    <DispositionForm key={record} {...{base,selected,saved}} board={board.data} refresh={retry}/>
                  ) : (
                    <ScheduleForm
                      key={[day, record, reload].join('/')}
                      {...{ base, version, day, selected, saved }}
                      board={board.data}
                      refresh={retry}
                      reopen={() => {
                        const reset = () => setReload((n) => n + 1);
                        if (requestDraftLeave(reset)) reset();
                      }}
                    />
                  )}
                  {selected && <div className="schedule-secondary-actions">
                    {!selected.locked && !adjusting && <button className="button" onClick={()=>open('adjust:'+selected.id)}>휴강·대체 처리</button>}
                    <ScheduleHistory
                      key={selected.id}
                      base={base}
                      version={version}
                      lesson={selected.id}
                    />
                  </div>}
                </>
              )}
            </WorkFrame>
          </div>
        )}
      </RecordWorkspace>
    </div>
  );
}
