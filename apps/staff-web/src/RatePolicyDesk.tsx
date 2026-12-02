import { useLayoutEffect, useRef, useState } from 'react';
import { won } from '../shared/billing';
import { seoulDay } from '../shared/school';
import {
  feeUnits,
  type FeeDesk,
  type FeeOrigin,
  type FeeReview,
  type FeeRow,
} from '../shared/rate-policy';
import { send, useResource } from './api';
import { DataSheet, SheetCheckboxCell, SheetFillerCell, type DataSheetColumn } from './DataSheet';
import { WorkBatchActions } from './WorkListControls';
import styles from './FeeBankLayout.module.css';
import { ListLoadStatus, RecordSkeleton } from './ListLoading';
import { PageHeading } from './PageHeading';
import { RecordWorkspace } from './RecordWorkspace';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';
import { State } from './ui';
import { WorkFrame } from './WorkFrame';
import type { WorkProps } from './WorkList';
import { FeeCreditForm, FeeFormula, RatePolicyForm, useFeeAction } from './RatePolicyForms';
export function RatePolicyOrigin({
  prefix,
  version,
  invoice,
}: {
  prefix: string;
  version: string;
  invoice: string;
}) {
  const q = useResource<FeeOrigin>(prefix + '/rate-policy/origin/' + invoice, version);
  return q.data?.id ? (
    <details>
      <summary>정기 청구 산정 근거</summary>
      <FeeFormula row={q.data.snapshot} />
      {q.data.reason && <p>발행 취소 · {q.data.reason}</p>}
    </details>
  ) : null;
}
function FeePosting({
  base,
  row,
  version,
  done,
  original,
}: {
  base: string;
  row: FeeRow;
  version: string;
  done: (s: string) => void;
  original: () => void;
}) {
  const [guardian, setGuardian] = useState(row.payers.length === 1 ? row.payers[0].id : ''),
    [reason, setReason] = useState('');
  const [voidId] = useState(() => crypto.randomUUID()),
    [adjustId] = useState(() => crypto.randomUUID()),
    [handoverId] = useState(() => crypto.randomUUID()),
    action = useFeeAction();
  const review = useResource<FeeReview>(
    row.occurrence ? base + '/review/' + row.occurrence : null,
    version,
  );
  return (
    <div className={styles.form}>
      <FeeFormula row={row} />
      {row.invoice && (
        <button type="button" className="button" onClick={original}>
          원 청구 열기
        </button>
      )}
      {row.occurrence ? (
        <>
          <p>{row.voided ? '발행 취소' : row.net ? '발행 완료' : '전액 감액 · 납부할 금액 없음'}</p>
          {review.data?.handover && (
            <p>
              교재 인계 · {review.data.handover.day} · {review.data.handover.quantity}권 ·{' '}
              {review.data.handover.actor} · {review.data.handover.note}
            </p>
          )}
          {!row.voided &&
            row.settings.material &&
            review.data &&
            !review.data.handover &&
            !review.data.delta &&
            review.data.scholarshipApplied && (
              <form
                className={styles.form}
                onSubmit={(e) => {
                  e.preventDefault();
                  const fields = new FormData(e.currentTarget);
                  void action.run(async () => {
                    await send(
                      base + '/handovers/' + row.occurrence + '/' + handoverId,
                      {
                        day: fields.get('day'),
                        quantity: Number(fields.get('quantity')),
                        note: fields.get('note'),
                      },
                      'PUT',
                    );
                    await review.refetch();
                    done('장학 교재 인계를 기록했습니다.');
                  });
                }}
              >
                <label>
                  지급일
                  <input name="day" type="date" required defaultValue={seoulDay()} max={seoulDay()} />
                </label>
                <label>
                  지급 수량(권)
                  <input required type="number" name="quantity" min={1} max={9999} />
                </label>
                <label>
                  인계 근거
                  <input required name="note" maxLength={120} />
                </label>
                <button className="button" disabled={action.busy}>
                  교재 인계 기록
                </button>
              </form>
            )}
          {review.data?.history.map((h) => (
            <p key={h.sequence}>
              {h.sequence}차 조정 · {won(h.adjustment)} · {h.reason}
              {h.credit ? ' · 이월금 적립' : ''}
            </p>
          ))}
          {!row.voided && (
            <>
              <label>
                조정·취소 사유
                <input maxLength={120} value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
              {!!review.data?.delta && row.settings.retroactive && (
                <button
                  type="button"
                  className="button"
                  disabled={action.busy || !reason.trim()}
                  onClick={() =>
                    void action.run(async () => {
                      await send(
                        base + '/review/' + row.occurrence + '/' + adjustId,
                        { reason, digest: review.data!.digest },
                        'PUT',
                      );
                      done('장학 변경을 반영했습니다.');
                    })
                  }
                >
                  장학 차액 {won(review.data.delta)} 반영
                </button>
              )}
              {!review.data?.history.length && (
                <button
                  type="button"
                  className="button"
                  disabled={action.busy || !reason.trim()}
                  onClick={() =>
                    void action.run(async () => {
                      await send(base + '/voids/' + row.occurrence + '/' + voidId, { reason }, 'PUT');
                      done('발행을 취소하고 사용한 이월금을 복원했습니다.');
                    })
                  }
                >
                  발행 취소
                </button>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <label>
            납부 가능 보호자
            <StaffSelect
              name="feeGuardian"
              label="납부 가능 보호자"
              value={guardian}
              onChange={setGuardian}
              options={[
                { value: '', label: '보호자 선택' },
                ...row.payers.map((p) => ({ value: p.id, label: p.name })),
              ]}
            />
          </label>
          <button
            type="button"
            className="primary"
            disabled={action.busy || !guardian}
            onClick={() =>
              void action.run(async () => {
                await send(
                  base + '/issues',
                  {
                    cycle: row.cycle,
                    rows: [
                      {
                        item: row.item,
                        student: row.student,
                        startsOn: row.startsOn,
                        guardian,
                        digest: row.digest,
                      },
                    ],
                  },
                  'PUT',
                );
                done('선택한 청구를 발행했습니다.');
              })
            }
          >
            선택 발행
          </button>
        </>
      )}
      {action.error && <p role="alert">{action.error}</p>}
    </div>
  );
}
export function RatePolicyDesk({ prefix, version, route, go, restore, notify }: WorkProps) {
  const base = prefix + '/rate-policy',
    day = route.day || seoulDay(),
    cycle = day.slice(0, 8) + '01',
    view = route.status || 'preview',
    record = route.record;
  const q = useResource<FeeDesk>(base + '?' + new URLSearchParams({ cycle, asOf: day }), version),
    d = q.data;
  const rows = d?.rows ?? [],
    row = rows.find((r) => record === 'row:' + r.key),
    policy = d?.policies.find((p) => record === 'policy:' + p.id);
  const list = { ...route, record: '', full: false },
    [picked, setPicked] = useState<Record<string, string>>({}),
    action = useFeeAction();
  const eligible = rows.filter((r) => !r.occurrence && r.payers.length === 1);
  const selected = eligible.filter((r) => picked[r.key] === r.digest);
  // The issue endpoint commits at most 200 invoices per transaction.
  const selectionLimit = 200;
  const batch = eligible.slice(0, selectionLimit);
  const allSelected = batch.length > 0 && batch.every((r) => picked[r.key] === r.digest);
  const selectLabel =
    eligible.length > selectionLimit ? '발행 가능한 청구 처음 200건 선택' : '발행 가능한 청구 전체 선택';
  const selectAll = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = selected.length > 0 && !allSelected;
  }, [selected.length, allSelected, view]);
  useLayoutEffect(() => {
    restore(!q.error);
  }, [restore, q.data, q.error, record]);
  function open(id: string) {
    go({ ...list, record: id }, { from: 'fees-' + id, target: 'work-detail', replace: !!record });
  }
  function close() {
    if (
      history.state?.fromWorkList &&
      history.state.fromOrg === route.org &&
      history.state.fromArea === route.area
    )
      history.back();
    else go(list, { replace: true, target: 'fees-' + record });
  }
  function done(message: string) {
    void q.refetch();
    void notify(message);
    close();
  }
  function original(id: string, student: string) {
    go(
      { ...list, section: '', status: '', selected: student, record: id },
      { from: 'fees-' + record, target: 'work-detail' },
    );
  }
  const title =
    record === 'credit'
      ? '이월금 등록'
      : record.startsWith('policy:')
        ? '수강료 정책'
        : row
          ? row.name + ' · ' + row.title
          : '청구 산정 근거';
  const primary = (label: string): DataSheetColumn => ({
    key: 'name',
    label,
    width: 144,
    sticky: 'primary',
  });
  const amount = (key: string, label: string): DataSheetColumn => ({
    key,
    label,
    width: 110,
    align: 'end',
  });
  const titleColumn = { key: 'title', label: '청구 항목', width: 180 };
  const check: DataSheetColumn = {
    key: 'check',
    label: '발행 선택',
    kind: 'check',
    sticky: 'check',
    headerContent: (
      <label className="sheet-check-label">
        <input
          type="checkbox"
          aria-label={selectLabel}
          title={selectLabel}
          ref={selectAll}
          disabled={!batch.length || action.busy}
          checked={allSelected}
          onChange={(e) =>
            setPicked(e.target.checked ? Object.fromEntries(batch.map((r) => [r.key, r.digest])) : {})
          }
        />
      </label>
    ),
  };
  const columns: DataSheetColumn[] =
    view === 'arrears'
      ? [
          primary('학생'),
          titleColumn,
          { key: 'due', label: '납부기한', width: 120 },
          amount('days', '경과일'),
          amount('amount', '청구액'),
          amount('paid', '수납액'),
          amount('balance', '미수액'),
        ]
      : view === 'policies'
        ? [
            primary('청구 항목'),
            { key: 'class', label: '반', width: 160 },
            { key: 'unit', label: '산정 단위', width: 100 },
            amount('price', '단가'),
            amount('version', '정책판'),
            { key: 'mode', label: '발행 방식', width: 140 },
          ]
        : [
            check,
            primary('학생'),
            titleColumn,
            amount('gross', '원금'),
            amount('discount', '할인'),
            amount('credit', '이월금'),
            amount('net', '납부액'),
            { key: 'state', label: '상태', width: 115 },
          ];
  async function issueSelected() {
    await action.run(async () => {
      await send(
        base + '/issues',
        {
          cycle,
          rows: selected.map((r) => ({
            item: r.item,
            student: r.student,
            startsOn: r.startsOn,
            guardian: r.payers[0].id,
            digest: r.digest,
          })),
        },
        'PUT',
      );
      setPicked({});
      await q.refetch();
      void notify('선택한 청구를 발행했습니다.');
      selectAll.current?.focus({ preventScroll: true });
    });
  }
  return (
    <RecordWorkspace route={route} open={!!record} full={!!record && route.full}>
      <section className="desk-list sheet-surface" data-split-pane="list">
        <PageHeading title="정기 청구·미수" status={<ListLoadStatus fetching={q.loading} ready={!!d} />}>
          {view === 'policies' && (
            <button className="button" data-focus="fees-policy:new" onClick={() => open('policy:new')}>
              정책 추가
            </button>
          )}
          {view === 'preview' && (
            <button className="button" data-focus="fees-credit" onClick={() => open('credit')}>
              이월금 등록
            </button>
          )}
        </PageHeading>
        <div className={styles.toolbar} role="group" aria-label="청구 조회 조건">
          <StaffSelect
            name="feeView"
            label="청구 보기"
            value={view}
            options={[
              { value: 'preview', label: '월별 청구 예정' },
              { value: 'arrears', label: '기준일 미수' },
              { value: 'policies', label: '요금 정책' },
            ]}
            onChange={(v) => go({ ...list, status: v }, { edit: true })}
          />
          <StaffCalendar
            label="청구 기준일"
            value={day}
            onChange={(v) => go({ ...list, day: v }, { edit: true })}
          />
        </div>
        {action.error && <p role="alert">{action.error}</p>}
        {q.error ? (
          <State
            title="청구 근거를 조회할 수 없습니다"
            action="다시 조회"
            onAction={() => void q.refetch()}
          />
        ) : (
          <DataSheet
            tableLabel={
              view === 'arrears' ? '기준일 미수' : view === 'policies' ? '요금 정책' : '월별 청구 예정'
            }
            regionLabel="청구 목록 가로 스크롤"
            columns={columns}
            tableBusy={q.loading}
            pending={!d}
            afterTable={
              d && !(view === 'arrears' ? d.arrears : view === 'policies' ? d.policies : rows).length ? (
                <State
                  title={
                    view === 'arrears'
                      ? '기준일에 미수가 없습니다'
                      : view === 'policies'
                        ? '등록된 요금 정책이 없습니다'
                        : '이 달에 해당하는 수강 항목이 없습니다'
                  }
                />
              ) : null
            }
          >
            {view === 'arrears'
              ? d?.arrears.map((a) => (
                  <tr key={a.invoice}>
                    <td className="sheet-sticky-primary">
                      <button
                        className="register-link"
                        data-focus={'fees-arrear:' + a.invoice}
                        onClick={() =>
                          go(
                            {
                              ...route,
                              section: '',
                              status: '',
                              selected: a.student,
                              record: a.invoice,
                            },
                            { from: 'fees-arrear:' + a.invoice, target: 'work-detail' },
                          )
                        }
                      >
                        {a.name}
                      </button>
                    </td>
                    <td>{a.title}</td>
                    <td>{a.due}</td>
                    <td className="sheet-align-end">{a.days}일</td>
                    <td className="sheet-align-end">{won(a.amount)}</td>
                    <td className="sheet-align-end">{won(a.received)}</td>
                    <td className="sheet-align-end">{won(a.remaining)}</td>
                    <SheetFillerCell />
                  </tr>
                ))
              : view === 'policies'
                ? d?.policies.map((p) => (
                    <tr key={p.id} data-selected={policy?.id === p.id}>
                      <td className="sheet-sticky-primary">
                        <button
                          className="register-link"
                          data-focus={'fees-policy:' + p.id}
                          onClick={() => open('policy:' + p.id)}
                        >
                          {p.item}
                        </button>
                      </td>
                      <td>{p.className}</td>
                      <td>{feeUnits[p.settings.unit]}</td>
                      <td className="sheet-align-end">{won(p.settings.amount)}</td>
                      <td className="sheet-align-end">{p.version}판</td>
                      <td>
                        {p.settings.scheduled
                          ? d.scheduleActive
                            ? '정기 실행'
                            : '서버 실행 대기'
                          : '수동 선택'}
                      </td>
                      <SheetFillerCell />
                    </tr>
                  ))
                : rows.map((r) => (
                    <tr key={r.key} data-selected={selected.includes(r) || row?.key === r.key}>
                      <SheetCheckboxCell>
                        <input
                          type="checkbox"
                          aria-label={r.name + ' ' + r.title + ' 발행 선택'}
                          disabled={
                            action.busy ||
                            !!r.occurrence ||
                            r.payers.length !== 1 ||
                            (selected.length >= selectionLimit && !selected.includes(r))
                          }
                          checked={selected.includes(r)}
                          onChange={(e) =>
                            setPicked({ ...picked, [r.key]: e.target.checked ? r.digest : '' })
                          }
                        />
                      </SheetCheckboxCell>
                      <td className="sheet-sticky-primary">
                        <button
                          className="register-link"
                          data-focus={'fees-row:' + r.key}
                          onClick={() => open('row:' + r.key)}
                        >
                          {r.name}
                        </button>
                      </td>
                      <td>{r.title}</td>
                      <td className="sheet-align-end">{won(r.gross)}</td>
                      <td className="sheet-align-end">{won(r.discount)}</td>
                      <td className="sheet-align-end">{won(r.credit)}</td>
                      <td className="sheet-align-end">{won(r.net)}</td>
                      <td>{r.voided ? '발행 취소' : r.occurrence ? '발행 완료' : '발행 예정'}</td>
                      <SheetFillerCell />
                    </tr>
                  ))}
          </DataSheet>
        )}
        {view === 'preview' && selected.length > 0 && (
          <WorkBatchActions
            label="선택한 정기 청구 작업"
            count={selected.length}
            selectionControl={selectAll}
            clearLabel="청구 선택 해제"
            clear={() => {
              setPicked({});
              selectAll.current?.focus({ preventScroll: true });
            }}
          >
            <button type="button" disabled={action.busy} onClick={() => void issueSelected()}>
              선택 발행
            </button>
          </WorkBatchActions>
        )}
      </section>
      {!!record && (
        <div className="desk-panel" data-split-pane="detail">
          <WorkFrame
            title={title}
            full={route.full}
            close={close}
            expand={() => go({ ...route, full: !route.full }, { edit: true })}
          >
            {!d ? (
              q.error ? (
                <State title="청구 원본을 열 수 없습니다" />
              ) : (
                <RecordSkeleton />
              )
            ) : record === 'credit' ? (
              <FeeCreditForm
                base={base}
                students={d.students}
                done={() => done('이월금을 등록했습니다.')}
              />
            ) : record === 'policy:new' || policy ? (
              <RatePolicyForm
                key={record}
                base={base}
                classes={d.classes}
                policy={policy}
                day={day}
                done={() => done('요금 정책을 저장했습니다.')}
              />
            ) : row ? (
              <FeePosting
                key={row.key + row.digest}
                base={base}
                row={row}
                version={version}
                done={done}
                original={() => row.invoice && original(row.invoice, row.student)}
              />
            ) : (
              <State title="해당 기준일의 청구를 찾을 수 없습니다" />
            )}
          </WorkFrame>
        </div>
      )}
    </RecordWorkspace>
  );
}
