import { PortalStudySeats } from './PortalStudySeats';
import { AdmissionsPortal } from './AdmissionsPortal';
import { useRef, useState } from 'react';
import {
  requestKinds,
  requestStates,
  type AcademicRequest,
  type ApplicantRole,
  type PortalProfile,
} from '../shared/academic-requests';
import type { ReportSnapshot } from '../shared/learning';
import type { PortalReport } from '../shared/portal';
import { send, useResource } from './api';
import { StaffSelect } from './StaffSelect';
import { ListLoadStatus, ListSkeleton } from './ListLoading';
import { LearningReportBody } from './LearningReportBody';
import { AcademicRequestForm, useRequestSave } from './AcademicRequestForm';

const seg = encodeURIComponent;
function PortalRequestCard({
  row,
  base,
  version,
  refresh,
  denied,
}: {
  row: AcademicRequest;
  base: string;
  version: string;
  refresh: () => void;
  denied: () => void;
}) {
  const [edit, setEdit] = useState(false),
    [cancel, setCancel] = useState(false);
  const editEntry = useRef<HTMLButtonElement>(null);
  const save = useRequestSave(() => {
    setCancel(false);
    refresh();
  }, denied);
  return (
    <li>
      <div>
        <strong>
          {requestKinds[row.kind]} · {row.day}
        </strong>
        <span>
          {requestStates[row.state]} · {row.version}판
        </span>
        <p>{row.reason}</p>
        {row.result && <p>처리 결과 · {row.result}</p>}
        {row.state === 'submitted' &&
          (edit ? (
            <>
              <AcademicRequestForm
                {...{
                  base,
                  version,
                  record: row,
                  denied,
                  onCancel: () => {
                    setEdit(false);
                    requestAnimationFrame(() => editEntry.current?.focus());
                  },
                  saved: () => {
                    setEdit(false);
                    refresh();
                  },
                }}
              />
            </>
          ) : (
            <div className="portal-actions">
              <button ref={editEntry} className="button" onClick={() => setEdit(true)}>
                정정
              </button>
              {cancel ? (
                <>
                  <button
                    className="button"
                    disabled={save.busy}
                    onClick={() =>
                      void save.write(base + '/requests/' + row.id, {
                        action: 'cancel',
                        expected: row.version,
                      })
                    }
                  >
                    {save.uncertain ? '저장 결과 확인' : '신청 취소 확정'}
                  </button>
                  <button
                    className="button"
                    disabled={save.busy || save.uncertain}
                    onClick={() => setCancel(false)}
                  >
                    신청 유지
                  </button>
                </>
              ) : (
                <button className="button" onClick={() => setCancel(true)}>
                  신청 취소
                </button>
              )}
            </div>
          ))}
        {save.error && <p role="alert">{save.error}</p>}
      </div>
    </li>
  );
}
function SelfReports({
  base,
  version,
  report,
  choose,
}: {
  base: string;
  version: string;
  report: string | null;
  choose: (id: string | null) => void;
}) {
  const list = useResource<PortalReport[]>(base + '/reports', version);
  const source = report ? base + '/reports/' + seg(report) : null;
  const detail = useResource<PortalReport & { snapshot: ReportSnapshot }>(source, version);
  if (report)
    return (
      <section className="card portal-card">
        <button className="button" onClick={() => choose(null)}>
          내 기록으로 돌아가기
        </button>
        {detail.error ? (
          <p role="alert">{detail.error.message}</p>
        ) : !detail.data ? (
          <ListSkeleton />
        ) : (
          <>
            <LearningReportBody snapshot={detail.data.snapshot} version={detail.data.version} />
            <a href={'/api' + source + '/pdf'} target="_blank" rel="noreferrer">
              내 리포트 PDF 열기
            </a>
          </>
        )}
      </section>
    );
  return (
    <section className="card portal-card">
      <h2>내 학습 리포트</h2>
      <ListLoadStatus fetching={list.loading} ready={!!list.data} />
      {list.error ? (
        <p role="alert">{list.error.message}</p>
      ) : list.data?.length === 0 ? (
        <p>발행된 리포트가 없습니다.</p>
      ) : (
        <ul className="portal-list">
          {list.data?.map((r) => (
            <li key={r.id}>
              {r.start} · {r.period === 'week' ? '주간' : '월간'} · {r.version}판{' '}
              <button className="button" onClick={() => choose(r.id)}>
                내 리포트 열기
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
function ApplicationList({
  base,
  version,
  denied,
}: {
  base: string;
  version: string;
  denied: () => void;
}) {
  const [create, setCreate] = useState(false);
  const createEntry = useRef<HTMLButtonElement>(null);
  const rows = useResource<AcademicRequest[]>(base + '/requests', version);
  return (
    <section className="card portal-card">
      <div className="portal-title">
        <h2>내 신청</h2>
        {!create && rows.data && (
          <button ref={createEntry} className="primary" onClick={() => setCreate(true)}>
            신청 작성
          </button>
        )}
      </div>
      <ListLoadStatus fetching={rows.loading} ready={!!rows.data} />
      {rows.error ? (
        <p role="alert">
          {rows.error.message}{' '}
          <button className="button" onClick={denied}>
            권한 다시 확인
          </button>
        </p>
      ) : !rows.data ? (
        <ListSkeleton />
      ) : (
        <>
          {create && (
            <>
              <AcademicRequestForm
                {...{
                  base,
                  version,
                  denied,
                  onCancel: () => {
                    setCreate(false);
                    requestAnimationFrame(() => createEntry.current?.focus());
                  },
                  saved: () => {
                    setCreate(false);
                    void rows.refetch();
                  },
                }}
              />
            </>
          )}
          {rows.data.length === 0 ? (
            <p>접수한 신청이 없습니다.</p>
          ) : (
            <ul className="portal-list">
              {rows.data.map((row) => (
                <PortalRequestCard
                  key={row.id}
                  {...{ row, base, version, denied, refresh: () => void rows.refetch() }}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
export function AcademicRequestsPortal({
  role,
  revision,
  search,
  navigate,
  denied,
}: {
  role: ApplicantRole;
  revision: number;
  search: URLSearchParams;
  navigate: (url: string) => void;
  denied: () => void;
}) {
  const profiles = useResource<PortalProfile[]>('/portal/academic/profiles/' + role, revision);
  const admissions = useResource<PortalProfile[]>('/portal/evidence/identities/' + role, revision);
  const available =
    profiles.data && admissions.data
      ? Array.from(
          new Map(
            [...profiles.data, ...admissions.data].map((p) => [p.org + '/' + p.student, p]),
          ).values(),
        )
      : null;
  const requested = search.has('org') || search.has('student');
  const selected = requested
    ? available?.find((p) => p.org === search.get('org') && p.student === search.get('student'))
    : available?.[0];
  const canRequest =
    !!selected &&
    profiles.data?.some((p) => p.org === selected.org && p.student === selected.student);
  const [code, setCode] = useState(''),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const url = (p: PortalProfile, report?: string | null) =>
    '/portal/?' +
    new URLSearchParams({
      as: role,
      org: p.org,
      student: p.student,
      ...(report ? { report } : {}),
    });
  const base = selected
    ? '/portal/academic/' + role + '/' + seg(selected.org) + '/' + seg(selected.student)
    : '';
  return (
    <>
      <a href="/portal/">보호자 포털로</a>
      <ListLoadStatus fetching={profiles.loading || admissions.loading} ready={!!available} />
      {profiles.error || admissions.error ? (
        <p role="alert">
          {(profiles.error ?? admissions.error)?.message}{' '}
          <button className="button" onClick={denied}>
            다시 조회
          </button>
        </p>
      ) : !available ? (
        <ListSkeleton />
      ) : (
        <>
          {role === 'student' && (
            <details open={!available.length}>
              <summary>학생 연결 코드 입력</summary>
              <form
                className="portal-edit"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (busy) return;
                  setBusy(true);
                  setMessage('');
                  try {
                    const claimed = await send<{ org: string; student: string }>(
                      '/portal/academic/claim',
                      { code: code.trim() },
                    );
                    setCode('');
                    await profiles.refetch();
                    navigate('/portal/?' + new URLSearchParams({ as: role, ...claimed }));
                  } catch (e) {
                    setMessage(e instanceof Error ? e.message : '학생 계정을 연결하지 못했습니다.');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <label>
                  일회용 연결 코드
                  <input
                    required
                    value={code}
                    autoComplete="off"
                    onChange={(e) => setCode(e.target.value)}
                  />
                </label>
                <button className="primary" disabled={busy}>
                  학생 계정 연결
                </button>
                <span role="status">{message}</span>
              </form>
            </details>
          )}
          {!!available.length && (
            <div className="portal-selector staff-field">
              <span>{role === 'student' ? '내 학원 선택' : '신청할 자녀 선택'}</span>
              <StaffSelect label={role === 'student' ? '내 학원 선택' : '신청할 자녀 선택'}
                name="request-profile" value={selected ? url(selected) : ''} placeholder="대상 선택"
                options={available.map((p) => ({ value: url(p), label: p.name + ' · ' + p.academy + ' · ' + p.student }))}
                onChange={navigate} />
            </div>
          )}
          {!selected ? (
            <p role="status">
              {role === 'guardian'
                ? '신청권이 있는 자녀가 없습니다.'
                : '현재 연결된 학생을 확인하세요.'}
            </p>
          ) : (
            <>
              {role === 'student' && (
                <SelfReports
                  key={base + '/reports'}
                  base={base}
                  version={String(revision)}
                  report={search.get('report')}
                  choose={(id) => navigate(url(selected, id))}
                />
              )}
              {role==='student' && canRequest && !search.has('report') && (
                <PortalStudySeats key={base+'/seats'} role="student" org={selected.org}
                  student={selected.student} revision={revision}/>
              )}
              {canRequest && !search.has('report') && (
                <ApplicationList key={base} {...{ base, version: String(revision), denied }} />
              )}
              {!search.has('report') && (
                <AdmissionsPortal
                  key={base + '/admissions'}
                  profile={selected}
                  role={role}
                  revision={revision}
                />
              )}
            </>
          )}
        </>
      )}
      <button className="button" onClick={denied}>
        신청 권한 다시 조회
      </button>
    </>
  );
}
