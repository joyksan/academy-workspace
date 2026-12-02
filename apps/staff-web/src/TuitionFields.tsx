import { useState } from 'react';
import { won } from '../shared/billing';
import {
  additionalRefund,
  causeMonthFor,
  isOneMonthRange,
  returnDeadline,
  splitTuitionMonths,
  type RefundBasis,
  type TuitionBasis,
  type TuitionMonth,
  type Withdrawal,
} from '../shared/tuition';
import { AmountInput, Field, koreanWonReading } from './FormControls';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';

function syncTuitionDates(next: TuitionBasis, prev?: TuitionBasis): TuitionBasis {
  const validPeriod = Boolean(next.startsOn && next.endsOn && next.startsOn <= next.endsOn);
  if (!validPeriod || isOneMonthRange(next.startsOn, next.endsOn)) {
    if (next.months === undefined) return next;
    const { months: _removed, ...rest } = next;
    return rest;
  }
  if (prev?.months && prev.startsOn === next.startsOn && prev.endsOn === next.endsOn && prev.months.length >= 2)
    return next;
  const net = next.baseAmount > next.discount ? next.baseAmount - next.discount : 0;
  return {
    ...next,
    months: splitTuitionMonths(next.startsOn, next.endsOn, net, next.totalMinutes),
  };
}

