import { isCalendarDay } from '../shared/school';
export { isCalendarDay };
// These keys represent school dates, independent of the browser's local time zone.
export const calendarDate = (key: string) => new Date(key + 'T12:00:00Z');
function dateKey(date: Date) {
  const year = date.getUTCFullYear();
  return year >= 1 && year <= 9999 ? date.toISOString().slice(0, 10) : '';
}

export function typedDay(input: string) {
  const match = input.trim().match(/^(\d{4})[-./\s]?(\d{2})[-./\s]?(\d{2})$/);
  const key = match?.slice(1).join('-') || '';
  return isCalendarDay(key) ? key : '';
}

export function addDays(key: string, amount: number) {
  const date = calendarDate(key);
  date.setUTCDate(date.getUTCDate() + amount);
  return dateKey(date);
}

export function addMonths(key: string, amount: number) {
  const date = calendarDate(key);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + amount + 1, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return dateKey(date);
}

export function calendarWeeks(month: string) {
  const first = month + '-01';
  const weekday = calendarDate(first).getUTCDay();
  return Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: 7 }, (_, column) => addDays(first, week * 7 + column - weekday)),
  );
}
