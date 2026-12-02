import { isCalendarDay, seoulDay } from './school.ts';
import { maxInvoiceAmount, won } from './billing.ts';

export interface TuitionMonth {
  startsOn: string;
  endsOn: string;
  totalMinutes: number;
  amount: number;
}

export interface TuitionBasis {
  startsOn: string;
  endsOn: string;
  totalMinutes: number;
  baseAmount: number;
  discount: number;
  discountReason: string;
  months?: TuitionMonth[];
}

export interface Withdrawal {
  causeDay: string;
  started: boolean;
  elapsedMinutes: number;
  previousRefunded: number;
}

export interface SingleMonthRefundBasis extends Withdrawal {
  rule: 'classroom-withdrawal-v1';
  paid: number;
  numerator: number;
  denominator: number;
}

export interface MultiMonthRefundBasis extends Withdrawal {
  rule: 'classroom-multi-month-v1';
  paid: number;
  numerator: number;
  denominator: number;
  monthIndex: number;
  monthCount: number;
  monthStartsOn: string;
  monthEndsOn: string;
  monthTotalMinutes: number;
  monthPaid: number;
  remainingMonthsAmount: number;
}

export type RefundBasis = SingleMonthRefundBasis | MultiMonthRefundBasis;

function validDay(day: unknown): day is string {
  return typeof day === 'string' && isCalendarDay(day);
}

// Store and compare minutes to hundredths, including fractional published teaching hours.
function validMinutes(minutes: number) {
  return Number.isFinite(minutes) && minutes >= 0 && minutes <= 99999999 &&
    Number(minutes.toFixed(2)) === minutes;
}

export function addCalendarDays(day: string, days: number): string {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function returnDeadline(causeDay: string): string {
  return validDay(causeDay) ? addCalendarDays(causeDay, 5) : '';
}

export function oneMonthEnd(startsOn: string): string {
  const lastDay = new Date(startsOn + 'T00:00:00Z');
  const firstDay = lastDay.getUTCDate();
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 2, 0);
  if (firstDay <= lastDay.getUTCDate()) lastDay.setUTCDate(firstDay - 1);
  return lastDay.toISOString().slice(0, 10);
}

export function isOneMonthRange(startsOn: string, endsOn: string): boolean {
  if (!validDay(startsOn) || !validDay(endsOn) || startsOn > endsOn) return false;
  return endsOn <= oneMonthEnd(startsOn);
}

export function splitTuitionMonths(
  startsOn: string,
  endsOn: string,
  netAmount: number,
  totalMinutes: number,
): TuitionMonth[] {
  if (!validDay(startsOn) || !validDay(endsOn) || startsOn > endsOn || isOneMonthRange(startsOn, endsOn))
    return [];
  const spans: { startsOn: string; endsOn: string }[] = [];
  let cursor = startsOn;
  while (cursor <= endsOn) {
    if (spans.length >= 24) return [];
    const cap = oneMonthEnd(cursor);
    const monthEnd = cap < endsOn ? cap : endsOn;
    spans.push({ startsOn: cursor, endsOn: monthEnd });
    cursor = addCalendarDays(monthEnd, 1);
  }
  const count = spans.length;
  const safeNet = Number.isSafeInteger(netAmount) && netAmount > 0 ? netAmount : 0;
  const baseAmt = Math.floor(safeNet / count);
  const remAmt = safeNet % count;
  const totalCenti = validMinutes(totalMinutes) && totalMinutes > 0 ? Math.round(totalMinutes * 100) : 0;
  const baseCenti = Math.floor(totalCenti / count);
  const remCenti = totalCenti % count;
  return spans.map((span, i) => ({
    ...span,
    totalMinutes: (baseCenti + (i < remCenti ? 1 : 0)) / 100,
    amount: baseAmt + (i < remAmt ? 1 : 0),
  }));
}

export function validTuitionMonths(basis: TuitionBasis): boolean {
  if (!basis || !Array.isArray(basis.months) || basis.months.length < 2 || basis.months.length > 24)
    return false;
  if (!validDay(basis.startsOn) || !validDay(basis.endsOn) || isOneMonthRange(basis.startsOn, basis.endsOn))
    return false;
  const months = basis.months;
  if (months[0].startsOn !== basis.startsOn || months[months.length - 1].endsOn !== basis.endsOn)
    return false;
  let sumAmount = 0;
  let sumCentiMinutes = 0;
  for (let i = 0; i < months.length; i++) {
    const m = months[i];
    if (!m || typeof m !== 'object' || !isOneMonthRange(m.startsOn, m.endsOn)) return false;
    if (i > 0 && m.startsOn !== addCalendarDays(months[i - 1].endsOn, 1)) return false;
    if (!validMinutes(m.totalMinutes) || m.totalMinutes <= 0) return false;
    if (!Number.isSafeInteger(m.amount) || m.amount <= 0 || m.amount > maxInvoiceAmount) return false;
    sumAmount += m.amount;
    sumCentiMinutes += Math.round(m.totalMinutes * 100);
  }
  return (
    sumAmount === basis.baseAmount - basis.discount &&
    sumCentiMinutes === Math.round(basis.totalMinutes * 100)
  );
}

