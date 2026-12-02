import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import type { PublishedReport, RecentLearningReport, ReportPeriod, ReportPreview, ReportSummary } from '../shared/learning';
import { seoulDay, type StudentRow } from '../shared/school';
import { ApiError, isAccessDenied, send, useResource } from './api';
import { PageHeading } from './PageHeading';
import { ListLoadStatus, ListSkeleton } from './ListLoading';
import { StaffSelect } from './StaffSelect';
import { StaffSearchField } from './StaffSearchField';
import { StaffCalendar } from './StaffCalendar';
import { LearningError, type LearningProps } from './LearningWork';
import { LearningReportBody } from './LearningReportBody';
import { ToastContext } from './Toast';
import { State } from './ui';
import '../app/learning.css';

function StudentReports({ prefix, version, student, report }: LearningProps & { student: string; report?: string }) {
  const [period, setPeriod] = useState<ReportPeriod>('week'),
    [day, setDay] = useState(seoulDay),
    [selected, setSelected] = useState(report ?? '');
  const [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const claim = useRef({ key: '', id: '' }),
    toast = useContext(ToastContext),
    cache = useQueryClient();
  const org = prefix.split('/').at(-1),
    base = prefix + '/learning/students/' + encodeURIComponent(student) + '/reports';
  const list = useResource<ReportSummary[]>(base, version),
    current = useResource<PublishedReport>(selected ? base + '/' + selected : null, version);
  const draft = useResource<ReportPreview>(
    !selected ? base + '/preview?period=' + period + '&day=' + day : null,
    version,
  );
  function reset() {
    setSelected('');
    setConfirm(false);
    setError('');
  }
  async function refresh() {
    await cache.invalidateQueries({
      predicate: (q) =>
        q.queryKey[1] === version && typeof q.queryKey[2] === 'string' &&
        (q.queryKey[2].startsWith(base) || q.queryKey[2] === prefix + '/learning/reports'),
    });
  }
  async function publish() {
    if (!draft.data || busy) return;
    const { digest, latestVersion } = draft.data;
    const key = [base, period, day, latestVersion, digest].join('|');
    if (claim.current.key !== key) claim.current = { key, id: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      const result = await send<PublishedReport>(base, {
        day,
        period,
        digest,
        expectedVersion: latestVersion,
        commandId: claim.current.id,
      });
      await refresh();
      setSelected(result.id);
      toast({ message: result.snapshot.name + ' · ' + result.version + '판을 발행했습니다.' });
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && (e.status === 409 || isAccessDenied(e))) await refresh();
    } finally {
      setBusy(false);
    }
  }
  async function withdraw() {
    if (!selected || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await send<PublishedReport>(base + '/' + selected + '/withdraw', {});
      await refresh();
      setConfirm(false);
      toast({ message: result.snapshot.name + ' · ' + result.version + '판을 회수했습니다.' });
    } catch (e) {
      setError((e as Error).message);
      if (isAccessDenied(e)) await refresh();
    } finally {
      setBusy(false);
    }
  }
  const data = selected ? current.data?.snapshot : draft.data?.snapshot;
  return (
    <>
      <div className="learning-toolbar" aria-label="리포트 기간과 발행본">
        <StaffSelect
          label="리포트 기간"
          name="learning-period"
          value={period}
          options={[
            { value: 'week', label: '주간' },
            { value: 'month', label: '월간' },
          ]}
          disabled={busy}
          onChange={(p) => {
            reset();
            setPeriod(p as ReportPeriod);
          }}
        />
        <StaffCalendar
          label="리포트 기준일"
          value={day}
          disabled={busy}
          onChange={(d) => {
            reset();
            setDay(d);
          }}
        />
        <StaffSelect
          label="발행 이력"
          name="learning-reports"
          value={selected || 'draft'}
          disabled={busy || !list.data}
          options={[
            { value: 'draft', label: '초안 미리보기' },
            ...(list.data ?? []).map((r) => ({
              value: r.id,
              label:
                r.start +
                ' · ' +
                (r.period === 'week' ? '주간' : '월간') +
                ' ' +
                r.version +
                '판' +
                (r.withdrawnAt ? ' · 회수' : ''),
            })),
          ]}
          onChange={(id) => {
            setSelected(id === 'draft' ? '' : id);
            setConfirm(false);
            setError('');
          }}
        />
        <button
          type="button"
          className="icon-button"
          aria-label="리포트 새로고침"
          onClick={() => void refresh()}
        >
          <RefreshCw size={16} />
        </button>
        <ListLoadStatus fetching={draft.loading || current.loading || list.loading} ready={!!data} />
      </div>
      {list.error && <LearningError error={list.error} retry={() => void refresh()} />}
      {(selected ? current.error : draft.error) ? (
        <LearningError error={(selected ? current.error : draft.error)!} retry={() => void refresh()} />
      ) : !data ? (
        <ListSkeleton />
      ) : (
        <>
          <div className="learning-toolbar learning-publication">
            {current.data && selected ? (
              <>
                <span>
                  {current.data.actor} · {new Date(current.data.publishedAt).toLocaleString('ko-KR')} 발행
                </span>
                <a
                  className="text-button"
                  href={'/api' + base + '/' + selected + '/pdf'}
                  target="_blank"
                  rel="noreferrer"
                >
                  A4 PDF 열기
                </a>
                {current.data.withdrawnAt ? (
                  <span>
                    {current.data.withdrawnBy} · {new Date(current.data.withdrawnAt).toLocaleString('ko-KR')}{' '}
                    회수
                  </span>
                ) : confirm ? (
                  <>
                    <span>보호자 화면에서 이 발행본을 회수할까요?</span>
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy}
                      onClick={() => setConfirm(false)}
                    >
                      취소
                    </button>
                    <button type="button" className="primary" disabled={busy} onClick={() => void withdraw()}>
                      회수 확정
                    </button>
                  </>
                ) : (
                  <button type="button" className="text-button" onClick={() => setConfirm(true)}>
                    발행본 회수
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                className="primary"
                disabled={busy || draft.loading}
                onClick={() => void publish()}
              >
                리포트 발행
              </button>
            )}
          </div>
          <LearningReportBody
            snapshot={data}
            version={selected ? current.data?.version : undefined}
            sourceLink={(lesson, area, item) =>
              '/s/' +
              org +
              '/' +
              area +
              '?lesson=' +
              encodeURIComponent(lesson) +
              (item ? '&record=' + encodeURIComponent(item) : '')
            }
          />
        </>
      )}
      {error && (
        <p role="alert" className="empty-line">
          {error}
        </p>
      )}
    </>
  );
}
export function LearningReports({
  prefix,
  version,
  student,
  onStudent,
  report,
  restore,
}: LearningProps & {
  student?: string;
  report?: string;
  onStudent?: (id: string, report?: string) => void;
  restore: (deferMissing?: boolean) => void;
}) {
  const [q, setQ] = useState(''),
    [local, setLocal] = useState('');
  const result = useResource<StudentRow[]>(prefix + '/students?q=' + encodeURIComponent(q), version);
  const selected = onStudent ? student : local;
  const recent = useResource<RecentLearningReport[]>(selected ? null : prefix + '/learning/reports', version);
  useLayoutEffect(() => {
    if (selected || recent.data || recent.error) restore();
  }, [recent.data, recent.error, restore, selected]);
  const options = (result.data ?? []).map((s) => ({ value: s.id, label: s.name + ' · ' + s.id }));
  if (selected && !options.some((o) => o.value === selected))
    options.unshift({ value: selected, label: selected });
  return (
    <div className="school-page sheet-page learning-page">
      <PageHeading
        title="학습 리포트"
        status={<ListLoadStatus fetching={result.loading} ready={!!result.data} />}
      />
      <div className="learning-toolbar report-student-picker" role="group" aria-label="리포트 대상 학생">
        <strong>학생</strong>
        <StaffSearchField label="리포트 학생 검색" placeholder="이름 또는 학번" value={q} onChange={setQ} />
        <StaffSelect
          label="리포트 학생"
          name="learning-student"
          value={selected || 'none'}
          options={[{ value: 'none', label: '학생 선택' }, ...options]}
          onChange={(id) => {
            const value = id === 'none' ? '' : id;
            setLocal(value);
            onStudent?.(value);
          }}
        />
      </div>
      {result.error ? (
        <LearningError error={result.error} retry={() => void result.refetch()} />
      ) : selected ? (
        <StudentReports key={[prefix, selected, report].join('/')} {...{ prefix, version, report }} student={selected} />
      ) : (
        <section className="recent-learning-reports" aria-labelledby="recent-reports-heading">
          <h2 id="recent-reports-heading">최근 발행한 리포트</h2>
          {recent.error ? (
            <LearningError error={recent.error} retry={() => void recent.refetch()} />
          ) : !recent.data ? (
            <ListSkeleton />
          ) : recent.data.length ? (
            <ul>{recent.data.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  data-focus={'learning-report-' + r.id}
                  onClick={() => { setLocal(r.student); onStudent?.(r.student, r.id); }}
                >
                  <strong>{r.name}</strong>
                  <span>{r.start} · {r.period === 'week' ? '주간' : '월간'} {r.version}판{r.withdrawnAt ? ' · 회수' : ''}</span>
                </button>
              </li>
            ))}</ul>
          ) : (
            <State title="학생을 선택하면 출결과 평가 기록으로 만든 리포트 초안을 볼 수 있습니다." />
          )}
        </section>
      )}
    </div>
  );
}
