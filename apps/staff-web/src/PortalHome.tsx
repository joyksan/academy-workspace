'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PortalChild, PortalHousehold, PortalInvoice, PortalReport } from '../shared/portal';
import type { ReportSnapshot } from '../shared/learning';
import { won } from '../shared/billing';
import { AccessEntry } from './AccessEntry';
import { ApiError, api, send, useResource } from './api';
import { CandidateAdmissionsPortal } from './AdmissionsPortal';
import { AcademicRequestsPortal } from './AcademicRequestsPortal';
import { StaffSelect } from './StaffSelect';
import { PortalShuttle } from './PortalShuttle';
import { PortalStudySeats } from './PortalStudySeats';
import { PortalCertificates } from './PortalCertificates';
import { LearningReportBody } from './LearningReportBody';
import { ListSkeleton, ListLoadStatus } from './ListLoading';
import { State } from './ui';
import { useTheme } from './useTheme';
import { requestCardPayment } from './testCheckout';
import '../app/portal.css';

const segment = encodeURIComponent;
export const childPath = (org: string, child: string) =>
  '/portal/' + segment(org) + '/children/' + segment(child);
const selectionUrl = (child: PortalChild, extra?: { report: string } | { invoice: string }) =>
  '/portal/?' + new URLSearchParams({ org: child.org, child: child.student, ...extra });
