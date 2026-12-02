import { useLayoutEffect, useState } from 'react';
import {
  requestKinds,
  requestStates,
  requestChannels,
  type DeskRequest,
  type PortalBinding,
  type RequestInput,
} from '../shared/academic-requests';
import { useResource } from './api';
import { AcademicRequestForm, useRequestSave } from './AcademicRequestForm';
import { DataSheet, SheetFillerCell } from './DataSheet';
import { StaffSelect } from './StaffSelect';
import { ListLoadStatus, RecordSkeleton } from './ListLoading';
import { PageHeading } from './PageHeading';
import { RecordWorkspace } from './RecordWorkspace';
import { WorkFrame } from './WorkFrame';
import type { Navigate, Route } from './navigation';
import { State } from './ui';
import { useAdmissionsDraft } from './useAdmissionsDraft';

export function RequestStudentSelect({
  prefix,
  version,
  select,
}: {
  prefix: string;
  version: string;
  select: (s: PortalBinding) => void;
}) {
  const [input, setInput] = useState(''),
    [search, setSearch] = useState('');
  const students = useResource<PortalBinding[]>(
    prefix + '/students?q=' + encodeURIComponent(search),
    version,
  );
  return (
    <section>
      <form
        className="portal-actions"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(input.trim());
        }}
      >
        <label>
          학생 찾기
          <input
            type="search"
            maxLength={120}
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
        </label>
        <button className="button">학생 검색</button>
      </form>
      <ListLoadStatus fetching={students.loading} ready={!!students.data} />
      {students.error ? (
        <State kind="error"
          title="학생을 조회할 수 없습니다"
          action="다시 조회"
          onAction={() => void students.refetch()}
        />
      ) : students.data?.length === 0 ? (
        <p>조건에 맞는 학생이 없습니다.</p>
      ) : (
        <ul className="portal-list">
          {students.data?.map((s) => (
            <li key={s.student}>
              <button type="button" className="text-button" onClick={() => select(s)}>
                {s.name} · {s.student}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
function DeskDetail({
  base,
  org,
  version,
  record,
  done,
  denied,
}: {
  base: string;
  org: string;
  version: string;
  record: DeskRequest;
  done: () => void;
  denied: () => void;
}) {
  const [expected] = useState(record.version);
  const save = useRequestSave(() => {
    leaving.current = true;
    done();
  }, denied);
  const { draft, set, leaving, confirmation } = useAdmissionsDraft(
    {
      state: 'completed' as NonNullable<RequestInput['state']>,
      result: '',
      consultation: record.consultation ?? '',
    },
    save.busy,
  );
  const target = base + '/students/' + encodeURIComponent(record.student);
  const choices = useResource<{ id: string; day: string; title: string }[]>(
    record.kind === 'consultation' ? target + '/consultations' : null,
    version,
  );
  const history = useResource<{ revision: number; at: string; record: DeskRequest }[]>(
    base + '/' + record.id + '/history',
    version,
  );
  const student = encodeURIComponent(record.student),
    staff = '/s/' + encodeURIComponent(org);
  return (
    <>
      <p>
        {record.name} · {record.student} · {record.day} · {requestChannels[record.channel]}
      </p>
      <p>
        {requestKinds[record.kind]} · {requestStates[record.state]}
      </p>
      <p>{record.reason}</p>
      {record.result && <p>처리 결과 · {record.result}</p>}
      <p>
        {record.kind === 'absence' ? (
          <a
            href={
              staff +
              '/attendance/?' +
              new URLSearchParams({
                day: record.day,
                ...(record.lesson ? { lesson: record.lesson } : {}),
              })
            }
          >
            {record.lesson ? '출결 명부 열기' : '이 날짜 출결 열기'}
          </a>
        ) : (
          <a
            href={
              staff +
              '/consultations/?student=' +
              student +
              (record.consultation ? '&record=' + record.consultation : '&record=new')
            }
          >
            {record.consultation ? '연결된 상담 열기' : '이 학생 상담 작성'}
          </a>
        )}
      </p>
      {['submitted', 'accepted'].includes(record.state) && (
        <form
          className="phase-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save.write(target + '/requests/' + record.id, {
              action: 'process',
              expected,
              state: draft.state,
              result: draft.result.trim(),
              consultation: draft.consultation || null,
            });
          }}
        >
          <fieldset disabled={save.busy || save.uncertain || record.version !== expected}>
            <div className="staff-field">
              <span>처리 상태</span>
              <StaffSelect label="처리 상태" name="request-disposition" value={draft.state}
                disabled={save.busy || save.uncertain || record.version !== expected}
                options={[
                  ...(record.state === 'submitted' ? [{ value: 'accepted', label: '처리 중' }] : []),
                  { value: 'completed', label: '처리 완료' },
                  { value: 'declined', label: '반려' },
                ]}
                onChange={(state) => set({ ...draft, state: state as typeof draft.state })} />
            </div>
            {record.kind === 'consultation' && (
              <div className="staff-field">
                <span>연결할 상담</span>
                <StaffSelect label="연결할 상담" name="request-consultation" value={draft.consultation || 'none'}
                  disabled={save.busy || save.uncertain || record.version !== expected}
                  options={[
                    { value: 'none', label: '선택 안 함' },
                    ...(choices.data?.map((c) => ({ value: c.id, label: c.day + ' · ' + (c.title || '상담') })) ?? []),
                  ]}
                  onChange={(value) => set({ ...draft, consultation: value === 'none' ? '' : value })} />
              </div>
            )}
            <label>
              공개할 처리 결과
              <textarea
                required
                maxLength={1000}
                value={draft.result}
                onChange={(e) => set({ ...draft, result: e.target.value })}
              />
            </label>
          </fieldset>
          {save.error && <p role="alert">{save.error}</p>}
          {confirmation}
          <button
            className="primary"
            disabled={
              save.busy ||
              !!confirmation ||
              (!save.uncertain && (!draft.result.trim() || expected !== record.version))
            }
          >
            {save.uncertain ? '저장 결과 확인' : '처리 저장'}
          </button>
        </form>
      )}
      <details>
        <summary>신청 이력</summary>
        {history.error ? (
          <button className="button" onClick={() => void history.refetch()}>
            이력 다시 조회
          </button>
        ) : (
          <ol>
            {history.data?.map((h) => (
              <li key={h.revision}>
                {h.revision}판 · {requestStates[h.record.state]} · {h.record.reason}
                {h.record.result && ' · ' + h.record.result}
              </li>
            ))}
          </ol>
        )}
      </details>
    </>
  );
}
export function AcademicRequestsDesk({
  org,
  version,
  route,
  go,
  restore,
}: {
  org: string;
  version: string;
  route: Route;
  go: Navigate;
  restore: (deferMissing?: boolean) => void;
}) {
  const base = '/school/' + encodeURIComponent(org) + '/academic-requests';
  const [rev, setRev] = useState(0),
    [student, setStudent] = useState<PortalBinding | null>(null);
  const scope = version + '/' + rev,
    board = useResource<DeskRequest[]>(base, scope);
  const id = route.record,
    panel = !!id,
    list = { ...route, record: '', selected: '', full: false };
  const row = board.data?.find((r) => r.id === id),
    create = id === 'new';
  const focus = (id: string) => (id === 'new' ? 'request-create' : 'request-' + id);
  useLayoutEffect(() => {
    restore(!board.error);
  }, [board.data, board.error, restore, id]);
  function open(id: string) {
    setStudent(null);
    go({ ...list, record: id }, { from: focus(id), target: 'work-detail' });
  }
  function close() {
    go(list, { replace: true, target: focus(id) });
  }
  function done() {
    close();
    setRev((r) => r + 1);
  }
  return (
    <RecordWorkspace route={route} open={panel} full={panel && route.full}>
      <div className="desk-list" data-split-pane="list" aria-label="신청 목록">
        <div className="school-page work-page sheet-page">
          <PageHeading
            title="학생·보호자 신청"
            status={<ListLoadStatus fetching={board.loading} ready={!!board.data} />}
          />
          <div className="list-caption academic-view-tools">
            <button className="text-button" onClick={() => go({ ...list, section: '' })}>
              상담 목록
            </button>
            <button
              className="primary"
              data-focus="request-create"
              disabled={!board.data}
              onClick={() => open('new')}
            >
              전화·방문 접수
            </button>
          </div>
          <DataSheet
            tableLabel="학생·보호자 신청 목록"
            columns={[
              { key: 'student', label: '학생', sticky: 'primary', width: 150 },
              { key: 'kind', label: '신청 종류' },
              { key: 'day', label: '대상일' },
              { key: 'received', label: '접수 시각', width: 180 },
              { key: 'state', label: '상태' },
              { key: 'channel', label: '경로' },
            ]}
            pending={board.loading && !board.data}
            afterTable={
              board.error ? (
                <State kind="error"
                  title="신청 목록을 열 수 없습니다"
                  action="다시 조회"
                  onAction={() => void board.refetch()}
                />
              ) : board.data?.length === 0 ? (
                <State title="접수된 신청이 없습니다" />
              ) : null
            }
          >
            {board.data?.map((r) => (
              <tr key={r.id} data-selected={r.id === id}>
                <td className="sheet-sticky-primary">
                  <button
                    className="register-link"
                    data-focus={focus(r.id)}
                    onClick={() => open(r.id)}
                  >
                    {r.name} · {r.student}
                  </button>
                </td>
                <td>{requestKinds[r.kind]}</td>
                <td>{r.day}</td>
                <td>{new Date(r.createdAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}</td>
                <td>{requestStates[r.state]}</td>
                <td>{requestChannels[r.channel]}</td>
                <SheetFillerCell />
              </tr>
            ))}
          </DataSheet>
        </div>
      </div>
      {panel && (
        <div className="desk-panel" data-split-pane="detail">
          <WorkFrame
            title={create ? '전화·방문 접수' : '신청 처리'}
            full={route.full}
            close={close}
            expand={() => go({ ...route, full: !route.full }, { edit: true })}
          >
            {!board.data ? (
              board.error ? (
                <State title="신청을 열 수 없습니다" />
              ) : (
                <RecordSkeleton />
              )
            ) : create ? (
              student ? (
                <>
                  <p>
                    {student.name} · {student.student}
                  </p>
                  <AcademicRequestForm
                    key={student.student}
                    staff
                    base={base + '/students/' + encodeURIComponent(student.student)}
                    version={scope}
                    saved={done}
                    denied={() => setRev((v) => v + 1)}
                  />
                </>
              ) : (
                <RequestStudentSelect prefix={base} version={scope} select={setStudent} />
              )
            ) : row ? (
              <DeskDetail
                key={row.id}
                {...{
                  base,
                  org,
                  version: scope,
                  record: row,
                  done,
                  denied: () => setRev((v) => v + 1),
                }}
              />
            ) : (
              <State title="신청을 찾을 수 없습니다" />
            )}
          </WorkFrame>
        </div>
      )}
    </RecordWorkspace>
  );
}
