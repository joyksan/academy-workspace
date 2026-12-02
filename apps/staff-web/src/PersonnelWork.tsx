import { requestDraftLeave } from './useDraftLeave';
import { useLayoutEffect, useRef, useState } from 'react';
import {
  personnelKinds,
  personnelStates,
  type PersonnelBoard,
  type PersonnelRow,
} from '../shared/personnel';
import { isCalendarDay, seoulDay } from '../shared/school';
import { send, useResource } from './api';
import { RecordWorkspace } from './RecordWorkspace';
import { WorkFrame } from './WorkFrame';
import { PageHeading } from './PageHeading';
import { DataSheet, SheetFillerCell } from './DataSheet';
import { ListLoadStatus, RecordSkeleton } from './ListLoading';
import { State } from './ui';
import type { Navigate, Route } from './navigation';
import { PersonnelForm, PersonnelDetail } from './PersonnelForms';
import { RecordActionMenu } from './RecordActionMenu';
import styles from './Personnel.module.css';

const titles: Record<string, string> = {
  new: '인사 신청',
  grant: '휴가 부여',
  delegate: '결재 위임',
  device: '기기 기록 접수',
};
export function PersonnelWork({
  prefix,
  version,
  route,
  go,
  restore,
}: {
  prefix: string;
  version: number | string;
  route: Route;
  go: Navigate;
  restore: (deferMissing?: boolean) => void;
}) {
  const [date, setDate] = useState(seoulDay),
    [inbox, setInbox] = useState(false),
    [rev, setRev] = useState(0);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    clockCommand = useRef({ type: '', id: '' });
  const base = prefix + '/personnel',
    scope = version + '/' + rev,
    board = useResource<PersonnelBoard>(base + '?day=' + date, scope);
  const record = route.record || '',
    mode = titles[record],
    detail = useResource<PersonnelRow>(record && !mode ? base + '/requests/' + record : null, scope);
  const list = { ...route, record: '', full: false },
    focus = (k: string) => 'personnel-' + k;
  const open = (id: string) => go({ ...list, record: id }, { from: focus(id), target: 'work-detail' }),
    close = () =>
      go(list, {
        replace: true,
        target: mode && record !== 'new' ? 'personnel-actions' : focus(record),
      });
  const refresh = () => setRev((n) => n + 1),
    done = () => {
      close();
      refresh();
    };
  useLayoutEffect(() => {
    restore(!board.error);
  }, [restore, board.data, board.error, record]);
  async function clock(direction: 'in' | 'out') {
    if (busy) return;
    if (clockCommand.current.type !== direction)
      clockCommand.current = { type: direction, id: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      await send(base + '/clocks/' + clockCommand.current.id, { direction }, 'PUT');
      clockCommand.current = { type: '', id: '' };
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : '기록하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }
  const data = board.data,
    rows = data?.requests.filter((r) =>
      inbox ? r.canReview && r.status === 'pending' : r.employee === data.actor,
    );
  return (
    <RecordWorkspace route={route} open={!!record} full={!!record && route.full}>
      <div data-split-pane="list" className="desk-list">
        <div className="school-page work-page sheet-page">
          <PageHeading
            title="근태·결재"
            status={<ListLoadStatus fetching={board.loading} ready={!!data} />}
          >
            <button
              type="button"
              disabled={!data}
              className="primary"
              data-focus={focus('new')}
              onClick={() => open('new')}
            >
              인사 신청
            </button>
            {data?.operator && (
              <RecordActionMenu
                label="인사 관리"
                focusKey="personnel-actions"
                go={go}
                actions={['grant', 'delegate', 'device'].map((id) => ({
                  label: titles[id],
                  route: { ...list, record: id },
                }))}
              />
            )}
          </PageHeading>
          <div className={styles.viewBar}>
            <div className={styles.views} role="group" aria-label="신청 목록 보기">
              <button type="button" aria-pressed={!inbox} onClick={() => setInbox(false)}>
                내 신청
              </button>
              {data?.operator && (
                <button type="button" aria-pressed={inbox} onClick={() => setInbox(true)}>
                  결재 대기
                </button>
              )}
            </div>
            <input
              type="date"
              className={styles.day}
              aria-label="근태 기준일"
              title="근태 기준일"
              value={date}
              onChange={(e) => {
                const next=e.target.value;
                if(isCalendarDay(next)&&next!==date) {
                  const apply=()=>{setDate(next);setError('');if(record)close();};
                  if(requestDraftLeave(apply))apply();
                }
              }}
            />
          </div>
          <div className={styles.clockBar}>
            <div className={styles.balance}>
              <span>
                {data
                  ? data.clocks
                      .map((c) => (c.direction === 'in' ? '출근 ' : '퇴근 ') + c.time)
                      .join(' / ') || '출퇴근 기록 없음'
                  : '출퇴근 기록 조회 중'}
              </span>
              {data?.effective && (
                <span>
                  확정 근무 · {data.effective.start} ~ {data.effective.end}
                </span>
              )}
              {data && (
                <span>휴가 잔여 {data.grants.reduce((sum, g) => sum + g.days - g.used, 0)}일</span>
              )}
            </div>
            {data && data.day === seoulDay() && (
              <div className={styles.clockActions}>
                {(['in', 'out'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() => void clock(t)}
                  >
                    {t === 'in' ? '출근 기록' : '퇴근 기록'}
                  </button>
                ))}
              </div>
            )}
          </div>
          {error && <p role="alert">{error}</p>}
          <DataSheet
            tableLabel="인사 신청 목록"
            columns={[
              { key: 'name', label: '신청', sticky: 'primary', width: 150 },
              { key: 'day', label: '대상일', width: 115 },
              { key: 'employee', label: '신청자', width: 106 },
              { key: 'reviewer', label: '결재 담당', width: 106 },
              { key: 'state', label: '상태', width: 88 },
            ]}
            pending={board.loading && !data}
            afterTable={
              board.error ? (
                <State kind="error"
                  title={board.error.message}
                  action="다시 조회"
                  onAction={() => void board.refetch()}
                />
              ) : data && !rows?.length ? (
                <State title={inbox ? '대기 중인 결재가 없습니다' : '이 달에 접수한 신청이 없습니다'} />
              ) : null
            }
          >
            {rows?.map((r) => (
              <tr key={r.id} data-selected={r.id === record}>
                <td className="sheet-sticky-primary">
                  <button className="register-link" data-focus={focus(r.id)} onClick={() => open(r.id)}>
                    {personnelKinds[r.kind]}
                  </button>
                </td>
                <td>{r.day}</td>
                <td>{r.name}</td>
                <td>{r.reviewerName}</td>
                <td>{personnelStates[r.status]}</td>
                <SheetFillerCell />
              </tr>
            ))}
          </DataSheet>
        </div>
      </div>
      {record && (
        <div className="desk-panel" data-split-pane="detail">
          <WorkFrame
            title={mode || (detail.data ? personnelKinds[detail.data.kind] : '신청 상세')}
            full={route.full}
            close={close}
            expand={() => go({ ...route, full: !route.full }, { edit: true })}
          >
            {!data ? (
              board.error ? (
                <State title={board.error.message} />
              ) : (
                <RecordSkeleton />
              )
            ) : mode ? (
              record === 'new' || data.operator ? (
                <PersonnelForm
                  key={record + '/' + date}
                  mode={record}
                  base={base}
                  board={data}
                  done={done}
                  refresh={refresh}
                />
              ) : (
                <State kind="denied" title="운영 담당 권한이 필요합니다" />
              )
            ) : detail.data ? (
              <PersonnelDetail
                key={record + '/' + detail.data.version}
                row={detail.data}
                base={base}
                board={data}
                done={done}
                refresh={refresh}
              />
            ) : detail.error ? (
              <State title={detail.error.message} />
            ) : (
              <RecordSkeleton />
            )}
          </WorkFrame>
        </div>
      )}
    </RecordWorkspace>
  );
}
