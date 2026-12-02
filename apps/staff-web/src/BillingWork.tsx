import { RecordWorkspace } from './RecordWorkspace';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, ReceiptText, SlidersHorizontal, X } from 'lucide-react';
import type { Org } from '../shared/contracts';
import {
  invoiceStatusLabel,
  invoiceStates,
  invoiceQuickAction,
  collectionMethods,
  won,
  type BillingFilter,
  type BillingView,
  type InvoicePage,
  type InvoiceRow,
} from '../shared/billing';
import { billingDateLabels } from '../shared/billing-period';
import { seoulDay } from '../shared/school';
import { noticeStates } from '../shared/billing-notice';
import { useResource } from './api';
import { DataSheet, sheetWidth, SheetCheckboxCell, SheetFillerCell, type DataSheetColumn } from './DataSheet';
import { BillingBatch } from './BillingBatch';
import { BillingSection } from './BillingSection';
import { CollectionSettingsForm } from './CollectionSettings';
import { SavedViews } from './SavedViews';
import { InvoiceCreate } from './InvoiceCreate';
import {
  InvalidGroupModal,
  InvoiceGroupForm,
  StatementModal,
  validateInvoiceGroupRows,
  type StatementPreview,
} from './InvoiceGroupEditor';
import { useInvoiceQuickAction } from './useInvoiceQuickAction';
import { FinanceMetrics, FinancePeriodTools, FinanceReport } from './FinanceReport';
import { canReturnCrossArea, start, type Navigate } from './navigation';
import { requestDraftLeave } from './useDraftLeave';
import { DialogLayer } from './ui';
import { WorkFrame } from './WorkFrame';
import type { AnimateSplit } from './splitViewMotion';
import { closeWork, WorkList, RecordLink, type WorkProps } from './WorkList';
import { schoolDayLabel } from './ui';

type BillingWorkProps = WorkProps & { animateSplit: AnimateSplit };

export function BillingWork(props: BillingWorkProps) {
  return props.route.report ? <FinanceReport {...props} /> : <FinanceDesk {...props} />;
}

type BillingSideTool =
  | { kind: 'group'; rows: InvoiceRow[]; full: boolean }
  | { kind: 'collection'; full: boolean };

