import { useLayoutEffect, useState } from 'react';
import {
  enrollmentActions,
  reviewBases,
  type EnrollmentBoardRow,
  type EnrollmentDetail,
} from '../shared/enrollment-operations';
import { seoulDay } from '../shared/school';
import { useResource } from './api';
import { DataSheet, SheetFillerCell } from './DataSheet';
import { EnrollmentPanel } from './EnrollmentOperationsForms';
import { ListLoadStatus, RecordSkeleton } from './ListLoading';
import { PageHeading } from './PageHeading';
import { RecordWorkspace } from './RecordWorkspace';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';
import { WorkFrame } from './WorkFrame';
import type { Navigate, Route } from './navigation';
import { State } from './ui';
import { requestDraftLeave } from './useDraftLeave';

interface Props {
  prefix: string;
  version: string;
  route: Route;
  go: Navigate;
  restore: (deferMissing?: boolean) => void;
  notify: (message: string) => void;
}
const columns = [
  { key: 'student', label: '학생 · 학번', width: 164, sticky: 'primary' as const },
  { key: 'class', label: '수강 반', width: 132 },
  { key: 'period', label: '수강 기간', width: 198 },
  { key: 'state', label: '최근 처리', width: 110 },
  { key: 'basis', label: '상담 근거 · 기한', width: 226 },
  { key: 'owner', label: '담당', width: 110 },
  { key: 'last', label: '최근 연락·완료', width: 128 },
];
const rowKey = (r: EnrollmentBoardRow) => r.student + '/' + r.classId + '/' + r.startsOn;
export function EnrollmentOperations({ prefix, version, route, go, restore, notify }: Props) {
  const day = route.day || seoulDay(),
    base = prefix + '/enrollment-operations';
  const [filter, setFilter] = useState('');
  const [period, setPeriod] = useState('');
  const [refresh, setRefresh] = useState(0);
  const board = useResource<EnrollmentBoardRow[]>(
    base + '?day=' + day + '&q=' + encodeURIComponent(route.q),
    version,
    true,
  );
  const selected = route.record;
  const detail = useResource<EnrollmentDetail>(
    selected ? base + '/' + encodeURIComponent(selected) + '?day=' + day : null,
    version,
    true,
  );
  const list = { ...route, section: 'continuity', day, record: '', selected: '', full: false };
  const rows = board.data?.filter((row) => {
    if (filter === 'due') return row.active && row.pendingReview && row.pendingReview <= day;
    if (filter === 'two') return row.active && row.secondLesson;
    if (filter === 'return') return row.paused && row.plannedReturn && row.plannedReturn <= day;
    return true;
  });
  useLayoutEffect(() => {
    restore(!board.error && !detail.error);
  }, [restore, board.data, board.error, detail.data, detail.error, selected]);
  function close() {
    if (
      history.state?.fromOrg === route.org &&
      (history.state?.fromArea === 'students' || history.state.fromWorkList)
    )
      history.back();
    else go(list, { replace: true, target: history.state?.returnFocus || 'heading' });
  }
  function openCourse(row: EnrollmentBoardRow) {
    const nextPeriod = row.classId + '/' + row.startsOn;
    const navigate = () =>
      go(
        { ...list, record: row.student },
        {
          from: 'course-' + rowKey(row),
          target: 'work-detail',
          onCommit: () => setPeriod(nextPeriod),
        },
      );
    if (row.student !== selected) navigate();
    else if (nextPeriod !== period && requestDraftLeave(navigate)) navigate();
  }
  async function saved() {
    notify('수강·상담 기록을 저장했습니다.');
    await Promise.all([board.refetch(), detail.refetch()]);
    setRefresh((n) => n + 1);
  }
  return (
    <RecordWorkspace route={route} open={!!selected} full={!!selected && route.full}>
      <div className="desk-list sheet-surface" data-split-pane="list">
        <PageHeading
          title="재원·상담 인계"
          status={<ListLoadStatus fetching={board.loading} ready={!!board.data} />}
        />
        <div className="learning-toolbar">
          <button
            className="text-button"
            onClick={() => go({ ...list, section: '', day: '', q: '' }, { target: 'heading' })}
          >
            상담 목록
          </button>
          <input
            type="search"
            aria-label="학생·반 검색"
            value={route.q}
            onChange={(e) => go({ ...list, q: e.target.value }, { edit: true })}
          />
          <StaffCalendar
            label="재원 조회일"
            value={day}
            onChange={(picked) => go({ ...list, day: picked }, { edit: true })}
          />
          <StaffSelect
            label="상담 대상"
            name="reviewScope"
            value={filter || 'all'}
            onChange={(v) => setFilter(v === 'all' ? '' : v)}
            options={[
              { value: 'all', label: '전체 수강' },
              { value: 'due', label: '상담 기한 도래' },
              { value: 'two', label: '정규 수업 2회 이수' },
              { value: 'return', label: '복귀 예정일 도래' },
            ]}
          />
        </div>
        <DataSheet
          columns={columns}
          tableLabel="수강·상담 대상"
          pending={!board.data && !board.error}
          tableBusy={board.loading}
          afterTable={
            board.error ? (
              <State kind="error"
                title="수강 목록을 열 수 없습니다"
                action="다시 조회"
                onAction={() => void board.refetch()}
              />
            ) : rows?.length === 0 ? (
              <State title="해당 수강이 없습니다" />
            ) : null
          }
        >
          {rows?.map((r) => (
            <tr
              key={rowKey(r)}
              data-selected={r.student === selected && period === r.classId + '/' + r.startsOn}
            >
              <td className="sheet-sticky-primary">
                <button
                  className="register-link"
                  data-focus={'course-' + rowKey(r)}
                  onClick={() => openCourse(r)}
                >
                  {r.name} · {r.student}
                </button>
              </td>
              <td>{r.className}</td>
              <td>
                {r.startsOn} ~ {r.endsOn ?? '계속'}
              </td>
              <td>{r.action ? enrollmentActions[r.action] : '등록'}</td>
              <td>
                {r.pendingReview && r.basis
                  ? reviewBases[r.basis] + ' · ' + r.pendingReview
                  : r.plannedReturn
                    ? '복귀 예정 · ' + r.plannedReturn
                    : r.secondLesson
                      ? '정규 2회 · ' + r.secondLesson
                      : '—'}
              </td>
              <td>{r.ownerName ?? '—'}</td>
              <td>
                {r.lastContact
                  ? new Date(r.lastContact).toLocaleDateString('ko-KR', {
                      timeZone: 'Asia/Seoul',
                    })
                  : '—'}
              </td>
              <SheetFillerCell />
            </tr>
          ))}
        </DataSheet>
      </div>
      {selected && (
        <div className="desk-panel" data-split-pane="detail">
          <WorkFrame
            title="학생 수강·상담"
            full={route.full}
            expand={() => go({ ...route, full: !route.full }, { edit: true })}
            close={close}
          >
            <ListLoadStatus fetching={detail.loading} ready={!!detail.data} />
            {detail.error && !detail.data ? (
              <State kind="error"
                title="학생 수강을 열 수 없습니다"
                action="다시 조회"
                onAction={() => void detail.refetch()}
              />
            ) : !detail.data ? (
              <RecordSkeleton />
            ) : (
              <EnrollmentPanel
                key={[version, selected, day, period].join('/')}
                refresh={refresh}
                base={base + '/' + encodeURIComponent(selected)}
                prefix={prefix}
                version={version}
                data={detail.data}
                day={day}
                initialPeriod={period}
                saved={saved}
                reload={() => void detail.refetch()}
              />
            )}
          </WorkFrame>
        </div>
      )}
    </RecordWorkspace>
  );
}
