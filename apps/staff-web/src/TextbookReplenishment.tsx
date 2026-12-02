import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { isTextbookQuantity, maxTextbookQuantity, type TextbookReplenishment, type TextbookStockBoard, type TextbookStockRow } from '../shared/textbook-stock';
import { isAccessDenied, useResource } from './api';
import { StaffSelect } from './StaffSelect';
import { useStaffCommand } from './useStaffCommand';
import styles from './TextbookStockWork.module.css';

type Status = { rows: TextbookReplenishment[]; more: boolean };
const count = new Intl.NumberFormat('ko-KR');
const quantity = (n: number) => count.format(n) + '권';

export function TextbookReplenishmentPanel({ base, warehouse, version }: { base: string; warehouse: string; version: string }) {
  const path = base + 'warehouses/' + warehouse + '/replenishment';
  const overview = useResource<Status>(path, version);
  const [editing, setEditing] = useState(false), [draft, setDraft] = useState(''), [q, setSearch] = useState('');
  const [locked, setLocked] = useState(false);
  const searchField = useRef<HTMLInputElement>(null), openButton = useRef<HTMLButtonElement>(null);
  const [page, setPage] = useState(1), [pick, setPick] = useState<TextbookStockRow>();
  const params = new URLSearchParams({ warehouse, q, page: String(page) });
  const catalog = useResource<TextbookStockBoard>(editing ? base + 'board?' + params : null, version);
  const selected = useResource<Status>(pick ? path + '?book=' + pick.id : null, version);
  function search(e: FormEvent) {
    e.preventDefault();
    if (locked) return;
    setPick(undefined);
    setPage(1);
    setSearch(draft.trim());
  }
  useLayoutEffect(() => { if (editing) searchField.current?.focus(); }, [editing]);
  function close() {
    setPick(undefined);
    setEditing(false);
    requestAnimationFrame(() => openButton.current?.focus());
  }
  const busy = overview.loading && !overview.data;
  const rows = overview.data?.rows ?? [];
  return <section aria-label="안전재고와 발주 후보" className={styles.detailSection}>
    <div className={styles.replenishmentHeading}>
      <h4>안전재고 · 발주 후보</h4>
      {!editing && <button type="button" className="button" disabled={!!overview.error} ref={openButton}
        onClick={() => setEditing(true)}>안전재고 기준 설정</button>}
    </div>
    {busy ? <p role="status">안전재고를 조회하고 있습니다.</p>
      : overview.error ? <p role="alert">{isAccessDenied(overview.error) ? '안전재고를 볼 권한이 없습니다.' : '안전재고를 조회하지 못했습니다.'}</p>
      : rows.length ? <ul className={styles.detailRows}>{rows.map((r) => <li key={r.book}>
        <span>{r.title} · {r.edition}<small>가용 {quantity(r.quantity)} · 안전 {quantity(r.minimum)} · 목표 {quantity(r.target)} · 발송 후 미입고 {quantity(r.expected)}</small></span>
        <strong>{r.suggested > 0 ? '발주 후보 ' + quantity(r.suggested) : r.quantity < r.minimum ? '입고 대기' : '기준 충족'}</strong>
      </li>)}</ul> : <p>설정된 안전재고가 없습니다.</p>}
    {overview.data?.more && <p>안전재고 미만 교재부터 최대 50건을 표시합니다. 다른 교재는 아래에서 검색해 확인할 수 있습니다.</p>}
    {!!rows.length && <details className={styles.replenishmentHelp}><summary>후보 계산 기준</summary>
      <p>안전재고 미만일 때 보충 목표에서 가용 재고와 발송 후 미입고 수량을 뺍니다. 발주는 자동 생성되지 않습니다.</p>
    </details>}
    {editing && <>
      <form className="phase-form" onSubmit={search}>
        <label>안전재고 교재 검색<input type="search" ref={searchField} disabled={locked} maxLength={120} value={draft}
          placeholder="교재명, 품목 코드, 판본 또는 ISBN" onChange={(e) => setDraft(e.target.value)} /></label>
        <button type="submit" className="button" disabled={locked}>교재 검색</button>
        <button type="button" className="button" disabled={locked} onClick={close}>기준 설정 닫기</button>
      </form>
      {catalog.loading && !catalog.data ? <p role="status">교재를 찾고 있습니다.</p>
        : catalog.error ? <p role="alert">교재를 조회하지 못했습니다.</p>
        : catalog.data?.rows.length ? <>
          <StaffSelect label="안전재고 적용 교재" name="safety-book" placeholder="교재 선택"
            options={catalog.data.rows.map((r) => ({ value: r.id, label: r.title + ' · ' + r.edition + ' (' + r.sku + ')' }))}
            disabled={locked} value={pick?.id ?? ''} onChange={(id) => setPick(catalog.data?.rows.find((r) => r.id === id))} />
          {(page > 1 || catalog.data.more) && <div className={"work-paging"}>
            <button type="button" className="button" disabled={locked || page === 1} onClick={() => { setPick(undefined); setPage(page - 1); }}>이전</button>
            <span>{page}페이지</span>
            <button type="button" className="button" disabled={locked || !catalog.data.more} onClick={() => { setPick(undefined); setPage(page + 1); }}>다음</button>
          </div>}
        </> : <p>검색 조건에 맞는 교재가 없습니다.</p>}
      {pick && (selected.error ? <p role="alert">선택한 교재의 안전재고를 확인하지 못했습니다.</p>
        : selected.data ? <SafetyEditor key={pick.id} path={path} book={pick.id} current={selected.data.rows[0]}
            refresh={() => { void overview.refetch(); void selected.refetch(); }}
            onLock={setLocked} done={() => { close(); void overview.refetch(); }} />
        : <p role="status">선택한 교재의 기준을 읽고 있습니다.</p>)}
    </>}
  </section>;
}

