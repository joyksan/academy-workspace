import styles from './FinanceLedgerWork.module.css';
import { useRef, type FormEvent } from 'react';
import { useResource } from './api';
import { seoulDay } from '../shared/school';
import { won } from '../shared/billing';
import {
  supplierActions,
  supplierAmounts,
  type SupplierBill,
  type SupplierEvent,
  type SupplierItem,
  type SupplierReturnCreditBoard,
} from '../shared/supplier-ledger';
import { useAdmissionsDraft } from './useAdmissionsDraft';
import { useStaffCommand } from './useStaffCommand';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';

const freshItem = (): SupplierItem => ({ name: '', ordered: 0, received: 0, billed: 0, price: 0 });
type Action = keyof typeof supplierActions;
export function SupplierBillForm({
  base,
  bill,
  history,
  bills,
  refresh,
  done,
}: {
  base: string;
  bill?: SupplierBill;
  history: SupplierEvent[];
  bills: SupplierBill[];
  refresh: () => void;
  done: (id: string) => void;
}) {
  const req = useStaffCommand(refresh);
  const pending = useRef<Record<string,unknown> | null>(null);
  const { draft, set, leaving, confirmation } = useAdmissionsDraft(
    {
      kind: (bill ? 'revise' : 'open') as Action,
      supplier: '',
      campus: '',
      subject: '',
      reference: '',
      reason: '',
      amount: '',
      day: seoulDay(),
      due: seoulDay(),
      terms: 'received',
      items: bill?.state.items ?? [freshItem()],
      target: '',
      returnCredit: '',
    },
    req.busy,
  );
  const kind = draft.kind,
    amounts = bill && supplierAmounts(bill.state, bill.terms, bill.stock);
  const actions: Action[] = !bill
    ? ['open']
    : bill.state.pending
      ? ['confirm-payment', 'cancel-pending']
      : [
          'revise',
          ...(bill.state.held ? ['release' as const] : ['hold' as const]),
          ...(amounts!.available > 0 ? (['pay', 'pending'] as const) : []),
          ...(amounts!.balance < 0 && !bill.state.held ? (['refund', 'offset'] as const) : []),
        ];
  const action = actions.includes(kind) ? kind : actions[0];
  const attachCredit = !!bill?.stock && (action==='refund' || action==='offset');
  const credits = useResource<SupplierReturnCreditBoard>(
    attachCredit && bill ? base+'/suppliers/'+bill.id+'/return-credits' : null, bill?.version ?? 0,
  );
  const eligibleCredits = credits.data?.evidence.filter(e => e.remaining>0 && e.day<=draft.day) ?? [];
  const selectedCredit = eligibleCredits.find(e=>e.id===draft.returnCredit);
  function post(input: Record<string,unknown>) {
    pending.current=input;
    void req.run<{id:string}>(base+'/supplier-commands/',input,true,(result)=>{
      leaving.current=true;
      done(result.id);
    });
  }
  function save(e: FormEvent) {
    e.preventDefault();
    if (req.uncertain && pending.current) return post(pending.current);
    if (attachCredit && !selectedCredit) return;
    const target = bills.find((b) => b.id === draft.target);
    post({
      ...draft, kind:action, amount:Number(draft.amount), bill:bill?.id, expected:bill?.version,
      pendingReference:bill?.state.pending?.reference, target:target?.id, targetVersion:target?.version,
      returnCredit:attachCredit?selectedCredit?.id:undefined,
    });
  }
  function editItem(i: number, patch: Partial<SupplierItem>) {
    set({ ...draft, items: draft.items.map((item, k) => (k === i ? { ...item, ...patch } : item)) });
  }
  return (
    <form className={`phase-form ${styles.form}`} onSubmit={save}>
      {bill && (
        <>
          <h3>
            {bill.supplier} · {bill.document}
          </h3>
          <p>
            명세 {won(amounts!.face)} · 미지급 {won(amounts!.balance)} · 지급 가능{' '}
            {won(amounts!.available)}
          </p>
          {bill.stock && <section aria-label="교재 재고 대조" className={styles.physicalEvidence}>
            <h4>교재 재고 대조</h4>
            {bill.stock.stale && <p role="status">정정된 명세의 발주 연결을 교재 재고에서 다시 확인하세요.</p>}
            {bill.stock.lines.map((line) => (
              <p key={line.lineNumber}>{line.lineNumber}번 품목 · 발주 {line.ordered}권 · 실입고 {line.received}권
                {line.returned > 0 ? ' · 공급사 반품 ' + line.returned + '권' : ''}
                {' · 명세 ' + (bill.state.items[line.lineNumber - 1]?.billed ?? 0) + '권'}
                <br />발주 번호 {line.references.join(', ')}
              </p>
            ))}
            <p>{bill.terms === 'received' ? '연결한 항목은 실입고에서 반품을 뺀 수량까지 지급할 수 있습니다.'
              : '선지급 조건은 그대로 유지합니다. 실입고 및 반품은 대조용입니다.'}</p>
          </section>}
          {bill.state.pending && (
            <p role="status">
              이체 확인 대기 · {bill.state.pending.reference} · {won(bill.state.pending.amount)}
            </p>
          )}
        </>
      )}
      <fieldset className={styles.sections} disabled={req.busy || req.uncertain || !!confirmation}>
        {bill && (
          <div className={styles.field}>
            <span>처리 종류</span>
            <StaffSelect
              name="supplier-action"
              label="처리 종류"
              value={action}
              options={actions.map((value) => ({ value, label: supplierActions[value] }))}
              onChange={(v) => set({ ...draft, kind: v as Action })}
            />
          </div>
        )}
        <div className={styles.fields}>
          {!bill && (
            <>
              <label>
                거래처 명세 번호
                <input
                  required
                  maxLength={200}
                  value={draft.reference}
                  onChange={(e) => set({ ...draft, reference: e.target.value })}
                />
              </label>
              {(['supplier', 'campus', 'subject'] as const).map((k, i) => (
                <label key={k}>
                  {['거래처', '지점', '과목'][i]}
                  <input
                    value={draft[k]}
                    required={k === 'supplier'}
                    maxLength={200}
                    onChange={(e) => set({ ...draft, [k]: e.target.value })}
                  />
                </label>
              ))}
              <div className={styles.field}>
                <span>계약상 지급 조건</span>
                <StaffSelect
                  name="supplier-terms"
                  label="계약상 지급 조건"
                  value={draft.terms}
                  options={[
                    { value: 'received', label: '검수한 수량만 지급' },
                    { value: 'advance', label: '명세 수량 선지급 가능' },
                  ]}
                  onChange={(v) => set({ ...draft, terms: v })}
                />
              </div>
              <div className={styles.field}>
                <span>지급기한</span>
                <StaffCalendar
                  label="지급기한"
                  value={draft.due}
                  onChange={(v) => set({ ...draft, due: v })}
                />
              </div>
            </>
          )}
          <div className={styles.field}>
            <span>거래일</span>
            <StaffCalendar
              label="거래일"
              value={draft.day}
              onChange={(v) => set({ ...draft, day: v })}
            />
          </div>
        </div>
        {(action === 'open' || action === 'revise') && (
          <>
            {draft.items.map((item, i) => (
              <fieldset className={styles.item} key={i}>
                <legend>품목 {i + 1}</legend>
                <label className={styles.itemName}>
                  품목명
                  <input
                    required
                    value={item.name}
                    onChange={(e) => editItem(i, { name: e.target.value })}
                  />
                </label>
                {(['ordered', 'received', 'billed', 'price'] as const).map((k, n) => (
                  <label key={k}>
                    {['발주 수량', '입고 수량', '청구 수량', '단가'][n]}
                    <input
                      type="number"
                      min={k === 'price' ? 1 : 0}
                      max={999999999}
                      required
                      value={item[k]}
                      onChange={(e) => editItem(i, { [k]: Number(e.target.value) })}
                    />
                  </label>
                ))}
                {draft.items.length > 1 && (
                  <button
                    type="button"
                    className={`text-button ${styles.itemAction}`}
                    onClick={() => set({ ...draft, items: draft.items.filter((_, n) => n !== i) })}
                  >
                    품목 삭제
                  </button>
                )}
              </fieldset>
            ))}
            <button
              type="button"
              className="button"
              onClick={() => set({ ...draft, items: [...draft.items, freshItem()] })}
            >
              품목 추가
            </button>
          </>
        )}
        {attachCredit && <div className={styles.field}>
          <span>반품 차감 증빙</span>
          <StaffSelect name="supplier-return-credit" label="반품 차감 증빙" value={selectedCredit?.id ?? ''}
            placeholder="사용할 차감 증빙 선택" options={eligibleCredits.map(e=>({
              value:e.id,label:e.document+' · 남은 '+won(e.remaining),
            }))} onChange={(returnCredit)=>set({...draft,returnCredit})} disabled={req.busy || req.uncertain}/>
          {credits.error ? <p role="alert">증빙을 조회하지 못했습니다.</p> :
            credits.data && !eligibleCredits.length && <p>거래일에 사용할 수 있는 차감 증빙이 없습니다.</p>}
        </div>}
        {['pay', 'pending', 'refund', 'offset'].includes(action) && (
          <label>
            처리 금액
            <input
              type="number"
              min="1"
              required
              value={draft.amount}
              onChange={(e) => set({ ...draft, amount: e.target.value })}
            />
          </label>
        )}
        {action === 'offset' && (
          <div className={styles.field}>
            <span>상계할 명세</span>
            <StaffSelect
              name="supplier-offset"
              label="상계할 명세"
              value={draft.target || 'none'}
              options={[
                { value: 'none', label: '명세 선택' },
                ...bills
                  .filter(
                    (b) =>
                      b.id !== bill?.id &&
                      b.supplier === bill?.supplier &&
                      supplierAmounts(b.state, b.terms, b.stock).available > 0,
                  )
                  .map((b) => ({ value: b.id, label: b.document })),
              ]}
              onChange={(v) => set({ ...draft, target: v })}
            />
          </div>
        )}
        {bill && (
          <label>
            근거 문서·이체 번호
            <input
              required
              maxLength={200}
              value={draft.reference}
              onChange={(e) => set({ ...draft, reference: e.target.value })}
            />
          </label>
        )}
        <label>
          처리 사유
          <input
            required
            maxLength={200}
            value={draft.reason}
            onChange={(e) => set({ ...draft, reason: e.target.value })}
          />
        </label>
      </fieldset>
      {req.error && <p role="alert">{req.error}</p>}
      {confirmation}
      <button className="button primary" disabled={req.busy || !!confirmation || (attachCredit && !selectedCredit && !req.uncertain)}>
        {req.uncertain ? '같은 요청 확인' : supplierActions[action]}
      </button>
      {history.length > 0 && (
        <section>
          <h3>원본과 처리 이력</h3>
          {history.map((h) => (
            <p key={h.version}>
              {h.day} · {supplierActions[h.kind as Action]} · {h.reference} · {h.reason}
              {h.cash !== 0 ? ' · ' + won(h.cash) : ''}{h.creditDocument && ' · 차감 문서 '+h.creditDocument}
            </p>
          ))}
        </section>
      )}
    </form>
  );
}
