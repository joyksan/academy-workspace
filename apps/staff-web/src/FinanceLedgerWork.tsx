import { useLayoutEffect, useRef, useState } from 'react';
import { seoulDay } from '../shared/school';
import { won } from '../shared/billing';
import { isBillingMonth } from '../shared/billing-period';
import { StaffSearchField } from './StaffSearchField';
import {
  supplierAmounts,
  type FinanceRow,
  type SupplierBill,
  type SupplierEvent,
} from '../shared/supplier-ledger';
import { isAccessDenied, useResource } from './api';
import { RecordTabs } from './RecordPanel';
import styles from './FinanceLedgerWork.module.css';
import { DataSheet, SheetFillerCell } from './DataSheet';
import { ListLoadStatus, RecordSkeleton } from './ListLoading';
import { PageHeading } from './PageHeading';
import { RecordWorkspace } from './RecordWorkspace';
import { WorkFrame } from './WorkFrame';
import { closeWork, RecordLink, type WorkProps } from './WorkList';
import { StaffMonthPicker } from './StaffMonthPicker';
import { StaffCalendar } from './StaffCalendar';
import { State } from './ui';
import { useStaffCommand } from './useStaffCommand';
import { useAdmissionsDraft } from './useAdmissionsDraft';
import { SupplierReturnCreditPanel } from './SupplierReturnCreditPanel';
import { SupplierBillForm } from './SupplierBillForm';
import { FinanceVouchers } from './FinanceVouchers';
import { StaffPopover } from './StaffPopover';

type Ledger = { opening: number; income: number; expense: number; closing: number; rows: FinanceRow[] };
type AccrualLine = {
  day: string;
  invoice: string | null;
  student: string | null;
  bill: string | null;
  label: string;
  reference: string;
  campus: string;
  subject: string;
  sale: number;
  purchase: number;
};
type AccrualLedger = { rows: AccrualLine[]; sales: number; purchases: number };
const ledgerViews = [
  { id: 'cash', label: '현금 기준' },
  { id: 'accruals', label: '발생 기준' },
];