type Navigate = (url: string) => void;
function Retry({ text, retry }: { text: string; retry: () => void }) {
  return <State kind="error" title={text} action="다시 조회" onAction={retry} />;
}
function Loading({ title }: { title: string }) {
  return (
    <section aria-label={title} aria-busy="true">
      <ListLoadStatus fetching ready={false} />
      <ListSkeleton />
    </section>
  );
}
function Login({
  done,
  student,
  candidate,
}: {
  done: () => void;
  student: boolean;
  candidate: boolean;
}) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await send('/auth/sign-in/email', {
        email: String(form.get('email')).trim(),
        password: form.get('password'),
        rememberMe: false,
      });
      done();
    } catch (e) {
      setError(e instanceof ApiError && e.status === 401 ? '이메일과 비밀번호를 확인해 주세요.' :
        e instanceof Error ? e.message : '로그인하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  }
  return <AccessEntry title={candidate ? '입학 지원자 로그인' : student ? '학생 로그인' : '보호자 로그인'}
    description={candidate ? '입학 지원 현황을 확인하려면 지원자 계정으로 로그인하세요.' :
      student ? '내 학습 기록을 확인하려면 학생 계정으로 로그인하세요.' :
        '연결된 자녀의 기록을 확인하려면 보호자 계정으로 로그인하세요.'}
    emailLabel="계정 이메일" busy={busy} error={error} onSubmit={(e) => void login(e)}
    routes={[
      ...(!student ? [{href:'/portal/?as=student',label:'학생 포털'}] : []),
      ...(student || candidate ? [{href:'/portal/',label:'보호자 포털'}] : []),
      ...(!candidate ? [{href:'/portal/?as=candidate',label:'입학 지원자 포털'}] : []),
      {href:'/',label:'직원 로그인'},
    ]}
  />;
}
function Report({ path, revision, close }: { path: string; revision: string; close: () => void }) {
  const report = useResource<PortalReport & { snapshot: ReportSnapshot }>(path, revision);
  return (
    <section className="card portal-card">
      <button className="button" onClick={close}>
        자녀 기록으로 돌아가기
      </button>
      {report.error ? (
        <Retry text={report.error.message} retry={() => void report.refetch()} />
      ) : !report.data ? (
        <Loading title="학습 리포트" />
      ) : (
        <>
          <LearningReportBody snapshot={report.data.snapshot} version={report.data.version} />
          <a href={'/api' + path + '/pdf'} target="_blank" rel="noreferrer">
            이 발행본 PDF 열기
          </a>
        </>
      )}
    </section>
  );
}
function Invoice({
  child,
  id,
  revision,
  close,
}: {
  child: PortalChild;
  id: string;
  revision: string;
  close: () => void;
}) {
  const path = childPath(child.org, child.student) + '/invoices/' + segment(id);
  const invoice = useResource<PortalInvoice>(path, revision);
  const [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const lock = useRef(false),
    current = useRef(true);
  useEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
    };
  }, []);
  async function pay() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    try {
      const target = await api<PortalInvoice>(path);
      if (!current.current) return;
      if (!target.checkout || target.settled) {
        await invoice.refetch();
        return;
      }
      const attempt = crypto.randomUUID();
      sessionStorage.setItem(
        'guardian-checkout/' + attempt,
        JSON.stringify({
          org: child.org,
          child: child.student,
          invoice: id,
          amount: target.amount,
        }),
      );
      const back = new URL('/portal/return/', location.origin);
      back.searchParams.set('attempt', attempt);
      await requestCardPayment(id, target.amount, target.checkout.clientKey, back, 'self');
    } catch (e) {
      if (current.current) {
        setMessage(e instanceof Error ? e.message : '결제 상태를 다시 확인해 주세요.');
        await invoice.refetch();
      }
    } finally {
      lock.current = false;
      if (current.current) setBusy(false);
    }
  }
  return (
    <section className="card portal-card">
      <button className="button" onClick={close}>
        자녀 기록으로 돌아가기
      </button>
      {invoice.error ? (
        <Retry text={invoice.error.message} retry={() => void invoice.refetch()} />
      ) : !invoice.data ? (
        <Loading title="청구" />
      ) : (
        <>
          <h2>{invoice.data.title}</h2>
          <p>
            {invoice.data.settled ? '수납 확인' : invoice.data.received ? '부분 수납' : '미납'} ·{' '}
            <strong>{won(invoice.data.amount)}</strong>
          </p>
          {!!invoice.data.received && <p>납부한 금액 {won(invoice.data.received)} · 남은 금액 {won(invoice.data.amount-invoice.data.received)}</p>}
          <p>납부기한 {invoice.data.dueDay ?? '미지정'}</p>
          {invoice.data.checkout && (
            <button className="primary" disabled={busy} onClick={() => void pay()}>
              {busy ? '결제창 여는 중' : '카드·간편결제 시험'}
            </button>
          )}
          {invoice.data.deposit && (
            <dl>
              <dt>입금 은행</dt>
              <dd>{invoice.data.deposit.bank}</dd>
              <dt>계좌번호</dt>
              <dd>{invoice.data.deposit.number}</dd>
              <dt>예금주</dt>
              <dd>{invoice.data.deposit.holder}</dd>
            </dl>
          )}
          {!invoice.data.settled && !invoice.data.deposit && !invoice.data.checkout && (
            <p>납부 방법은 학원에 확인해 주세요.</p>
          )}
        </>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
function Household({
  child,
  revision,
  navigate,
}: {
  child: PortalChild;
  revision: string;
  navigate: Navigate;
}) {
  const household = useResource<PortalHousehold>(childPath(child.org, child.student), revision);
  useEffect(() => {
    const target = history.state?.guardianFocus;
    if (!household.data || typeof target !== 'string') return;
    document.getElementById(target)?.focus();
    history.replaceState({ ...history.state, guardianFocus: null }, '');
  }, [household.data]);
  if (household.error)
    return <Retry text={household.error.message} retry={() => void household.refetch()} />;
  if (!household.data) return <Loading title="자녀 기록" />;
  const { child: current, reports, invoices } = household.data;
  return (
    <>
      {current.learning && (
        <section className="card portal-card">
          <h2>학습 리포트</h2>
          {reports.length ? (
            <ul className="portal-list">
              {reports.map((r) => (
                <li key={r.id}>
                  <div>
                    <strong>
                      {r.start} · {r.period === 'week' ? '주간' : '월간'}
                    </strong>
                    <span>
                      {new Date(r.publishedAt).toLocaleDateString('ko-KR', {
                        timeZone: 'Asia/Seoul',
                      })}{' '}
                      발행 · {r.version}판
                    </span>
                  </div>
                  <button
                    id={'portal-report-' + r.id}
                    className="button"
                    onClick={() => navigate(selectionUrl(child, { report: r.id }))}
                  >
                    리포트 열기
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <State title="이 자녀에게 발행된 학습 리포트가 없습니다." />
          )}
        </section>
      )}
      {current.learning && <PortalStudySeats key={current.org+'/'+current.student} role="guardian"
        org={current.org} student={current.student} revision={revision}/>}
      {current.learning && <PortalShuttle key={current.org+'/'+current.student+'/shuttle'}
        org={current.org} student={current.student} revision={revision}/>}
      {current.billing && <PortalCertificates key={current.org+'/'+current.student} base={childPath(current.org,current.student)} revision={revision}/>}
      {current.billing && (
        <section className="card portal-card">
          <h2>청구·납부</h2>
          {invoices.length ? (
            <ul className="portal-list">
              {invoices.map((i) => (
                <li key={i.id}>
                  <div>
                    <strong>{i.title}</strong>
                    <span>
                      {won(i.amount)} · {i.settled ? '수납 확인' : i.received ? '남은 금액 '+won(i.amount-i.received) : '미납'}
                    </span>
                  </div>
                  <button
                    id={'portal-invoice-' + i.id}
                    className="button"
                    onClick={() => navigate(selectionUrl(child, { invoice: i.id }))}
                  >
                    청구 열기
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <State title="이 자녀에게 받은 청구가 없습니다." />
          )}
        </section>
      )}
    </>
  );
}

function PortalContent() {
  useTheme('system');
  const [url, setUrl] = useState<string | null>(null),
    [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [visit, setVisit] = useState(0);
  const refresh = () => setRevision((v) => v + 1);
  useEffect(() => {
    const sync = () => {
      setUrl(location.search);
      refresh();
    };
    const visible = () => {
      if (!document.hidden) sync();
    };
    const hidden = () => {
      if (document.hidden) setUrl(null);
    };
    sync();
    window.addEventListener('pageshow', sync);
    window.addEventListener('popstate', sync);
    document.addEventListener('visibilitychange', visible);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pageshow', sync);
      window.removeEventListener('popstate', sync);
      document.removeEventListener('visibilitychange', visible);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);
  const children = useResource<PortalChild[]>(url === null ? null : '/portal/children', revision);
  const query = new URLSearchParams(url ?? '');
  const role = query.get('as');
  const academicRole =
    role === 'student' || role === 'guardian' || role === 'candidate' ? role : null;
  const requested = query.has('org') || query.has('child');
  const selected = requested
    ? children.data?.find((c) => c.org === query.get('org') && c.student === query.get('child'))
    : children.data?.[0];
  const navigate: Navigate = (next) => {
    const params = new URL(next, location.origin).searchParams;
    const kind = params.has('report') ? 'report' : params.has('invoice') ? 'invoice' : null;
    if (kind)
      history.replaceState(
        { ...history.state, guardianFocus: 'portal-' + kind + '-' + params.get(kind) },
        '',
      );
    history.pushState({ guardianDetail: !!kind }, '', next);
    setUrl(location.search);
    setVisit((v) => v + 1);
    setMessage('');
  };
  const report = query.get('report'),
    invoice = query.get('invoice');
  if (url !== null && children.error?.status === 401) return (
    <Login key={academicRole} done={refresh} student={academicRole==='student'} candidate={academicRole==='candidate'} />
  );
  return (
    <main className="portal-shell">
      <header className="portal-title">
        <h1>
          {academicRole === 'student'
            ? '학생 포털'
            : academicRole === 'candidate'
              ? '입학 지원자 포털'
              : academicRole === 'guardian'
                ? '보호자 학사 신청'
                : '보호자 포털'}
        </h1>
        {children.data && (
          <button
            className="button"
            onClick={async () => {
              try {
                await send('/auth/sign-out', {});
                setMessage('');
                const next = academicRole ? '/portal/?as=' + academicRole : '/portal/';
                history.replaceState(null, '', next);
                setUrl(location.search);
                refresh();
              } catch (e) {
                setMessage(e instanceof Error ? e.message : '로그아웃하지 못했습니다.');
              }
            }}
          >
            로그아웃
          </button>
        )}
      </header>
      {!academicRole && (
        <nav className="portal-actions" aria-label="포털 선택">
          <a href="/portal/?as=student">학생 포털</a>
          <a href="/portal/?as=candidate">입학 지원자 포털</a>
          {children.data && (
            <a
              href={
                '/portal/?' +
                new URLSearchParams({
                  as: 'guardian',
                  ...(selected ? { org: selected.org, student: selected.student } : {}),
                })
              }
            >
              보호자 학사 신청
            </a>
          )}
        </nav>
      )}
      {url === null ? (
        <Loading title="자녀 목록" />
      ) : children.error ? (
        <Retry text={children.error.message} retry={refresh} />
      ) : !children.data ? (
        <Loading title="자녀 목록" />
      ) : academicRole ? (
        <>
          {academicRole !== 'candidate' ? (
            <AcademicRequestsPortal
              key={academicRole}
              role={academicRole}
              revision={revision}
              search={query}
              navigate={navigate}
              denied={refresh}
            />
          ) : (
            <CandidateAdmissionsPortal {...{ revision, search: query, navigate }} />
          )}
        </>
      ) : (
        <>
          {children.data.length > 0 && (
            <div className="portal-selector staff-field">
              <span>자녀 선택</span>
              <StaffSelect name="portal-child" label="자녀 선택" placeholder="자녀를 선택하세요"
                value={selected ? selectionUrl(selected) : ''}
                options={children.data.map((c) => ({ value: selectionUrl(c), label: c.name + ' · ' + c.academy + ' · ' + c.student }))}
                onChange={navigate} />
            </div>
          )}
          {!selected ? (
            <p role="status">
              {requested
                ? '이 자녀의 현재 열람 권한이 없습니다.'
                : '현재 연결된 자녀가 없습니다. 보호자 계정 연결을 학원에 확인해 주세요.'}
            </p>
          ) : report ? (
            selected.learning ? (
              <Report
                key={selectionUrl(selected, { report })}
                path={childPath(selected.org, selected.student) + '/reports/' + segment(report)}
                revision={revision + '/' + visit}
                close={() =>
                  history.state?.guardianDetail ? history.back() : navigate(selectionUrl(selected))
                }
              />
            ) : (
              <p role="status">이 자녀의 학습 열람 권한이 없습니다.</p>
            )
          ) : invoice ? (
            selected.billing ? (
              <Invoice
                key={selectionUrl(selected, { invoice })}
                child={selected}
                id={invoice}
                revision={revision + '/' + visit}
                close={() =>
                  history.state?.guardianDetail ? history.back() : navigate(selectionUrl(selected))
                }
              />
            ) : (
              <p role="status">이 자녀의 청구 수신 권한이 없습니다.</p>
            )
          ) : (
            <Household
              key={selectionUrl(selected)}
              child={selected}
              revision={revision + '/' + visit}
              navigate={navigate}
            />
          )}
          <button className="button" onClick={refresh}>
            권한과 기록 다시 조회
          </button>
        </>
      )}
      <p role="status">{message}</p>
    </main>
  );
}
export function GuardianPortal() {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false } } }),
  );
  return (
    <QueryClientProvider client={client}>
      <PortalContent />
    </QueryClientProvider>
  );
}