function SafetyEditor({ path, book, current, refresh, onLock, done }: {
  path: string; book: string; current?: TextbookReplenishment; refresh: () => void; onLock: (value: boolean) => void; done: () => void;
}) {
  const [expected, setExpected] = useState(current?.id ?? null);
  const [error, setError] = useState('');
  const [minimum, setMinimum] = useState(current ? String(current.minimum) : '');
  const [target, setTarget] = useState(current ? String(current.target) : '');
  const command = useStaffCommand(refresh);
  useLayoutEffect(() => {
    onLock(command.busy || command.uncertain);
    return () => onLock(false);
  }, [command.busy, command.uncertain, onLock]);
  const stale = !command.uncertain && expected !== (current?.id ?? null);
  function save(e: FormEvent) {
    e.preventDefault();
    if (command.busy || stale) return;
    const min = Number(minimum), max = Number(target);
    if (!minimum || !target || !isTextbookQuantity(min) || !isTextbookQuantity(max) || max < min) {
      setError('보충 목표는 안전재고 이상인 정수로 입력하세요.');
      return;
    }
    setError('');
    void command.run(path + '/', { book, minimum: min, target: max, expected }, true, done);
  }
  return <form className="phase-form" onSubmit={save}>
    {current && <p>현재 가용 {quantity(current.quantity)} · 발송 후 미입고 {quantity(current.expected)}{current.suggested > 0 && ' · 발주 후보 ' + quantity(current.suggested)}</p>}
    <label>안전재고<input type="number" min={0} max={maxTextbookQuantity} value={minimum} required
      disabled={command.busy} readOnly={command.uncertain} onChange={(e) => setMinimum(e.target.value)} /></label>
    <label>보충 목표<input type="number" min={0} max={maxTextbookQuantity} value={target} required
      disabled={command.busy} readOnly={command.uncertain} onChange={(e) => setTarget(e.target.value)} /></label>
    {stale && <div>
      <p role="alert">다른 직원이 기준을 변경했습니다. 최신 기준을 불러온 뒤 다시 입력하세요.</p>
      <button type="button" className="button" onClick={() => {
        setExpected(current?.id ?? null);
        setMinimum(current ? String(current.minimum) : '');
        setTarget(current ? String(current.target) : '');
        command.clear();
        command.resetIntent();
      }}>최신 기준 불러오기</button>
    </div>}
    {(error || command.error) && <p role="alert">{error || command.error}</p>}
    <button type="submit" className="button primary" disabled={command.busy || stale}>
      {command.uncertain ? '같은 요청 확인' : '안전재고 저장'}
    </button>
  </form>;
}
