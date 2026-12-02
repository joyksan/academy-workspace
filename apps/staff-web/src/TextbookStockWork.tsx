import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { ArrowLeftRight, ChevronDown, ClipboardList, List, PackageCheck, PackagePlus, Plus, ScanLine, Undo2, Warehouse } from 'lucide-react';
import type { TextbookCatalogDetail, TextbookSource, TextbookIssue, TextbookStockBoard, TextbookStockRow, TextbookWarehouse } from '../shared/textbook-stock';
import { seoulDay, type LessonRow, type Roster } from '../shared/school';
import { isAccessDenied, useResource } from './api';
import { DataSheet, sheetWidth, SheetFillerCell } from './DataSheet';
import { ListLoadStatus } from './ListLoading';
import { RecordWorkspace } from './RecordWorkspace';
import { TextbookStockDetail } from './TextbookStockDetail';
import { RecordLink } from './WorkList';
import { PageHeading } from './PageHeading';
import { StaffCalendar } from './StaffCalendar';
import { StaffSearchField } from './StaffSearchField';
import { StaffPopover } from './StaffPopover';
import { StaffSelect } from './StaffSelect';
import { DialogLayer, Modal, State } from './ui';
import { TextbookOrderForm } from './TextbookOrderForm';
import { TextbookCountForm } from './TextbookCountForm';
import { useStaffCommand } from './useStaffCommand';
import type { WorkProps } from './WorkList';
import styles from './TextbookStockWork.module.css';

const columns = [
  { key: 'title', label: '교재', width: 184, sticky: 'primary' as const },
  { key: 'sku', label: '품목 코드', width: sheetWidth.code },
  { key: 'edition', label: '판본', width: 80 },
  { key: 'campus', label: '보관 지점', width: 96 },
  { key: 'warehouse', label: '보관 위치', width: 162, minWidth: 96 },
  { key: 'quantity', label: '가용 수량', width: sheetWidth.quantity, align: 'end' as const },
  { key: 'actions', label: '작업', width: 338, widthVariable: '--stock-action-width' },
];
type Action =
  | { kind: 'catalog' | 'warehouses' }
  | { kind: 'receive' | 'transfer' | 'issue' | 'student-return'; book: TextbookStockRow }
  | { kind: 'count'; book: TextbookStockRow }
  | { kind: 'order'; book: TextbookStockRow };
const title = { catalog: '교재 등록', warehouses: '보관 위치 등록', receive: '교재 입고', transfer: '교재 이동', issue: '교재 지급', 'student-return': '교재 반품' };
const qty = new Intl.NumberFormat('ko-KR');
type StockActionKind = 'receive' | 'transfer' | 'issue' | 'student-return' | 'count' | 'order';
const stockActions = [
  { kind: 'receive', label: '입고', icon: PackagePlus, locations: 1 },
  { kind: 'transfer', label: '이동', icon: ArrowLeftRight, locations: 2 },
  { kind: 'issue', label: '지급', icon: PackageCheck, locations: 1 },
  { kind: 'student-return', label: '반품', icon: Undo2, locations: 1 },
  { kind: 'count', label: '실사', icon: ScanLine, locations: 1 },
  { kind: 'order', label: '발주', icon: ClipboardList, locations: 1 },
] as const;

