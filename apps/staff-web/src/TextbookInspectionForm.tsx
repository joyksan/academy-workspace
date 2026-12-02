import { useState, type FormEvent } from 'react';
import type { TextbookInspection, TextbookOrder } from '../shared/textbook-stock';
import { useResource } from './api';
import { useNativeFormDraft } from './useNativeFormDraft';
import { StaffSelect } from './StaffSelect';

export function TextbookInspectionForm({ base, order, version, locked, busy, uncertain, error, run, retry, back, updated }: {
  base: string; order: TextbookOrder; version: string; locked: boolean; busy: boolean; uncertain: boolean;
  error: string; run: (path: string, body: object, done: () => void) => void;
  retry: () => void; back: () => void; updated: () => void;
}) {
  const child=useNativeFormDraft(locked,false,'교재 검수');
  const path = base + 'orders/' + order.id + '/inspection';
  const list = useResource<{ rows: TextbookInspection[]; more: boolean }>(path, version);
  const [result, setResult] = useState<{ item: TextbookInspection; status: 'accept' | 'return' }>();
  const [revision, setRevision] = useState(0);
  const remaining = order.quantity - order.received - order.held;
  function complete() {
    child.reset();
    setResult(undefined);
    setRevision((n) => n + 1);
    void list.refetch();
    updated();
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (locked || !list.data) return;
    const data = new FormData(e.currentTarget);
    const value = (k: string) => String(data.get(k) ?? '');
    if (result) run(path + '/' + result.item.id + '/results/', {
      status: result.status, note: value('note'), quantity:Number(value('processedQuantity')), ...(result.status === 'return' ? { shipment: value('shipment') } : {}),
    }, complete);
    else if (remaining > 0) run(path + '/', {
      delivery: value('delivery'), quantity: Number(value('quantity')), label: value('position'), note: value('note'),
    }, complete);
  }
  return <form className="phase-form" ref={child.form} onFocus={child.capture} onChange={child.changed} onSubmit={submit}>
    <h3>검수 보류</h3>
    <p>{order.reference} · 확정 입고 {order.received}권 · 보류 {order.held}권 · 아직 도착하지 않은 수량 {remaining}권</p>
    <p>격리한 교재는 지급 재고와 검수 후 지급 근거에 포함하지 않습니다. 검수를 통과하거나 실제로 반송한 뒤 결과를 기록하세요.</p>
    {list.loading && !list.data && <p role="status">검수 기록을 읽고 있습니다.</p>}
    {list.error && <p role="alert">검수 기록을 못 읽었습니다. <button type="button" className="text-button"
      onClick={() => void list.refetch()}>다시 조회</button></p>}
    {!!list.data?.rows.length && <ul aria-label="검수 기록">{list.data.rows.map((row) => <li key={row.id}>
      <p><strong>{row.delivery} · {row.quantity}권</strong> · {row.status === 'held' ? '보류' : row.status === 'mixed' ?
        '분할 검수 완료' : row.status === 'accept' ? '입고 확정' : '반송 완료'}</p>
      <p>{row.label} · {row.note}</p>
      {!!row.outcomes.length && <>
        <p>통과 {row.accepted}권 · 반송 {row.returned}권 · 남은 보류 {row.remaining}권</p>
        <ul>{row.outcomes.map(o=><li key={o.id}>{o.status==='accept'?'입고':'반송'} {o.quantity}권 · {o.note}
          {o.shipmentReference && ' · '+o.shipmentReference}</li>)}</ul>
      </>}
      {row.status === 'held' && <button type="button" className="button" disabled={locked}
        onClick={() => child.move(()=>setResult({item:row,status:'accept'}))}>검수 결과 입력: {row.delivery}</button>}
    </li>)}</ul>}
    {list.data?.more && <p>진행 중인 보류 순으로 최대 50건을 표시합니다.</p>}
    {list.data && !list.data.rows.length && <p>아직 보류한 납품이 없습니다.</p>}
    {list.data && (result || remaining > 0) && <fieldset key={revision + '/' + (result?.item.id ?? '')} disabled={locked}>
      <legend>{result ? result.item.delivery + ' 검수 결과' : '새 보류 입고'}</legend>
      {result ? <>
        <StaffSelect label="검수 결과" name="inspection-result" value={result.status}
          onChange={status=>{child.changed();setResult({...result,status:status==='return'?'return':'accept'});}}
          options={[{ value: 'accept', label: '검수 통과 · 입고 확정' }, { value: 'return', label: '검수 불합격 · 실제 반송 기록' }]} />
        <label>이번 검수 수량<input name="processedQuantity" type="number" min={1}
          max={result.item.remaining} defaultValue={result.item.remaining} required /></label>
        {result.status === 'return' && <label>반송 번호<input name="shipment" maxLength={100} required /></label>}
        <label>검수 결과 근거<input name="note" maxLength={200} required /></label>
        <button type="button" className="button" onClick={() => child.move(()=>setResult(undefined))}>결과 입력 취소</button>
      </> : <>
        <label>보류 납품 번호<input name="delivery" maxLength={100} required /></label>
        <label>보류 수량<input name="quantity" type="number" min={1} max={remaining} required /></label>
        <label>격리 장소<input name="position" maxLength={120} required /></label>
        <label>검수 보류 사유<input name="note" maxLength={200} required /></label>
      </>}
    </fieldset>}
    {error && <p role="alert">{error}</p>}
    <div className="desk-actions">
      <button type="button" className="button" disabled={locked} onClick={()=>child.move(back)}>발주로 돌아가기</button>
      {uncertain ? <button type="button" className="primary" disabled={busy} onClick={retry}>같은 요청 확인</button>
        : list.data && (result || remaining > 0) && <button type="submit" className="primary" disabled={locked}>
          {result ? result.status === 'accept' ? '검수 통과 확정' : '실제 반송 기록' : '검수 보류 등록'}
        </button>}
    </div>
    {child.confirmation}
  </form>;
}