function filterQuery(route: WorkProps['route']) {
  const q = new URLSearchParams();
  if (route.ledgerCampus) q.set('campus', route.ledgerCampus);
  if (route.ledgerSubject) q.set('subject', route.ledgerSubject);
  return q.size ? '?' + q : '';
}
function LedgerFilters({
  route,
  go,
  rows,
}: Pick<WorkProps, 'route' | 'go'> & { rows: Pick<FinanceRow, 'campus' | 'subject'>[] }) {
  const anchor = useRef<HTMLButtonElement>(null),
    [open, setOpen] = useState(false);
  const [campus, setCampus] = useState(''),
    [subject, setSubject] = useState('');
  function apply(ledgerCampus: string, ledgerSubject: string) {
    setOpen(false);
    go({ ...route, ledgerCampus, ledgerSubject, record: '', full: false }, { edit: true });
    anchor.current?.focus();
  }
  return (
    <>
      <button
        className="button"
        ref={anchor}
        aria-expanded={open}
        onClick={() => {
          setCampus(route.ledgerCampus ?? '');
          setSubject(route.ledgerSubject ?? '');
          setOpen(!open);
        }}
      >
        귀속 필터
      </button>
      {route.ledgerCampus && (
        <button
          className="filter-chip"
          aria-label={'지점 ' + route.ledgerCampus + ' 해제'}
          onClick={() => apply('', route.ledgerSubject ?? '')}
        >
          {route.ledgerCampus} ×
        </button>
      )}
      {route.ledgerSubject && (
        <button
          className="filter-chip"
          aria-label={'과목 ' + route.ledgerSubject + ' 해제'}
          onClick={() => apply(route.ledgerCampus ?? '', '')}
        >
          {route.ledgerSubject} ×
        </button>
      )}
      {open && (
        <StaffPopover
          id="ledger-filters"
          label="원장 귀속 필터"
          anchor={anchor}
          dismiss={(restore) => {
            setOpen(false);
            if (restore) anchor.current?.focus();
          }}
        >
          <form
            className="phase-form"
            onSubmit={(e) => {
              e.preventDefault();
              apply(campus.trim(), subject.trim());
            }}
          >
            <label>
              지점
              <input
                list="ledger-campuses"
                maxLength={200}
                value={campus}
                onChange={(e) => setCampus(e.target.value)}
              />
            </label>
            <datalist id="ledger-campuses">
              {[...new Set(rows.map((r) => r.campus).filter(Boolean))].map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
            <label>
              과목
              <input
                list="ledger-subjects"
                maxLength={200}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </label>
            <datalist id="ledger-subjects">
              {[...new Set(rows.map((r) => r.subject).filter(Boolean))].map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
            <button className="button">적용</button>
          </form>
        </StaffPopover>
      )}
    </>
  );
}
function ExpenseForm({
  base,
  row,
  done,
  refresh,
}: {
  base: string;
  row?: FinanceRow;
  done: () => void;
  refresh: () => void;
}) {
  const req = useStaffCommand(refresh);
  const { draft, set, confirmation, leaving } = useAdmissionsDraft(
    {
      day: seoulDay(),
      amount: row ? String(row.expense) : '',
      label: '',
      evidence: '',
      campus: row?.campus ?? '',
      subject: row?.subject ?? '',
      claim: '',
    },
    req.busy,
  );
  return (
    <form
      className={`phase-form ${styles.form}`}
      onSubmit={(e) => {
        e.preventDefault();
        void req.run(
          base + '/expenses/',
          { ...draft, amount: Number(draft.amount), reversed: row?.id.slice('expense/'.length) },
          true,
          () => {
            leaving.current = true;
            done();
          },
        );
      }}
    >
      <fieldset className={styles.fields} disabled={req.busy || req.uncertain || !!confirmation}>
        <div className={styles.field}>
          <span>실제 지급·정정일</span>
          <StaffCalendar
            label="실제 지급·정정일"
            value={draft.day}
            onChange={(v) => set({ ...draft, day: v })}
          />
        </div>
        {(['label', 'amount', 'evidence', 'campus', 'subject', 'claim'] as const).map((k, i) => (
          <label key={k}>
            {
              ['지출 내용·정정 사유', '금액', '지급 증빙 번호', '지점', '과목', '승인된 지출 신청 번호'][
                i
              ]
            }
            <input
              value={draft[k]}
              required={i < 3}
              readOnly={!!row && ['amount', 'campus', 'subject'].includes(k)}
              disabled={k === 'claim' && !!row}
              type={k === 'amount' ? 'number' : 'text'}
              min={k === 'amount' ? 1 : undefined}
              onChange={(e) => set({ ...draft, [k]: e.target.value })}
            />
          </label>
        ))}
      </fieldset>
      {confirmation}
      {req.error && <p role="alert">{req.error}</p>}
      <button className="button primary" disabled={req.busy || !!confirmation}>
        {req.uncertain ? '같은 요청 확인' : row ? '원 지출 정정' : '지출 기록'}
      </button>
    </form>
  );
}
function LedgerDay({ day, amounts }: { day: string; amounts: [string, number][] }) {
  return (
    <td>
      <time dateTime={day}>{day}</time>
      <span className={styles.compactAmounts} aria-hidden="true">
        {amounts.filter(([, amount]) => amount !== 0).map(([label, amount]) =>
          <small key={label}>{label} {won(amount)}</small>)}
      </span>
    </td>
  );
}

export function FinanceLedgerWork(props: WorkProps) {
  const { prefix, version, route, go, restore, notify } = props;
  const suppliers = route.section === 'suppliers',
    accrued = !suppliers && route.tab === 'accruals',
    view = accrued ? 'accruals' : 'cash',
    title = suppliers ? '거래처 미지급 대장' : '수입·지출 원장';
  const base = prefix + '/finance-ledger',
    month = isBillingMonth(route.billingPeriod) ? route.billingPeriod : seoulDay().slice(0, 7),
    record = route.record;
  const bills = useResource<SupplierBill[]>(suppliers ? base + '/suppliers' : null, version);
  const detail = useResource<{ bill: SupplierBill; history: SupplierEvent[] }>(
    suppliers && record && record !== 'new' ? base + '/suppliers/' + encodeURIComponent(record) : null,
    version,
  );
  const journal = useResource<Ledger>(
    suppliers || accrued ? null : base + '/periods/' + month + filterQuery(route),
    version,
  );
  const accruals = useResource<AccrualLedger>(
    accrued ? base + '/accruals/' + month + filterQuery(route) : null,
    version,
  );
  const list = suppliers ? bills : accrued ? accruals : journal;
  const data = list.data;
  const row = journal.data?.rows.find((r) => r.id === record);
  const visibleBills = (bills.data ?? []).filter((b) =>
    [b.supplier, b.document, b.campus, b.subject, b.due].join(' ').includes(route.q.trim()),
  );
  const hasRows = suppliers ? !!visibleBills.length : accrued ? !!accruals.data?.rows.length : !!journal.data?.rows.length;
  const supplierSearch = suppliers && !!route.q.trim();
  const clearSupplierSearch = () =>
    go({ ...route, q: '', record: '', full: false }, { target: 'finance-supplier-search' });
  useLayoutEffect(() => {
    restore(!list.error && !detail.error);
  }, [data, detail.data, list.error, detail.error, restore]);
  function refresh() {
    void list.refetch();
    if (suppliers && record && record !== 'new') void detail.refetch();
  }
  const close = () => closeWork(route, go);
  function saved(id?: string) {
    void notify(suppliers ? '거래처 명세에 기록했습니다.' : '원장에 지출을 기록했습니다.');
    refresh();
    if (id) go({ ...route, record: id }, { replace: true, target: 'work-detail' });
    else close();
  }
  const columnLabels = suppliers
    ? ['거래처 · 명세 번호', '거래일', '지급기한', '명세액', '미지급액', '지급 가능액']
    : accrued
      ? ['거래 내용', '거래일', '지점 · 과목', '매출', '매입']
      : ['거래 내용', '거래일', '구분', '지점 · 과목', '수입', '지출', '누계'];
  const columns = columnLabels.map((label, i) => ({
    key: String(i),
    label,
    width: i === 0 ? 174 : 120,
    align: (i >= (suppliers || accrued ? 3 : 4) ? 'end' : 'start') as 'end' | 'start',
    sticky: i === 0 ? ('primary' as const) : undefined,
  }));
  let balance = journal.data?.opening ?? 0;
  return (
    <RecordWorkspace route={route} open={!!record} full={!!record && route.full}>
      <section className={`desk-list sheet-surface ledger-list ${styles.ledger}`} data-split-pane="list">
        <PageHeading title={title} status={<ListLoadStatus fetching={list.loading} ready={!!data} />} />
        {!suppliers && (
          <RecordTabs
            label="원장 조회 기준"
            tabs={ledgerViews}
            active={view}
            onChange={(tab) =>
              go({ ...route, tab: tab === 'cash' ? '' : tab, record: '', full: false }, { edit: true })
            }
          />
        )}
        <div
          className={styles.listBody}
          role={suppliers ? undefined : 'tabpanel'}
          id={suppliers ? undefined : 'record-tabpanel-' + view}
          aria-labelledby={suppliers ? undefined : 'record-tab-' + view}
        >
          <div className={styles.toolbar}>
            {suppliers && (
              <StaffSearchField
                label="거래처 명세 검색"
                focusKey="finance-supplier-search"
                placeholder="거래처·지점·지급기한 검색"
                value={route.q}
                onChange={(q) => go({ ...route, q, record: '', full: false }, { edit: true })}
              />
            )}
            {!suppliers && (
              <div className={styles.month}>
                <span aria-hidden="true">조회 월</span>
                <StaffMonthPicker label="조회 월" value={month}
                  onChange={(billingPeriod) => go({ ...route, billingPeriod, record: '', full: false }, { edit: true })} />
              </div>
            )}
            {!suppliers && (
              <LedgerFilters
                route={route}
                go={go}
                rows={(accrued ? accruals.data : journal.data)?.rows ?? []}
              />
            )}
            {!accrued && (
              <RecordLink
                to={{ ...route, record: 'new', full: false }}
                go={go}
                from="finance-new"
                className="button"
              >
                {suppliers ? '거래처 명세 등록' : '지출 기록'}
              </RecordLink>
            )}
          </div>
          {!suppliers && (
            <dl className="ledger-totals">
              {(accrued
                ? ([
                    ['청구 발생', accruals.data?.sales],
                    ['매입 명세', accruals.data?.purchases],
                  ] as const)
                : ([
                    ['기초', journal.data?.opening],
                    ['수입', journal.data?.income],
                    ['지출', journal.data?.expense],
                    ['기말', journal.data?.closing],
                  ] as const)
              ).map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value == null ? '—' : won(value)}</dd>
                </div>
              ))}
            </dl>
          )}
          {isAccessDenied(list.error) ? (
            <State kind="denied" title="이 대장의 열람 권한이 필요합니다" />
          ) : list.error ? (
            <State kind="error" title="재무 원장을 조회할 수 없습니다" action="다시 조회" onAction={refresh} />
          ) : (
            <DataSheet
              columns={columns}
              tableLabel={accrued ? '발생 기준 매출·매입' : title}
              regionLabel={hasRows ? title + ' 가로 스크롤' : undefined}
              tableBusy={list.loading}
              pending={!data}
              bodyState={
                data && !hasRows ? (
                  <State
                    illustrated
                    action={supplierSearch ? '검색 조건 지우기' : undefined}
                    onAction={supplierSearch ? clearSupplierSearch : undefined}
                    title={
                      suppliers
                        ? supplierSearch
                          ? '검색 조건에 맞는 명세가 없습니다'
                          : '등록된 거래처 명세가 없습니다'
                        : accrued
                          ? '이 달에 발생한 매출·매입이 없습니다'
                          : '이 달에 기록된 현금 이동이 없습니다'
                    }
                  />
                ) : null
              }
            >
              {visibleBills.map((b) => {
                const amounts = supplierAmounts(b.state, b.terms, b.stock);
                return (
                  <tr key={b.id}>
                    <td className="sheet-sticky-primary">
                      <RecordLink to={{ ...route, record: b.id }} go={go} from={'finance-' + b.id}>
                        {b.supplier} · {b.document}
                      </RecordLink>
                    </td>
                    <td>{b.day}</td>
                    <td>{b.due}</td>
                    {[amounts.face, amounts.balance, amounts.available].map((n, i) => (
                      <td className="amount" key={i}>
                        {won(n)}
                      </td>
                    ))}
                    <SheetFillerCell />
                  </tr>
                );
              })}
              {accrued &&
                accruals.data?.rows.map((r) => {
                  const key = [r.bill || r.invoice, r.reference].join('/');
                  return (
                    <tr key={key}>
                      <td className="sheet-sticky-primary">
                        <RecordLink
                          to={{
                            ...route,
                            tab: '',
                            section: r.bill ? 'suppliers' : '',
                            record: r.bill || r.invoice || '',
                            selected: r.student || '',
                          }}
                          go={go}
                          from={'accrual-' + key}
                        >
                          {r.label}
                        </RecordLink>
                      </td>
                      <LedgerDay day={r.day} amounts={[['매출', r.sale], ['매입', r.purchase]]} />
                      <td>{[r.campus, r.subject].filter(Boolean).join(' · ') || '미귀속'}</td>
                      <td className="amount">{won(r.sale)}</td>
                      <td className="amount">{won(r.purchase)}</td>
                      <SheetFillerCell />
                    </tr>
                  );
                })}
              {!accrued &&
                journal.data?.rows.map((r) => {
                  balance += r.income - r.expense;
                  return (
                    <tr key={r.id}>
                      <td className="sheet-sticky-primary">
                        <RecordLink to={{ ...route, record: r.id }} go={go} from={'finance-' + r.id}>
                          {r.label}
                        </RecordLink>
                      </td>
                      <LedgerDay day={r.day} amounts={[['수입', r.income], ['지출', r.expense]]} />
                      <td>{r.kind}</td>
                      <td>{[r.campus, r.subject].filter(Boolean).join(' · ') || '미귀속'}</td>
                      {[r.income, r.expense, balance].map((n, i) => (
                        <td className="amount" key={i}>
                          {won(n)}
                        </td>
                      ))}
                      <SheetFillerCell />
                    </tr>
                  );
                })}
            </DataSheet>
          )}
        </div>
      </section>
      {!!record && (
        <div className="desk-panel" data-split-pane="detail">
          <WorkFrame
            title={suppliers ? '거래처 명세' : record === 'new' ? '지출 기록' : '원장 거래 상세'}
            full={route.full}
            close={close}
            expand={() => go({ ...route, full: !route.full }, { edit: true })}
          >
            {detail.error || list.error ? (
              <State kind="error" title="거래 원본을 조회할 수 없습니다" action="다시 조회" onAction={refresh} />
            ) : !data || (suppliers && record !== 'new' && !detail.data) ? (
              <RecordSkeleton />
            ) : suppliers ? (
              <>
              <SupplierBillForm
                key={record + ':' + (detail.data?.bill.version ?? 0)}
                base={base}
                bill={detail.data?.bill}
                history={detail.data?.history ?? []}
                bills={bills.data!}
                refresh={refresh}
                done={saved}
              />
              {detail.data?.bill.stock && <SupplierReturnCreditPanel key={record} base={base} bill={record} version={version} />}
              </>
            ) : record === 'new' ? (
              <ExpenseForm base={base} done={() => saved()} refresh={refresh} />
            ) : row ? (
              <div className="phase-form">
                <h3>{row.label}</h3>
                <p>
                  {row.day} · {row.kind} · {won(row.income || row.expense)}
                </p>
                <p>원본 번호 {row.reference}</p>
                {row.bill && (
                  <RecordLink
                    to={{ ...route, section: 'suppliers', record: row.bill }}
                    go={go}
                    from="finance-source"
                  >
                    거래처 명세 열기
                  </RecordLink>
                )}
                {row.invoice && (
                  <RecordLink
                    to={{ ...route, section: '', record: row.invoice, selected: row.student ?? '' }}
                    go={go}
                    from="finance-source"
                  >
                    원 청구 열기
                  </RecordLink>
                )}
                {row.kind === '지출' && (
                  <ExpenseForm base={base} row={row} done={() => saved()} refresh={refresh} />
                )}
              </div>
            ) : (
              <State title="선택한 기간에서 거래를 찾을 수 없습니다" />
            )}
            {data && !list.error && !detail.error && (detail.data || row) && (
              <FinanceVouchers
                key={record}
                base={base}
                source={suppliers ? 'supplier-bill/' + record : record}
                version={version}
              />
            )}
          </WorkFrame>
        </div>
      )}
    </RecordWorkspace>
  );
}
