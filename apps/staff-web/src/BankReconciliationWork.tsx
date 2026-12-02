import { useLayoutEffect, useState } from 'react';
import { won } from '../shared/billing';
import type { BankBoard, BankLine } from '../shared/bank-reconciliation';
import { useResource } from './api';
import { DataSheet, SheetFillerCell } from './DataSheet';
import { StaffSearchField } from './StaffSearchField';
import { Settings2 } from 'lucide-react';
import styles from './FeeBankLayout.module.css';
import { ListLoadStatus, RecordSkeleton } from './ListLoading';
import { PageHeading } from './PageHeading';
import { RecordWorkspace } from './RecordWorkspace';
import { StaffSelect } from './StaffSelect';
import { WorkFrame } from './WorkFrame';
import type { WorkProps } from './WorkList';
import { State } from './ui';
import { BankReconciliationForm } from './BankReconciliationForm';

interface ReconciliationRow {
  id: string;
  day: string;
  name: string;
  reference: string;
  amount: number;
  detail: string;
  settlement?: BankLine;
}
const modes = { receipt: '입금 배분', line: 'PG·단말 정산', request: '환불 결재' } as const;
export function BankReconciliationWork({ prefix, version, route, go, restore, notify }: WorkProps) {
  const base = prefix + '/bank-reconciliation',
    board = useResource<BankBoard>(base, version, true),
    record = route.record;
  const mode = Object.hasOwn(modes, route.status) ? (route.status as keyof typeof modes) : 'receipt';
  const [revision, setRevision] = useState(0);
  useLayoutEffect(() => {
    restore(!board.error);
  }, [restore, board.data, board.error, record]);
  const data = board.data;
  const rows: ReconciliationRow[] | undefined =
    mode === 'receipt'
      ? data?.receipts.map((r) => ({
          id: r.id,
          day: r.day,
          name: r.payer,
          reference: r.account + ' · ' + r.reference,
          amount: r.amount,
          detail: (r.purpose === 'settlement' ? '가맹점 대사 잔액 ' : '미배분 ') + won(r.remaining),
        }))
      : mode === 'line'
        ? data?.lines.map((l) => ({
            id: l.id,
            day: l.tradeDay,
            name: l.merchant,
            reference: l.issuer + ' · ' + l.reference,
            amount: l.gross,
            settlement: l,
            detail: l.confirmed
              ? '대사 완료'
              : l.actual === null
                ? '미확인'
                : '입금 차이 ' + won(l.actual - l.net),
          }))
        : data?.requests.map((r) => ({
            id: r.id,
            day: r.day,
            name: r.name,
            reference: r.title,
            amount: r.payment.amount,
            detail:
              r.allowed === false
                ? '반려'
                : r.allowed === null
                  ? '결재 대기'
                  : r.state === 'done'
                    ? '환불 완료'
                    : r.state === 'declined'
                      ? '환불 거절'
                      : '승인 · 실행 대기',
          }));
  const visible = rows?.filter((r) =>
    [
      r.name,
      r.reference,
      r.detail,
      r.day,
      ...(r.settlement ? [r.settlement.dueDay, r.settlement.day] : []),
    ]
      .join(' ')
      .toLowerCase()
      .includes(route.q.trim().toLowerCase()),
  );
  const list = { ...route, section: 'bank', record: '', selected: '', full: false };
  const open = (id: string, from: string) =>
    go({ ...list, record: id }, { from, target: 'work-detail' });
  function close() {
    if (history.state?.fromOrg === route.org && history.state?.fromArea === 'billing') {
      history.back();
      return;
    }
    go(list, { replace: true, target: 'bank-' + record });
  }
  const title =
    record === 'policy'
      ? '환불·과납 설정'
      : record === 'new'
        ? { receipt: '입금 접수', line: '정산 명세 등록', request: '환불 신청' }[mode]
        : modes[mode];
  async function saved(id: string) {
    await board.refetch();
    setRevision((n) => n + 1);
    void notify('재무 기록을 저장했습니다.');
    if (record === 'new') go({ ...list, record: id }, { replace: true, target: 'work-detail' });
  }
  return (
    <RecordWorkspace route={route} open={!!record} full={!!record && route.full}>
      <div className={'desk-list sheet-surface ' + styles.bankList} data-split-pane="list">
        <PageHeading
          title="입금·환불 대사"
          status={<ListLoadStatus fetching={board.loading} ready={!!data} />}
        >
          <button className="button" data-focus="bank-new" onClick={() => open('new', 'bank-new')}>
            {{ receipt: '입금 접수', line: '정산 명세 등록', request: '환불 신청' }[mode]}
          </button>
          {mode !== 'line' && (
            <button
              className="icon-button"
              aria-label={mode === 'receipt' ? '과납 처리 설정' : '결재 설정'}
              title={mode === 'receipt' ? '과납 처리 설정' : '결재 설정'}
              data-focus="bank-policy"
              onClick={() => open('policy', 'bank-policy')}
            >
              <Settings2 size={16} aria-hidden />
            </button>
          )}
        </PageHeading>
        <div className={styles.toolbar} role="group" aria-label="대사 조회 조건">
          <StaffSelect
            label="대사 업무"
            name="reconciliation"
            value={mode}
            options={Object.entries(modes).map(([value, label]) => ({ value, label }))}
            onChange={(v) => go({ ...list, status: v, q: '' }, { target: 'heading' })}
          />
          <StaffSearchField
            label="입금·가맹점·수업 검색"
            placeholder="이름·거래번호·날짜 검색"
            value={route.q}
            onChange={(value) => go({ ...list, q: value }, { edit: true })}
          />
        </div>
        <DataSheet
          columns={[
            {
              key: 'source',
              label: mode === 'request' ? '학생' : mode === 'line' ? '가맹점' : '입금자',
              width: 140,
              sticky: 'primary',
            },
            { key: 'amount', label: '금액', width: 130, align: 'end' },
            { key: 'reference', label: mode === 'request' ? '원 청구' : '거래 근거', width: 210 },
            { key: 'day', label: '거래일', width: 120 },
            ...(mode === 'line'
              ? [
                  { key: 'expected', label: '예정일 · 입금액', width: 195 },
                  { key: 'actual', label: '실입금일 · 금액', width: 195 },
                ]
              : []),
            { key: 'state', label: '처리 상태', width: 178 },
          ]}
          tableLabel={modes[mode]}
          regionLabel={modes[mode] + ' 가로 스크롤'}
          pending={!data && !board.error}
          tableBusy={board.loading}
          afterTable={
            board.error ? (
              <State kind="error"
                title="대사 목록을 열 수 없습니다"
                action="다시 조회"
                onAction={() => void board.refetch()}
              />
            ) : visible?.length === 0 ? (
              <State title="해당 내역이 없습니다" />
            ) : null
          }
        >
          {visible?.map((r) => (
            <tr key={r.id} data-selected={record === r.id}>
              <td className="sheet-sticky-primary">
                <button
                  className="register-link"
                  data-focus={'bank-' + r.id}
                  onClick={() => open(r.id, 'bank-' + r.id)}
                >
                  {r.name}
                </button>
              </td>
              <td className={'sheet-align-end ' + styles.bankAmount}>
                <span>{won(r.amount)}</span>
                <small className={styles.bankCompactStatus} aria-hidden="true">{r.detail}</small>
              </td>
              <td>{r.reference}</td>
              <td>{r.day}</td>
              {r.settlement && (
                <>
                  <td>
                    {r.settlement.dueDay} · {won(r.settlement.net)}
                  </td>
                  <td>
                    {r.settlement.day ? r.settlement.day + ' · ' + won(r.settlement.actual!) : '미입력'}
                  </td>
                </>
              )}
              <td>{r.detail}</td>
              <SheetFillerCell />
            </tr>
          ))}
        </DataSheet>
      </div>
      {!!record && (
        <div className="desk-panel" data-split-pane="detail">
          <WorkFrame
            title={title}
            full={route.full}
            expand={() => go({ ...route, full: !route.full }, { edit: true })}
            close={close}
          >
            {!data ? (
              board.error ? (
                <State title="거래 기록을 열 수 없습니다" />
              ) : (
                <RecordSkeleton />
              )
            ) : (
              <BankReconciliationForm
                key={[version, mode, record, revision].join('/')}
                mode={mode}
                base={base}
                record={record}
                data={data}
                saved={saved}
                openInvoice={(id) => {
                  const invoice = data.invoices.find((i) => i.id === id);
                  if (invoice)
                    go(
                      { ...list, section: '', status: '', q: '', selected: invoice.student, record: id },
                      { from: 'work-detail', target: 'work-detail' },
                    );
                }}
              />
            )}
          </WorkFrame>
        </div>
      )}
    </RecordWorkspace>
  );
}