const segments = { all: '전체', ...invoiceStates };
function FinanceDesk(props: BillingWorkProps) {
  const { route, prefix, go, version, restore, notify, animateSplit } = props;
  const params = new URLSearchParams({ q: route.q, status: route.status, page: String(route.page) });
  params.set('period', route.billingPeriod || seoulDay().slice(0, 7));
  params.set('dateBy', route.billingDate);
  if (route.billingStudent) params.set('student', route.billingStudent);
  const listPath = prefix + '/billing?' + params;
  const list = useResource<InvoicePage>(listPath, version);
  const selectionScope = version + '/' + params;
  const [selectionState, setSelectionState] = useState<{ scope: string; ids: string[] }>({
    scope: selectionScope,
    ids: [],
  });
  useLayoutEffect(() => {
    setSelectionState({ scope: selectionScope, ids: [] });
  }, [selectionScope]);
  const selection = selectionState.scope === selectionScope ? selectionState.ids : [];
  const setSelection = (next: string[] | ((prev: string[]) => string[])) => {
    setSelectionState((prev) => {
      const currentIds = prev.scope === selectionScope ? prev.ids : [];
      const ids = typeof next === 'function' ? next(currentIds) : next;
      return { scope: selectionScope, ids };
    });
  };
  const [sideTool, setSideTool] = useState<BillingSideTool | null>(null);
  const [invalidGroup, setInvalidGroup] = useState('');
  const [statement, setStatement] = useState<StatementPreview | null>(null);
  const sideToolTrigger = useRef<HTMLButtonElement | null>(null);
  const selected = route.status || 'all';
  const creating = route.record === 'new';
  const refreshList = () => void list.refetch();
  useLayoutEffect(() => {
    setSideTool(null);
  }, [route.org]);
  useLayoutEffect(() => {
    if (route.record) setSideTool(null);
  }, [route.record]);
  function setFilter(value: BillingFilter) {
    const next = { ...route, status: value === 'all' ? '' : value, page: 1 };
    go(next, { edit: true });
  }
  function closeSideTool() {
    const target = sideToolTrigger.current;
    animateSplit({ area: 'billing', open: false }, () => {
      setSideTool(null);
      if (target?.isConnected) {
        requestAnimationFrame(() => target.focus({ preventScroll: true }));
      }
    });
  }
  function openSideTool(tool: BillingSideTool, trigger: HTMLButtonElement) {
    sideToolTrigger.current = trigger;
    if (route.record) {
      go(
        { ...route, selected: '', record: '', full: false },
        { edit: true, motion: false, onCommit: () => setSideTool(tool) },
      );
    } else {
      animateSplit({ area: 'billing', open: true }, () => setSideTool(tool));
    }
  }
  function startGroupTool(rows: InvoiceRow[], trigger: HTMLButtonElement) {
    const err = validateInvoiceGroupRows(rows);
    if (err) {
      setInvalidGroup(err);
      return;
    }
    openSideTool({ kind: 'group', rows, full: false }, trigger);
  }
  // A record can be opened from a student directly or from a filtered list.
  const leave = () => closeWork(route, go);
  const detailOpen = Boolean(route.record || sideTool);
  const detailFull = sideTool ? sideTool.full : route.full;
  return (
    <>
      <RecordWorkspace route={route} open={detailOpen} full={detailFull}>
        <div className="desk-list finance-list" data-split-pane="list">
          <WorkList
            {...props}
            title="청구·수납"
            createLabel="청구 발행"
            headingTools={<FinancePeriodTools {...props} />}
            savedViews={<SavedViews key={version} {...{ prefix, version, route, go }} operator />}
            headerActions={
              list.data && list.data.provider !== 'local' && (
                <button
                  type="button"
                  className="button"
                  onClick={(e) => openSideTool({ kind: 'collection', full: false }, e.currentTarget)}
                >
                  <SlidersHorizontal size={16} />
                  수납 방식
                </button>
              )
            }
            searchLabel="학생·학번·청구 항목 검색"
            searchFocus="billing-search"
            illustratedEmpty
            searchTools={
              <div className="filter-chips">
                {route.billingStudent && (
                  <button
                    aria-label={'학생 ' + route.billingStudent + ' 조건 해제'}
                    onClick={(event) => {
                      event.currentTarget.closest('.work-query')?.querySelector('input')?.focus();
                      go({ ...route, billingStudent: '', page: 1 }, { edit: true });
                    }}
                  >
                    <span>학생 {route.billingStudent}</span>
                    <X size={14} aria-hidden />
                  </button>
                )}
              </div>
            }
            ready={!!list.data}
            fetching={list.loading}
            error={list.error}
            retry={() => void list.refetch()}
            more={!!list.data?.more}
            empty={
              !list.data?.rows.length
                ? route.q || route.status || route.billingStudent || route.billingDate !== 'issued'
                  ? '조건에 맞는 청구가 없습니다'
                  : route.billingPeriod === 'all'
                    ? '발행한 청구가 없습니다'
                    : '이 기간에 발행한 청구가 없습니다'
                : null
            }
            emptyAction={
              list.data && !list.data.rows.length
                ? route.q || route.status || route.billingStudent || route.billingDate !== 'issued'
                  ? {
                      label: '검색 조건 지우기',
                      run: () =>
                        go(
                          { ...route, q: '', status: '', billingStudent: '', billingDate: 'issued', page: 1 },
                          { target: 'billing-search' },
                        ),
                    }
                  : {
                      label: '첫 청구 발행',
                      run: () =>
                        go(
                          { ...route, selected: '', record: 'new', full: false },
                          { from: 'work-create', target: 'create-student' },
                        ),
                    }
                : undefined
            }
            footer={<FinanceMetrics {...props} />}
            filters={
              <div className="finance-filters" role="group" aria-label="청구 상태">
                <div className="finance-segments">
                  {Object.entries(segments).map(([key, label]) => (
                    <button
                      key={key}
                      aria-pressed={selected === key || (key === 'unpaid' && selected === 'overdue')}
                      onClick={() => setFilter(key as BillingFilter)}
                    >
                      {label}
                      <span>{list.data?.counts[key as BillingFilter] ?? '—'}</span>
                    </button>
                  ))}
                </div>
                <button
                  className="finance-overdue"
                  title="수납 대기 중 납부기한이 지난 청구"
                  aria-pressed={selected === 'overdue'}
                  onClick={() => setFilter(selected === 'overdue' ? 'unpaid' : 'overdue')}
                >
                  기한 경과 <span>{list.data?.counts.overdue ?? '—'}</span>
                </button>
              </div>
            }
          >
            {(status) => (
              <InvoiceTable
                key={selectionScope}
                {...props}
                rows={list.data?.rows ?? []}
                selection={selection}
                setSelection={setSelection}
                pending={!list.data && !list.error}
                failed={!!list.error}
                fetching={list.loading}
                status={status}
                refreshList={refreshList}
                onStartGroup={startGroupTool}
                listPath={listPath}
              />
            )}
          </WorkList>
        </div>
        {sideTool ? (
          <div className="desk-panel" data-split-pane="detail">
            <WorkFrame
              title={sideTool.kind === 'group' ? '청구 묶기' : '수납 방식'}
              full={sideTool.full}
              expand={() =>
                setSideTool((prev) => (prev ? { ...prev, full: !prev.full } : null))
              }
              close={closeSideTool}
            >
              {sideTool.kind === 'group' ? (
                <InvoiceGroupForm
                  rows={sideTool.rows}
                  org={route.org}
                  prefix={prefix}
                  onStatement={(preview) => {
                    setSideTool(null);
                    setStatement(preview);
                  }}
                  onGrouped={(record, student) => {
                    setSideTool(null);
                    setSelection([]);
                    go({ ...route, selected: student, record, full: false });
                    refreshList();
                  }}
                  close={closeSideTool}
                />
              ) : (
                <CollectionSettingsForm
                  key={route.org}
                  prefix={prefix}
                  version={version}
                  autoFocus
                  onCancel={closeSideTool}
                />
              )}
            </WorkFrame>
          </div>
        ) : (
          route.record && (
            <div className="desk-panel" data-split-pane="detail">
              <WorkFrame
                title={creating ? '새 청구' : '청구 상세'}
                full={route.full}
                expand={() => go({ ...route, full: !route.full }, { edit: true })}
                close={leave}
                back={
                  canReturnCrossArea(route)
                    ? () => {
                        if (requestDraftLeave(() => window.history.back())) window.history.back();
                      }
                    : undefined
                }
              >
                {creating ? (
                  <InvoiceCreate key={route.selected} {...props} />
                ) : (
                  <BillingSection
                    key={route.org + '/' + route.selected + '/' + route.record}
                    path={prefix + '/students/' + encodeURIComponent(route.selected) + '/billing'}
                    scope={version}
                    org={route.org}
                    student={route.selected}
                    record={route.record}
                    showRecord={(record) => go({ ...route, record }, { target: 'work-detail' })}
                    go={go}
                    restore={restore}
                    notify={notify}
                    refreshList={refreshList}
                  />
                )}
              </WorkFrame>
            </div>
          )
        )}
      </RecordWorkspace>
      <DialogLayer value={invalidGroup ? invalidGroup : null}>
        {(msg) => <InvalidGroupModal message={msg} close={() => setInvalidGroup('')} />}
      </DialogLayer>
      <DialogLayer value={statement}>
        {(preview) => (
          <StatementModal
            state={preview}
            close={() => {
              setStatement(null);
              const target = sideToolTrigger.current;
              if (target?.isConnected) {
                requestAnimationFrame(() => target.focus({ preventScroll: true }));
              }
            }}
          />
        )}
      </DialogLayer>
    </>
  );
}

