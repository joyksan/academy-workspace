import { useRef, useState, type FormEvent } from 'react';
import type { TextbookCount, TextbookStockRow, TextbookWarehouse } from '../shared/textbook-stock';
import { send, useResource } from './api';
import { StaffSelect } from './StaffSelect';
import { Modal } from './ui';
import { useStaffCommand } from './useStaffCommand';
import { useProtectedDraft } from './useProtectedDraft';
import styles from './TextbookStockWork.module.css';

const date = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'medium',
});

const emptyCountDraft = { counted: '', reason: '' };

export function TextbookCountForm({ base, version, book, warehouses, from, close, saved }: {
  base: string;
  version: string;
  book: TextbookStockRow;
  warehouses: TextbookWarehouse[];
  from: string;
  close: () => void;
  saved: () => void;
}) {
  const [warehouse, setWarehouse] = useState(from || warehouses[0]?.id || '');
  const [snapshot, setSnapshot] = useState<TextbookCount | null>(null);
  const [closed, setClosed] = useState('');
  const [cancelError, setCancelError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const active = useResource<{ count: TextbookCount | null }>(
    warehouse ? base + 'counts?' + new URLSearchParams({ book: book.id, warehouse }) : null, version,
  );
  const match = snapshot?.warehouse === warehouse ? snapshot : active.data?.count;
  const count = match && match.id !== closed ? match : null;
  const command = useStaffCommand(() => { setSnapshot(null); void active.refetch(); });
  const previous = useRef<{ path: string; body: object; complete: (v: unknown) => void } | null>(null);
  const locked = command.busy || command.uncertain || cancelling;
  const { draft, set, requestLeave, confirmation, confirming, captureField, leaving } =
    useProtectedDraft(emptyCountDraft, locked, false, '교재 실사 입력');
  const { counted, reason } = draft;
  const closeCount = () => requestLeave(close);
  const entered = /^\d+$/.test(counted) ? Number(counted) : null;
  const options = warehouses.map((w) => ({ value: w.id, label: w.campus + ' · ' + w.name }));

  function run(path: string, body: object, complete: (v: unknown) => void) {
    previous.current = { path, body, complete };
    void command.run(path, body, true, complete);
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (locked || confirming) return;
    if (!count) {
      if (warehouse && active.data) run(base + 'counts/', { book: book.id, warehouse }, (value) => {
        command.resetIntent();
        setSnapshot((value as TextbookCount).status === 'open' ? value as TextbookCount : null);
        void active.refetch();
      });
    } else if (entered !== null && reason.trim()) {
      run(base + 'counts/' + count.id + '/confirm/', { counted: entered, reason: reason.trim() }, () => {
        set(emptyCountDraft);
        leaving.current = true;
        saved();
      });
    }
  }
  async function cancel() {
    if (!count || locked) return;
    setCancelling(true);
    setCancelError('');
    try {
      await send(base + 'counts/' + count.id + '/cancel', {}, 'PUT');
      setClosed(count.id);
      setSnapshot(null);
      set(emptyCountDraft);
      command.clear();
      void active.refetch();
    } catch (error) {
      setCancelError(error instanceof Error ? error.message : '실사 취소 여부를 확인하지 못했습니다.');
    } finally {
      setCancelling(false);
    }
  }
  return (
    <Modal title="교재 실사" className={`${styles.dialog} ${styles.countDialog}`} closePlacement="footer" onClose={closeCount}>
      <form className={`phase-form ${styles.form}`} onSubmit={submit} onFocusCapture={captureField}>
        <p className={styles.subject}><strong>{book.title}</strong><span>{book.edition}</span></p>
        <label>보관 위치
          <StaffSelect name="warehouse" label="실사 보관 위치" value={warehouse} options={options} disabled={locked || !!count}
            onChange={(value) => { setWarehouse(value); setSnapshot(null); setClosed(''); command.clear(); }} />
        </label>
        {count ? (
          <>
            <div className={styles.countSnapshot}>
              <span>기준 시각 <strong>{date.format(new Date(count.cutoff))}</strong></span>
              <span>장부 수량 <strong>{count.basis}권</strong></span>
            </div>
            <label>실측 수량<input type="number" value={counted} onChange={(e) => set({ ...draft, counted: e.target.value })}
              min={0} max={999999} step={1} inputMode="numeric" required disabled={locked} /></label>
            {entered !== null && <p>반영할 차이 {entered >= count.basis ? '+' : ''}{entered - count.basis}권</p>}
            <label>조정 사유<input value={reason} onChange={(e) => set({ ...draft, reason: e.target.value })}
              maxLength={200} required disabled={locked} /></label>
          </>
        ) : <p className={styles.hint}>기준 시각의 장부 수량을 기록한 뒤, 실제로 센 수량을 입력하세요.</p>}
        {active.error && <p role="alert">실사 기록을 불러오지 못했습니다. <button type="button" className="text-button"
          onClick={() => void active.refetch()}>다시 조회</button></p>}
        {(command.error || cancelError) && <p role="alert">{command.error || cancelError}</p>}
        <div className="desk-actions">
          <button type="button" className="button" onClick={closeCount} disabled={locked}>닫기</button>
          {count && <button type="button" className="button" onClick={() => requestLeave(() => void cancel())} disabled={locked}>진행 중인 실사 취소</button>}
          {command.uncertain ? (
            <button type="button" className="primary" disabled={command.busy} onClick={() => {
              const retry = previous.current;
              if (retry) run(retry.path, retry.body, retry.complete);
            }}>같은 요청 확인</button>
          ) : (
            <button type="submit" className="primary" disabled={locked || (count ? entered === null || !reason.trim() : !active.data)}>
              {count ? '실사 차이 확정' : '기준 시각 기록'}
            </button>
          )}
        </div>
      </form>
      {confirmation}
    </Modal>
  );
}
