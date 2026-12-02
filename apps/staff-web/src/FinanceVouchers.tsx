import { useState } from 'react';
import { useResource } from './api';
import { useStaffCommand } from './useStaffCommand';
import { useAdmissionsDraft } from './useAdmissionsDraft';
import { StaffSelect } from './StaffSelect';
type Voucher = {
  id: string;
  version: number;
  kind: string;
  state: string;
  provider: string;
  requestRef: string;
  resultRef: string;
  reason: string;
};
const states: Record<string, string> = {
  requested: '접수',
  issued: '발급',
  failed: '실패',
  cancelled: '취소',
};
export function FinanceVouchers({
  base,
  source,
  version,
}: {
  base: string;
  source: string;
  version: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const records = useResource<Voucher[]>(
    expanded ? base + '/vouchers?' + new URLSearchParams({ source }) : null,
    version,
  );
  const [target, setTarget] = useState('');
  const voucher = records.data?.find((r) => r.id === target);
  return (
    <section className="phase-form">
      <button
        type="button"
        className="text-button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        증빙 발급·정정 이력
      </button>
      {expanded &&
        (records.error ? (
          <button onClick={() => void records.refetch()}>증빙 다시 조회</button>
        ) : !records.data ? (
          <p role="status">증빙을 조회하는 중</p>
        ) : (
          <>
            {records.data.length > 0 && (
              <ol>
                {records.data.map((r) => (
                  <li key={r.id + r.version}>
                    <button className="text-button" onClick={() => setTarget(r.id)}>
                      {r.kind} · {r.version}판 · {states[r.state]}
                    </button>
                    <p>
                      {r.provider} · 요청 {r.requestRef}
                      {r.resultRef ? ' · 결과 ' + r.resultRef : ''} · {r.reason}
                    </p>
                  </li>
                ))}
              </ol>
            )}
            {target && (
              <button className="button" onClick={() => setTarget('')}>
                새 증빙 접수
              </button>
            )}
            <VoucherForm
              key={source + target + String(voucher?.version ?? '')}
              {...{ base, source, voucher }}
              refresh={() => void records.refetch()}
              done={(id) => {
                setTarget(id);
                void records.refetch();
              }}
            />
          </>
        ))}
    </section>
  );
}
function VoucherForm({
  base,
  source,
  voucher,
  refresh,
  done,
}: {
  base: string;
  source: string;
  voucher?: Voucher;
  refresh: () => void;
  done: (id: string) => void;
}) {
  const req = useStaffCommand(refresh),
    { draft, set, leaving, confirmation } = useAdmissionsDraft(
      {
        kind: '현금영수증',
        state: 'issued',
        provider: '',
        requestRef: '',
        resultRef: '',
        reason: '',
      },
      req.busy,
    );
  const toss = voucher?.provider === 'toss-test';
  if (voucher?.state === 'cancelled') return null;
  return (
    <form
      className="phase-form"
      onSubmit={(e) => {
        e.preventDefault();
        void req.run<{ id: string }>(
          base + '/vouchers/commands/',
          {
            ...draft,
            id: voucher?.id,
            expected: voucher?.version ?? 0,
            source,
            state: voucher ? draft.state : 'requested',
            action: toss ? 'lookup' : 'record',
          },
          true,
          (r) => {
            leaving.current = true;
            done(r.id);
          },
        );
      }}
    >
      <fieldset disabled={req.busy || req.uncertain || !!confirmation}>
        {!voucher ? (
          <>
            <StaffSelect
              name="voucher-kind"
              label="증빙 종류"
              value={draft.kind}
              options={['현금영수증', '계산서', '세금계산서', '지출 증빙'].map((value) => ({
                value,
                label: value,
              }))}
              onChange={(v) => set({ ...draft, kind: v })}
            />
            <label>
              발급 공급자
              <input
                value={draft.provider}
                required
                onChange={(e) => set({ ...draft, provider: e.target.value })}
              />
            </label>
            {source.startsWith('tuition/') && (
              <button
                type="button"
                className="text-button"
                onClick={() => set({ ...draft, provider: 'toss-test', kind: '현금영수증' })}
              >
                토스 시험 거래 연결
              </button>
            )}
            <label>
              공급자 요청 번호
              <input
                value={draft.requestRef}
                required
                onChange={(e) => set({ ...draft, requestRef: e.target.value })}
              />
            </label>
          </>
        ) : toss ? (
          <p>토스 거래에서 현금영수증 요청 {voucher.requestRef}의 상태를 확인합니다.</p>
        ) : (
          <>
            <StaffSelect
              name="voucher-result"
              label="확인한 공급자 상태"
              value={draft.state}
              options={['issued', 'failed', 'cancelled'].map((value) => ({
                value,
                label: states[value],
              }))}
              onChange={(v) => set({ ...draft, state: v })}
            />
            <label>
              공급자 결과 번호
              <input
                value={draft.resultRef}
                required
                onChange={(e) => set({ ...draft, resultRef: e.target.value })}
              />
            </label>
          </>
        )}
        <label>
          발급·정정 사유
          <input
            value={draft.reason}
            required
            onChange={(e) => set({ ...draft, reason: e.target.value })}
          />
        </label>
      </fieldset>
      {confirmation}
      {req.error && <p role="alert">{req.error}</p>}
      <button className="button" disabled={req.busy || !!confirmation}>
        {req.uncertain
          ? '동일 요청 재조회'
          : toss
            ? '기존 요청 조회'
            : voucher
              ? '공급자 결과 기록'
              : '발급 요청 번호 등록'}
      </button>
    </form>
  );
}
