import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type {
  MakeupBoard,
  MakeupInput,
  MakeupMode,
  MakeupRevision,
  MakeupRow,
  MakeupStatus,
  MakeupTarget,
} from '../shared/makeup';
import { attendanceLabels } from '../shared/school';
import { ApiError, isAccessDenied, send, useResource } from './api';
import { DataSheet, SheetFillerCell } from './DataSheet';
import { ListLoadStatus, RecordSkeleton } from './ListLoading';
import { PageHeading } from './PageHeading';
import { RecordWorkspace } from './RecordWorkspace';
import { StaffSelect } from './StaffSelect';
import { WorkFrame } from './WorkFrame';
import { State } from './ui';
import { useAdmissionsDraft } from './useAdmissionsDraft';
import { requestDraftLeave } from './useDraftLeave';
import type { Navigate, Route } from './navigation';

const modes = { session: '대면 보강', materials: '자료 제공' } satisfies Record<MakeupMode, string>;
const states = { planned: '준비', completed: '완료', cancelled: '취소' } satisfies Record<
  MakeupStatus,
  string
>;
const columns = [
  { key: 'student', label: '학생', sticky: 'primary' as const, width: 170 },
  { key: 'original', label: '원 수업 출결', width: 110 },
  { key: 'mode', label: '보강 방식', width: 110 },
  { key: 'status', label: '처리 상태', width: 108 },
  { key: 'target', label: '대상 회차', width: 200 },
];

function targetLabel(target: MakeupTarget) {
  return target.day + ' ' + target.startsAt + ' · ' + target.className + ' · ' + target.room;
}

type DeskProps = {
  prefix: string;
  version: string;
  route: Route;
  go: Navigate;
  restore: (deferMissing?: boolean) => void;
  notify: (message: string) => void;
};

export function MakeupDesk({ prefix, version, route, go, restore, notify }: DeskProps) {
  const base = prefix + '/makeups/' + encodeURIComponent(route.selected);
  const board = useResource<MakeupBoard>(base, version, true);
  const [loadDraft, setLoadDraft] = useState(0);
  const row = board.data?.rows.find((person) => person.student === route.record);
  const list = { ...route, record: '', full: false };
  const focus = (id: string) => 'makeup-' + id;
  function close(id: string) {
    go(list, { replace: true, target: focus(id) });
  }
  function backToRoster() {
    if (
      history.state?.fromArea === 'attendance' &&
      history.state?.fromOrg === route.org &&
      !route.record
    ) {
      history.back();
    } else {
      go({ ...list, section: '' }, { replace: true, target: 'roster-makeup' });
    }
  }
  useLayoutEffect(() => {
    restore(!board.error);
  }, [board.data, board.error, restore, route.record]);
  const failure = (
    <State kind="error"
      title="보강 명부를 불러오지 못했습니다"
      action="다시 조회"
      onAction={() => void board.refetch()}
    />
  );
  return (
    <div className="school-page sheet-page">
      {!route.full && (
        <PageHeading
          title="결석 보강"
          status={<ListLoadStatus fetching={board.loading} ready={!!board.data} />}
        />
      )}
      <RecordWorkspace route={route} open={!!route.record} full={!!route.record && route.full}>
        <section
          className="school-list sheet-surface"
          data-split-pane="list"
          aria-label="결석 보강 명부"
        >
          <div className="list-caption academic-view-tools">
            <button type="button" className="text-button" onClick={backToRoster}>
              원 수업 명부
            </button>
            {board.data && (
              <span>
                {board.data.day} {board.data.startsAt} · {board.data.lessonName}
              </span>
            )}
          </div>
          <DataSheet
            columns={columns}
            tableLabel="결석 보강 명부"
            tableClassName="academic-table"
            tableBusy={board.loading}
            pending={!board.data && !board.error}
            afterTable={
              board.error ? (
                failure
              ) : board.data && !board.data.rows.length ? (
                <State title="보강을 처리할 학생이 없습니다" />
              ) : null
            }
          >
            {board.data?.rows.map((r) => {
              const target = board.data?.targets.find((item) => item.id === r.targetLesson);
              return (
                <tr key={r.student} data-selected={route.record === r.student}>
                  <td className="sheet-sticky-primary">
                    <button
                      type="button"
                      className="register-link"
                      data-focus={focus(r.student)}
                      onClick={() =>
                        go(
                          { ...list, record: r.student },
                          {
                            replace: !!route.record,
                            from: focus(r.student),
                            target: 'work-detail',
                          },
                        )
                      }
                    >
                      {r.name} · {r.student}
                    </button>
                  </td>
                  <td>{attendanceLabels[r.absenceStatus]}</td>
                  <td>{r.mode ? modes[r.mode] : '미선택'}</td>
                  <td>{r.status ? states[r.status] : '미처리'}</td>
                  <td>{target ? targetLabel(target) : '—'}</td>
                  <SheetFillerCell />
                </tr>
              );
            })}
          </DataSheet>
        </section>
        {route.record && (
          <div className="registration-panel" data-split-pane="detail">
            <WorkFrame
              title="학생 보강"
              full={route.full}
              expand={() => go({ ...route, full: !route.full }, { edit: true })}
              close={() => close(route.record)}
            >
              {!board.data ? (
                board.error ? (
                  failure
                ) : (
                  <RecordSkeleton />
                )
              ) : !row ? (
                <State
                  title="이 수업에서 학생 보강을 열 수 없습니다"
                  action="보강 명부로"
                  onAction={() => close(route.record)}
                />
              ) : (
                <MakeupForm
                  key={row.student + '/' + loadDraft}
                  base={base}
                  version={version}
                  board={board.data}
                  row={row}
                  refresh={() => void board.refetch()}
                  reload={() => {
                    const reset = () => setLoadDraft((n) => n + 1);
                    if (requestDraftLeave(reset)) reset();
                  }}
                  saved={() => {
                    notify('학생 보강을 저장했습니다.');
                    close(row.student);
                  }}
                />
              )}
            </WorkFrame>
          </div>
        )}
      </RecordWorkspace>
    </div>
  );
}

