import { TextbookCatalogCorrection } from './TextbookCatalogCorrection';
import { useRef, useState } from 'react';
import type { TextbookCatalogDetail, TextbookLedgerEntry, TextbookMovementDetail, TextbookWarehouseDetail } from '../shared/textbook-stock';
import { isAccessDenied, useResource } from './api';
import { TextbookReplenishmentPanel } from './TextbookReplenishment';
import { RecordSkeleton } from './ListLoading';
import { DialogLayer, Modal, State } from './ui';
import { WorkFrame, type FrameActions } from './WorkFrame';
import styles from './TextbookStockWork.module.css';

const sourceLabels = { unclassified: '미분류', academy: '학원 자체 교재', published: '시중 교재' };
const names: Record<string, string> = {
  receive: '입고', transfer: '이동', issue: '지급', 'student-return': '학생 반품', 'supplier-return': '공급사 반품', 'supplier-return-receive': '거절 반품 재입고', count: '실사 조정',
};
const qty = new Intl.NumberFormat('ko-KR');
const prettyDate = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' });

export function TextbookStockDetail({ mode, id, base, version, onChange, ...frame }: FrameActions & {
  mode: 'book' | 'place'; id: string; base: string; version: string; onChange:()=>void;
}) {
  const book = useResource<TextbookCatalogDetail>(mode === 'book' ? base + 'catalog/' + id : null, version);
  const place = useResource<TextbookWarehouseDetail>(mode === 'place' ? base + 'warehouses/' + id : null, version);
  const resource = mode === 'book' ? book : place;
  return <WorkFrame {...frame} title={mode === 'book' ? '교재 상세' : '보관 위치 상세'}>
    {isAccessDenied(resource.error) ? <State kind="denied" title="이 상세를 열 수 없습니다" />
      : resource.error ? <State kind="error" title="이 상세를 불러오지 못했습니다"
        action="다시 조회" onAction={() => void resource.refetch()} />
      : !resource.data ? <RecordSkeleton />
      : <div className={styles.stockDetail}>
        {mode === 'book' && book.data && <>
          <h3>{book.data.title}</h3>
          <dl className={styles.detailFields}>
            <div><dt>교재 구분</dt><dd>{sourceLabels[book.data.sourceKind]}</dd></div>
            <div><dt>품목 코드</dt><dd>{book.data.sku}</dd></div>
            <div><dt>판본</dt><dd>{book.data.edition}</dd></div>
            {book.data.sourceKind === 'published' && <div><dt>출판사</dt><dd>{book.data.publisher}</dd></div>}
            {book.data.sourceKind === 'academy' && <div><dt>개정일</dt><dd>{book.data.revisionDay || '미등록'}</dd></div>}
            {(book.data.isbn || book.data.sourceKind === 'published') && <div><dt>ISBN</dt><dd>{book.data.isbn || '미등록'}</dd></div>}
          </dl>
          <TextbookCatalogCorrection book={book.data} base={base} saved={()=>{void book.refetch();onChange();}}/>
          <Numbers label="보관 위치별 가용 수량" more={book.data.more}
            rows={book.data.balances.map((v) => ({ key: v.id, label: v.campus + ' · ' + v.name, quantity: v.quantity }))} />
        </>}
        {mode === 'place' && place.data && <>
          <h3>{place.data.name}</h3>
          <dl className={styles.detailFields}><div><dt>보관 지점</dt><dd>{place.data.campus}</dd></div></dl>
          <Numbers label="교재별 가용 수량" more={place.data.more}
            rows={place.data.books.map((v) => ({ key: v.id, label: v.title + ' · ' + v.edition, quantity: v.quantity }))} />
          <TextbookReplenishmentPanel base={base} warehouse={id} version={version} />
        </>}
        <RecentLedger key={mode + id} rows={resource.data.ledger} mode={mode} base={base} version={version} />
      </div>}
  </WorkFrame>;
}
function Numbers({ label, more, rows }: { label: string; rows: { key: string; label: string; quantity: number }[]; more: boolean }) {
  return <section aria-label={label} className={styles.detailSection}>
    <h4>{label}</h4>
    {rows.length ? <ul className={styles.detailRows}>{rows.map((r) => <li key={r.key}>
      <span>{r.label}</span><strong>{qty.format(r.quantity)}권</strong>
    </li>)}</ul> : <p>가용 재고가 없습니다.</p>}
    {more && <p>정렬 순서대로 처음 50건을 표시합니다.</p>}
  </section>;
}
function RecentLedger({ rows, mode, base, version }: {
  rows: TextbookLedgerEntry[]; mode: 'book' | 'place'; base: string; version: string;
}) {
  const [trail, setTrail] = useState<string[]>([]);
  const origin = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const id = trail.at(-1);
  const movement = useResource<TextbookMovementDetail>(id ? base + 'movements/' + id : null, version);
  function close() {
    setTrail([]);
    requestAnimationFrame(() => origin.current?.focus({ preventScroll: true }));
  }
  return <section aria-label="최근 수불" className={styles.detailSection}>
    <h4>최근 수불</h4>
    {rows.length ? <ul className={styles.detailRows}>{rows.map((r) => <li key={r.id + '/' + r.warehouse}>
      <span><button type="button" className={`text-button ${styles.movementLink}`} aria-haspopup="dialog" onClick={(e) => {
        origin.current = e.currentTarget;
        setTrail([r.id]);
      }}>{names[r.kind] ?? '수불'} · {mode === 'book' ? r.warehouse : r.book}</button>
      <small>{prettyDate.format(new Date(r.at))}</small></span>
      <strong>{r.delta > 0 ? '+' : ''}{qty.format(r.delta)}권</strong>
    </li>)}</ul> : <p>기록된 수불이 없습니다.</p>}
    <DialogLayer value={id ?? null}>
      {(record) => <Modal title="교재 수불 전표" closePlacement="footer" onClose={close}>
        {movement.error ? <State kind={isAccessDenied(movement.error) ? 'denied' : 'error'}
          title="교재 수불 전표를 열 수 없습니다"
          action={isAccessDenied(movement.error) ? undefined : '다시 조회'}
          onAction={() => void movement.refetch()} />
          : !movement.data || movement.data.id !== record ? <RecordSkeleton />
          : <MovementFields data={movement.data} openOriginal={(original) => {
            if (trail.includes(original) || trail.length >= 8) return;
            closeButton.current?.focus({ preventScroll: true });
            setTrail([...trail,original]);
          }} />}
        <div className="desk-actions">
          {trail.length > 1 && <button type="button" className="button"
            onClick={() => {
              closeButton.current?.focus({ preventScroll: true });
              setTrail(trail.slice(0,-1));
            }}>이전 전표</button>}
          <button type="button" className="button" data-initial ref={closeButton} onClick={close}>닫기</button>
        </div>
      </Modal>}
    </DialogLayer>
  </section>;
}