function StockLocations({ book, base, version, to, go }: {
  book: TextbookStockRow; base: string; version: string;
  to: (id: string) => Parameters<typeof RecordLink>[0]['to'];
  go: WorkProps['go'];
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const source = 'stock-locations-' + book.id;
  const detail = useResource<TextbookCatalogDetail>(open && book.locationCount > book.locations.length ? base + 'catalog/' + book.id : null, version);
  const label = book.title + ' 보관 위치';
  const location = (place: TextbookWarehouse, inPopover = false) =>
    <RecordLink key={place.id} to={to(place.id)} go={(...args) => { if (inPopover) setOpen(false); go(...args); }} from={source}
      className={inPopover ? styles.locationOption : styles.locationTag}
      label={place.campus + ' · ' + place.name + ' 상세'}>
      {inPopover && <small>{place.campus}</small>}
      <span title={place.name}>{place.name}</span>
    </RecordLink>;
  if (!book.locations.length) return <span className="muted">보관 재고 없음</span>;
  if (book.locationCount <= 1) return location(book.locations[0]);
  return <>
    <button ref={trigger} data-focus={source} type="button" className={styles.locationTag} aria-haspopup="dialog"
      aria-label={label + ' ' + book.locationCount + '곳 보기'} aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(!open)}>
      <span>위치 {book.locationCount}곳</span><ChevronDown size={13} aria-hidden />
    </button>
    {open && <StaffPopover id={id} label={label} anchor={trigger} placement="bottom-start" className={styles.locationPopover}
      dismiss={(restore) => {
        setOpen(false);
        if (restore) trigger.current?.focus({ preventScroll: true });
      }}>
      <div className={styles.locationPopoverHeading}>보관 위치 <span>{book.locationCount}곳</span></div>
      <div className={styles.locationOptions}>
        {(detail.data?.balances ?? book.locations).map((place) => location(place, true))}
      </div>
      {detail.loading && <small role="status">나머지 위치를 불러오는 중…</small>}
      {detail.error && <button className="text-button" type="button" onClick={() => void detail.refetch()}>다른 위치 다시 조회</button>}
      {detail.data?.more && <small>정렬 순서대로 처음 50곳을 표시합니다.</small>}
    </StaffPopover>}
  </>;
}

