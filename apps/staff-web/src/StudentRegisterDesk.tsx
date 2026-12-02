import { useLayoutEffect } from 'react';
import { seoulDay } from '../shared/school';
import type {
  RegisterOptions,
  RegisterPreview,
  RegisterIssueDetail,
  RegisterStudent,
  RegisterRow,
} from '../shared/student-register';
import { useResource } from './api';
import { DataSheet, SheetFillerCell } from './DataSheet';
import { PageHeading } from './PageHeading';
import { ListLoadStatus, RecordSkeleton } from './ListLoading';
import { RecordWorkspace } from './RecordWorkspace';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';
import { WorkFrame } from './WorkFrame';
import type { WorkProps } from './WorkList';
import {
  RegisterSourceForm,
  RegisterIssueForm,
  RegisterDownload,
  RegisterPermissions,
  RegisterHistory,
} from './StudentRegisterForms';
import { State } from './ui';
const columns = [
  { key: 'name', label: '성명 · 등록번호', width: 160, sticky: 'primary' as const },
  { key: 'addr', label: '주소', width: 220 },
  { key: 'phone', label: '전화번호', width: 150 },
  { key: 'entered', label: '입원일', width: 118 },
  { key: 'left', label: '퇴원일', width: 118 },
  { key: 'missing', label: '확인할 항목', width: 160 },
];
function RegisterTable({
  rows,
  loading,
  pending,
  open,
  empty,
}: {
  rows: RegisterRow[];
  loading?: boolean;
  pending?: boolean;
  open?: (r: RegisterRow, focus: string) => void;
  empty?: string;
}) {
  return (
    <DataSheet
      tableLabel={open ? '기준일 수강생 대장' : '발급판 수강생 대장'}
      tableClassName="academic-table"
      columns={columns}
      tableBusy={loading}
      pending={pending}
      afterTable={empty ? <State title={empty} /> : null}
    >
      {rows.map((row, index) => (
        <tr key={JSON.stringify([row.student, row.admittedOn])}>
          <td className="sheet-sticky-primary">
            {open ? (
              <button
                className="register-link"
                data-focus={
                  'register-row-' +
                  row.student +
                  (rows[index - 1]?.student === row.student
                    ? '-' + (row.admittedOn ?? 'pending')
                    : '')
                }
                onClick={(e) => open(row, e.currentTarget.dataset.focus!)}
              >
                {row.name} · {row.registrationNumber || '등록번호 미입력'}
              </button>
            ) : (
              row.name + ' · ' + row.registrationNumber
            )}
          </td>
          <td>{row.address || '미입력'}</td>
          <td>{row.phone || '미입력'}</td>
          <td>{row.admittedOn || '미확인'}</td>
          <td>{row.leftOn ?? '—'}</td>
          <td>{row.missing.join(' · ') || '확인됨'}</td>
          <SheetFillerCell />
        </tr>
      ))}
    </DataSheet>
  );
}
export function StudentRegisterDesk({ prefix, version, route, go, restore, notify }: WorkProps) {
  const base = prefix + '/student-register',
    day = route.day || seoulDay(),
    classId = route.selected,
    subject = route.q,
    record = route.record;
  const options = useResource<RegisterOptions>(
    base + '/options' + (classId ? '?classId=' + encodeURIComponent(classId) : ''), version,
  ),
    canPrint = !!options.data?.canPrint;
  const preview = useResource<RegisterPreview>(
    options.data && classId
      ? base + '/preview?' + new URLSearchParams({ classId, day, subject })
      : null,
    version,
  );
  const profile = useResource<RegisterStudent>(
    options.data && record.startsWith('student:')
      ? base + '/students/' + encodeURIComponent(record.slice(8))
      : null,
    version,
  );
  const issued = useResource<RegisterIssueDetail>(
    options.data && record.startsWith('issue:')
      ? base + '/issues/' + encodeURIComponent(record.slice(6))
      : null,
    version,
  );
  const p = preview.data,
    rows = p?.snapshot.rows ?? [],
    incomplete = rows.filter((s) => s.missing.length).length;
  const list = { ...route, day, full: false, record: '' },
    ready = !!p?.snapshot.subject && !!rows.length && !incomplete;
  useLayoutEffect(() => {
    restore(!options.error && !profile.error && !issued.error && !preview.error);
  }, [
    restore,
    record,
    options.data,
    options.error,
    profile.data,
    profile.error,
    issued.data,
    issued.error,
    preview.data,
    preview.error,
  ]);
  function open(id: string, from: string) {
    go({ ...list, record: id }, { replace: !!record, from, target: 'work-detail' });
  }
  function close() {
    if (
      history.state?.fromOrg === route.org &&
      history.state.fromArea === route.area &&
      history.state.fromWorkList
    ) {
      history.back();
      return;
    }
    const target = record.startsWith('student:')
      ? 'register-row-' + record.slice(8)
      : record.startsWith('issue:')
        ? 'register-issued-' + record.slice(6)
        : record === 'permissions'
          ? 'register-permissions'
          : 'register-issue';
    go(list, { replace: true, target });
  }
  function reload() {
    void options.refetch();
    if (classId) void preview.refetch();
  }
  function sourceSaved() {
    reload();
    void notify('대장 원본을 저장했습니다.');
    close();
  }
  function issueSaved(id: string) {
    reload();
    void notify('수강생 대장을 발급했습니다.');
    go({ ...list, record: 'issue:' + id }, { replace: true, target: 'work-detail' });
  }
  const title =
    record === 'permissions'
      ? '대장 출력 권한'
      : record === 'publish'
        ? '수강생 대장 발급'
        : record.startsWith('student:')
          ? '학생 대장 원본'
          : '발급한 수강생 대장';
  return (
    <RecordWorkspace route={route} open={!!record} full={!!record && route.full}>
      <section className="school-list sheet-surface" data-split-pane="list">
        <PageHeading
          title="수강생 대장"
          status={
            <ListLoadStatus
              fetching={options.loading || preview.loading}
              ready={!!options.data && (!classId || !!p)}
            />
          }
        />
        <div className="learning-toolbar">
          <button
            className="text-button"
            onClick={() =>
              go({ ...list, section: '', selected: '', q: '', day: '' }, { target: 'heading' })
            }
          >
            학생 목록
          </button>
          <StaffCalendar
            label="대장 기준일"
            value={day}
            onChange={(d) => go({ ...list, day: d }, { edit: true })}
          />
          <StaffSelect
            name="registerClass"
            label="대장 반"
            value={classId || 'none'}
            disabled={!options.data}
            options={[
              { value: 'none', label: '반 선택' },
              ...(options.data?.classes ?? []).map((c) => ({
                value: c.id,
                label: c.name + ' · ' + c.campus,
              })),
            ]}
            onChange={(v) =>
              go({ ...list, selected: v === 'none' ? '' : v, q: '' }, { edit: true })
            }
          />
          <StaffSelect
            name="registerSubject"
            label="교습과목"
            value={subject || 'all'}
            disabled={!p}
            options={[
              { value: 'all', label: '반 전체 확인' },
              ...[...new Set([...(p?.subjects ?? []), ...(subject ? [subject] : [])])].map((v) => ({
                value: v,
                label: v,
              })),
            ]}
            onChange={(v) => go({ ...list, q: v === 'all' ? '' : v }, { edit: true })}
          />
          {canPrint && (
            <button
              className="button"
              onClick={() => open('permissions', 'register-permissions')}
              data-focus="register-permissions"
            >
              출력 권한
            </button>
          )}
        </div>
        {options.error || preview.error ? (
          <State kind="error" title="대장을 조회할 수 없습니다" action="다시 조회" onAction={reload} />
        ) : !classId ? (
          <State title="대장을 확인할 반을 선택하세요" />
        ) : (
          <>
            {p && (
              <div className="list-caption">
                <span>
                  {p.snapshot.className} · {subject || '반 전체'} · {rows.length}건
                  {incomplete > 0 && ' · 확인 필요 ' + incomplete + '건'}
                </span>
                {canPrint && (
                  <button
                    className="button"
                    data-focus="register-issue"
                    disabled={!ready}
                    onClick={() => open('publish', 'register-issue')}
                  >
                    {p.issues.length ? '정정판 작성' : '대장 발급'}
                  </button>
                )}
              </div>
            )}
            <RegisterTable
              rows={rows}
              loading={preview.loading}
              pending={!p}
              empty={p && !rows.length ? '기준일에 해당하는 학생이 없습니다' : undefined}
              open={(row, focus) => open('student:' + row.student, focus)}
            />
            {p && (
              <section className="list-caption" aria-label="발급 이력">
                <h3>발급 이력</h3>
                {p.issues.length ? (
                  p.issues.map((i) => (
                    <button
                      key={i.id}
                      className="text-button"
                      data-focus={'register-issued-' + i.id}
                      onClick={() => open('issue:' + i.id, 'register-issued-' + i.id)}
                    >
                      {i.version}판 · {i.reason} · {i.issuer}
                    </button>
                  ))
                ) : (
                  <span>
                    {subject
                      ? '발급 기록이 없습니다.'
                      : '교습과목을 선택하면 발급 이력을 확인할 수 있습니다.'}
                  </span>
                )}
              </section>
            )}
          </>
        )}
      </section>
      {!!record && (
        <div className="registration-panel" data-split-pane="detail">
          <WorkFrame
            title={title}
            full={route.full}
            close={close}
            expand={() => go({ ...route, full: !route.full }, { edit: true })}
          >
            {options.error ? (
              <State kind="denied" title="대장 열람 권한을 확인하세요" />
            ) : !options.data ? (
              <RecordSkeleton />
            ) : record === 'permissions' ? (
              canPrint ? (
                <RegisterPermissions
                  options={options.data}
                  base={base}
                  refresh={reload}
                  done={() => {
                    reload();
                    close();
                  }}
                />
              ) : (
                <State kind="denied" title="출력 권한이 필요합니다" />
              )
            ) : record === 'publish' ? (
              p && ready && canPrint ? (
                <RegisterIssueForm
                  key={p.digest}
                  preview={p}
                  base={base}
                  refresh={reload}
                  done={issueSaved}
                />
              ) : preview.loading ? (
                <RecordSkeleton />
              ) : (
                <State title="교습과목과 누락 항목을 확인하세요" />
              )
            ) : record.startsWith('student:') ? (
              profile.data ? (
                <>
                  <RegisterSourceForm
                    key={profile.data.id + '-' + profile.data.version}
                    src={profile.data}
                    base={base}
                    canPrint={canPrint}
                    done={sourceSaved}
                    refresh={() => {
                      reload();
                      void profile.refetch();
                    }}
                  />
                  <RegisterHistory
                    key={profile.data.id}
                    source
                    version={version}
                    base={base + '/students/' + encodeURIComponent(profile.data.id) + '/history'}
                  />
                </>
              ) : profile.error ? (
                <State kind="error"
                  title="학생 원본을 열 수 없습니다"
                  action="다시 조회"
                  onAction={() => void profile.refetch()}
                />
              ) : (
                <RecordSkeleton />
              )
            ) : issued.data ? (
              <>
                <p>
                  {issued.data.snapshot.className} · {issued.data.snapshot.subject} · 기준일{' '}
                  {issued.data.snapshot.day}
                </p>
                <p>
                  {issued.data.version}판 · {issued.data.issuer} ·{' '}
                  {new Date(issued.data.issuedAt).toLocaleString('ko-KR', {
                    timeZone: 'Asia/Seoul',
                  })}
                </p>
                <p>
                  {issued.data.reason} · {issued.data.snapshot.template}
                </p>
                {canPrint && (
                  <RegisterDownload
                    key={issued.data.id}
                    base={base}
                    issue={issued.data}
                    refresh={reload}
                  />
                )}
                <RegisterTable rows={issued.data.snapshot.rows} />
                {canPrint && (
                  <RegisterHistory
                    key={issued.data.id}
                    source={false}
                    version={version}
                    base={base + '/issues/' + issued.data.id + '/access'}
                  />
                )}
              </>
            ) : issued.error ? (
              <State kind="error"
                title="발급판을 열 수 없습니다"
                action="다시 조회"
                onAction={() => void issued.refetch()}
              />
            ) : (
              <RecordSkeleton />
            )}
          </WorkFrame>
        </div>
      )}
    </RecordWorkspace>
  );
}
