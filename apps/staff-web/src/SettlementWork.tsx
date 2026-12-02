import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { seoulDay } from '../shared/school';
import { won } from '../shared/billing';
import { StaffSelect } from './StaffSelect';
import { StaffMonthPicker } from './StaffMonthPicker';
import type { AllocationSource, Movement, SettlementPreview, Statement } from '../shared/settlements';
import { api, send, type ApiError } from './api';
import { PageHeading } from './PageHeading';
import { ListLoadStatus, ListSkeleton } from './ListLoading';
import { DialogLayer } from './ui';
import { SettlementForm, type SettlementAction, type SettlementOptions } from './SettlementForms';

type Props = { prefix: string; version: string | number };
function useSettlement<T>(path: string | null, scope: Props['version']) {
  const q = useQuery<T, ApiError>({
    queryKey: ['staff', scope, path],
    enabled: path !== null,
    queryFn: ({ signal }) => api(path!, { signal }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchOnMount: 'always',
  });
  return { ...q, data: q.error ? undefined : q.data };
}
function Period({ month, change }: { month: string; change: (m: string) => void }) {
  return <StaffMonthPicker label="정산 월" value={month} onChange={change} />;
}
function StatementLines({ statement }: { statement: Statement }) {
  return (
    <ul className="settlement-lines">
      {statement.lines.map((l, index) => (
        <li key={index}>
          <span>
            {l.label}
            <small>
              {[
                l.className,
                l.day,
                l.count !== undefined && l.unit !== undefined ? l.count + ' × ' + won(l.unit) : null,
                l.originalMonth && l.originalMonth + ' 원 명세',
                l.net !== undefined && l.rate !== undefined ? won(l.net) + ' × ' + l.rate / 100 + '%' : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </span>
          <strong>{won(l.amount)}</strong>
        </li>
      ))}
    </ul>
  );
}
export function SettlementMine({ prefix, version }: Props) {
  const [month, setMonth] = useState(() => seoulDay().slice(0, 7));
  const q = useSettlement<{
    statement: Statement | null;
    months: string[];
    issuedAt: string | null;
    estimate: { statement: Statement; at: string } | null;
  }>(prefix + '/settlements/mine/' + month, version);
  const s = q.data?.statement ?? q.data?.estimate?.statement;
  const timestamp = q.data?.issuedAt ?? q.data?.estimate?.at;
  return (
    <div className="school-page settlement-page">
      <PageHeading title="내 정산 명세" status={<ListLoadStatus fetching={q.isFetching} ready={!!q.data} />}>
        <Period month={month} change={setMonth} />
        {q.data && q.data.months.length > 0 && (
          <StaffSelect
            label="발행된 명세 선택"
            name="issued-statement"
            placeholder="발행된 명세 선택"
            value={q.data.months.includes(month) ? month : ''}
            options={q.data.months.map((m) => ({ value: m, label: m }))}
            onChange={setMonth}
          />
        )}
      </PageHeading>
      <section className="card settlement-section" aria-label="발행된 내 명세" aria-busy={q.isFetching}>
        {q.error ? (
          <p role="alert">
            {q.error.message} <button onClick={() => void q.refetch()}>다시 조회</button>
          </p>
        ) : !q.data ? (
          <ListSkeleton />
        ) : !s ? (
          <p>이 달에 발행된 내 명세가 없습니다.</p>
        ) : (
          <>
            <h2>
              {s.name} · {s.month}
            </h2>
            <p className="settlement-total">
              {q.data.statement ? '확정 정산액' : '예상 정산액'} <strong>{won(s.total)}</strong>
            </p>
            {timestamp && (
              <p>
                {q.data.statement ? '발행 시각' : '계산 시각'} ·{' '}
                {new Date(timestamp).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}
              </p>
            )}
            <StatementLines statement={s} />
          </>
        )}
      </section>
    </div>
  );
}
export function SettlementWork(props: Props & { sourceId?: string }) {
  const [month, setMonth] = useState(() => seoulDay().slice(0, 7));
  return (
    <SettlementPeriod
      key={[props.version, props.prefix].join('/')}
      {...props}
      month={month}
      setMonth={setMonth}
    />
  );
}
function SettlementPeriod({
  prefix,
  version,
  month,
  setMonth,
  sourceId,
}: Props & { sourceId?: string; month: string; setMonth: (s: string) => void }) {
  const path = prefix + '/settlements',
    periodPath = path + '/periods/' + month;
  const source = useSettlement<AllocationSource>(
    sourceId ? path + '/sources/' + encodeURIComponent(sourceId) : null,
    version,
  );
  const q = useSettlement<SettlementPreview>(periodPath, version),
    options = useSettlement<SettlementOptions>(path + '/options', version);
  const late = useSettlement<Movement[]>(periodPath + '/outstanding', version);
  const [filter, setFilter] = useState(false),
    [action, setAction] = useState<(SettlementAction & { instance: string }) | null>(null),
    [teacher, setTeacher] = useState(''),
    [publish, setPublish] = useState<{ month: string; text: string } | null>(null);
  // A new opening can overlap the previous dialog's exit animation.
  function openAction(next: SettlementAction) {
    setAction({ ...next, instance: crypto.randomUUID() });
  }
  function reload() {
    setAction(null);
    if (sourceId) void source.refetch();
    void q.refetch();
    void options.refetch();
    void late.refetch();
  }
  const report = q.data?.report;
  const rows = report?.movements.filter((m) => !filter || !m.allocation) ?? [];
  const hasEvidence = !!(report?.movements.length || report?.statements.length);
  const failures = q.error || options.error || late.error;
  return (
    <div className="school-page settlement-page settlement-review-page">
      <PageHeading title="강사 정산" status={<ListLoadStatus fetching={q.isFetching} ready={!!q.data} />}>
        <Period
          month={month}
          change={(m) => {
            setAction(null);
            setFilter(false);
            setTeacher('');
            setMonth(m);
          }}
        />
        <button type="button" className="text-button" onClick={reload}>
          다시 계산
        </button>
      </PageHeading>
      {sourceId && !failures && (
        <section className="card settlement-section" aria-label="선택한 원 청구">
          {source.error ? (
            <p role="alert">{source.error.message}</p>
          ) : !source.data ? (
            <ListSkeleton />
          ) : (
            <>
              <div className="settlement-bar">
                <h2>
                  {source.data.title} · {won(source.data.amount)}
                </h2>
                <a
                  className="text-button"
                  href={
                    '/s/' +
                    encodeURIComponent(prefix.split('/').at(-1)!) +
                    '/billing?' +
                    new URLSearchParams({ student: source.data.student, record: source.data.invoice })
                  }
                >
                  원 청구 열기
                </a>
                {!source.data.postedMonths.length && !failures && q.data && options.data && (
                  <button
                    className="text-button"
                    onClick={() => openAction({ kind: 'allocate', item: sourceId })}
                  >
                    원 청구 귀속 확인
                  </button>
                )}
              </div>
              {source.data.history.length ? (
                <details>
                  <summary>수강·담당 귀속 이력 {source.data.version}건</summary>
                  {source.data.history.map((h) => (
                    <p key={h.version}>
                      {h.version}차 · {h.className} · {h.teacher} · {h.from} ~ {h.to}
                      <br />
                      {h.evidence} · 확인 담당 {h.author}
                    </p>
                  ))}
                </details>
              ) : (
                <p>아직 확인한 수강·담당 귀속이 없습니다.</p>
              )}
              {source.data.postedMonths.map((m) => (
                <button className="text-button" key={m} onClick={() => setMonth(m)}>
                  {m} 마감 명세 열기
                </button>
              ))}
            </>
          )}
        </section>
      )}
      {failures ? (
        <p role="alert">
          {failures.message} <button onClick={reload}>다시 조회</button>
        </p>
      ) : !report || !options.data ? (
        <ListSkeleton />
      ) : (
        <>
          <section className="settlement-section settlement-review-summary">
            <div className="settlement-bar">
              <h2>
                {month} {q.data?.closed ? '마감 명세' : '정산 초안'}
              </h2>
              {!q.data?.closed && (
                <button className={hasEvidence ? "primary" : "button"} onClick={() => openAction({ kind: 'close' })}>
                  월 정산 마감
                </button>
              )}
            </div>
            {!q.data?.closed && !hasEvidence && <p className="muted">이 달에 대사할 거래와 강사 명세가 없습니다.</p>}
            <dl className="settlement-summary">
              {[
                ['정산 대상 순수납', report.ledger],
                ['강사 귀속액', report.attributed],
                ['미확인액', report.unresolved],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{won(Number(value))}</dd>
                </div>
              ))}
            </dl>
            {q.data?.closed && (
              <small>
                마감 담당 {q.data.closedBy} ·{' '}
                {new Date(q.data.closedAt!).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}
              </small>
            )}
          </section>
          <section className="settlement-section settlement-review-section">
            <div className="settlement-bar">
              <h2>원 거래 대사</h2>
              <label>
                <input type="checkbox" checked={filter} onChange={(e) => setFilter(e.target.checked)} />{' '}
                미확인만
              </label>
            </div>
            <ul className="settlement-ledger">
              {rows.map((m) => (
                <li key={JSON.stringify([m.invoice, m.reference, m.item])}>
                  <details className="settlement-movement">
                    <summary>
                      <ChevronRight size={14} aria-hidden="true" />
                      <span className="settlement-movement-title" title={m.title}>{m.title}</span>
                      <strong>{won(m.net)}</strong>
                      <span className="settlement-movement-meta">
                        <time dateTime={m.day}>{m.day}</time>
                        <span>{m.allocation ? '귀속 확인됨' : '미확인'}</span>
                      </span>
                    </summary>
                    <p>
                      {m.day} · {m.kind === 'receipt' ? '수납' : '환불'} · {m.className}{' '}
                      {options.data!.teachers.find((t) => t.id === m.teacher)?.name}
                    </p>
                    <p>
                      원 거래 {m.invoice} / {m.reference}
                      <br />원 청구 {m.item || '미배분 환불'}
                    </p>
                    {m.allocation && (
                      <p>
                        {m.serviceFrom} ~ {m.serviceTo} · {m.rate! / 100}% · 귀속 {m.version}차<br />
                        {m.evidence}
                      </p>
                    )}
                    {m.priorMonth && (
                      <p>
                        <button type="button" className="text-button" onClick={() => setMonth(m.priorMonth!)}>
                          {m.priorMonth} 원 마감 명세 열기
                        </button>{' '}
                        {m.carryReason}
                      </p>
                    )}
                  </details>
                  {!q.data?.closed && m.item && !m.postedBefore && (
                    <button
                      className="text-button"
                      onClick={() => openAction({ kind: 'allocate', item: m.item! })}
                    >
                      귀속 확인
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {!rows.length && <p>이 조건에 해당하는 거래가 없습니다.</p>}
          </section>
          {!!late.data?.length && !q.data?.closed && (
            <section className="card settlement-section">
              <h2>지난 마감 뒤 확인할 거래</h2>
              <ul className="settlement-ledger">
                {late.data.map((m) => (
                  <li key={JSON.stringify([m.invoice, m.reference, m.item])}>
                    <span>
                      {m.sourceMonth} · {m.title} · {won(m.net)}
                    </span>
                    {m.item ? (
                      <button
                        className="text-button"
                        onClick={() =>
                          openAction(
                            m.allocation ? { kind: 'carry', row: m } : { kind: 'allocate', item: m.item! },
                          )
                        }
                      >
                        {m.allocation ? '이 달에 조정' : '귀속 확인'}
                      </button>
                    ) : (
                      <small>원 항목 미확인</small>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="settlement-section settlement-review-section">
            <div className="settlement-bar">
              <h2>강사별 명세</h2>
              {!q.data?.closed && report.statements.length > 0 && (
                <button
                  className="text-button"
                  onClick={async () => {
                    try {
                      await send(periodPath + '/estimate', { digest: q.data?.digest }, 'PUT');
                      setPublish({ month, text: '각 강사의 내 정산에 예상 명세를 공유했습니다.' });
                    } catch (e) {
                      setPublish({ month, text: e instanceof Error ? e.message : '공유하지 못했습니다.' });
                    }
                  }}
                >
                  예상 명세 공유
                </button>
              )}
              {publish?.month === month && <small role="status">{publish.text}</small>}
              <StaffSelect
                label="명세 강사"
                name="statement-teacher"
                value={teacher || 'all'}
                options={[
                  { value: 'all', label: '전체 강사' },
                  ...report.statements.map((s) => ({ value: s.teacher, label: s.name })),
                ]}
                onChange={(value) => setTeacher(value === 'all' ? '' : value)}
              />
            </div>
            {report.statements
              .filter((s) => !teacher || teacher === s.teacher)
              .map((s) => (
                <details key={s.teacher} className="settlement-slip">
                  <summary>
                    {s.name} · {won(s.total)}
                  </summary>
                  <StatementLines statement={s} />
                </details>
              ))}
            {!report.statements.length && <p>이 달의 계약 또는 정산 항목이 없습니다.</p>}
          </section>
          <section className="settlement-section settlement-review-section">
            <div className="settlement-bar">
              <h2>계약·수당 근거</h2>
              <button className="text-button" onClick={() => openAction({ kind: 'contract' })}>
                계약 등록
              </button>
              {!q.data?.closed && (
                <button className="text-button" onClick={() => openAction({ kind: 'extra' })}>
                  수당·공제 등록
                </button>
              )}
            </div>
            {report.contracts.map((c) => (
              <p key={c.id}>
                {c.name} · {c.startsOn} ~ {c.endsOn} · 매월 {c.baseDay}일 기준 기본 {won(c.base)} ·{' '}
                {c.rate / 100}%<br />
                {c.reason}
                {!!c.perStudent && <> · 재원생당 {won(c.perStudent)}</>}
                {!!c.perMakeup && <> · 보강당 {won(c.perMakeup)}</>}
                {!!c.perRenewal && <> · 재등록당 {won(c.perRenewal)}</>}
                {!!c.classIds?.length && (
                  <>
                    {' '}
                    ·{' '}
                    {c.classIds
                      .map((id) => options.data?.classes.find((k) => k.id === id)?.name ?? id)
                      .join(', ')}
                  </>
                )}
              </p>
            ))}
            {report.extras.map((x) => (
              <p key={x.id}>
                {x.name} · {x.label} {won(x.amount)} · {x.reason}{' '}
                {x.originalDay && <> · 근무일 {x.originalDay}</>}
              </p>
            ))}
          </section>
          <DialogLayer value={action}>
            {(a) => (
              <SettlementForm
                key={a.instance}
                action={a}
                state={q.data!}
                options={options.data!}
                path={path}
                version={version}
                close={() => setAction(null)}
                done={reload}
                reload={reload}
              />
            )}
          </DialogLayer>
        </>
      )}
    </div>
  );
}