interface MakeupFormProps {
  base: string;
  version: string;
  board: MakeupBoard;
  row: MakeupRow;
  refresh: () => void;
  reload: () => void;
  saved: () => void;
}

function MakeupForm({ base, version, board, row, refresh, reload, saved }: MakeupFormProps) {
  const path = base + '/students/' + encodeURIComponent(row.student);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [unknown, setUnknown] = useState(false);
  const [denied, setDenied] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const revisions = useResource<MakeupRevision[]>(showHistory ? path + '/history' : null, version);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const command = useRef({ intent: '', key: '' });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { draft, set, confirmation, leaving } = useAdmissionsDraft(
    {
      mode: row.mode ?? '',
      status: row.status ?? 'planned',
      targetLesson: row.targetLesson ?? '',
      note: row.note,
      expected: row.version,
    },
    busy,
  );
  const stale = row.version !== draft.expected;
  const valid =
    !!draft.mode &&
    (draft.mode !== 'session' || !!draft.targetLesson) &&
    (draft.status !== 'cancelled' || row.version > 0);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current || !draft.mode || !valid || (!unknown && stale) || confirmation) return;
    const body: MakeupInput = {
      mode: draft.mode as MakeupMode,
      status: draft.status,
      targetLesson: draft.mode === 'session' ? draft.targetLesson : null,
      note: draft.note.trim(),
      expected: draft.expected,
    };
    const intent = JSON.stringify(body);
    if (command.current.intent !== intent) command.current = { intent, key: crypto.randomUUID() };
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await send(path + '/commands/' + command.current.key, body, 'PUT');
      if (mounted.current) {
        leaving.current = true;
        saved();
      }
    } catch (e) {
      if (!mounted.current) return;
      if (isAccessDenied(e)) {
        setDenied(true);
        refresh();
      } else if (!(e instanceof ApiError) || e.status >= 500) {
        setUnknown(true);
        setError('저장 결과를 확인할 수 없습니다. 같은 요청으로 다시 확인하세요.');
      } else {
        setUnknown(false);
        setError(e.message);
        if (e.status === 409) refresh();
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  if (denied || isAccessDenied(revisions.error))
    return <State title="학생 보강을 열 수 없습니다" />;
  return (
    <>
      <h3>
        {row.name} · {row.student}
      </h3>
      <p>
        {board.day} {board.startsAt} · {board.lessonName} · {attendanceLabels[row.absenceStatus]}
      </p>
      <form className="phase-form" onSubmit={save}>
        {stale && !unknown && (
          <p role="alert">
            보강 기록이 변경됐습니다.{' '}
            <button type="button" className="text-button" onClick={reload}>
              최신 기록 열기
            </button>
          </p>
        )}
        <fieldset disabled={busy || unknown || !!confirmation}>
          <label>
            보강 방식
            <StaffSelect
              name="makeupMethod"
              label="보강 방식"
              value={draft.mode || 'none'}
              options={[
                { value: 'none', label: '방식 선택' },
                ...Object.entries(modes).map(([value, label]) => ({ value, label })),
              ]}
              onChange={(value) =>
                set({
                  ...draft,
                  mode: value === 'none' ? '' : (value as MakeupMode),
                  targetLesson: '',
                })
              }
            />
          </label>
          {draft.mode === 'session' && (
            <label>
              보강 회차
              <StaffSelect
                name="makeupTarget"
                label="보강 회차"
                value={draft.targetLesson || 'none'}
                options={[
                  { value: 'none', label: '회차 선택' },
                  ...board.targets.map((t) => ({
                    value: t.id,
                    label: targetLabel(t) + ' · ' + t.booked + '/' + t.capacity + '명',
                  })),
                ]}
                onChange={(id) => set({ ...draft, targetLesson: id === 'none' ? '' : id })}
              />
            </label>
          )}
          <label>
            처리 상태
            <StaffSelect
              name="makeupState"
              label="처리 상태"
              value={draft.status}
              options={Object.entries(states)
                .filter(([key]) => key !== 'cancelled' || row.version > 0)
                .map(([value, label]) => ({ value, label }))}
              onChange={(value) => set({ ...draft, status: value as MakeupStatus })}
            />
          </label>
          <label>
            처리 메모
            <textarea
              maxLength={500}
              value={draft.note}
              onChange={(e) => set({ ...draft, note: e.target.value })}
            />
          </label>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        {confirmation}
        <button
          className="primary"
          type="submit"
          disabled={busy || !!confirmation || (!unknown && (!valid || stale))}
        >
          {busy ? '저장 중' : unknown ? '저장 결과 확인' : '보강 저장'}
        </button>
      </form>
      {row.version > 0 && (
        <section>
          <button
            type="button"
            className="button"
            aria-expanded={showHistory}
            onClick={() => setShowHistory(!showHistory)}
          >
            보강 이력
          </button>
          {showHistory &&
            (revisions.error ? (
              <State kind="error"
                title="보강 이력을 불러오지 못했습니다"
                action="다시 조회"
                onAction={() => void revisions.refetch()}
              />
            ) : !revisions.data ? (
              <RecordSkeleton />
            ) : (
              <ol className="exam-entries">
                {revisions.data.map((r) => {
                  const target = board.targets.find((t) => t.id === r.targetLesson);
                  return (
                    <li key={r.version}>
                      <strong>
                        {r.version}차 · {modes[r.mode]} · {states[r.status]}
                      </strong>
                      <span>
                        {r.actorName} ·{' '}
                        {new Date(r.at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}
                      </span>
                      {target && <span>{targetLabel(target)}</span>}
                      <span>{r.note}</span>
                    </li>
                  );
                })}
              </ol>
            ))}
        </section>
      )}
    </>
  );
}
