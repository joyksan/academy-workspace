import { useLayoutEffect, useState, type ReactNode } from 'react';
import { evidenceKinds, evidenceStates, type StaffEvidence } from '../shared/evidence';
import { useResource } from './api';
import { DataSheet, SheetFillerCell } from './DataSheet';
import { RecordWorkspace } from './RecordWorkspace';
import { WorkFrame } from './WorkFrame';
import { ListLoadStatus, RecordSkeleton } from './ListLoading';
import { PageHeading } from './PageHeading';
import { StaffSelect } from './StaffSelect';
import { State } from './ui';
import {
  EvidenceAccess,
  EvidenceDecisionForm,
  EvidencePurge,
  EvidenceTakeover,
  EvidenceHistory,
  EvidenceSubmission,
  NewEvidence,
  type EvidenceDetail,
} from './EvidenceForms';
import type { Route, Navigate } from './navigation';
export function AdmissionsEvidenceDesk({
  prefix,
  version,
  route,
  go,
  restore,
  navigation,
}: {
  navigation: ReactNode;
  prefix: string;
  version: string;
  route: Route;
  go: Navigate;
  restore: (deferMissing?: boolean) => void;
}) {
  const base = prefix + '/evidence',
    id = route.record,
    [ver, setVer] = useState(0),
    [filter, setFilter] = useState('');
  const list = useResource<StaffEvidence[]>(base, version + '/' + ver),
    target = base + '/cases/' + id,
    detail = useResource<EvidenceDetail>(id && id !== 'new' ? target : null, version + '/' + ver);
  useLayoutEffect(() => {
    restore((!list.data && !list.error) || (!!id && id !== 'new' && !detail.data && !detail.error));
  }, [restore, id, list.data, list.error, detail.data, detail.error]);
  const open = (id: string) =>
    go(
      { ...route, record: id, full: false },
      { from: id === 'new' ? 'evidence-create' : 'evidence-' + id, target: 'work-detail' },
    );
  const close = () =>
    go(
      { ...route, record: '', full: false },
      { replace: true, target: id === 'new' ? 'evidence-create' : 'evidence-' + id },
    );
  const takeover = list.data?.find((r) => r.id === id && r.canTakeOver);
  const refresh = () => {
    void detail.refetch();
    void list.refetch();
  };
  return (
    <RecordWorkspace route={route} open={!!id} full={!!id && route.full}>
      <div className="desk-list" data-split-pane="list">
        <div className="school-page work-page sheet-page">
          <PageHeading
            title="입학·장학 증빙"
            status={<ListLoadStatus fetching={list.loading} ready={!!list.data} />}
            tools={
              <button className="primary" data-focus="evidence-create" onClick={() => open('new')}>
                서류 요청
              </button>
            }
          />
          {navigation}
          <div className="phase-toolbar">
            <div className="select-label">
              <span>제출 상태</span>
              <StaffSelect
                name="evidence-status"
                label="제출 상태"
                value={filter || 'all'}
                onChange={(value) => setFilter(value === 'all' ? '' : value)}
                options={[
                  { value: 'all', label: '전체' },
                  ...Object.entries(evidenceStates).map(([value, label]) => ({ value, label })),
                ]}
              />
            </div>
          </div>
          <DataSheet
            tableLabel="입학·장학 서류 목록"
            columns={[
              { key: 'student', label: '대상' },
              { key: 'title', label: '요청 서류' },
              { key: 'kind', label: '구분' },
              { key: 'due', label: '기한' },
              { key: 'state', label: '상태' },
            ]}
            pending={list.loading && !list.data}
            afterTable={
              list.error ? (
                <State kind="error"
                  title="증빙 목록을 불러오지 못했습니다"
                  action="다시 조회"
                  onAction={() => void list.refetch()}
                />
              ) : list.data && !list.data.some((x) => !filter || x.state === filter) ? (
                <State title="해당하는 서류가 없습니다" />
              ) : null
            }
          >
            {list.data
              ?.filter((x) => !filter || x.state === filter)
              .map((x) => (
                <tr key={x.id}>
                  <td>{x.name}</td>
                  <td>
                    <button
                      className="register-link"
                      data-focus={'evidence-' + x.id}
                      onClick={() => open(x.id)}
                    >
                      {x.title}
                    </button>
                  </td>
                  <td>{evidenceKinds[x.kind]}</td>
                  <td>{x.due ?? '미지정'}</td>
                  <td>{evidenceStates[x.state]}</td>
                  <SheetFillerCell />
                </tr>
              ))}
          </DataSheet>
        </div>
      </div>
      {id && (
        <div className="desk-panel" data-split-pane="detail">
          <WorkFrame
            title={id === 'new' ? '증빙 서류 요청' : '증빙 확인'}
            full={route.full}
            expand={() => go({ ...route, full: !route.full }, { edit: true })}
            close={close}
          >
            {id === 'new' ? (
              <NewEvidence
                {...{ base, version }}
                done={(id) => {
                  setVer((v) => v + 1);
                  go({ ...route, record: id }, { replace: true, target: 'work-detail' });
                }}
              />
            ) : takeover ? (
              <EvidenceTakeover base={target} record={takeover} refresh={refresh} />
            ) : detail.error ? (
              <State kind="error" title={detail.error.message} action="다시 조회" onAction={refresh} />
            ) : !detail.data ? (
              <RecordSkeleton />
            ) : (
              <section key={id}>
                <h3>
                  {detail.data.row.name} · {detail.data.row.title}
                </h3>
                <p>
                  {detail.data.row.requiredForm} · {evidenceStates[detail.data.row.state]} ·{' '}
                  {detail.data.row.version}판
                </p>
                <p>
                  제출 기한 {detail.data.row.due ?? '미지정'} · 파일 열람 종료{' '}
                  {detail.data.row.keepUntil ?? '미지정'}
                </p>
                <EvidenceHistory base={target} rows={detail.data.history} />
                <EvidenceSubmission
                  key={detail.data.row.version}
                  base={target}
                  row={detail.data.row}
                  staff
                  refresh={refresh}
                />
                {detail.data.row.canManage && (
                  <EvidenceAccess base={target} grants={detail.data.accounts} refresh={refresh} />
                )}
                {detail.data.custody.length > 0 && (
                  <details>
                    <summary>관리 인수 이력</summary>
                    <ul>
                      {detail.data.custody.map((c) => (
                        <li key={c.at}>
                          {c.previous} → {c.successor} · {c.reason}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                <EvidencePurge base={target} detail={detail.data} refresh={refresh} />
                <EvidenceDecisionForm
                  key={detail.data.decisions[0]?.version ?? 0}
                  base={target}
                  detail={detail.data}
                  refresh={refresh}
                />
              </section>
            )}
          </WorkFrame>
        </div>
      )}
    </RecordWorkspace>
  );
}
