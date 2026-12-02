import { useEffect, useRef, useState, type RefObject } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { Calculator, Layers, MessageSquareText } from 'lucide-react';
import { won, type InvoiceRow } from '../shared/billing';
import { noticeStates, type BillingNoticeView } from '../shared/billing-notice';
import { api, send } from './api';
import { SelectionExport } from './SelectionExport';
import { DialogLayer, Modal } from './ui';
import { WorkBatchActions } from './WorkListControls';

type BatchProps = { rows: InvoiceRow[]; prefix: string; version: string; refreshList: () => void };
export function BillingBatch({
  rows,
  prefix,
  version,
  clear,
  selectionControl,
  onStartGroup,
  refreshList,
}: BatchProps & {
  onStartGroup: (rows: InvoiceRow[], trigger: HTMLButtonElement) => void;
  clear: () => void;
  selectionControl: RefObject<HTMLInputElement | null>;
}) {
  const [view, setView] = useState<'totals' | 'preview' | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <WorkBatchActions
        label="선택한 청구 작업"
        count={rows.length}
        clearLabel="청구 선택 해제"
        clear={clear}
        selectionControl={selectionControl}
      >
        <button type="button" aria-label="금액 합계" aria-haspopup="dialog" onClick={() => setView('totals')}>
          <Calculator size={15} aria-hidden />
          <span>
            <span className="batch-long-label">금액 </span>합계
          </span>
        </button>
        {rows.length >= 2 && (
          <button
            type="button"
            aria-label="청구 묶기"
            aria-haspopup="dialog"
            onClick={(e) => onStartGroup(rows, e.currentTarget)}
          >
            <Layers size={15} aria-hidden />
            <span>
              <span className="batch-long-label">청구 </span>묶기
            </span>
          </button>
        )}
        <button ref={trigger} aria-label="안내 대상 확인" onClick={() => setView('preview')}>
          <MessageSquareText size={15} aria-hidden />
          <span>
            안내 대상<span className="batch-long-label"> 확인</span>
          </span>
        </button>
        <SelectionExport
          path={prefix + '/billing/export'}
          subject="청구"
          ids={rows.map((row) => row.id)}
          refresh={refreshList}
        />
      </WorkBatchActions>
      <DialogLayer value={view}>
        {(active) =>
          active === 'totals' ? (
            <SelectionTotals rows={rows} close={() => setView(null)} />
          ) : (
            <NoticePreview
              rows={rows}
              prefix={prefix}
              version={version}
              refreshList={refreshList}
              close={() => {
                setView(null);
                requestAnimationFrame(() => trigger.current?.focus());
              }}
            />
          )
        }
      </DialogLayer>
    </>
  );
}

function SelectionTotals({ rows, close }: { rows: InvoiceRow[]; close: () => void }) {
  let charged = 0,
    net = 0,
    outstanding = 0,
    refunded = 0;
  for (const row of rows) {
    charged += row.amount;
    net += row.received - row.refunded;
    if (!row.received) outstanding += row.amount;
    refunded += row.refunded;
  }
  return (
    <Modal title="선택한 청구 금액 합계" closePlacement="header" onClose={close}>
      <p className="consult-subject">선택한 청구 {rows.length}건</p>
      <dl className="invoice-amounts">
        <div>
          <dt>청구액</dt>
          <dd>{won(charged)}</dd>
        </div>
        <div>
          <dt>순수납</dt>
          <dd>{won(net)}</dd>
        </div>
        <div>
          <dt>미수납 잔액</dt>
          <dd>{won(outstanding)}</dd>
        </div>
        <div>
          <dt>환불액</dt>
          <dd>{won(refunded)}</dd>
        </div>
      </dl>
    </Modal>
  );
}

function NoticePreview({ rows, prefix, version, close, refreshList }: BatchProps & { close: () => void }) {
  const paths = rows.map(
    (r) => prefix + '/students/' + encodeURIComponent(r.student) + '/billing/' + r.id + '/notice',
  );
  const cache = useQueryClient();
  const queries = useQueries({
    queries: paths.map((path) => ({
      queryKey: ['staff', version, path],
      queryFn: ({ signal }: { signal: AbortSignal }) => api<BillingNoticeView>(path, { signal }),
      retry: false,
      gcTime: 0,
      refetchOnWindowFocus: false,
    })),
  });
  const [sending, setSending] = useState(false),
    locked = useRef(false);
  const [uncertain, setUncertain] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState('');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const eligible = paths.filter((path, i) => {
    const q = queries[i];
    return q.isSuccess && !q.isFetching && !q.data.state && !q.data.unavailable && !uncertain.includes(path);
  });
  const loading = queries.some((q) => q.isFetching);
  async function request() {
    if (locked.current || !eligible.length || loading) return;
    locked.current = true;
    setSending(true);
    try {
      for (const path of eligible) {
        if (!mounted.current) break;
        setSubmitting(path);
        try {
          await send(path, {}, 'PUT');
        } catch {
          setUncertain((previous) => [...previous, path]);
        }
        const q = queries[paths.indexOf(path)];
        const checked = await q.refetch();
        if (!checked.isError && checked.data?.state)
          setUncertain((previous) => previous.filter((id) => id !== path));
      }
    } finally {
      locked.current = false;
      if (mounted.current) {
        setSending(false);
        setSubmitting('');
      }
      void cache.invalidateQueries({ predicate: (q) => paths.includes(String(q.queryKey[2])) });
      refreshList();
    }
  }
  async function refresh() {
    const results = await Promise.all(queries.map((q) => q.refetch()));
    setUncertain((previous) => previous.filter((path) => results[paths.indexOf(path)]?.isError));
    refreshList();
  }
  const providers = [...new Set(queries.flatMap((q) => (q.isSuccess && q.data.provider ? [q.data.provider] : [])))];
  return (
    <Modal
      title="청구 안내 대상 확인"
      closePlacement="footer"
      className="consult-modal"
      onClose={() => {
        if (!locked.current) close();
      }}
    >
      <p className="consult-subject">
        {providers.map((p) => (p === 'local' ? '로컬 모의 알림톡' : '지정 수신자 시험 알림톡')).join(' · ')}
      </p>
      <ul className="finance-preview">
        {rows.map((r, i) => {
          const q = queries[i],
            data = q.isSuccess ? q.data : undefined;
          const status =
            submitting === paths[i]
              ? '요청 확인 중'
              : data?.state
                ? noticeStates[data.state]
                : uncertain.includes(paths[i])
                  ? '요청 결과 재확인 필요'
                  : q.isError
                    ? '조회 실패'
                    : !data
                      ? '조회 중'
                      : (data.unavailable ?? '요청 가능');
          return (
            <li key={r.id}>
              <div>
                <strong>
                  {r.studentName} · {r.title}
                </strong>
                <small>
                  {r.guardianName} · {won(r.amount)}
                </small>
              </div>
              <span>{status}</span>
            </li>
          );
        })}
      </ul>
      <div className="consult-actions">
        <button className="button" disabled={sending} data-initial onClick={close}>
          닫기
        </button>
        <button className="button" disabled={sending || loading} onClick={() => void refresh()}>
          상태 다시 조회
        </button>
        <button
          className="primary"
          disabled={sending || loading || !eligible.length}
          onClick={() => void request()}
        >
          {eligible.length}건 안내 요청
        </button>
      </div>
    </Modal>
  );
}