function CompactStockActions({ book, warehouseCount, pointerReturn, onPick }: {
  book: TextbookStockRow; warehouseCount: number; pointerReturn: boolean;
  onPick: (kind: StockActionKind, target: HTMLButtonElement, pointer: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const label = book.title + ' 작업 더 보기';
  useEffect(() => {
    if (!open || !trigger.current) return;
    const button = trigger.current;
    const observer = new ResizeObserver(() => { if (!button.getClientRects().length) setOpen(false); });
    observer.observe(button);
    return () => observer.disconnect();
  }, [open]);
  function dismiss(restore: boolean) {
    setOpen(false);
    if (restore) trigger.current?.focus({ preventScroll: true });
  }
  return <div className={styles.compactAction}>
    <button ref={trigger} type="button" className="button" aria-label={label} aria-haspopup="dialog"
      aria-expanded={open} aria-controls={open ? id : undefined} data-pointer-return={pointerReturn || undefined}
      disabled={!warehouseCount} onClick={() => setOpen(!open)}>
      <List size={15} aria-hidden /> 더 보기
    </button>
    {open && <StaffPopover id={id} label={label} anchor={trigger} dismiss={dismiss} className={styles.actionPopover}>
      {stockActions.map(({ kind, label: name, icon: Icon, locations }) => (
        <button key={kind} type="button" className="text-button" disabled={warehouseCount < locations}
          onClick={(event) => {
            const target = trigger.current;
            dismiss(false);
            if (target) onPick(kind, target, event.detail > 0);
          }}><Icon size={15} aria-hidden /> {name}</button>
      ))}
    </StaffPopover>}
  </div>;
}

export function TextbookStockWork({ prefix, version, route, go, restore, notify }: WorkProps) {
  const [action, setAction] = useState<Action | null>(null);
  const record = /^(book|place):([0-9a-f-]{36})$/i.exec(route.record);
  const [pointerReturn, setPointerReturn] = useState('');
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!document.querySelector('dialog[open]') && ['Tab', 'Enter', ' '].includes(event.key)) setPointerReturn('');
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);
  const base = prefix + '/textbook-stock/';
  const params = new URLSearchParams({ q: route.q.trim(), page: String(route.page) });
  if (route.selected) params.set('warehouse', route.selected);
  const board = useResource<TextbookStockBoard>(base + 'board?' + params, version, true);
  const data = board.data;
  const rows = data?.rows ?? [];
  const list = (edit: Partial<typeof route>) => go({ ...route, ...edit }, { edit: true, motion: false });
  function startRow(book: TextbookStockRow, kind: StockActionKind, target: HTMLButtonElement, pointer: boolean, compact = false) {
    setPointerReturn(pointer ? book.id + '/' + (compact ? 'menu' : kind) : '');
    if (kind === 'count') start(target, { kind: 'count', book });
    else if (kind === 'order') start(target, { kind: 'order', book });
    else start(target, { kind, book });
  }
  const start = (target: HTMLElement, action: Action) => {
    target.focus({ preventScroll: true });
    setAction(action);
  };
  useLayoutEffect(() => {
    restore(!board.error);
  }, [restore, board.data, board.error, route.record]);
  const detailRoute = (kind: 'book' | 'place', id: string) => ({ ...route, record: kind + ':' + id, full: false });
  function closeDetail() {
    if (history.state?.fromOrg === route.org && history.state?.fromArea === 'inventory' && history.state?.fromWorkList) {
      history.back();
    } else go({ ...route, record: '', full: false }, { replace: true, target: 'heading' });
  }

  return (
    <RecordWorkspace route={route} open={!!record}>
    <div className="desk-list" data-split-pane="list">
    <div className={`work-page sheet-page ${styles.stockPage}`}>
      <PageHeading title="교재 재고" status={<ListLoadStatus fetching={board.loading} ready={!!data} />}>
        <div className="work-header-actions" data-toolbar-controls>
          <button type="button" className="button" onClick={(e) => start(e.currentTarget, { kind: 'warehouses' })}>
            <Warehouse aria-hidden size={16} /> 보관 위치 등록
          </button>
          <button type="button" className="primary" onClick={(e) => start(e.currentTarget, { kind: 'catalog' })}>
            <Plus aria-hidden size={14} /> 교재 등록
          </button>
        </div>
      </PageHeading>
      <section className="work-list sheet-surface" aria-label="교재 재고 목록" aria-busy={board.loading}>
        <div className="list-tools">
          <div className={`work-query ${styles.query}`}>
            <StaffSearchField focusKey="stock-search" label="교재 검색" placeholder="교재명·품목 코드·판본·ISBN 검색" value={route.q}
              onChange={(q) => { if (q.length <= 120) list({ q, page: 1 }); }} />
            <div className={`work-query-tools ${styles.queryControls}`} data-toolbar-controls>
              <StaffSelect label="재고 보관 위치" name="stock-warehouse" value={route.selected || 'all'}
                options={[
                  { value: 'all', label: '전체 보관 위치' },
                  ...(data?.warehouses ?? []).map((w) => ({ value: w.id, label: w.campus + ' · ' + w.name })),
                ]}
                disabled={!data}
                onChange={(value) => list({ selected: value === 'all' ? '' : value, page: 1 })}
              />
            </div>
          </div>
        </div>
        {data?.warehousesMore && <p className="list-caption">보관 위치 선택에는 정렬 순서대로 최대 200곳이 표시됩니다.</p>}
        {isAccessDenied(board.error) ? (
          <State kind="denied" title="교재 재고의 열람 권한이 필요합니다" />
        ) : board.error && !data ? (
          <State kind="error" title="교재 재고를 불러오지 못했습니다" action="다시 조회" onAction={() => void board.refetch()} />
        ) : (
          <DataSheet
            columns={columns}
            tableClassName={styles.stockTable}
            tableLabel="교재별 가용 수량"
            regionLabel={rows.length ? '교재 재고 가로 스크롤' : undefined}
            tableBusy={board.loading}
            pending={!data}
            bodyState={data && !rows.length ? <State illustrated title={route.q ? '검색 조건에 맞는 교재가 없습니다' : '등록된 교재가 없습니다'} /> : null}
            afterTable={board.error ? <State kind="error" title="새로 조회하지 못했습니다. 이전 결과를 표시합니다." action="다시 조회" onAction={() => void board.refetch()} /> : null}
          >
            {rows.map((book) => {
              const campuses = [...new Set(book.locations.map((place) => place.campus))].join(' · ');
              const hasUnlistedLocation = book.locationCount > book.locations.length;
              return <tr key={book.id}
                data-selected={route.record === 'book:' + book.id || undefined}
                onClick={(e) => {
                  if (!(e.target instanceof Element) || e.target.closest('a, button, input, select, [data-staff-popover]')
                    || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || window.getSelection()?.toString()) return;
                  go(detailRoute('book', book.id), { from: 'stock-book-' + book.id, target: 'work-detail' });
                }}>
                <td className="sheet-sticky-primary">
                  <RecordLink from={'stock-book-' + book.id} to={detailRoute('book', book.id)} go={go}><span title={book.title}>{book.title}</span></RecordLink>
                </td>
                <td>{book.sku}</td>
                <td>{book.edition}</td>
                <td title={campuses ? campuses + (hasUnlistedLocation ? ' · 전체는 보관 위치에서 확인' : '') : undefined}>
                  {campuses ? <>{campuses}{hasUnlistedLocation ? ' · …' : ''}</> : <span className="muted">—</span>}
                </td>
                <td><StockLocations book={book} base={base} version={version} to={(id) => detailRoute('place', id)} go={go} /></td>
                <td className="sheet-align-end">{qty.format(book.quantity)}권</td>
                <td>
                  <div className={styles.rowActions}>
                    {stockActions.map(({ kind, label, icon: Icon, locations }) => (
                      <button key={kind} type="button" className="text-button" aria-label={book.title + ' ' + label}
                        disabled={(data?.warehouses.length ?? 0) < locations}
                        data-pointer-return={pointerReturn === book.id + '/' + kind || undefined}
                        onClick={(event: MouseEvent<HTMLButtonElement>) => startRow(book, kind, event.currentTarget, event.detail > 0)}>
                        <Icon size={14} aria-hidden /> {label}
                      </button>
                    ))}
                  </div>
                  <CompactStockActions book={book} warehouseCount={data?.warehouses.length ?? 0}
                    pointerReturn={pointerReturn === book.id + '/menu'}
                    onPick={(kind, target, pointer) => startRow(book, kind, target, pointer, true)} />
                </td>
                <SheetFillerCell />
              </tr>;
            })}
          </DataSheet>
        )}
        {data && (route.page > 1 || data.more) && (
          <div className="work-paging">
            <button type="button" className="button" disabled={route.page === 1} onClick={() => list({ page: route.page - 1 })}>이전</button>
            <span>{route.page}페이지</span>
            <button type="button" className="button" disabled={!data.more} onClick={() => list({ page: route.page + 1 })}>다음</button>
          </div>
        )}
      </section>
      <DialogLayer value={action}>
        {(value) => value.kind === 'order' ? (
          <TextbookOrderForm key={'order-' + value.book.id} base={base} version={version} book={value.book}
            warehouses={data?.warehouses ?? []} from={route.selected} close={() => setAction(null)}
            updated={(received) => { if (received) void board.refetch(); }} />
        ) : value.kind === 'count' ? (
          <TextbookCountForm key={'count-' + value.book.id} base={base} version={version} book={value.book}
            warehouses={data?.warehouses ?? []} from={route.selected} close={() => setAction(null)}
            saved={() => { setAction(null); void board.refetch(); void notify('실사 차이를 반영했습니다.'); }} />
        ) : (
          <StockForm
            key={value.kind + ('book' in value ? value.book.id : '')}
            action={value}
            base={base}
            prefix={prefix}
            version={version}
            warehouses={data?.warehouses ?? []}
            from={route.selected}
            close={() => setAction(null)}
            refresh={() => void board.refetch()}
            saved={() => { setAction(null); void board.refetch(); void notify('교재 재고에 반영했습니다.'); }}
          />
        )}
      </DialogLayer>
    </div>
    </div>
    {record && <div className="desk-panel" data-split-pane="detail">
      <TextbookStockDetail key={route.record} mode={record[1] === 'book' ? 'book' : 'place'} id={record[2]} base={base}
        version={version} full={route.full} close={closeDetail} onChange={()=>void board.refetch()}
        expand={() => go({ ...route, full: !route.full }, { edit: true })} />
    </div>}
    </RecordWorkspace>
  );
}

