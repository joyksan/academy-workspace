import { tuitionAmount, withdrawalBasis, supportsWithdrawal, additionalRefund, type TuitionBasis, type Withdrawal } from '../shared/tuition';
import { TuitionFields, WithdrawalFields, RefundSummary } from './TuitionFields';
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { collectionMethods, maxInvoiceAmount, providerLabel, won, type BillingView, type Invoice, type CollectionMethod } from '../shared/billing';
import { seoulDay } from '../shared/school';
import { ApiError, isAccessDenied, send } from './api';
import { AmountInput, Field, koreanWonReading, Spinner } from './FormControls';
import { StaffSelect } from './StaffSelect';
import { StaffCalendar } from './StaffCalendar';
import { openTestCheckout } from './testCheckout';
import { Modal } from './ui';
import { useDraftLeave } from './useDraftLeave';
import { DraftStudentHeading } from './WorkList';

export type BillingAction = 'issue' | 'receipt' | 'refund' | 'retry';
export const billingActionTitles = {
  issue: '청구 발행',
  receipt: '시험 수납',
  refund: '환불 입력',
  retry: '거래 재확인',
};
interface Props {
  path: string;
  subject: string;
  org: string;
  student: string;
  action: BillingAction;
  id: string;
  invoice: Invoice | null;
  data: BillingView;
  close: () => void;
  refresh: () => void;
  denied: () => void;
  saved: (message: string) => Promise<void>;
  changeStudent?: () => void;
}
export function BillingEditor({
  path,
  subject,
  org,
  student,
  action,
  id,
  invoice,
  data,
  close,
  refresh,
  denied,
  saved,
  changeStudent,
}: Props) {
  const original = action === 'issue' ? invoice : null;
  const initialGuardian = original?.guardian ?? data.recipients[0]?.value ?? '';
  const [title, setTitle] = useState(original?.title ?? ''),
    [amount, setAmount] = useState(original ? String(original.amount) : ''),
    [reason, setReason] = useState('');
  const [guardian, setGuardian] = useState(initialGuardian);
  const [dueDay, setDueDay] = useState(original?.dueDay ?? '');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState(false);
  const [discard, setDiscard] = useState(false),
    [conflict, setConflict] = useState(false);
  const issue = action === 'issue',
    refund = action === 'refund';
  const calculationLabel = issue ? '청구액 산정' : '환불액 산정';
  const provider = invoice?.provider ?? data.provider;
  const manual = provider === 'manual' && (refund || action === 'receipt');
  const originalMethod = invoice?.entries.find((e) => e.kind === 'receipt')?.method;
  const methods = [...new Set([...(data.methods ?? []), ...(refund && originalMethod ? [originalMethod] : [])])];
  const initialMethod = (refund && originalMethod) || (methods.length === 1 ? methods[0] : 'choose');
  const [method, setMethod] = useState<string>(initialMethod);
  const [businessDay, setBusinessDay] = useState(() => seoulDay());
  const [evidence, setEvidence] = useState('');
  const [calculated, setCalculated] = useState(!!original?.tuition);
  const [tuition, setTuition] = useState<TuitionBasis>(original?.tuition ?? {
    startsOn: '', endsOn: '', totalMinutes: 0, baseAmount: 0, discount: 0, discountReason: '',
  });
  const isGrouped = Boolean(invoice?.groupMode && invoice.items?.length);
  const [targetInvoiceId, setTargetInvoiceId] = useState('');
  const selectedItem = isGrouped
    ? (invoice!.items!.find((it) => it.id === targetInvoiceId) ?? null)
    : null;
  const maxRefundable = selectedItem
    ? (selectedItem.remaining ?? Math.max(0, Math.min(selectedItem.amount - (selectedItem.refunded ?? 0), invoice!.net)))
    : (invoice?.net ?? 0);
  const effectiveTuition = isGrouped ? (selectedItem?.tuition ?? null) : (invoice?.tuition ?? null);
  const effectivePaid = isGrouped ? (selectedItem?.amount ?? 0) : (invoice?.received ?? 0);
  const effectivePreviousRefunded = isGrouped ? (selectedItem?.refunded ?? 0) : (invoice?.refunded ?? 0);
  const [withdrawal, setWithdrawal] = useState<Withdrawal>({
    causeDay: '', started: false, elapsedMinutes: 0, previousRefunded: invoice?.refunded ?? 0,
  });
  const effectiveWithdrawal: Withdrawal = { ...withdrawal, previousRefunded: effectivePreviousRefunded };
  const quote = calculated && refund && effectiveTuition
    ? withdrawalBasis(effectiveTuition, effectiveWithdrawal, effectivePaid)
    : null;
  const tuitionNet = issue && calculated ? tuitionAmount(tuition) : null;
  const previewTuitionNet =
    issue && calculated && tuition.baseAmount > 0 && tuition.discount >= 0 && tuition.discount < tuition.baseAmount
      ? tuition.baseAmount - tuition.discount
      : 0;
  const n = issue && calculated ? (tuitionNet ?? previewTuitionNet) : /^\d{1,9}$/.test(amount) ? Number(amount) : 0;
  const available = quote && additionalRefund(quote);
  const fieldsChanged = original
    ? title.trim() !== original.title || n !== original.amount || guardian !== original.guardian ||
      (dueDay || null) !== original.dueDay || calculated !== !!original.tuition ||
      (calculated && JSON.stringify(tuition) !== JSON.stringify(original.tuition))
    : Boolean(calculated || title || amount || dueDay || (issue && guardian !== initialGuardian));
  const valid =
    (!original || (fieldsChanged && !!reason.trim())) &&
    (!manual || (methods.includes(method as CollectionMethod) && businessDay !== '' && businessDay <= seoulDay())) &&
    (issue
      ? !!title.trim() &&
        data.recipients.some((r) => r.value === guardian) &&
        (!calculated || tuitionNet !== null) &&
        n > 0 &&
        n <= maxInvoiceAmount
      : refund
        ? (!calculated || (!!quote && (!manual || effectiveWithdrawal.causeDay <= businessDay))) &&
          !!reason.trim() &&
          n > 0 &&
          n <= maxRefundable
        : true);
  const [review, setReview] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const touch = (key: string) => setTouched((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  const refundPreviewId = useId();
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const amountInput = useRef<HTMLInputElement>(null);
  const dirty = Boolean(fieldsChanged || reason || targetInvoiceId ||
    (manual && (method !== initialMethod || evidence || businessDay !== seoulDay())));
  const afterDiscard = useRef<null | (() => void)>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (original) titleInput.current?.focus({ preventScroll: true });
  }, [original?.id]);
  const leaving = useDraftLeave(issue && (dirty || uncertain) && !conflict, issue && busy, (resume) => {
    afterDiscard.current = resume;
    setDiscard(true);
  });
  useLayoutEffect(() => {
    if (issue && discard) keep.current?.focus();
  }, [issue, discard]);
  const remoteCheckout = action === 'receipt' && provider === 'toss-test';
  const submitLabel = {
    issue: original ? '정정 저장' : '청구 발행',
    refund: review ? (manual ? '반환 기록' : '환불 처리') : '환불 내용 확인',
    receipt: manual ? '수납 기록' : remoteCheckout ? '시험 결제창 열기' : '시험 수납 처리',
    retry: '같은 요청으로 재확인',
  }[action];
  function dismiss() {
    if (busy) return;
    if ((dirty || uncertain) && !conflict) {
      afterDiscard.current = null;
      setDiscard(true);
    } else {
      refresh();
      close();
    }
  }
  function keepEditing() {
    afterDiscard.current = null;
    setDiscard(false);
    if (issue) requestAnimationFrame(() => (uncertain ? submitButton : titleInput).current?.focus());
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid || busy || conflict || discard) return;
    if (refund && !review) {
      setReview(true);
      requestAnimationFrame(() => reviewHeading.current?.focus());
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (remoteCheckout) {
        await openTestCheckout(invoice!, invoice!.merchantBound ? invoice!.merchantClientKey ?? null : data.clientKey, org, student, id);
        return;
      }
      if (issue) {
        const target = original ? '/school/' + org + '/billing/invoices/' + original.id + '/revisions/' + id : path + '/' + id;
        const { months, ...baseTuition } = tuition;
        const tuitionPayload = months?.length ? tuition : baseTuition;
        await send(target, { title: title.trim(), guardian, amount: n, ...(calculated && { tuition: tuitionPayload }),
          dueDay: dueDay || null, ...(original && { reason: reason.trim() }) }, 'PUT');
        leaving.current = true;
        await saved(original ? '청구를 정정했습니다.' : won(n) + ' 청구를 발행했습니다.');
        return;
      }
      const target = path + '/' + invoice!.id;
      if (action === 'retry') {
        await send(target + '/operations/' + invoice!.pending!.id + '/retry', {});
        await saved('거래 결과를 확인했습니다.');
        return;
      }
      const value = refund ? n : invoice!.amount - invoice!.received;
      await send(
        target + '/operations/' + id,
        {
          kind: action,
          amount: value,
          ...(refund
            ? {
                reason: reason.trim(),
                ...(selectedItem ? { targetInvoice: selectedItem.id } : {}),
                ...(calculated ? { withdrawal: effectiveWithdrawal } : {}),
              }
            : {}),
          ...(manual ? { method, businessDay, evidence: evidence.trim() } : {}),
        },
        'PUT',
      );
      await saved(won(value) + (refund ? ' 환불을 기록했습니다.' : ' 수납을 기록했습니다.'));
    } catch (err) {
      if (isAccessDenied(err)) {
        leaving.current = true;
        denied();
        return;
      }
      if (remoteCheckout) {
        setError('시험 결제창을 열지 못했거나 결제 인증을 취소했습니다. 다시 시도하세요.');
      } else if (err instanceof ApiError && [400, 409].includes(err.status)) {
        setUncertain(false);
        setConflict(err.status === 409);
        setError(err.message);
        refresh();
      } else {
        setUncertain(true);
        setError(
          err instanceof ApiError
            ? err.message
            : '거래 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인하세요.',
        );
      }
    } finally {
      setBusy(false);
    }
  }
  const content = (
    <>
      {issue && changeStudent ? (
        <DraftStudentHeading
          label="청구 대상"
          subject={subject}
          change={changeStudent}
          disabled={busy || uncertain || discard}
          focusKey={data.recipients.length ? undefined : 'issue-title'}
        />
      ) : (
        <p className="consult-subject">
          {subject} · {providerLabel[provider]}
        </p>
      )}
      <form aria-label={original ? '청구 정정' : issue ? '청구 발행' : undefined} className="consult-form billing-form" onSubmit={submit}>
        {issue && !data.recipients.length && <p className="empty-line">현재 청구를 받을 수 있는 보호자가 없습니다.</p>}
        {refund && (
          <ol className="billing-steps" aria-label="환불 단계">
            <li aria-current={!review ? 'step' : undefined}>1. 금액 입력</li>
            <li aria-current={review ? 'step' : undefined}>2. 처리 확인</li>
          </ol>
        )}
        {!issue && invoice && (
          <div className="billing-confirm">
            <div>
              <strong>{invoice.title}</strong>
              <small>{invoice.guardianName}</small>
            </div>
            <dl>
              <dt>{refund ? '환불 가능액' : action === 'retry' ? '확인할 금액' : manual ? '받은 금액' : '수납할 금액'}</dt>
              <dd>
                {won(refund ? invoice.net : action === 'retry' ? invoice.pending!.amount : invoice.amount - invoice.received)}
              </dd>
            </dl>
          </div>
        )}
        {manual && !review && (
          <fieldset disabled={busy || uncertain || conflict || discard}>
            <div className="consult-label">{refund ? '반환 방식' : '수납 방식'}
              <StaffSelect label={refund ? '반환 방식' : '수납 방식'} name="method" value={method} onChange={setMethod}
                disabled={busy || uncertain || conflict || discard || !methods.length}
                options={[{ value: 'choose', label: '선택하세요' }, ...methods.map((value) => ({ value, label: collectionMethods[value] }))]} />
            </div>
            {!methods.length && <p className="empty-line">재무의 ‘수납 방식’에서 이 학원이 사용하는 방식을 선택하세요.</p>}
            <div className="consult-label">{refund ? '반환일' : '수납일'}
              <StaffCalendar label={refund ? '반환일' : '수납일'} value={businessDay} onChange={setBusinessDay} />
            </div>
            <label className="consult-label">거래 참조번호 (선택)
              <input maxLength={80} value={evidence} onChange={(e) => setEvidence(e.currentTarget.value)} />
            </label>
            <p className="billing-after">{refund ? '실제로 반환한 대금을 기록합니다.' : '입금 내역이나 현장 거래를 확인한 뒤 기록하세요.'}</p>
          </fieldset>
        )}
        {review && invoice && (
          <div className="refund-review">
            <h3 tabIndex={-1} ref={reviewHeading}>
              환불할 금액 <strong>{won(n)}</strong>
            </h3>
            {quote && <RefundSummary basis={quote} />}
            {available && (n !== available.whole || available.remainder > 0) && <p className="billing-after">입력한 처리액과 추가 반환 기준액이 다릅니다. 금액과 사유를 확인하세요.</p>}
            <dl>
              {selectedItem && (
                <>
                  <dt>반환 대상 항목</dt>
                  <dd>{selectedItem.title}</dd>
                  <dt>항목 환불 후 잔액</dt>
                  <dd>{won(Math.max(0, selectedItem.amount - (selectedItem.refunded ?? 0) - n))}</dd>
                </>
              )}
              <dt>환불 후 순수납</dt>
              <dd>{won(invoice.net - n)}</dd>
              <dt>환불 사유</dt>
              <dd>{reason.trim()}</dd>
              {manual && <><dt>반환 기록</dt><dd>{businessDay} · {collectionMethods[method as CollectionMethod]}</dd></>}
            </dl>
          </div>
        )}
        {((issue && data.recipients.length > 0) || (refund && !review)) && (
          <fieldset disabled={busy || uncertain || conflict || discard}>
            {issue && (
              <>
                <Field
                  label="청구 항목"
                  error={touched.title && !title.trim() ? '청구 항목을 입력하세요.' : undefined}
                  reserveSlot
                  className="consult-label"
                >
                  {(fp) => (
                    <input
                      {...fp}
                      ref={titleInput}
                      data-focus="issue-title"
                      data-initial
                      required
                      maxLength={80}
                      value={title}
                      onBlur={() => touch('title')}
                      onChange={(e) => setTitle(e.currentTarget.value)}
                    />
                  )}
                </Field>
                <div className="consult-label">
                  청구 수신 보호자
                  <StaffSelect
                    label="청구 수신 보호자"
                    name="guardian"
                    options={data.recipients}
                    value={guardian}
                    onChange={setGuardian}
                    disabled={busy || uncertain || conflict || discard}
                  />
                </div>
                <div className="consult-label">
                  납부기한
                  <StaffCalendar label="납부기한" value={dueDay} onChange={setDueDay} optional />
                </div>
              </>
            )}
            {refund && isGrouped && invoice && (
              <>
                <div className="consult-label">
                  반환 대상 항목
                  <StaffSelect
                    label="반환 대상 항목"
                    name="targetInvoice"
                    value={targetInvoiceId}
                    onChange={(nextId) => {
                      const nextItem = invoice.items!.find((it) => it.id === nextId) ?? null;
                      setTargetInvoiceId(nextId);
                      setCalculated(false);
                      setWithdrawal({
                        causeDay: '',
                        started: false,
                        elapsedMinutes: 0,
                        previousRefunded: nextItem ? (nextItem.refunded ?? 0) : invoice.refunded,
                      });
                      setError('');
                    }}
                    options={[
                      { value: '', label: '묶음 전체 (직접 입력)' },
                      ...invoice.items!.map((item) => ({
                        value: item.id,
                        label:
                          item.title +
                          ' · 잔여 ' +
                          won(item.remaining ?? Math.max(0, item.amount - (item.refunded ?? 0))) +
                          (item.tuition ? ' · 수강료' : ''),
                      })),
                    ]}
                  />
                </div>
                {selectedItem && (
                  <p className="billing-after">
                    원 항목 배분액 {won(selectedItem.amount)} · 기환불 {won(selectedItem.refunded ?? 0)} · 항목 환불
                    가능 {won(maxRefundable)}
                    {!selectedItem.tuition && ' (교습비 산정 근거가 없어 금액을 직접 입력합니다)'}
                  </p>
                )}
                {(invoice.unallocatedRefunded ?? 0) > 0 && (
                  <p className="billing-after">
                    항목 미지정 환불 {won(invoice.unallocatedRefunded!)}이 있어 임의 배분하지 않고 전체 잔여액(
                    {won(invoice.net)}) 한도로 제한됩니다.
                  </p>
                )}
              </>
            )}
            {(issue || (refund && supportsWithdrawal(effectiveTuition))) && (
              <div className="consult-label">{calculationLabel}
                <StaffSelect label={calculationLabel} name="calculation"
                  options={[{ value: 'manual', label: '직접 입력' }, { value: 'calculate', label: issue ? '기본 수강료로 계산' : '경과 교습시간으로 계산' }]}
                  value={calculated ? 'calculate' : 'manual'} onChange={value => setCalculated(value === 'calculate')} />
              </div>
            )}
            {issue && calculated && <>
              <p className="billing-after">대면 수업의 기본 수강료에서 감액을 뺍니다. 교습기간과 시간은 환불 기준액을 구할 때 사용합니다.</p>
              <TuitionFields value={tuition} change={setTuition} />
            </>}
            {refund && calculated && effectiveTuition && <>
              <p className="billing-after">
                {effectiveTuition.startsOn} ~ {effectiveTuition.endsOn} ·
                {effectiveTuition.months?.length ? ` ${effectiveTuition.months.length}개월 ·` : ''} 총{' '}
                {effectiveTuition.totalMinutes}분
              </p>
              <p className="billing-after">
                {effectiveTuition.months?.length
                  ? '교습기간이 1개월을 초과하는 대면 수업에서 2026년 10월 1일 이후 수강을 포기한 경우, 사유 발생 달 기준액과 남은 달 실납부액을 합산합니다.'
                  : '교습기간이 1개월 이내인 대면 수업에서 2026년 10월 1일 이후 수강을 포기한 경우에 적용합니다.'}
              </p>
              <WithdrawalFields value={effectiveWithdrawal} change={setWithdrawal} tuition={effectiveTuition} />
              {quote ? <>
                <RefundSummary basis={quote} />
                {available && available.whole > 0 && !available.remainder &&
                  <button type="button" className="text-button" onClick={() => setAmount(String(available.whole))}>기준액 적용</button>}
              </> : effectiveWithdrawal.causeDay && <p className="school-error" role="status">교습기간에 맞는 발생일과 경과 시간을 확인하세요.</p>}
            </>}
            <Field
              label={(issue ? '청구 금액' : '환불 금액') + ' (원)'}
              description={n > 0 ? koreanWonReading(n) : undefined}
              error={
                touched.amount && (!n || (issue && !calculated && n > maxInvoiceAmount))
                  ? '1원 이상 999,999,999원 이하로 입력하세요.'
                  : undefined
              }
              reserveSlot
              className="consult-label"
            >
              {(fp) => (
                <AmountInput
                  {...fp}
                  ariaInvalid={Boolean(fp['aria-invalid'] || (refund && n > maxRefundable))}
                  ariaDescribedBy={[fp['aria-describedby'], refund ? refundPreviewId : ''].filter(Boolean).join(' ') || undefined}
                  inputRef={amountInput}
                  dataInitial={refund || undefined}
                  required
                  readOnly={issue && calculated}
                  showReading={false}
                  value={issue && calculated ? (n ? String(n) : '') : amount}
                  onBlur={() => touch('amount')}
                  onChange={setAmount}
                />
              )}
            </Field>
            {original && (
              <Field
                label="정정 사유"
                error={touched.reason && !reason.trim() ? '정정 사유를 입력하세요.' : undefined}
                reserveSlot
                className="consult-label"
              >
                {(fp) => (
                  <input
                    {...fp}
                    required
                    maxLength={120}
                    value={reason}
                    onBlur={() => touch('reason')}
                    onChange={(e) => setReason(e.currentTarget.value)}
                  />
                )}
              </Field>
            )}
            {refund && (
              <>
                <Field
                  label="환불 사유"
                  error={touched.reason && !reason.trim() ? '환불 사유를 입력하세요.' : undefined}
                  reserveSlot
                  className="consult-label"
                >
                  {(fp) => (
                    <input
                      {...fp}
                      required
                      maxLength={120}
                      value={reason}
                      onBlur={() => touch('reason')}
                      onChange={(e) => setReason(e.currentTarget.value)}
                    />
                  )}
                </Field>
                <p
                  id={refundPreviewId}
                  aria-live="polite"
                  className={'refund-preview ' + (n > maxRefundable ? 'school-error' : 'billing-after')}
                >
                  {n <= 0
                    ? ''
                    : n > maxRefundable
                      ? selectedItem
                        ? '선택한 항목의 환불 가능액을 초과했습니다.'
                        : '환불 가능액을 초과했습니다.'
                      : '환불 후 순수납 ' +
                        won(invoice!.net - n) +
                        (selectedItem
                          ? ' · 항목 잔여 ' + won(Math.max(0, selectedItem.amount - (selectedItem.refunded ?? 0) - n))
                          : '')}
                </p>
              </>
            )}
          </fieldset>
        )}
        {error && (
          <p className="school-error" role="alert">
            {error}
          </p>
        )}
        {discard ? (
          <div className="consult-discard" role="alert">
            <p>
              {uncertain
                ? issue
                  ? '청구 목록에서 발행 결과를 다시 확인할 수 있습니다. 작성을 종료할까요?'
                  : '거래 결과를 닫은 뒤에도 확인할 수 있습니다. 창을 닫을까요?'
                : '입력한 내용을 버릴까요?'}
            </p>
            <div className="consult-actions">
              <button type="button" ref={keep} className="button" onClick={keepEditing}>
                {issue ? '계속 작성' : '계속 확인'}
              </button>
              <button
                type="button"
                className="button"
                onClick={() => {
                  refresh();
                  leaving.current = true;
                  (afterDiscard.current ?? close)();
                }}
              >
                {issue ? (uncertain ? '작성 종료' : '입력 버리기') : '창 닫기'}
              </button>
            </div>
          </div>
        ) : (
          <div className="consult-actions">
            {issue && <small className="invoice-provider">{providerLabel[provider]}</small>}
            <button className="button" type="button" disabled={busy} onClick={dismiss}>
              {conflict ? '닫기' : '취소'}
            </button>
            {review && !conflict && !uncertain && (
              <button
                className="button"
                type="button"
                disabled={busy}
                onClick={() => {
                  setReview(false);
                  setError('');
                  requestAnimationFrame(() => amountInput.current?.focus());
                }}
              >
                이전
              </button>
            )}
            {!conflict && (
              <button
                ref={submitButton}
                data-initial={(!issue && !refund) || undefined}
                className="primary"
                aria-busy={busy || undefined}
                disabled={!valid || busy}
                type="submit"
              >
                {busy && <Spinner />}
                {busy ? '확인 중' : uncertain ? '같은 요청으로 재확인' : submitLabel}
              </button>
            )}
          </div>
        )}
      </form>
    </>
  );
  if (issue) return content;
  return (
    <Modal title={review ? '환불 확인' : manual && !refund ? '수납 기록' : billingActionTitles[action]} closePlacement="footer" className="consult-modal" onClose={dismiss}>
      {content}
    </Modal>
  );
}
