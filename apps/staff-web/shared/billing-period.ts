import { calendarMonthRange, isCalendarDay } from './school.ts';

export const billingDateLabels = {
  issued: '발행일',
  due: '납부기한',
  receipt: '수납일',
  refund: '환불일',
} as const;
export type BillingDate = keyof typeof billingDateLabels;
export function isBillingDate(value: unknown): value is BillingDate {
  return typeof value === 'string' && Object.hasOwn(billingDateLabels, value);
}

export function isBillingMonth(value: string) {
  return isCalendarDay(value + '-01');
}

export function billingReportTitle(period: string) {
  return isBillingMonth(period) ? '월간 수납 리포트' : '기간 수납 리포트';
}

// A month, an inclusive pair of calendar days, or the entire ledger.
export function billingRange(value: unknown) {
  if (value === 'all') return { from: null, to: null };
  if (typeof value !== 'string') return null;
  if (isBillingMonth(value)) return calendarMonthRange(value);
  const [from, to, ...rest] = value.split('..');
  if (!rest.length && isCalendarDay(from) && isCalendarDay(to) && from <= to) return { from, to };
  return null;
}