function StockForm({ action, base, prefix, version, warehouses, from, close, refresh, saved }: {
  action: Exclude<Action, { kind: 'count' | 'order' }>;
  base: string;
  prefix: string;
  version: string;
  warehouses: TextbookWarehouse[];
  from: string;
  close: () => void;
  refresh: () => void;
  saved: () => void;
}) {
  const [warehouse, setWarehouse] = useState(from || warehouses[0]?.id || '');
  const [destination, setDestination] = useState('');
  const [sourceKind, setSourceKind] = useState<TextbookSource>('unclassified');
  const [revisionDay, setRevisionDay] = useState('');
  const command = useStaffCommand(refresh);
  const submitted = useRef<{ path: string; body: object } | null>(null);
  const run = (path: string, body: object) => {
    submitted.current = { path, body };
    void command.run(path, body, true, saved);
  };
  const options = warehouses.map((w) => ({ value: w.id, label: w.campus + ' · ' + w.name }));
  const isMovement = 'book' in action;
  const isTransfer = action.kind === 'transfer';
  const isIssue = action.kind === 'issue';
  const isReturn = action.kind === 'student-return';
  const [day, setDay] = useState(seoulDay);
  const [lesson, setLesson] = useState('');
  const [student, setStudent] = useState('');
  const [original, setOriginal] = useState('');
  const slots = useResource<LessonRow[]>(isIssue ? prefix + '/lessons?day=' + day : null, version);
  const roster = useResource<Roster>(isIssue && lesson ? prefix + '/lessons/' + encodeURIComponent(lesson) : null, version);
  const issues = useResource<{ rows: TextbookIssue[]; more: boolean }>(
    isReturn && isMovement ? base + 'issues?' + new URLSearchParams({ day, book: action.book.id }) : null, version,
  );
  const validIssue = !!roster.data?.rows.some((item) => item.id === student);
  const actualReturn = issues.data?.rows.find((item) => item.id === original);
  const inputBlocked = command.busy || command.uncertain;
  function selectDay(next: string) {
    setDay(next);
    setLesson('');
    setStudent('');
    setOriginal('');
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (command.busy) return;
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? '').trim();
    if (isMovement) {
      if (!warehouse || (isTransfer && (!destination || destination === warehouse)) || (isIssue && !validIssue) || (isReturn && !actualReturn)) return;
      run(base + 'movements/', {
        kind: action.kind, book: action.book.id, warehouse, quantity: Number(value('quantity')),
        reason: value('reason'), ...(isTransfer ? { destination } : {}),
        ...(isIssue ? { lesson, student } : {}), ...(isReturn ? { original } : {}),
      });
    } else {
      const body = action.kind === 'catalog'
        ? {
          title: value('title'), sku: value('sku'), edition: value('edition'), sourceKind,
          ...(sourceKind === 'published' ? { publisher: value('publisher'), isbn: value('isbn') }
            : sourceKind === 'academy' ? { revisionDay, isbn: value('isbn') } : {}),
        }
        : { campus: value('campus'), name: value('name') };
      run(base + action.kind + '/', body);
    }
  }
  const textField = (label: string, key: string, length: number, initial = false) => (
    <label>{label}<input name={key} maxLength={length} required data-initial={initial || undefined} /></label>
  );
  return (
    <Modal title={title[action.kind]} className={styles.dialog} closePlacement="footer" onClose={() => { if (!command.busy && !command.uncertain) close(); }}>
      <form className={`phase-form ${styles.form}`} onSubmit={submit}>
        <fieldset disabled={command.busy || command.uncertain}>
          {action.kind === 'catalog' ? (
            <>
              {textField('교재명', 'title', 160, true)}{textField('품목 코드', 'sku', 80)}{textField('판본', 'edition', 80)}
              <label>교재 구분<StaffSelect label="교재 구분" name="sourceKind" value={sourceKind}
                onChange={(value) => setSourceKind(value as TextbookSource)} disabled={inputBlocked}
                options={[{ value: 'unclassified', label: '미분류' }, { value: 'published', label: '시중 교재' }, { value: 'academy', label: '학원 자체 교재' }]} /></label>
              {sourceKind === 'published' && textField('출판사', 'publisher', 160)}
              {sourceKind === 'academy' && <label>개정일<StaffCalendar label="개정일" value={revisionDay}
                onChange={setRevisionDay} disabled={inputBlocked} /></label>}
              {sourceKind !== 'unclassified' && <label>ISBN (선택)<input name="isbn" maxLength={35} /></label>}
            </>
          ) : action.kind === 'warehouses' ? (
            <>{textField('지점', 'campus', 80, true)}{textField('보관 위치 이름', 'name', 100)}</>
          ) : isMovement ? (
            <>
              <p className={styles.subject}><strong>{action.book.title}</strong><span>{action.book.edition}</span></p>
              <label>{isTransfer || isIssue ? '출발 위치' : '입고 위치'}
                <StaffSelect label={isTransfer || isIssue ? '출발 위치' : '입고 위치'} name="warehouse" options={options} value={warehouse}
                  disabled={command.busy || command.uncertain}
                  onChange={(id) => { setWarehouse(id); if (id === destination) setDestination(''); }} />
              </label>
              {isTransfer && <label>도착 위치
                <StaffSelect label="도착 위치" name="destination" options={options.filter((w) => w.value !== warehouse)}
                  value={destination} placeholder="도착 위치 선택" required disabled={command.busy || command.uncertain}
                  onChange={setDestination} />
              </label>}
              {(isIssue || isReturn) && (
                <div className="filter-field">
                  <span>수업 기준일</span>
                  <StaffCalendar label="수업 기준일" value={day} onChange={selectDay} disabled={inputBlocked} />
                </div>
              )}
              {isIssue && (
                <>
                  <label>수업 회차
                    <StaffSelect name="lesson" label="수업 회차" value={lesson} placeholder="수업 선택"
                      required disabled={inputBlocked || !slots.data?.length}
                      options={(slots.data ?? []).map((item) => ({ value: item.id, label: item.startsAt + ' · ' + item.name + ' · ' + item.campus }))}
                      onChange={(id) => { setLesson(id); setStudent(''); }} />
                  </label>
                  <label>명부 학생
                    <StaffSelect name="student" label="명부 학생" value={student} placeholder="학생 선택"
                      required disabled={inputBlocked || !roster.data?.rows.length}
                      options={(roster.data?.rows ?? []).map((item) => ({ value: item.id, label: item.name + ' · ' + item.id }))}
                      onChange={setStudent} />
                  </label>
                  {slots.data?.length === 0 && <p>이 날짜에 편성된 수업이 없습니다.</p>}
                  {roster.data?.rows.length === 0 && <p>이 회차에 지급할 학생이 없습니다.</p>}
                </>
              )}
              {isReturn && (
                <>
                  <p>검수 후 다시 사용할 수 있는 교재만 재고에 반영합니다.</p>
                  <label>원래 교재 지급
                    <StaffSelect name="original" label="원래 교재 지급" value={original} placeholder="지급 기록 선택"
                      disabled={inputBlocked || !issues.data?.rows.length} required
                      options={(issues.data?.rows ?? []).map((item) => ({
                        value: item.id, label: item.name + ' · ' + item.className + ' · 반품 가능 ' + item.available + '권',
                      }))}
                      onChange={setOriginal} />
                  </label>
                  {issues.data?.rows.length === 0 && <p>이 수업 날짜에 반품 가능한 지급 기록이 없습니다.</p>}
                  {issues.data?.more && <p>여유 수량이 있는 첫 200건을 표시합니다.</p>}
                </>
              )}
              {(slots.error || roster.error || issues.error) && (
                <p role="alert">수업 또는 지급 기록을 불러오지 못했습니다. <button type="button" className="text-button"
                  onClick={() => { if (slots.error) void slots.refetch(); if (roster.error) void roster.refetch(); if (issues.error) void issues.refetch(); }}>다시 조회</button></p>
              )}
              <label>수량<input name="quantity" type="number" inputMode="numeric" min={1}
                max={actualReturn?.available ?? 999999} step={1} data-initial required /></label>
              {textField('처리 사유', 'reason', 200)}
            </>
          ) : null}
        </fieldset>
        {command.error && <p role="alert">{command.error}</p>}
        <div className="desk-actions">
          <button type="button" className="button" onClick={close} disabled={command.busy || command.uncertain}>닫기</button>
          <button
            type={command.uncertain ? 'button' : 'submit'}
            className="primary"
            disabled={command.busy || (!command.uncertain && ((isTransfer && !destination) || (isIssue && !validIssue) || (isReturn && !actualReturn)))}
            onClick={command.uncertain ? () => {
              const previous = submitted.current;
              if (previous) run(previous.path, previous.body);
            } : undefined}
          >{command.uncertain ? '같은 요청 확인' : title[action.kind]}</button>
        </div>
      </form>
    </Modal>
  );
}