const quickLabels = { receipt: '수납 확인', refund: '환불 확인', retry: '거래 재확인' };
function InvoiceTable(
  props: WorkProps & {
    rows: InvoiceRow[];
    selection: string[];
    setSelection: (next: string[] | ((prev: string[]) => string[])) => void;
    pending: boolean;
    failed: boolean;
    fetching: boolean;
    status: ReactNode;
    refreshList: () => void;
    onStartGroup: (rows: InvoiceRow[], trigger: HTMLButtonElement) => void;
    listPath: string;
  },
) {
  const { rows, selection, setSelection, pending, failed, fetching, status, route, go, prefix, version, refreshList, onStartGroup } = props;
  const quick = useInvoiceQuickAction(props, props.listPath, refreshList);
  const current = rows.filter((r) => selection.includes(r.id));
  const all = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (all.current) all.current.indeterminate = current.length > 0 && current.length < rows.length;
  }, [current.length, rows.length]);
  const toggle = (id: string) =>
    setSelection((previous) =>
      previous.includes(id) ? previous.filter((x) => x !== id) : [...previous, id],
    );
  const showAction = !route.record;
  const columns: DataSheetColumn[] = [
    {
      key: 'check',
      kind: 'check',
      sticky: 'check',
      className: 'finance-check',
      label: '',
      headerContent: (
        <label className="sheet-check-label">
          <input
            ref={all}
            type="checkbox"
            aria-label="이 페이지 청구 모두 선택"
            disabled={!rows.length}
            checked={!!rows.length && current.length === rows.length}
            onChange={(e) => setSelection(e.target.checked ? rows.map((r) => r.id) : [])}
          />
        </label>
      ),
    },
    { key: 'title', label: '청구 항목', width: 200, sticky: 'primary', className: 'finance-title-col' },
    { key: 'student', label: '학생', width: 120, className: 'finance-student' },
    { key: 'state', label: '수납 상태', width: 144, className: 'finance-state' },
    { key: 'notice', label: '알림톡', width: 132, className: 'finance-notice' },
    { key: 'date', label: billingDateLabels[route.billingDate], width: 136, className: 'finance-date' },
    { key: 'charge', label: '청구액', width: sheetWidth.money, align: 'end', className: 'money finance-charge' },
    { key: 'net', label: '순수납', width: sheetWidth.money, align: 'end', className: 'money finance-net' },
    { key: 'balance', label: '미수 · 정산', width: 120, align: 'end', className: 'money finance-balance' },
    ...(showAction
      ? [{ key: 'action', label: '작업', width: 92, align: 'end' as const, className: 'finance-action' }]
      : []),
  ];
  if (failed) return status;
  return (
    <>
      <DataSheet
        columns={columns}
        scrollClassName="work-table-scroll finance-scroll"
        tableClassName="work-table finance-table"
        tableLabel="청구·수납 목록"
        regionLabel={rows.length ? '청구·수납 목록 가로 스크롤' : undefined}
        tableBusy={fetching}
        pending={pending}
        bodyState={!rows.length ? status : null}
        afterTable={!pending && rows.length ? status : null}
      >
        {rows.map((r) => {
          const to = { ...route, selected: r.student, record: r.id };
          const action = invoiceQuickAction(r);
          const from = 'invoice-' + r.id;
          const actionButton = showAction && (
            <button
              className="text-button"
              aria-busy={quick.loading === r.id || undefined}
              onBlur={quick.cancelLookup}
              onClick={(e) =>
                action
                  ? void quick.open(r, action, e.currentTarget)
                  : go(to, { from, target: 'work-detail' })
              }
            >
              {quick.loading === r.id ? '확인 중…' : action ? quickLabels[action] : '내역 보기'}
            </button>
          );
          return (
            <tr
              key={r.id}
              data-active={route.record === r.id}
              data-selected={selection.includes(r.id)}
              onClick={(e) => {
                if (
                  e.target instanceof Element &&
                  !e.target.closest('a,button,label,input') &&
                  !window.getSelection()?.toString()
                )
                  go(to, { from, target: 'work-detail' });
              }}
            >
              <SheetCheckboxCell className="finance-check">
                <input
                  type="checkbox"
                  aria-label={r.studentName + ' ' + r.title + ' 선택'}
                  checked={selection.includes(r.id)}
                  onChange={() => toggle(r.id)}
                />
              </SheetCheckboxCell>
              <td className="invoice-title finance-title-col sheet-sticky-primary">
                <RecordLink to={to} go={go} from={from}>
                  <span title={r.title}>{r.title}</span>
                </RecordLink>
              </td>
              <td className="finance-student">
                <div className="desk-person">
                  <strong title={r.studentName}>{r.studentName}</strong>
                  <small>{r.student}</small>
                </div>
              </td>
              <td className="finance-state">
                <div className="invoice-payment-state">
                  <span className="invoice-state" data-state={r.status}>
                    {invoiceStates[r.status]}
                  </span>
                  {r.overdue && <span className="past-due">기한 경과</span>}
                </div>
              </td>
              <td className="finance-notice">
                <span className="invoice-notice-state" data-state={r.notice?.state}>
                  {r.notice
                    ? (r.notice.provider === 'local' ? '모의' : '시험') +
                      ' · ' +
                      noticeStates[r.notice.state]
                    : '안내 미요청'}
                </span>
              </td>
              <td className="finance-date">
                <time className="invoice-date" dateTime={r.matchedDay} title={schoolDayLabel(r.matchedDay)}>
                  {route.billingDate !== 'issued'
                    ? billingDateLabels[route.billingDate] + ' ' + schoolDayLabel(r.matchedDay)
                    : r.matchedDay}
                </time>
              </td>
              <td className="money finance-charge sheet-align-end">{won(r.amount)}</td>
              <td className="money finance-net sheet-align-end">
                <strong>{won(r.received - r.refunded)}</strong>
              </td>
              <td className="money finance-balance sheet-align-end">
                {r.received < r.amount ? (
                  <span className="balance-unpaid">미수 {won(r.amount - r.received)}</span>
                ) : r.refunded > 0 ? (
                  <span className="balance-refunded">환불 {won(r.refunded)}</span>
                ) : r.method ? (
                  <span className="balance-method">{collectionMethods[r.method]}</span>
                ) : (
                  <span className="muted">—</span>
                )}
              </td>
              {showAction && <td className="finance-action sheet-align-end">{actionButton}</td>}
              <SheetFillerCell />
            </tr>
          );
        })}
      </DataSheet>
      {!route.record && quick.editor}
      {!!current.length && (
        <BillingBatch
          onStartGroup={onStartGroup}
          selectionControl={all}
          rows={current}
          prefix={prefix}
          version={version}
          refreshList={refreshList}
          clear={() => {
            setSelection([]);
            all.current?.focus();
          }}
        />
      )}
    </>
  );
}