export function TuitionFields({ value, change }: { value: TuitionBasis; change: (value: TuitionBasis) => void }) {
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const touch = (key: string) => setTouched((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  const discountInvalid = value.baseAmount > 0 && value.discount >= value.baseAmount;
  const validPeriod = Boolean(value.startsOn && value.endsOn && value.startsOn <= value.endsOn);
  const isMultiMonth = validPeriod && !isOneMonthRange(value.startsOn, value.endsOn);
  const net = value.baseAmount > value.discount ? value.baseAmount - value.discount : 0;
  const months = isMultiMonth
    ? value.months?.length
      ? value.months
      : splitTuitionMonths(value.startsOn, value.endsOn, net, value.totalMinutes)
    : undefined;
  const monthSumAmount = months?.reduce((s, m) => s + m.amount, 0) ?? 0;
  const monthSumValid = !months || (months.length >= 2 && net > 0 && monthSumAmount === net && months.every((m) => m.amount > 0 && m.totalMinutes > 0));

  function updateMonths(nextMonths: TuitionMonth[]) {
    const sumCenti = nextMonths.reduce(
      (s, m) => s + (Number.isFinite(m.totalMinutes) && m.totalMinutes > 0 ? Math.round(m.totalMinutes * 100) : 0),
      0,
    );
    change({ ...value, totalMinutes: sumCenti / 100, months: nextMonths });
  }

  function distributeEvenly() {
    if (!months?.length) return;
    const existingSumMinutes = months.reduce(
      (s, m) => s + (Number.isFinite(m.totalMinutes) && m.totalMinutes > 0 ? Math.round(m.totalMinutes * 100) : 0),
      0,
    ) / 100;
    const split = splitTuitionMonths(
      value.startsOn,
      value.endsOn,
      net,
      existingSumMinutes > 0 ? existingSumMinutes : value.totalMinutes,
    );
    if (!split.length) return;
    change({
      ...value,
      totalMinutes: split.reduce((s, m) => s + Math.round(m.totalMinutes * 100), 0) / 100,
      months: split.map((m, idx) => ({
        ...m,
        totalMinutes:
          months[idx]?.totalMinutes && months[idx].totalMinutes > 0 ? months[idx].totalMinutes : m.totalMinutes,
      })),
    });
  }

  return (
    <>
      <div className="consult-label">
        교습 시작일
        <StaffCalendar
          label="교습 시작일"
          emptyLabel="날짜 선택"
          value={value.startsOn}
          onChange={(startsOn) => change(syncTuitionDates({ ...value, startsOn }, value))}
        />
      </div>
      <div className="consult-label">
        교습 종료일
        <StaffCalendar
          label="교습 종료일"
          emptyLabel="날짜 선택"
          value={value.endsOn}
          onChange={(endsOn) => change(syncTuitionDates({ ...value, endsOn }, value))}
        />
      </div>
      {value.endsOn && value.startsOn > value.endsOn && (
        <p className="school-error" role="status">
          교습 종료일은 시작일과 같거나 이후여야 합니다.
        </p>
      )}
      <Field
        label="총 교습시간 (분)"
        description={isMultiMonth ? '월별 교습시간 합계가 자동 반영됩니다.' : undefined}
        error={touched.minutes && !(value.totalMinutes > 0) ? '교습시간을 입력하세요.' : undefined}
        reserveSlot
        className="consult-label"
      >
        {(fp) => (
          <input
            {...fp}
            type="number"
            min="0.01"
            step="0.01"
            required
            readOnly={isMultiMonth}
            value={value.totalMinutes || ''}
            onBlur={() => touch('minutes')}
            onChange={(e) => {
              if (isMultiMonth) return;
              change({ ...value, totalMinutes: Number(e.target.value) });
            }}
          />
        )}
      </Field>
      <Field
        label="기본 수강료 (원)"
        description={value.baseAmount > 0 ? koreanWonReading(value.baseAmount) : undefined}
        error={touched.base && !(value.baseAmount > 0) ? '기본 수강료를 입력하세요.' : undefined}
        reserveSlot
        className="consult-label"
      >
        {(fp) => (
          <AmountInput
            {...fp}
            required
            showReading={false}
            value={value.baseAmount ? String(value.baseAmount) : ''}
            onBlur={() => touch('base')}
            onChange={(digits) => change({ ...value, baseAmount: digits ? Number(digits) : 0 })}
          />
        )}
      </Field>
      <Field
        label="감액 (원)"
        description={!discountInvalid && value.discount > 0 ? koreanWonReading(value.discount) : undefined}
        error={discountInvalid ? '감액 후 청구액이 1원 이상이어야 합니다.' : undefined}
        reserveSlot
        className="consult-label"
      >
        {(fp) => (
          <AmountInput
            {...fp}
            ariaInvalid={Boolean(fp['aria-invalid'] || discountInvalid)}
            placeholder="0"
            showReading={false}
            value={value.discount ? String(value.discount) : ''}
            onChange={(digits) => change({ ...value, discount: digits ? Number(digits) : 0 })}
          />
        )}
      </Field>
      {value.discount > 0 && (
        <Field
          label="감액 사유"
          error={touched.reason && !value.discountReason.trim() ? '감액 사유를 입력하세요.' : undefined}
          reserveSlot
          className="consult-label"
        >
          {(fp) => (
            <input
              {...fp}
              required
              maxLength={120}
              value={value.discountReason}
              onBlur={() => touch('reason')}
              onChange={(e) => change({ ...value, discountReason: e.target.value })}
            />
          )}
        </Field>
      )}
      {isMultiMonth && months && (
        <section className="tuition-months" aria-label="월별 교습 구간">
          <div className="tuition-month-header">
            <div>
              <strong>월별 교습 구간 ({months.length}개월)</strong>
              <small>1개월 초과 과정은 월별 실납부액과 교습시간을 구분해 기록합니다.</small>
            </div>
            <button type="button" className="text-button" onClick={distributeEvenly}>
              월별 균등 배분
            </button>
          </div>
          {months.length === 0 ? (
            <p className="school-error" role="status">
              교습기간이 최대 지원 개월 수(24개월)를 초과합니다.
            </p>
          ) : (
            <>
              {months.map((m, idx) => (
                <div className="tuition-month-row" key={m.startsOn}>
                  <div className="tuition-month-title">
                    <strong>{idx + 1}개월차</strong>
                    <small>
                      {m.startsOn} ~ {m.endsOn}
                    </small>
                  </div>
                  <div className="tuition-month-grid">
                    <Field label={`${idx + 1}개월차 교습시간 (분)`} className="consult-label">
                      {(fp) => (
                        <input
                          {...fp}
                          type="number"
                          min="0.01"
                          step="0.01"
                          required
                          value={m.totalMinutes || ''}
                          onChange={(e) => {
                            const nextMinutes = Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : 0;
                            updateMonths(
                              months.map((row, rIdx) => (rIdx === idx ? { ...row, totalMinutes: nextMinutes } : row)),
                            );
                          }}
                        />
                      )}
                    </Field>
                    <Field
                      label={`${idx + 1}개월차 실납부액 (원)`}
                      description={m.amount > 0 ? koreanWonReading(m.amount) : undefined}
                      className="consult-label"
                    >
                      {(fp) => (
                        <AmountInput
                          {...fp}
                          required
                          showReading={false}
                          value={m.amount ? String(m.amount) : ''}
                          onChange={(digits) => {
                            const nextAmount = digits ? Number(digits) : 0;
                            updateMonths(
                              months.map((row, rIdx) => (rIdx === idx ? { ...row, amount: nextAmount } : row)),
                            );
                          }}
                        />
                      )}
                    </Field>
                  </div>
                </div>
              ))}
              <p role="status" className={net > 0 && !monthSumValid ? 'school-error' : 'billing-after'}>
                {net <= 0
                  ? '기본 수강료를 입력하면 월별 실납부액 합계를 대조합니다.'
                  : monthSumAmount !== net
                    ? `월별 실납부액 합계(${won(monthSumAmount)})가 청구액(${won(net)})과 다릅니다.`
                    : months.some((m) => !(m.totalMinutes > 0) || !(m.amount > 0))
                      ? '각 월의 교습시간(0 초과)과 실납부액을 모두 입력하세요.'
                      : `월별 합계 ${won(monthSumAmount)} · 총 ${value.totalMinutes}분 (청구액과 일치)`}
              </p>
            </>
          )}
        </section>
      )}
    </>
  );
}

export function WithdrawalFields({
  value,
  change,
  tuition,
}: {
  value: Withdrawal;
  change: (value: Withdrawal) => void;
  tuition: TuitionBasis;
}) {
  const causeMonth = tuition.months?.length && value.causeDay ? causeMonthFor(tuition, value.causeDay) : null;
  const maxMinutes = causeMonth ? causeMonth.month.totalMinutes : tuition.totalMinutes;
  return (
    <>
      <div className="consult-label">
        반환사유 발생일
        <StaffCalendar
          label="반환사유 발생일"
          emptyLabel="날짜 선택"
          value={value.causeDay}
          onChange={(causeDay) => change({ ...value, causeDay })}
        />
      </div>
      {causeMonth && (
        <p className="billing-after">
          해당 구간 · {causeMonth.index + 1}/{tuition.months!.length}개월차 ({causeMonth.month.startsOn} ~{' '}
          {causeMonth.month.endsOn}) · 실납부 {won(causeMonth.month.amount)} · 교습{' '}
          {causeMonth.month.totalMinutes}분
          {causeMonth.remainingMonthsAmount > 0 ? ' · 남은 달 전액 ' + won(causeMonth.remainingMonthsAmount) : ''}
        </p>
      )}
      <div className="consult-label">
        교습 진행
        <StaffSelect
          label="교습 진행"
          name="stage"
          options={[
            { value: 'before', label: '시작 전' },
            { value: 'started', label: '시작 후' },
          ]}
          value={value.started ? 'started' : 'before'}
          onChange={(stage) => change({ ...value, started: stage === 'started', elapsedMinutes: 0 })}
        />
      </div>
      {value.started && (
        <label className="consult-label">
          경과 시간 (분)
          <input
            type="number"
            min="0"
            max={maxMinutes}
            required
            step="0.01"
            value={Number.isFinite(value.elapsedMinutes) ? value.elapsedMinutes : ''}
            onChange={(e) => change({ ...value, elapsedMinutes: e.target.valueAsNumber })}
          />
        </label>
      )}
    </>
  );
}

export function RefundSummary({ basis }: { basis: RefundBasis }) {
  const { causeDay, elapsedMinutes, started, paid, previousRefunded, numerator, denominator } = basis;
  const rate = denominator === 1 ? (numerator ? '전액' : '0%') : denominator + '분의 ' + numerator;
  const deadline = returnDeadline(causeDay);
  if (basis.rule === 'classroom-multi-month-v1') {
    return (
      <div className="billing-after">
        <p>
          수강 포기 {causeDay} · 반환 기한 {deadline} · {basis.monthIndex + 1}/{basis.monthCount}개월차 (
          {basis.monthStartsOn} ~ {basis.monthEndsOn}) ·{' '}
          {started ? '경과 ' + elapsedMinutes + '분' : '해당 월 시작 전'}
        </p>
        <p>
          해당 월 실납부 {won(basis.monthPaid)} × {rate} + 남은 달 전액 {won(basis.remainingMonthsAmount)} ·
          앞선 환불 {won(previousRefunded)}
        </p>
        <strong>추가 반환 기준액 {additionalRefund(basis).label}</strong>
      </div>
    );
  }
  return (
    <div className="billing-after">
      <p>
        수강 포기 {causeDay} · 반환 기한 {deadline} · {started ? '경과 ' + elapsedMinutes + '분' : '교습 시작 전'}
      </p>
      <p>
        납부액 {won(paid)} · 반환 비율 {rate} · 앞선 환불 {won(previousRefunded)}
      </p>
      <strong>추가 반환 기준액 {additionalRefund(basis).label}</strong>
    </div>
  );
}
