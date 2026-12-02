import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { TextbookOrder, TextbookStockRow, TextbookSupplyReceipt, TextbookSupplyReturn } from '../shared/textbook-stock';
import { useResource } from './api';
import { useNativeFormDraft } from './useNativeFormDraft';
import { StaffSelect } from './StaffSelect';
import styles from './TextbookStockWork.module.css';

const statuses = { sent: '공급사 확인 대기', accepted: '수락', rejected: '거절' };
type Run = (path: string, body: object, complete: () => void) => void;

export function TextbookSupplierReturnForm({ base, book, order, version, busy, uncertain, error, run, retry, back, updated }: {
  base: string; book: TextbookStockRow; order: TextbookOrder; version: string;
  busy: boolean; uncertain: boolean; error: string; run: Run;
  retry: () => void; back: () => void; updated: () => void;
}) {
  const child=useNativeFormDraft(busy||uncertain,false,'교재 공급사 반품');
  const heading = useRef<HTMLElement>(null);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const path = base + 'orders/' + order.id + '/returns';
  const list = useResource<{ receipts: TextbookSupplyReceipt[]; returns: TextbookSupplyReturn[]; more: boolean }>(path, version);
  const [receiptId, setReceiptId] = useState('');
  const [returnId, setReturnId] = useState('');
  const [status, setStatus] = useState('');
  const [reset, setReset] = useState(0);
  const busyOrUncertain = busy || uncertain;
  const receipt = list.data?.receipts.find((x) => x.id === receiptId);
  const target = list.data?.returns.find((x) => x.id === returnId);
  const recovering = target?.status === 'rejected' && target.quantity>target.recovered;
  const remaining = receipt ? receipt.quantity - receipt.returned : 0;
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busyOrUncertain || list.loading || list.error || !list.data) return;
    const data = new FormData(e.currentTarget);
    const note = String(data.get('note') ?? '').trim();
    const done = () => {
      child.reset();
      setReset((n) => n + 1);
      setReceiptId(''); setReturnId(''); setStatus('');
      void list.refetch();
    };
    if (!note) return;
    if (target && recovering) {
      const reference = String(data.get('recovery') ?? '').trim(), resalable = data.get('resalable') === 'on';
      const quantity=Number(data.get('recoverQuantity'));
      if (!reference || !resalable || !Number.isSafeInteger(quantity) || quantity<1 || quantity>target.quantity-target.recovered) return;
      run(path + '/' + target.id + '/recovery/', { reference, note, resalable, quantity }, () => { done(); updated(); });
      return;
    }
    if (target && status && target.status === 'sent') {
      run(path + '/' + target.id + '/result/', { status, note }, done);
      return;
    }
    const quantity = Number(data.get('quantity')), returnReference = String(data.get('reference') ?? '').trim();
    if (!receipt || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > remaining || !returnReference) return;
    run(base + 'movements/', {
      kind: 'supplier-return', book: book.id, warehouse: order.warehouse, original: receipt.id, quantity, returnReference, reason: note,
    }, () => { done(); updated(); });
  }
  return (
    <form className={`phase-form ${styles.form}`} ref={child.form} onFocus={child.capture} onChange={child.changed} onSubmit={send}>
      <p className={styles.subject}><strong ref={heading} tabIndex={-1}>공급사 반품</strong><span>{order.reference} · {book.title}</span></p>
      <p className={styles.hint}>원 입고를 선택하고 실제로 보낸 수량을 기록하세요. 공급사의 응답은 별도로 남깁니다.</p>
      {list.error && <p role="alert">입고·반품 기록을 불러오지 못했습니다. <button type="button" className="text-button"
        onClick={() => void list.refetch()}>다시 조회</button></p>}
      {list.loading && <p role="status">입고·반품 기록을 확인하는 중입니다.</p>}
      {list.data?.more && <p>입고와 반품의 최근 기록을 각각 50건까지 표시합니다.</p>}
      {list.data && <>
        {list.data.returns.length > 0 && (
          <ul className={styles.returnList} aria-label="공급사 반품 기록">
            {list.data.returns.map((row) => <li key={row.id}>
              <span>{row.reference} · 원 입고 {row.receiptReference} · {row.quantity}권 · {statuses[row.status]}{row.recoveryReference && ' · 재입고 ' + row.recoveryReference + ' · 누적 ' + row.recovered + '권'}</span>
              {row.status === 'sent' && <button type="button" className="button" disabled={busyOrUncertain}
                aria-label={row.reference + ' 공급사 응답 기록'} onClick={() => child.move(()=>{setReceiptId('');setReturnId(row.id);setStatus('');})}>
                응답 기록
              </button>}
              {row.status === 'rejected' && row.quantity>row.recovered && <button type="button" className="button" disabled={busyOrUncertain}
                aria-label={row.reference + ' 거절 반품 재입고 기록'} onClick={() => child.move(()=>{setReceiptId('');setReturnId(row.id);setStatus('');})}>
                재입고 기록
              </button>}
            </li>)}
          </ul>
        )}
        <fieldset key={reset + '/' + returnId} disabled={busyOrUncertain || list.loading || !!list.error}>
          {target ? recovering ? <>
            <p>{target.reference} · 회수 {target.recovered}권 · 남은 회수 {target.quantity-target.recovered}권</p>
            <p className={styles.hint}>원 보관 위치에 돌아온 수량 중 다시 지급할 수 있는 권수만 입력하세요. 파손품과 운송 중인 교재는 제외합니다.</p>
            <label>회수 입고 번호<input name="recovery" maxLength={100} required /></label>
            <label>이번 회수 수량<input name="recoverQuantity" type="number" min={1}
              max={target.quantity-target.recovered} defaultValue={target.quantity-target.recovered} required/></label>
            <label><input type="checkbox" name="resalable" required /> 입력한 수량의 실물과 재판매 가능한 상태를 확인했습니다.</label>
          </> : <>
            <p>{target.reference}의 공급사 응답</p>
            <label>응답 결과<StaffSelect name="supply-return-result" label="공급사 응답 결과"
              value={status} placeholder="응답 선택" onChange={value=>{child.changed();setStatus(value);}} required
              options={[{ value: 'accepted', label: '수락' }, { value: 'rejected', label: '거절' }]} /></label>
            {status === 'rejected' && <p className={styles.hint}>거절만으로는 재고를 복구하지 않습니다. 실물이 돌아오면 실제 입고를 별도로 확인하세요.</p>}
          </> : <>
            <label>원 입고<StaffSelect name="supply-receipt" label="공급사 반품 원 입고"
              value={receiptId} placeholder="납품 번호 선택" onChange={value=>child.move(()=>setReceiptId(value))} required
              options={list.data.receipts.filter((row) => row.quantity > row.returned)
                .map((row) => ({ value: row.id, label: row.reference + ' · 반품 가능 ' + (row.quantity - row.returned) + '권' }))} /></label>
            {receipt && <>
              <label>반품 번호<input name="reference" maxLength={100} required /></label>
              <label>출고 수량<input name="quantity" type="number" inputMode="numeric" min={1} max={remaining} step={1} required /></label>
            </>}
          </>}
          {(receipt || target) && <label>처리 근거<input name="note" maxLength={200} required /></label>}
        </fieldset>
      </>}
      <p className={styles.hint}>반품은 실제 출고나 확인된 재입고만 재고에 반영합니다. 환급과 차감 명세는 여기서 처리하지 않습니다.</p>
      {error && <p role="alert">{error} <button type="button" className="text-button" disabled={busyOrUncertain}
        onClick={() => void list.refetch()}>다시 조회</button></p>}
      <div className="desk-actions">
        <button type="button" className="button" disabled={busyOrUncertain} onClick={()=>child.move(back)}>발주로 돌아가기</button>
        {uncertain ? <button type="button" className="primary" disabled={busy} onClick={retry}>같은 요청 확인</button>
          : <button type="submit" className="primary" disabled={busy || list.loading || !!list.error || (!receipt && !target) || (!!target && !status && !recovering)}>
            {recovering ? '거절 반품 재입고 확정' : target ? '공급사 응답 저장' : '반품 출고 기록'}
          </button>}
      </div>
      {child.confirmation}
    </form>
  );
}
