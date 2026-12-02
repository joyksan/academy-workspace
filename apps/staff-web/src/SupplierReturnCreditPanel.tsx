import { useState, type FormEvent } from 'react';
import type { SupplierReturnCreditBoard } from '../shared/supplier-ledger';
import { useResource } from './api';
import { StaffSelect } from './StaffSelect';
import { useStaffCommand } from './useStaffCommand';
import { seoulDay } from '../shared/school';
import { StaffCalendar } from './StaffCalendar';
import styles from './FinanceLedgerWork.module.css';

export function SupplierReturnCreditPanel({ base, bill, version }: { base: string; bill: string; version: string }) {
  const [open, setOpen] = useState(false), [selected, setSelected] = useState(''), [formKey, reset] = useState(0);
  const [day, setDay] = useState(seoulDay);
  const path = base + '/suppliers/' + bill + '/return-credits';
  const list = useResource<SupplierReturnCreditBoard>(open ? path : null, version);
  const command = useStaffCommand(() => void list.refetch());
  const [pending, setPending] = useState<object>();
  const target = list.data?.candidates.find((v) => v.sent === selected);
  const locked = command.busy || command.uncertain;
  const format = new Intl.NumberFormat('ko-KR');
  function record(body: object) {
    setPending(body);
    void command.run(path + '/', body, true, () => {
      reset((n) => n + 1);
      setSelected('');
      setDay(seoulDay());
      command.resetIntent();
      void list.refetch();
    });
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!target || locked || list.loading || list.error) return;
    const f = new FormData(e.currentTarget);
    record({ sent: target.sent, version: target.version, lineNumber: target.lineNumber,
      document: f.get('document'), day, amount: Number(f.get('amount')), note: f.get('note') });
  }
  return <section className={styles.physicalEvidence} aria-label="공급사 반품 차감 증빙">
    <h4>공급사 반품 차감 증빙</h4>
    {!open ? <button type="button" className="button" onClick={() => setOpen(true)}>반품 차감 증빙 열기</button> : <>
      <p>공급사가 보낸 문서를 원 반품에 연결합니다. 환급·상계는 거래처 명세의 처리에서 이 증빙을 선택해 기록하세요.</p>
      {list.loading && !list.data && <p role="status">차감 증빙을 불러오는 중입니다.</p>}
      {list.error && <p role="alert">차감 증빙을 읽지 못했습니다. <button type="button" onClick={() => void list.refetch()}>다시 조회</button></p>}
      {list.data && <>
        {!!list.data.evidence.length && <ul aria-label="등록된 차감 증빙">{list.data.evidence.map((e) => <li key={e.id}>
          <strong>{e.document}</strong> · {e.day} · {format.format(e.amount)}원 · 반품 {e.reference} · 명세 {e.version}판 {e.lineNumber}번 · 남은 금액 {format.format(e.remaining)}원
          <p>{e.note}</p>
        </li>)}</ul>}
        {!list.data.evidence.length && <p>등록된 차감 증빙이 없습니다.</p>}
        {list.data.more && <p>최신 항목을 각 50건까지 표시합니다.</p>}
      </>}
      {list.data?.candidates.length ? <form className="phase-form" onSubmit={submit}>
        <StaffSelect label="차감 증빙의 원 반품" name="supplier-credit-return" value={selected} placeholder="공급사가 수락한 원 반품 선택"
          options={list.data.candidates.map((x) => ({ value:x.sent, label:x.reference + ' · ' + x.orderReference + ' · ' + x.quantity + '권' }))}
          disabled={locked} onChange={(v) => { command.clear(); setSelected(v); }} />
        {target && <fieldset key={target.sent + '/' + formKey} disabled={locked}>
          <label>차감 문서 번호<input name="document" maxLength={100} required /></label>
          <div className={styles.field}><span>문서 날짜</span><StaffCalendar label="차감 문서 날짜" value={day} onChange={setDay} disabled={locked} /></div>
          <label>문서 금액<input name="amount" type="number" min={1} max={999999999} required /></label>
          <label>차감 근거<input name="note" maxLength={200} required /></label>
        </fieldset>}
        <button type="submit" className="button" disabled={!target || locked || list.loading}>차감 증빙 기록</button>
      </form> : list.data && <p>현재 명세에 연결할 수락된 미등록 반품이 없습니다.</p>}
      {command.error && <p role="alert">{command.error}</p>}
      {command.uncertain && <button type="button" disabled={command.busy || !pending}
        onClick={() => { if (pending) record(pending); }}>같은 요청 확인</button>}
    </>}
  </section>;
}