export function causeMonthFor(
  tuition: TuitionBasis,
  causeDay: string,
): { index: number; month: TuitionMonth; remainingMonthsAmount: number } | null {
  if (!validDay(causeDay) || !validTuitionMonths(tuition) || !tuition.months) return null;
  const months = tuition.months;
  let index = -1;
  if (causeDay < tuition.startsOn) index = 0;
  else if (causeDay > tuition.endsOn) index = months.length - 1;
  else index = months.findIndex((m) => m.startsOn <= causeDay && causeDay <= m.endsOn);
  if (index < 0) return null;
  const remainingMonthsAmount = months.slice(index + 1).reduce((s, m) => s + m.amount, 0);
  return { index, month: months[index], remainingMonthsAmount };
}

export function tuitionAmount(basis: TuitionBasis): number | null {
  if (!basis || !validDay(basis.startsOn) || !validDay(basis.endsOn) || basis.startsOn > basis.endsOn ||
      !validMinutes(basis.totalMinutes) || basis.totalMinutes === 0 ||
      !Number.isSafeInteger(basis.baseAmount) || basis.baseAmount <= 0 || basis.baseAmount > maxInvoiceAmount ||
      !Number.isSafeInteger(basis.discount) || basis.discount < 0 || basis.discount >= basis.baseAmount ||
      typeof basis.discountReason !== 'string' || basis.discountReason.length > 120 ||
      (basis.discount > 0 && !basis.discountReason.trim())) return null;
  if (basis.months !== undefined && !validTuitionMonths(basis)) return null;
  return basis.baseAmount - basis.discount;
}

export function supportsWithdrawal(basis?: TuitionBasis | null) {
  if (!basis) return false;
  if (isOneMonthRange(basis.startsOn, basis.endsOn)) return basis.months === undefined;
  return basis.months !== undefined && validTuitionMonths(basis);
}

export function withdrawalBasis(tuition: TuitionBasis, input: Withdrawal, paid: number): RefundBasis | null {
  if (!supportsWithdrawal(tuition) || !input || !validDay(input.causeDay) ||
      input.causeDay < '2026-10-01' || input.causeDay > seoulDay() ||
      typeof input.started !== 'boolean' || !validMinutes(input.elapsedMinutes) ||
      !Number.isSafeInteger(paid) || paid <= 0 ||
      !Number.isSafeInteger(input.previousRefunded) ||
      input.previousRefunded < 0 || input.previousRefunded > paid) return null;

  if (tuition.months) {
    if (tuitionAmount(tuition) !== paid) return null;
    const located = causeMonthFor(tuition, input.causeDay);
    if (!located) return null;
    const { index, month, remainingMonthsAmount } = located;
    if (input.started) {
      if (
        input.causeDay < tuition.startsOn ||
        input.elapsedMinutes > month.totalMinutes ||
        (input.causeDay > tuition.endsOn && input.elapsedMinutes !== month.totalMinutes)
      )
        return null;
    } else if (input.causeDay > month.startsOn || input.elapsedMinutes !== 0) {
      return null;
    }
    const elapsed = Math.round(input.elapsedMinutes * 100);
    const total = Math.round(month.totalMinutes * 100);
    const [numerator, denominator] = !input.started
      ? [1, 1]
      : elapsed * 3 < total
        ? [2, 3]
        : elapsed * 2 < total
          ? [1, 2]
          : [0, 1];
    const { causeDay, started, elapsedMinutes, previousRefunded } = input;
    return {
      rule: 'classroom-multi-month-v1',
      causeDay,
      started,
      elapsedMinutes,
      previousRefunded,
      paid,
      numerator,
      denominator,
      monthIndex: index,
      monthCount: tuition.months.length,
      monthStartsOn: month.startsOn,
      monthEndsOn: month.endsOn,
      monthTotalMinutes: month.totalMinutes,
      monthPaid: month.amount,
      remainingMonthsAmount,
    };
  }

  if (input.elapsedMinutes > tuition.totalMinutes) return null;
  if (input.started) {
    if (input.causeDay < tuition.startsOn ||
        (input.causeDay > tuition.endsOn && input.elapsedMinutes !== tuition.totalMinutes)) return null;
  } else if (input.causeDay > tuition.startsOn || input.elapsedMinutes !== 0) return null;

  const elapsed = Math.round(input.elapsedMinutes * 100);
  const total = Math.round(tuition.totalMinutes * 100);
  const [numerator, denominator] = !input.started ? [1, 1] :
    elapsed * 3 < total ? [2, 3] : elapsed * 2 < total ? [1, 2] : [0, 1];
  const { causeDay, started, elapsedMinutes, previousRefunded } = input;
  return { rule: 'classroom-withdrawal-v1', causeDay, started, elapsedMinutes, previousRefunded,
    paid, numerator, denominator };
}

export function additionalRefund(basis: RefundBasis) {
  const grossNumerator =
    basis.rule === 'classroom-multi-month-v1'
      ? basis.monthPaid * basis.numerator + basis.remainingMonthsAmount * basis.denominator
      : basis.paid * basis.numerator;
  const amount = Math.max(0, grossNumerator - basis.previousRefunded * basis.denominator);
  const whole = Math.floor(amount / basis.denominator);
  const remainder = amount % basis.denominator;
  return {
    whole, remainder,
    label: remainder ? won(whole) + ' + ' + remainder + '/' + basis.denominator + '원' : won(whole),
  };
}