function MovementFields({ data: v, openOriginal }: {
  data: TextbookMovementDetail; openOriginal: (id: string) => void;
}) {
  return <div className={styles.stockDetail}>
    <h3>{names[v.kind] ?? '수불'} · {v.title} · {v.edition}</h3>
    <dl className={styles.detailFields}>
      <div><dt>품목 코드</dt><dd>{v.sku}</dd></div>
      <div><dt>수불 일시</dt><dd>{prettyDate.format(new Date(v.at))}</dd></div>
      {v.at !== v.recordedAt && <div><dt>기록 일시</dt><dd>{prettyDate.format(new Date(v.recordedAt))}</dd></div>}
      <div><dt>처리 사유</dt><dd>{v.reason}</dd></div>
      {v.purchaseReference && <div><dt>발주 번호</dt><dd>{v.purchaseReference}</dd></div>}
      {v.deliveryReference && <div><dt>납품 번호</dt><dd>{v.deliveryReference}</dd></div>}
      {v.returnReference && <div><dt>반품 번호</dt><dd>{v.returnReference}</dd></div>}
      {v.recoveryReference && <div><dt>회수 번호</dt><dd>{v.recoveryReference}</dd></div>}
    </dl>
    <ul className={styles.detailRows} aria-label="위치별 수불">
      {v.lines.map((line) => <li key={line.id}>
        <span>{line.warehouse}<small>전표 당시 잔량 {qty.format(line.remaining)}권</small></span>
        <strong>{line.delta > 0 ? '+' : ''}{qty.format(line.delta)}권</strong>
      </li>)}
    </ul>
    {v.original && <button type="button" className="button" onClick={() => openOriginal(v.original!)}>
      원 전표 열기
    </button>}
  </div>;
}