export function BillingSummary({
  path,
  scope,
  org,
  student,
  go,
  restore,
}: {
  path: string;
  scope: string;
  org: Org;
  student: string;
  go: Navigate;
  restore: (deferMissing?: boolean) => void;
}) {
  const { data, error, refetch } = useResource<BillingView>(path, scope);
  const to = (record: string) => ({ ...start(org, 'billing', true), selected: student, record });
  useLayoutEffect(() => {
    if (data || error) restore(true);
  }, [data, error, restore]);
  return (
    <section className="billing-section" aria-label="청구 이력">
      <div className="section-heading">
        <h3>
          <ReceiptText size={16} />
          청구 이력
        </h3>
        {!!data?.recipients.length && (
          <RecordLink to={to('new')} go={go} from="student-invoice" target="issue-title" className="text-button">
            청구 발행으로 <ArrowUpRight size={15} />
          </RecordLink>
        )}
      </div>
      {error ? (
        <p role="status">
          청구를 열 수 없습니다.{' '}
          <button className="text-button" onClick={() => void refetch()}>
            다시 시도
          </button>
        </p>
      ) : !data ? (
        <p className="empty-line">청구 이력을 불러오는 중입니다.</p>
      ) : !data.invoices.length ? (
        <p className="empty-line">발행한 청구가 없습니다.</p>
      ) : (
        data.invoices.map((i) => (
          <div className="guardian-line" key={i.id}>
            <span>
              <RecordLink to={to(i.id)} go={go} from={'invoice-' + i.id}>
                {i.title}
                <ArrowUpRight size={14} />
              </RecordLink>
              <small>
                청구 {won(i.amount)}
                {!i.groupedInto && ' · 순수납 ' + won(i.net)}
                {i.groupedInto?.mode === 'combined' && i.groupedInto.settled && ' · 묶음 승인 배분액 ' + won(i.amount)}
              </small>
            </span>
            <span className="invoice-state">{invoiceStatusLabel(i)}</span>
          </div>
        ))
      )}
    </section>
  );
}
