import type { PortalProfile } from '../shared/academic-requests';
import { useState } from 'react';
import {
  evidenceChannels,
  evidenceStates,
  type EvidenceCase,
  type EvidenceRole,
  type EvidenceRevision,
} from '../shared/evidence';
import { useResource } from './api';
import { ListLoadStatus, ListSkeleton } from './ListLoading';
import { EvidenceHistory, EvidenceSubmission } from './EvidenceForms';
import { PortalExamResults } from './ExamAccess';
import { StaffSelect } from './StaffSelect';
function Document({
  row,
  base,
  version,
  refresh,
  query,
}: {
  row: EvidenceCase & { name: string; academy: string };
  query: string;
  base: string;
  version: string;
  refresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const detail = useResource<{ row: EvidenceCase; history: EvidenceRevision[] }>(
    open ? base + query : null,
    version,
  );
  return (
    <li>
      <div>
        <strong>
          {row.title} · {row.name} · {row.academy}
        </strong>
        <span>
          {evidenceStates[row.state]} · {row.due ? '기한 ' + row.due : '기한 미지정'} ·{' '}
          {evidenceChannels[row.channel]}
        </span>
        <button className="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? '서류 닫기' : '제출·보완 열기'}
        </button>
        {open &&
          (detail.error ? (
            <p role="alert">
              {detail.error.message}{' '}
              <button className="button" onClick={refresh}>
                권한 다시 확인
              </button>
            </p>
          ) : !detail.data ? (
            <ListSkeleton />
          ) : (
            <>
              <p>{detail.data.row.requiredForm}</p>
              {detail.data.row.note && <p>{detail.data.row.note}</p>}
              <EvidenceHistory base={base} query={query} rows={detail.data.history} />
              <EvidenceSubmission
                key={detail.data.row.version}
                base={base}
                query={query}
                row={detail.data.row}
                staff={false}
                refresh={() => {
                  void detail.refetch();
                  refresh();
                }}
              />
            </>
          ))}
      </div>
    </li>
  );
}
export function AdmissionsPortal({
  role,
  revision,
  profile,
}: {
  role: EvidenceRole;
  revision: number;
  profile: PortalProfile;
}) {
  const query =
    '?' +
    new URLSearchParams({
      org: profile.org,
      [role === 'candidate' ? 'inquiry' : 'student']: profile.student,
    });
  const base = '/portal/evidence/' + role,
    rows = useResource<(EvidenceCase & { name: string; academy: string })[]>(
      base + query,
      revision,
    );
  return (
    <>
      <section className="card portal-card">
        <h2>입학·장학 제출 서류</h2>
        <ListLoadStatus fetching={rows.loading} ready={!!rows.data} />
        {rows.error ? (
          <p role="alert">
            {rows.error.message}{' '}
            <button className="button" onClick={() => void rows.refetch()}>
              다시 조회
            </button>
          </p>
        ) : !rows.data ? (
          <ListSkeleton />
        ) : !rows.data.length ? (
          <p>요청받은 서류가 없습니다.</p>
        ) : (
          <ul className="portal-list">
            {rows.data.map((row) => (
              <Document
                key={row.org + '/' + row.id}
                row={row}
                query={query}
                base={base + '/' + encodeURIComponent(row.org) + '/' + row.id}
                version={String(revision)}
                refresh={() => void rows.refetch()}
              />
            ))}
          </ul>
        )}
      </section>
      <PortalExamResults role={role} query={query} version={String(revision)} />
    </>
  );
}

export function CandidateAdmissionsPortal({
  revision,
  search,
  navigate,
}: {
  revision: number;
  search: URLSearchParams;
  navigate: (url: string) => void;
}) {
  const rows = useResource<PortalProfile[]>('/portal/evidence/identities/candidate', revision);
  const requested = search.has('org') || search.has('inquiry');
  const selected = requested
    ? rows.data?.find((x) => x.org === search.get('org') && x.student === search.get('inquiry'))
    : rows.data?.[0];
  const url = (p: PortalProfile) =>
    '/portal/?' + new URLSearchParams({ as: 'candidate', org: p.org, inquiry: p.student });
  return (
    <>
      <a href="/portal/">포털 선택으로</a>
      {rows.error ? (
        <button className="button" onClick={() => void rows.refetch()}>
          지원자 권한 다시 조회
        </button>
      ) : !rows.data ? (
        <ListSkeleton />
      ) : (
        <>
          <div className="portal-selector">
            <span>지원자 선택</span>
            <StaffSelect
              name="admissions-profile"
              label="지원자 선택"
              value={selected ? url(selected) : ''}
              placeholder="지원자 선택"
              disabled={!rows.data.length}
              options={rows.data.map((p) => ({ value: url(p), label: p.name + ' · ' + p.academy + ' · ' + p.student }))}
              onChange={navigate}
            />
          </div>
          {selected ? (
            <AdmissionsPortal
              key={url(selected)}
              role="candidate"
              revision={revision}
              profile={selected}
            />
          ) : (
            <p>연결된 입학 문의가 없습니다.</p>
          )}
        </>
      )}
    </>
  );
}
