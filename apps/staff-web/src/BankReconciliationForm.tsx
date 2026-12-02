import { useRef, useState, type FormEvent } from 'react';
import { won, collectionMethods, type CollectionMethod, type PaymentCommand } from '../shared/billing';
import type { BankBoard, BankCommand } from '../shared/bank-reconciliation';
import { additionalRefund } from '../shared/tuition';
import { seoulDay } from '../shared/school';
import { ApiError, send } from './api';
import { StaffSelect } from './StaffSelect';
import { useAdmissionsDraft } from './useAdmissionsDraft';
import styles from './FeeBankLayout.module.css';
import { State } from './ui';

type Option = { value: string; label: string };
const choices = (obj: Record<string, string>): Option[] =>
  Object.entries(obj).map(([value, label]) => ({ value, label }));
export function BankReconciliationForm({
  mode,
  base,
  record,
  data,
  saved,
  openInvoice,
}: {
  mode: 'receipt' | 'line' | 'request';
  base: string;
  record: string;
  data: BankBoard;
  saved: (id: string) => Promise<void>;
  openInvoice: (id: string) => void;
}) {
  const today = seoulDay(),
    policy = data.policy,
    receipt = data.receipts.find((r) => r.id === record),
    line = data.lines.find((l) => l.id === record),
    request = data.requests.find((r) => r.id === record);
  const [busy, busySet] = useState(false),
    [error, errorSet] = useState(''),
    [uncertain, setUncertain] = useState(false),
    lock = useRef(false),
    previous = useRef({ body: '', id: '' });
  const initial: Record<string, string> = {
    account: '',
    purpose: 'tuition',
    bankReceipt: '',
    reference: '',
    payer: '',
    amount: '',
    student: '',
    invoice: '',
    secondInvoice: '',
    secondAmount: '',
    allocation: '',
    reason: '',
    merchant: '',
    issuer: '',
    orderId: '',
    paymentKey: '',
    cancelKey: '',
    gross: '',
    net: '',
    bankReference: '',
    posting: '',
    target: '',
    evidence: '',
    calculate: '',
    causeDay: '',
    started: 'no',
    elapsed: '0',
    prior: '0',
    action: receipt ? 'allocate' : '',
    day: today,
    tradeDay: today,
    dueDay: today,
    channel: 'pg',
    method: 'bank',
    fee: '0',
    threshold: String(policy.threshold),
    allowCredit: policy.allowCredit ? 'yes' : 'no',
    allowReturn: policy.allowReturn ? 'yes' : 'no',
    approver: policy.approver ?? '',
    delegate: policy.delegate ?? '',
    startsOn: policy.startsOn ?? '',
    endsOn: policy.endsOn ?? '',
    actual: line ? String(line.net) : '',
    decision: 'yes',
  };
  const form = useAdmissionsDraft(initial, busy),
    d = form.draft;
  const set = (name: string, value: string) => {
    errorSet('');
    form.set({ ...d, [name]: value });
  };
  const input = (name: string, label: string, type = 'text', required = true) => (
    <label key={name}>
      {label}
      <input
        aria-label={label}
        type={type}
        required={required}
        value={d[name] ?? ''}
        onChange={(e) => set(name, e.target.value)}
        maxLength={200}
        step={type === 'number' ? 1 : undefined}
      />
    </label>
  );
  const selection = (name: string, label: string, options: Option[], blank = true) => (
    <label>
      {label}
      <StaffSelect
        name={name}
        label={label}
        value={d[name] || ''}
        options={[...(blank ? [{ value: '', label: '선택' }] : []), ...options]}
        onChange={(v) => set(name, v)}
      />
    </label>
  );
  const ops = data.operators.map((o) => ({ value: o.id, label: o.name }));
  const selected = data.invoices.find((i) => i.id === d.invoice),
    allocations = data.allocations.filter((a) => a.receipt === record),
    remaining = receipt?.remaining ?? 0;
  const invoices = data.invoices
    .filter((i) =>
      mode === 'receipt'
        ? i.provider === 'manual' && !i.groupMode && i.amount > i.received
        : i.received > i.refunded,
    )
    .map((i) => ({
      value: i.id,
      label:
        i.name +
        ' · ' +
        i.title +
        ' · ' +
        won(mode === 'receipt' ? i.amount - i.received : i.received - i.refunded),
    }));
  const postings = line
    ? data.postings.filter(
        (p) =>
          p.amount === line.gross &&
          (p.method === null || (line.channel === 'terminal' && p.method === 'terminal')) &&
          (!line.cancelKey || p.reference === 'refund/' + line.cancelKey) &&
          (!line.orderId || line.orderId === p.invoice) &&
          (!line.paymentKey || line.paymentKey === p.paymentKey),
      )
    : [];
  const bankSource = data.receipts.find((r) => r.id === d.bankReceipt);
  const posting = postings.find((p) => JSON.stringify([p.invoice, p.reference]) === d.posting);
  const missing = record !== 'new' && record !== 'policy' && !receipt && !line && !request;
  const execute =
    !!request && request.allowed === true && request.state !== 'done' && request.state !== 'declined';
  const title =
    record === 'policy'
      ? '결재 설정 저장'
      : receipt
        ? ({
            allocate: '배분 확정',
            reverse: '배분 정정',
            credit: '학생 이월 확정',
            return: '실환급 기록',
          }[d.action] ?? '저장')
        : line
          ? '입금 대조 저장'
          : request
            ? execute
              ? '승인된 환불 실행'
              : '결재 결과 저장'
            : mode === 'receipt'
              ? '입금 저장'
              : mode === 'line'
                ? '정산 명세 저장'
                : '환불 신청 저장';
  const canSubmit =
    !missing &&
    (!request || request.allowed === null || execute) &&
    !line?.confirmed &&
    receipt?.purpose !== 'settlement';
  function body(): BankCommand {
    const reason = d.reason,
      day = d.day,
      n = Number(d.amount);
    if (record === 'policy')
      return {
        kind: 'policy',
        expected: policy.version,
        threshold: Number(d.threshold),
        allowCredit: d.allowCredit === 'yes',
        allowReturn: d.allowReturn === 'yes',
        approver: d.approver,
        delegate: d.delegate,
        startsOn: d.startsOn,
        endsOn: d.endsOn,
      };
    if (receipt) {
      if (d.action === 'reverse')
        return { kind: 'reverse', receipt: record, allocation: d.allocation, day, reason };
      if (d.action === 'credit' || d.action === 'return')
        return {
          kind: d.action,
          receipt: record,
          day,
          amount: n,
          student: d.student || undefined,
          reason,
        };
      const items = [{ invoice: d.invoice, amount: n }];
      if (d.secondInvoice) items.push({ invoice: d.secondInvoice, amount: Number(d.secondAmount) });
      return { kind: 'allocate', receipt: record, day, items, reason };
    }
    if (line)
      return {
        kind: 'match',
        line: record,
        invoice: posting?.invoice ?? '',
        entry: posting?.reference ?? '',
        day: bankSource?.day ?? day,
        bankReceipt: bankSource?.id,
        bankReference: bankSource?.reference ?? d.bankReference,
        actual: Number(d.actual),
        reason,
      };
    if (request) return { kind: 'decide', request: record, allowed: d.decision === 'yes', reason };
    if (mode === 'receipt')
      return {
        kind: 'receipt',
        purpose: d.purpose as 'tuition' | 'settlement',
        account: d.account,
        reference: d.reference,
        payer: d.payer,
        day,
        amount: n,
      };
    if (mode === 'line')
      return {
        kind: 'line',
        channel: d.channel as 'pg' | 'terminal',
        merchant: d.merchant,
        issuer: d.issuer,
        reference: d.reference,
        paymentKey: d.paymentKey || undefined,
        cancelKey: d.cancelKey || undefined,
        orderId: d.orderId || undefined,
        tradeDay: d.tradeDay,
        dueDay: d.dueDay,
        gross: Number(d.gross),
        fee: Number(d.fee),
        net: Number(d.net),
      };
    const payment: PaymentCommand = { kind: 'refund', amount: n, reason };
    if (d.target) payment.targetInvoice = d.target;
    if (selected?.provider === 'manual')
      Object.assign(payment, {
        businessDay: day,
        method: d.method as CollectionMethod,
        evidence: d.evidence || undefined,
      });
    if (d.calculate === 'yes')
      payment.withdrawal = {
        causeDay: d.causeDay,
        started: d.started === 'yes',
        elapsedMinutes: Number(d.elapsed || 0),
        previousRefunded: Number(d.prior ?? selected?.refunded ?? 0),
      };
    return { kind: 'request', invoice: d.invoice, approver: d.approver, payment };
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (lock.current || form.confirmation) return;
    const payload = execute ? {} : body(),
      raw = JSON.stringify(payload);
    if (previous.current.body !== raw) previous.current = { id: crypto.randomUUID(), body: raw };
    lock.current = true;
    busySet(true);
    errorSet('');
    try {
      const result = await send<{ id?: string }>(
        base + (execute ? '/refunds/' + record + '/execute' : '/commands/' + previous.current.id),
        payload,
        'PUT',
      );
      form.leaving.current = true;
      await saved(result.id ?? record);
    } catch (e) {
      errorSet(e instanceof Error ? e.message : '거래 결과를 확인하세요.');
      setUncertain(!(e instanceof ApiError) || e.status >= 500);
    } finally {
      lock.current = false;
      busySet(false);
    }
  }
  if (missing) return <State title="선택한 거래를 찾을 수 없습니다" />;
  return (
    <form className={styles.form} onSubmit={submit}>
      <fieldset className={styles.body} disabled={busy || uncertain}>
        {record === 'policy' ? (
          <>
            {selection(
              'allowCredit',
              '과납금 학생 이월',
              choices({ yes: '허용', no: '사용 안 함' }),
              false,
            )}
            {selection(
              'allowReturn',
              '미배분 입금 환급',
              choices({ yes: '허용', no: '사용 안 함' }),
              false,
            )}
            {selection('approver', '기본 결재 담당', ops)}
            {input('threshold', '결재 기준 금액', 'number')}
            {selection('delegate', '대리 처리자', ops)}
            {d.delegate && (
              <>
                {input('startsOn', '위임 시작일', 'date')}
                {input('endsOn', '위임 종료일', 'date')}
              </>
            )}
            <p>기본 결재 담당을 비우면 건별로 결재를 요청할 수 있습니다.</p>
          </>
        ) : receipt?.purpose === 'settlement' ? (
          <>
            <h3>
              {receipt.payer} · {won(receipt.amount)}
            </h3>
            <p>
              {receipt.day} · {receipt.account} · {receipt.reference}
            </p>
            <p>가맹점 지급 원거래 · 대사 잔액 {won(receipt.remaining)}</p>
            {data.lines
              .filter((l) => l.bankReceipt === receipt.id)
              .map((l) => (
                <p key={l.id}>
                  {l.merchant} · {l.reference} · {l.confirmed ? '대사 완료' : '입금 차이 확인'} ·{' '}
                  {won(l.actual ?? 0)}
                </p>
              ))}
          </>
        ) : receipt ? (
          <>
            <h3>
              {receipt.payer} · {won(receipt.amount)}
            </h3>
            <p>
              {receipt.day} · {receipt.account} · {receipt.reference}
            </p>
            <p>미배분 {won(remaining)}</p>
            {allocations.map((a) => (
              <p key={a.id}>
                {a.day} · {a.name} ·{' '}
                <button className="text-button" type="button" onClick={() => openInvoice(a.invoice)}>
                  {a.title}
                </button>{' '}
                · {a.reverses ? '배분 정정' : '배분'} {won(a.amount)} · {a.reason}
              </p>
            ))}
            {data.dispositions
              .filter((v) => v.receipt === record)
              .map((v) => (
                <p key={v.id}>
                  {v.day} · {v.kind === 'return' ? '환급' : '학생 이월'} {won(v.amount)} · {v.reason}
                </p>
              ))}
            {selection(
              'action',
              '입금 처리',
              choices({
                allocate: '청구에 배분',
                reverse: '배분 정정',
                ...(policy.allowCredit ? { credit: '학생 이월' } : {}),
                ...(policy.allowReturn ? { return: '미배분 환급' } : {}),
              }),
              false,
            )}
            {d.action === 'allocate' ? (
              <>
                {selection('invoice', '배분할 청구', invoices)}
                {input('amount', '배분액', 'number')}
                {selection(
                  'secondInvoice',
                  '추가 배분할 청구',
                  invoices.filter((i) => i.value !== d.invoice),
                )}
                {d.secondInvoice && input('secondAmount', '추가 배분액', 'number')}
                <p>
                  배분 후 미배분{' '}
                  {won(
                    remaining -
                      Number(d.amount || 0) -
                      (d.secondInvoice ? Number(d.secondAmount || 0) : 0),
                  )}
                  {selected &&
                    ' · 선택 청구 미수 ' +
                      won(selected.amount - selected.received - Number(d.amount || 0))}
                </p>
              </>
            ) : d.action === 'reverse' ? (
              selection(
                'allocation',
                '정정할 배분',
                allocations
                  .filter((a) => !a.reverses && !a.reversed)
                  .map((a) => ({
                    value: a.id,
                    label: a.name + ' · ' + a.title + ' · ' + won(a.amount),
                  })),
              )
            ) : (
              <>
                {d.action === 'credit' &&
                  selection(
                    'student',
                    '이월 대상 학생',
                    data.students.map((s) => ({ value: s.id, label: s.name + ' · ' + s.id })),
                  )}
                {input('amount', d.action === 'return' ? '실환급액' : '이월액', 'number')}
              </>
            )}
            {input('day', '반영일', 'date')}
            {input('reason', '처리 근거')}
          </>
        ) : line ? (
          <>
            <h3>
              {line.merchant} · {line.issuer}
            </h3>
            <p>
              {line.reference} · 거래일 {line.tradeDay} · 입금 예정일 {line.dueDay}
            </p>
            <p>
              매출 {won(line.gross)} · 수수료 {won(line.fee)} · 예정 입금 {won(line.net)}
            </p>
            {line.actual !== null && (
              <p>
                {line.confirmed ? '대사 완료' : '차이 확인'} · {line.day} · {line.bankReference} · 실입금{' '}
                {won(line.actual)} · 차이 {won(line.actual - line.net)}
              </p>
            )}
            {line.invoice && (
              <button className="text-button" type="button" onClick={() => openInvoice(line.invoice!)}>
                원 청구 열기
              </button>
            )}
            {!line.confirmed && (
              <>
                {selection(
                  'posting',
                  '원장 거래',
                  postings.map((p) => ({
                    value: JSON.stringify([p.invoice, p.reference]),
                    label:
                      p.day +
                      ' · ' +
                      p.name +
                      ' · ' +
                      p.title +
                      ' · ' +
                      won(p.amount) +
                      ' · ' +
                      (p.evidence || p.reference),
                  })),
                )}
                {selection(
                  'bankReceipt',
                  '가맹점 지급 통장 원본',
                  data.receipts
                    .filter((r) => r.purpose === 'settlement' && r.remaining !== 0)
                    .map((r) => ({
                      value: r.id,
                      label: r.day + ' · ' + r.account + ' · ' + r.reference + ' · ' + won(r.remaining),
                    })),
                )}
                {bankSource ? (
                  <p>
                    {bankSource.day} · {bankSource.reference} · 대사 잔액 {won(bankSource.remaining)}
                  </p>
                ) : (
                  <>
                    {input('day', '실입금일', 'date')}
                    {input('bankReference', '입금 명세 참조')}
                  </>
                )}
                {input('actual', '실입금액', 'number')}
                {input('reason', '매칭 근거')}
              </>
            )}
          </>
        ) : request ? (
          <>
            <h3>
              {request.name} · {request.title}
            </h3>
            <p>
              {request.snapshot.targetTitle ?? request.snapshot.title} · 실납부{' '}
              {won(request.snapshot.target?.amount ?? request.snapshot.received)} · 기환불{' '}
              {won(request.snapshot.priorTargetRefund ?? request.snapshot.refunded)}
            </p>
            <p>
              신청액 {won(request.payment.amount)} · {request.payment.reason}
            </p>
            <button className="text-button" type="button" onClick={() => openInvoice(request.invoice)}>
              원 청구 열기
            </button>
            {request.snapshot.course && (
              <p>
                {request.snapshot.course.source} · {request.snapshot.course.name} · 수강 시작{' '}
                {request.snapshot.course.startsOn}
              </p>
            )}
            {request.snapshot.tuition && (
              <p>
                교습기간 {request.snapshot.tuition.startsOn} ~ {request.snapshot.tuition.endsOn} · 총{' '}
                {request.snapshot.tuition.totalMinutes}분
              </p>
            )}
            {request.snapshot.basis && (
              <p>산정 기준액 {additionalRefund(request.snapshot.basis).label}</p>
            )}
            {request.payment.withdrawal && (
              <p>
                반환 사유일 {request.payment.withdrawal.causeDay} · 경과{' '}
                {request.payment.withdrawal.elapsedMinutes}분
              </p>
            )}
            <p>
              결재 담당 {ops.find((o) => o.value === request.approver)?.label ?? request.approver} ·{' '}
              {request.allowed === null ? '결재 대기' : request.allowed ? '승인' : '반려'}
            </p>
            {request.decisionReason && <p>처리 근거 {request.decisionReason}</p>}
            {request.allowed === true && (
              <p>
                실제 환불{' '}
                {request.state === 'done'
                  ? '완료'
                  : request.state === 'declined'
                    ? '거절'
                    : request.state === 'pending'
                      ? '결과 확인 중'
                      : '실행 대기'}
              </p>
            )}
            {request.allowed === null && (
              <>
                {selection('decision', '결재 결과', choices({ yes: '승인', no: '반려' }), false)}
                {input('reason', '결재 사유')}
              </>
            )}
          </>
        ) : mode === 'receipt' ? (
          <fieldset className={styles.group}>
            <legend>입금 원본</legend>
            <div className={styles.grid}>
              {selection(
                'purpose',
                '통장 거래 구분',
                choices({ tuition: '수강료 등 납부', settlement: '가맹점 정산 지급' }),
                false,
              )}
              {input('day', '입금일', 'date')}
              {input('account', '입금 계좌 식별자')}
              {input('reference', '은행 원거래 번호')}
              {input('payer', '입금 표시명')}
              {input('amount', '입금액', 'number')}
            </div>
          </fieldset>
        ) : mode === 'line' ? (
          <>
            <fieldset className={styles.group}>
              <legend>정산 원본</legend>
              <div className={styles.grid}>
                {selection('channel', '정산 경로', choices({ pg: 'PG', terminal: '현장 단말' }), false)}
                {input('merchant', '가맹점')}
                {input('issuer', '카드사')}
                {input('reference', '거래·단말 전표 번호')}
              </div>
            </fieldset>
            <fieldset className={styles.group}>
              <legend>결제 참조</legend>
              <div className={styles.grid}>
                {input('orderId', '원 주문 번호', 'text', false)}
                {input('paymentKey', '원 결제 번호', 'text', false)}
                {input('cancelKey', '취소 거래 번호', 'text', false)}
              </div>
            </fieldset>
            <fieldset className={styles.group}>
              <legend>입금 일정과 금액</legend>
              <div className={styles.grid}>
                {input('tradeDay', '거래일', 'date')}
                {input('dueDay', '입금 예정일', 'date')}
                {input('gross', '매출액', 'number')}
                {input('fee', '수수료', 'number')}
                {input('net', '예정 입금액', 'number')}
              </div>
            </fieldset>
          </>
        ) : (
          <>
            {selection('invoice', '환불할 청구', invoices)}
            {selected && (
              <p>
                실납부 {won(selected.received)} · 기환불 {won(selected.refunded)}
              </p>
            )}
            {!!selected?.items.length &&
              selection(
                'target',
                '반환할 원 항목',
                selected.items.map((i) => ({ value: i.id, label: i.title + ' · ' + won(i.amount) })),
              )}
            {input('amount', '환불 신청액', 'number')}
            {input('reason', '환불 요청 사유')}
            {selection('approver', '결재 담당', ops)}
            {selected?.provider === 'manual' && (
              <>
                {selection('method', '환급 수단', choices(collectionMethods), false)}
                {input('day', '환급 거래일', 'date')}
                {input('evidence', '환급 참조번호', 'text', false)}
              </>
            )}
            {(selected?.tuition || d.target) && (
              <>
                {selection('calculate', '교습시간 산정', choices({ yes: '교습시간 입력' }))}
                {d.calculate === 'yes' && (
                  <>
                    {input('causeDay', '반환 사유일', 'date')}
                    {selection('started', '수업 시작 여부', choices({ yes: '시작 후', no: '시작 전' }))}
                    {input('elapsed', '경과 교습시간(분)', 'number')}
                    {input('prior', '원 항목 기환불액', 'number')}
                  </>
                )}
              </>
            )}
          </>
        )}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {canSubmit && (
        <button type="submit" className="primary" disabled={busy}>
          {busy ? '저장 중' : uncertain ? '저장 결과 확인' : title}
        </button>
      )}
      {form.confirmation}
    </form>
  );
}
