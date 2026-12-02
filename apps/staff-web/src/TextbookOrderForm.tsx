import { useRef, useState, type FormEvent } from 'react';
import type { TextbookBillLine, TextbookBillMatch, TextbookOrder, TextbookStockRow, TextbookWarehouse } from '../shared/textbook-stock';
import { useResource } from './api';
import { StaffSelect } from './StaffSelect';
import { Modal } from './ui';
import { TextbookInspectionForm } from './TextbookInspectionForm';
import { TextbookSupplierReturnForm } from './TextbookSupplierReturnForm';
import { useStaffCommand } from './useStaffCommand';
import { requestDraftLeave } from './useDraftLeave';
import { useProtectedDraft } from './useProtectedDraft';
import styles from './TextbookStockWork.module.css';

const orderFields = { supplier:'', reference:'', quantity:'', delivery:'', note:'' };

export function TextbookOrderForm({ base, book, version, warehouses, from, close, updated }: {
  base: string;
  book: TextbookStockRow;
  version: string;
  warehouses: TextbookWarehouse[];
  from: string;
  close: () => void;
  updated: (received: boolean) => void;
}) {
  const [returnMode, setReturnMode] = useState(false);
  const [inspectionMode, setInspectionMode] = useState(false);
  const inspectionTrigger = useRef<HTMLButtonElement>(null);
  const returnTrigger = useRef<HTMLButtonElement>(null);
  const [warehouse, setWarehouse] = useState(from || warehouses[0]?.id || '');
  const [selected, setSelected] = useState('new');
  const orders = useResource<{ rows: TextbookOrder[]; more: boolean }>(
    warehouse ? base + 'orders?' + new URLSearchParams({ book: book.id, warehouse }) : null, version,
  );
  const command = useStaffCommand(() => void orders.refetch());
  const pending = useRef<{ path: string; body: object; complete: (value: unknown) => void } | null>(null);
  const order = orders.data?.rows.find((item) => item.id === selected);
  const [selectedBill, setSelectedBill] = useState('');
  const [selectedLine, setSelectedLine] = useState('');
  const review = useResource<{
    match: TextbookBillMatch | null;
    documents: { id: string; version: number; document: string; items: TextbookBillLine[] }[];
    more: boolean;
  }>(order?.stage === 'dispatched' ? base + 'orders/' + order.id + '/bill' : null, version);
  const statement = review.data?.documents.find((d) => d.id === selectedBill);
  const match = review.data?.match;
  const net = match ? match.received - match.returned : 0;
  const format = new Intl.NumberFormat('ko-KR');
  const locked = command.busy || command.uncertain;
  const { draft, set, requestLeave, confirmation, confirming, captureField } =
    useProtectedDraft(orderFields, locked, false, '교재 발주');
  const closeOrder = () => {
    if(locked)return;
    if(inspectionMode||returnMode){if(requestDraftLeave(close))close();}
    else requestLeave(close);
  };
  const isNew = selected === 'new';
  const remaining = order ? order.quantity - order.received - order.held : 0;
  const isReceipt = order?.stage === 'dispatched';
  const action = isNew ? '발주 요청 등록' : !order ? '' : isReceipt ? '실입고 확정' : order.stage === 'requested' ? '발주 승인' : '발송 기록';
  const stage = !order ? '' : order.stage === 'requested' ? '승인 대기' : order.stage === 'approved' ? '승인됨' : remaining === 0 ? order.held ? '검수 보류 중' : '입고 완료' : '발송 기록됨';
  const ready = !!orders.data && !orders.error && !orders.loading && (isNew || !!order && (!isReceipt || remaining > 0));
  function run(path: string, body: object, complete: (value: unknown) => void) {
    pending.current = { path, body, complete };
    void command.run(path, body, true, complete);
  }
  function retryPending() {
    const retry = pending.current;
    if (retry) run(retry.path, retry.body, retry.complete);
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (locked || confirming || !ready) return;
    const field = (name: keyof typeof draft) => draft[name].trim();
    function complete(value: unknown) {
      command.resetIntent();
      set(orderFields);
      if (isNew) setSelected((value as { id: string }).id);
      // The keyed fieldset resets step inputs without resetting Radix backing selectors.
      void orders.refetch();
      updated(isReceipt);
      if (isReceipt) void review.refetch();
    }
    if (isNew) run(base + 'orders/', {
      book: book.id, warehouse, supplier: field('supplier'), reference: field('reference'), quantity: Number(field('quantity')),
    }, complete);
    else if (order && !isReceipt) run(base + 'orders/' + order.id + '/steps/', {
      step: order.stage === 'requested' ? 'approve' : 'dispatch', note: field('note'),
    }, complete);
    else if (order) run(base + 'movements/', {
      book: book.id, warehouse, kind: 'receive', order: order.id, quantity: Number(field('quantity')),
      delivery: field('delivery'), reason: field('note'),
    }, complete);
  }
  return (
    <Modal title="교재 발주" className={`${styles.dialog} ${styles.orderDialog}`} closePlacement="footer" onClose={closeOrder}>
      {inspectionMode && order ? <TextbookInspectionForm base={base} order={order} version={version}
        locked={locked} busy={command.busy} uncertain={command.uncertain} error={command.error}
        run={(path, body, done) => run(path, body, () => { command.resetIntent(); done(); })}
        retry={retryPending}
        back={() => { command.clear(); setInspectionMode(false); requestAnimationFrame(() => inspectionTrigger.current?.focus({ preventScroll: true })); }}
        updated={() => { void orders.refetch(); void review.refetch(); updated(true); }} /> : returnMode && order ? <TextbookSupplierReturnForm base={base} book={book} order={order} version={version}
        busy={command.busy} uncertain={command.uncertain} error={command.error}
        run={(path, body, done) => run(path, body, () => { command.resetIntent(); done(); })}
        retry={retryPending} back={() => { command.clear(); setReturnMode(false); requestAnimationFrame(() => returnTrigger.current?.focus({ preventScroll: true })); }}
        updated={() => { updated(true); void review.refetch(); }} /> :
      <form className={`phase-form ${styles.form}`} onSubmit={submit} onFocusCapture={captureField}>
        <p className={styles.subject}><strong>{book.title}</strong><span>{book.edition}</span></p>
        <label>보관 위치<StaffSelect label="발주 보관 위치" name="order-warehouse" value={warehouse}
          options={warehouses.map((w) => ({ value: w.id, label: w.campus + ' · ' + w.name }))}
          disabled={locked} onChange={(id) => requestLeave(() => { command.clear(); setWarehouse(id); setSelected('new'); setSelectedBill(''); setSelectedLine(''); })} /></label>
        <label>발주<StaffSelect label="발주 선택" name="stock-order" value={selected}
          options={[
            { value: 'new', label: '새 발주 요청' },
            ...(orders.data?.rows ?? []).map((v) => ({ value: v.id, label: v.reference + ' · ' + v.supplier })),
          ]}
          onChange={(id) => requestLeave(() => { command.clear(); setSelected(id); setSelectedBill(''); setSelectedLine(''); })} disabled={locked || orders.loading || !orders.data} /></label>
        {orders.loading && <p role="status">발주 기록을 불러오는 중입니다.</p>}
        {orders.data?.more && <p>최근 발주 50건만 표시합니다.</p>}
        {orders.error && <p role="alert">발주 기록을 불러오지 못했습니다. <button type="button" className="text-button"
          onClick={() => void orders.refetch()}>다시 조회</button></p>}
        <fieldset key={selected + '/' + (order?.stage ?? '') + '/' + (order?.received ?? 0)} disabled={locked || !ready}>
          {isNew ? <>
            <label>공급처<input name="supplier" value={draft.supplier} onChange={(e) => set({ ...draft, supplier: e.target.value })} maxLength={120} required /></label>
            <label>발주 번호<input name="reference" value={draft.reference} onChange={(e) => set({ ...draft, reference: e.target.value })} maxLength={100} required /></label>
            <label>발주 수량<input type="number" name="quantity" value={draft.quantity} onChange={(e) => set({ ...draft, quantity: e.target.value })} min={1} max={999999} step={1} inputMode="numeric" required /></label>
          </> : order && <>
            <p>{stage} · 발주 {order.quantity}권 · 실입고 {order.received}권{order.held > 0 && ' · 검수 보류 ' + order.held + '권'} · 남은 입고 {remaining}권</p>
            {isReceipt && remaining > 0 && <>
              <label>납품 번호<input name="delivery" value={draft.delivery} onChange={(e) => set({ ...draft, delivery: e.target.value })} maxLength={100} required /></label>
              <label>실입고 수량<input type="number" name="quantity" value={draft.quantity} onChange={(e) => set({ ...draft, quantity: e.target.value })} min={1} max={remaining} step={1} inputMode="numeric" required /></label>
            </>}
            {(!isReceipt || remaining > 0) && <label>처리 메모<input name="note" value={draft.note} onChange={(e) => set({ ...draft, note: e.target.value })} maxLength={200} required /></label>}
            {order.stage === 'approved' && <p>공급처에 직접 발주한 뒤 이곳에 발송을 기록합니다.</p>}
          </>}
        </fieldset>
        {isReceipt && <fieldset disabled={locked || review.loading}>
          <legend>거래명세 대조</legend>
          {review.loading && <p role="status">거래명세를 확인하는 중입니다.</p>}
          {review.error && <p role="alert">거래명세를 불러오지 못했습니다. <button type="button" className="text-button"
            onClick={() => void review.refetch()}>다시 조회</button></p>}
          {match && <>
            <p>{match.document} · {match.lineNumber}번 항목 · {match.item.name}</p>
            <p>연결된 발주 {format.format(match.ordered)}권 · 누적 실입고 {format.format(match.received)}권 · 명세 {format.format(match.item.billed)}권 · 단가 {format.format(match.item.price)}원</p>
            {match.returned > 0 && <p>공급사 반품 {format.format(match.returned)}권 · 반품 후 {format.format(net)}권</p>}
            {match.stale ? <p role="status">명세가 정정됐습니다. 최신 항목을 다시 연결하세요.</p>
              : <p role="status">{match.item.billed === net ? (match.returned ? '반품 후 수량과 명세가 일치합니다.' : '실입고와 명세 수량이 일치합니다.')
                : match.item.billed > net ? (match.returned ? '명세가 반품 후 수량보다 ' : '명세가 실입고보다 ') + format.format(match.item.billed - net) + '권 많습니다.'
                : (match.returned ? '반품 후 수량이 명세보다 ' : '실입고가 명세보다 ') + format.format(net - match.item.billed) + '권 많습니다.'}</p>}
          </>}
          {(!match || match.stale) && review.data && (review.data.documents.length ? <>
            <StaffSelect label="거래명세" name="order-bill" value={selectedBill} placeholder="거래명세 선택"
              disabled={locked || review.loading} onChange={(id) => { setSelectedBill(id); setSelectedLine(''); }}
              options={review.data.documents.filter((d) => !match || d.id === match.bill)
                .map((d) => ({ value: d.id, label: d.document }))} />
            <StaffSelect label="명세 항목" name="order-bill-line" value={selectedLine} placeholder="명세 항목 선택"
              disabled={locked || review.loading || !statement} onChange={setSelectedLine}
              options={(statement?.items ?? []).map((item, i) => ({ value: String(i + 1), label: (i + 1) + '. ' + item.name + ' · ' + item.billed + '권' }))} />
            <button type="button" className="button" disabled={locked || review.loading || !statement || !selectedLine} onClick={() => {
              if (!order || !statement || !selectedLine) return;
              run(base + 'orders/' + order.id + '/bill/', {
                bill: statement.id, version: statement.version, lineNumber: Number(selectedLine),
              }, () => { command.resetIntent(); setSelectedBill(''); setSelectedLine(''); void review.refetch(); });
            }}>명세 항목 연결</button>
          </> : <p>이 공급처와 지점에 등록된 거래명세가 없습니다. 재무의 거래처 원장에서 먼저 등록하세요.</p>)}
          {review.data?.more && <p>최근 거래명세 50건을 표시합니다.</p>}
        </fieldset>}
        {order && isReceipt && <button ref={inspectionTrigger} type="button" className="button" disabled={locked}
          onClick={() => requestLeave(() => { command.clear(); setInspectionMode(true); })}>검수 보류 열기</button>}
        <p className={styles.hint}>실제로 받은 수량만 재고에 반영합니다. 거래처 지급에는 반영하지 않습니다.</p>
        {command.error && <p role="alert">{command.error}</p>}
        <div className="desk-actions">
          <button type="button" className="button" onClick={closeOrder} disabled={locked}>닫기</button>
          {order && isReceipt && order.received > 0 && <button ref={returnTrigger} type="button" className="button" disabled={locked}
            onClick={() => requestLeave(() => { command.clear(); setReturnMode(true); })}>공급사 반품</button>}
          {command.uncertain ? <button type="button" className="primary" disabled={command.busy} onClick={retryPending}>같은 요청 확인</button> : action && !(isReceipt && remaining === 0) &&
            <button type="submit" className="primary" disabled={locked || !ready}>{action}</button>}
        </div>
      </form>}
      {confirmation}
    </Modal>
  );
}
