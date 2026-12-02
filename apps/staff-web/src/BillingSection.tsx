import { noticeStates } from '../shared/billing-notice';
import { RefundSummary } from './TuitionFields';
import { RecordSkeleton } from './ListLoading';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, ChevronRight, Printer } from 'lucide-react';
import {
  entryLabel,
  groupModes,
  collectionMethods,
  invoiceQuickAction,
  invoiceStatusLabel,
  invoiceState,
  providerLabel,
  won,
  type BillingView,
  type Invoice,
  type BillingComparison,
} from '../shared/billing';
import { isAccessDenied, send, useResource } from './api';
import { BillingEditor, billingActionTitles, type BillingAction } from './BillingEditor';
import { BillingNotice } from './BillingNotice';
import { RatePolicyOrigin } from './RatePolicyDesk';
import { GroupReleaseDialog } from './GroupReleaseDialog';
import { InvoicePayerLink } from './InvoicePayerLink';
import { ToastContext } from './Toast';
import type { Org } from '../shared/contracts';
import { start, type Navigate } from './navigation';
import { RecordLink, type WorkProps } from './WorkList';
import { dateLabel, schoolDayLabel, DialogLayer, Modal } from './ui';

export function BillingSection({
  path,
  scope,
  record,
  restore,
  showRecord,
  org,
  student,
  go,
  notify,
  refreshList,
}: {
  path: string;
  scope: string;
  record: string;
  restore: () => void;
  showRecord: (id: string) => void;
  org: Org;
  student: string;
  go: Navigate;
  notify: WorkProps['notify'];
  refreshList: () => void;
}) {
  const { data, error, refetch } = useResource<BillingView>(path, scope);
  const [panel, setPanel] = useState<{
    action: BillingAction | 'reconcile';
    invoice: Invoice | null;
    id: string;
  } | null>(null);
  const [revision, setRevision] = useState('');
  const [release, setRelease] = useState<{
    group: string;
    title: string;
    statement: boolean;
    command: string;
  } | null>(null);
  const ledgerHistory = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    let reopen = false;
    const before = () => {
      if (ledgerHistory.current && !ledgerHistory.current.open) {
        reopen = true;
        ledgerHistory.current.open = true;
      }
    };
    const after = () => {
      if (reopen && ledgerHistory.current) ledgerHistory.current.open = false;
      reopen = false;
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  const subject = data ? data.studentName + ' (' + student + ')' : '';
  const invoices = data?.invoices.filter((i) => i.id === record) ?? [];
  useLayoutEffect(() => {
    if (data || error) restore();
  }, [data, error, restore]);
  const setNotice = useContext(ToastContext);
  const cache = useQueryClient();
  const opener = useRef<HTMLButtonElement | null>(null),
    heading = useRef<HTMLHeadingElement | null>(null);
  const revisionButton = useRef<HTMLButtonElement>(null);
  const returnToRevisionButton = useRef(false);
  useLayoutEffect(() => {
    if (!revision && returnToRevisionButton.current) {
      returnToRevisionButton.current = false;
      revisionButton.current?.focus({ preventScroll: true });
    }
  }, [revision]);

  function open(
    button: HTMLButtonElement,
    action: BillingAction | 'reconcile',
    invoice: Invoice | null = null,
  ) {
    opener.current = button;
    button.focus({ preventScroll: true });
    setPanel({ action, invoice, id: crypto.randomUUID() });
  }
  function close() {
    setPanel(null);
    requestAnimationFrame(() =>
      (opener.current?.isConnected ? opener.current : heading.current)?.focus({ preventScroll: true }),
    );
  }
  return (
    <section className="billing-section" aria-label="청구·수납">
      {!data && !error ? (
        <><span role="status" className="sr-only">청구를 불러오는 중입니다.</span><RecordSkeleton /></>
      ) : !data ? (
        <div className="consult-load" role="status">
          {isAccessDenied(error)
            ? '청구를 열 수 없습니다.'
            : '청구 조회에 실패했습니다.'}
          {error && (
            <button className="text-button" onClick={() => void refetch()}>
              다시 시도
            </button>
          )}
        </div>
      ) : (
        <>
          {!invoices.length && <p className="empty-line">이 청구를 열 수 없습니다.</p>}
          {invoices.map((i) => {
            const state = invoiceStatusLabel(i);
            const action = invoiceQuickAction(i);
            if (revision)
              return (
                <div className="invoice-create-body" key={revision}>
                  <h3>청구 정정</h3>
                  <BillingEditor
                    id={revision}
                    invoice={i}
                    data={data}
                    action="issue"
                    subject={subject}
                    org={org}
                    student={student}
                    path={path}
                    close={() => {
                      returnToRevisionButton.current = true;
                      setRevision('');
                    }}
                    denied={() => {
                      setRevision('');
                      void refetch();
                    }}
                    refresh={() => void refetch()}
                    saved={async (message) => {
                      await refetch();
                      showRecord(revision);
                      await notify(message);
                    }}
                  />
                </div>
              );
            return (
              <article className="invoice" key={i.id} aria-label={i.title}>
                <header>
                  <div className="invoice-heading">
                    <h3 ref={heading} tabIndex={-1}>
                      {i.title}
                    </h3>
                    <span
                      className="invoice-state"
                      data-state={
                        i.closure ? 'closed' : (i.groupedInto?.mode ?? invoiceState(i.received, i.refunded, i.amount))
                      }
                    >
                      {state}
                    </span>
                  </div>
                  <div className="invoice-parties">
                    <RecordLink
                      to={{ ...start(org, 'students', true), selected: student }}
                      go={go}
                      from="billing-student"
                      target="student-heading"
                      className="text-button"
                    >
                      {data.studentName} · {student}
                      <ArrowUpRight size={14} />
                    </RecordLink>
                    <small>
                      {i.guardianName} · {providerLabel[i.provider]}
                    </small>
                  </div>
                </header>
                {record === i.id && <RatePolicyOrigin prefix={'/school/'+encodeURIComponent(org)} version={scope} invoice={i.id}/>}
                {i.closure && (
                  <p>
                    {state} · {i.closure.reason} · {i.closure.actor} · {dateLabel(i.closure.at, true)}
                  </p>
                )}
                {(i.closure || i.groupedInto) && i.notice && (
                  <p>
                    청구 안내 · {i.notice.provider === 'local' ? '모의' : '시험'} ·{' '}
                    {noticeStates[i.notice.state]}
                  </p>
                )}
                {i.closure?.replacement && (
                  <button className="text-button" onClick={() => showRecord(i.closure!.replacement!)}>
                    정정한 청구 보기
                  </button>
                )}
                {i.revisedFrom && (
                  <button className="text-button" onClick={() => showRecord(i.revisedFrom!)}>
                    이전 청구 보기
                  </button>
                )}
                {i.memberships?.map((m) => (
                  <div key={m.id} className="billing-notice">
                    <h4>{m.title}</h4>
                    {m.released ? (
                      <p>
                        묶음 해제 · {m.reason} · {m.actor} · {dateLabel(m.at!, true)}
                      </p>
                    ) : (
                      <button
                        className="button compact"
                        onClick={() =>
                          setRelease({
                            group: m.id,
                            title: m.title,
                            statement: true,
                            command: crypto.randomUUID(),
                          })
                        }
                      >
                        명세서 해제
                      </button>
                    )}
                    {m.released && m.mode !== 'statement' && (
                      <button className="text-button" onClick={() => showRecord(m.id)}>
                        묶음 이력 보기
                      </button>
                    )}
                  </div>
                ))}
                {i.dueDay && <p className="invoice-due">납부기한 {schoolDayLabel(i.dueDay)}</p>}
                <p className="print-org">
                  학원 {org} · {subject} · {i.received > 0 ? '수납 내역' : '청구 내역'}
                </p>
                <dl className="invoice-amounts">
                  {(
                    [
                      ['원청구', i.amount],
                      ['수납', i.received],
                      ['환불', i.refunded],
                      ['순수납', i.net],
                    ] as const
                  ).map(([label, n]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{won(n)}</dd>
                    </div>
                  ))}
                </dl>
                {i.groupedInto?.mode === 'combined' && i.groupedInto.settled && (
                  <p>묶음 승인 배분액 {won(i.amount)}</p>
                )}
                {i.groupedInto && (i.groupedInto.refunded ?? 0) > 0 && (
                  <p>묶음 거래 원 항목 환불 {won(i.groupedInto.refunded!)}</p>
                )}
                {i.groupedInto && (
                  <RecordLink
                    to={{ ...start(org, 'billing', true), selected: student, record: i.groupedInto.id }}
                    go={go}
                    from="group-order"
                    className="text-button"
                  >
                    {i.groupedInto.mode === 'combined' ? '묶음 청구 보기' : '재발행 청구 보기'}{' '}
                    <ArrowUpRight size={14} />
                  </RecordLink>
                )}
                {!i.groupMode && <button type="button" className="text-button" onClick={()=>
                  go({...start(org,'settlements',true),record:i.id})}>강사 정산 근거</button>}
                {i.groupMode && (
                  <section className="billing-notice invoice-group-items">
                    <h4>
                      {groupModes[i.groupMode]} · 원 청구 {i.items?.length}건
                    </h4>
                    {i.groupCreated && (
                      <p>
                        {i.groupActor} · {dateLabel(i.groupCreated, true)}
                      </p>
                    )}
                    {i.groupReason && <p>재발행 사유 · {i.groupReason}</p>}
                    {(i.unallocatedRefunded ?? 0) > 0 && (
                      <p className="billing-after">
                        미배분 환불 {won(i.unallocatedRefunded!)} · 항목 구분 없이 PG에서 직접 취소되어 임의 배분하지 않았습니다.
                      </p>
                    )}
                    <ul className="finance-preview">
                      {i.items?.map((item) => {
                        const itemRefunded = item.refunded ?? 0;
                        const itemRemaining = item.remaining ?? Math.max(0, item.amount - itemRefunded);
                        return (
                          <li key={item.id}>
                            <div>
                              <RecordLink
                                to={{ ...start(org, 'billing', true), selected: student, record: item.id }}
                                go={go}
                                from={'group-item-' + item.id}
                              >
                                {item.title} <ArrowUpRight size={14} />
                              </RecordLink>
                              {item.dueDay && <small>기존 납부기한 {schoolDayLabel(item.dueDay)}</small>}
                              {item.tuition && (
                                <small className="group-item-meta">
                                  교습 {item.tuition.startsOn} ~ {item.tuition.endsOn}
                                  {item.tuition.months?.length ? ` · ${item.tuition.months.length}개월` : ''}
                                </small>
                              )}
                              {itemRefunded > 0 && (
                                <small className="group-item-meta">
                                  기환불 {won(itemRefunded)} · 항목 잔여 {won(itemRemaining)}
                                </small>
                              )}
                            </div>
                            <span>
                              {i.groupMode === 'combined' && i.received > 0 && '승인 배분액 '}
                              {won(item.amount)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}
                {i.tuition && (
                  <details className="invoice-history">
                    <summary>
                      <ChevronRight size={15} aria-hidden />
                      수강료 산정 내역
                    </summary>
                    <p>
                      {i.tuition.startsOn} ~ {i.tuition.endsOn} ·
                      {i.tuition.months?.length ? ` ${i.tuition.months.length}개월 ·` : ''} 총 {i.tuition.totalMinutes}분
                    </p>
                    <p>
                      기본 수강료 {won(i.tuition.baseAmount)} · 감액 {won(i.tuition.discount)} · 청구액{' '}
                      {won(i.amount)}
                    </p>
                    {i.tuition.discount > 0 && <p>감액 사유 · {i.tuition.discountReason}</p>}
                    {i.tuition.months && i.tuition.months.length > 0 && (
                      <ol className="tuition-month-list">
                        {i.tuition.months.map((m, idx) => (
                          <li key={m.startsOn}>
                            <div>
                              <strong>{idx + 1}개월차</strong>
                              <span>{won(m.amount)}</span>
                            </div>
                            <small>
                              {m.startsOn} ~ {m.endsOn} · {m.totalMinutes}분
                            </small>
                          </li>
                        ))}
                      </ol>
                    )}
                  </details>
                )}
                {i.pending && (
                  <p className="invoice-pending" role="status">
                    {entryLabel[i.pending.kind]} {won(i.pending.amount)} · 결과 확인 중
                  </p>
                )}
                <div className="invoice-footer">
                  <details className="invoice-history" open ref={ledgerHistory}>
                    <summary>
                      <ChevronRight size={15} aria-hidden />
                      거래 이력 <span>{i.entries.length}</span>
                    </summary>
                    <ol>
                      {i.entries.map((entry, index) => (
                        <li key={index}>
                          <div>
                            <strong>{entry.bankReceipt ? (entry.amount < 0 ? '배분 정정' : '입금 배분') : entryLabel[entry.kind]}</strong>
                            <span>
                              {entry.kind === 'refund' ? '−' : ''}
                              {won(entry.amount)}
                            </span>
                          </div>
                          <small>
                            {entry.actor ?? (entry.source === 'payer' ? '모바일 납부' : 'PG 대사')} ·{' '}
                            {dateLabel(entry.at, true)}
                          </small>
                          {entry.method && (
                            <small>
                              {schoolDayLabel(entry.businessDay!)} · {collectionMethods[entry.method]}
                              {entry.evidence && ' · ' + entry.evidence}
                            </small>
                          )}
                          {entry.bankReceipt && (
                            <RecordLink to={{ ...start(org, 'billing', true), section: 'bank', record: entry.bankReceipt }} go={go} from={'bank-source-'+index} className="text-button">
                              배분한 입금 보기
                            </RecordLink>
                          )}
                          {entry.targetTitle && (
                            <small className="entry-target">대상 원 항목 · {entry.targetTitle}</small>
                          )}
                          {i.groupMode && entry.kind === 'refund' && !entry.targetTitle && (
                            <small className="entry-target">항목 미지정 환불 (임의 배분 없음)</small>
                          )}
                          {entry.refundBasis && <RefundSummary basis={entry.refundBasis} />}
                          {entry.reason && <p>{entry.reason}</p>}
                        </li>
                      ))}
                    </ol>
                  </details>
                </div>
                {!i.groupedInto && !i.closure && (
                  <>
                    <BillingNotice
                      path={path + '/' + i.id + '/notice'}
                      guardian={i.guardianName}
                      scope={scope + ':' + i.received + ':' + (i.pending?.id ?? '')}
                      refreshList={refreshList}
                    />
                    {(i.provider === 'manual' || i.merchantBound) && (
                      <InvoicePayerLink
                        online={i.merchantBound}
                        path={path + '/' + i.id + '/payer-link'}
                        scope={scope}
                        paid={i.received > 0}
                      />
                    )}
                    <div className="invoice-commands">
                      {!i.received &&
                        !i.pending &&
                        (i.groupMode ? (
                          <button
                            className="button compact"
                            onClick={() =>
                              setRelease({
                                group: i.id,
                                title: i.title,
                                statement: false,
                                command: crypto.randomUUID(),
                              })
                            }
                          >
                            묶음 해제
                          </button>
                        ) : (
                          <button
                            ref={revisionButton}
                            className="button compact"
                            onClick={() => {
                              setRevision(crypto.randomUUID());
                            }}
                          >
                            청구 수정
                          </button>
                        ))}
                      {action && (
                        <button className="button compact" onClick={(e) => open(e.currentTarget, action, i)}>
                          {i.provider === 'manual' && action === 'receipt'
                            ? '수납 기록'
                            : billingActionTitles[action]}
                        </button>
                      )}
                      {(i.received > 0 || i.groupMode) && (
                        <button className="button compact" onClick={() => window.print()}>
                          <Printer size={15} />
                          {i.received > 0 ? '수납 내역 인쇄' : '청구 내역 인쇄'}
                        </button>
                      )}
                      {i.provider !== 'manual' && (
                        <button
                          className="text-button"
                          onClick={(e) => open(e.currentTarget, 'reconcile', i)}
                        >
                          PG 대조
                        </button>
                      )}
                    </div>
                  </>
                )}
              </article>
            );
          })}
          <DialogLayer value={release}>
            {(target) => (
              <GroupReleaseDialog
                key={target.command}
                {...target}
                org={org}
                close={() => setRelease(null)}
                saved={async () => {
                  await refetch();
                  setRelease(null);
                  await notify(target.statement ? '명세서를 해제했습니다.' : '원 청구를 복원했습니다.');
                }}
              />
            )}
          </DialogLayer>
          <DialogLayer value={panel}>
            {(p) =>
              p.action === 'reconcile' ? (
                <ComparisonDialog
                  key={p.id}
                  path={path + '/' + p.invoice!.id + '/reconcile'}
                  invoice={p.invoice!}
                  opening={p.id}
                  subject={subject}
                  close={() => {
                    close();
                    void cache.invalidateQueries({ queryKey: ['staff', scope] });
                  }}
                />
              ) : (
                <BillingEditor
                  key={p.id}
                  {...p}
                  action={p.action}
                  path={path}
                  data={data}
                  subject={subject}
                  org={org}
                  student={student}
                  close={close}
                  refresh={() => void refetch()}
                  denied={() => {
                    close();
                    setNotice(null);
                    void refetch();
                  }}
                  saved={async (message) => {
                    await refetch();
                    close();
                    await notify(message);
                  }}
                />
              )
            }
          </DialogLayer>
        </>
      )}
    </section>
  );
}

function ComparisonDialog({
  path,
  invoice,
  opening,
  subject,
  close,
}: {
  path: string;
  invoice: Invoice;
  opening: string;
  subject: string;
  close: () => void;
}) {
  const result = useQuery({
    queryKey: ['staff-billing-comparison', path, opening],
    queryFn: () => send<BillingComparison>(path, {}),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const labels = { matched: '잔액 일치', different: '잔액 확인 필요', unconfirmed: '거래 미확정' };
  const data = result.isError ? undefined : result.data;
  return (
    <Modal dismissOnBackdrop title="PG 대조" closePlacement="footer" className="consult-modal" onClose={close}>
      <p className="consult-subject">
        {subject} · {providerLabel[invoice.provider]}
      </p>
      {data ? (
        <div className="refund-review" role="status">
          <h3>
            {invoice.title}
            <span className="invoice-state">{labels[data.state]}</span>
          </h3>
          <dl>
            <dt>PG 잔액</dt>
            <dd>{data.providerBalance === null ? '승인 미확인' : won(data.providerBalance)}</dd>
            <dt>원장 순수납</dt>
            <dd>{won(data.ledgerBalance)}</dd>
            <dt>조회 시각</dt>
            <dd>{dateLabel(data.checkedAt, true)}</dd>
          </dl>
        </div>
      ) : (
        <p className="billing-after" role="status">
          {result.isError
            ? isAccessDenied(result.error)
              ? '청구를 열 수 없습니다.'
              : 'PG 조회에 실패했습니다.'
            : 'PG 거래를 조회하는 중입니다.'}
        </p>
      )}
      <div className="consult-actions">
        {!isAccessDenied(result.error) && (
          <button className="button" disabled={result.isFetching} onClick={() => void result.refetch()}>
            다시 조회
          </button>
        )}
        <button data-initial className="primary" onClick={close}>
          닫기
        </button>
      </div>
    </Modal>
  );
}
