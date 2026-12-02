export const attendanceLabels = { present: '출석', late: '지각', absent: '결석' } as const;
export type AttendanceStatus = keyof typeof attendanceLabels;
export interface StudentRow {
  id: string;
  name: string;
  campus: string;
  classes: string[];
}
export interface LessonRow {
  id: string;
  classId: string;
  name: string;
  campus: string;
  day: string;
  startsAt: string;
  kind: string;
  total: number;
  marked: number;
}
export interface AttendanceChange {
  version: number;
  actor: string;
  at: string;
  lessonName: string;
  day: string;
  before: AttendanceStatus | null;
  after: AttendanceStatus;
}
export type StudentTimelineKind = 'registration' | 'attendance' | 'consultation' | 'billing' | 'notice';
export interface StudentTimelineEvent {
  id: string;
  kind: StudentTimelineKind;
  at: string;
  actor: string;
  summary: string;
  detail: string;
}
export interface StudentDetail extends StudentRow {
  asOf: string;
  guardians: { id: string; name: string; learning: boolean; billing: boolean | null; since: string; endsOn: string | null }[];
  attendance: { lesson: string; name: string; day: string; status: AttendanceStatus; version: number }[];
  history: AttendanceChange[] | null;
  inquiries: {id: string; course: string}[];
  timeline: StudentTimelineEvent[] | null;
}
export interface RosterRow {
  id: string;
  name: string;
  campus: string;
  status: AttendanceStatus | null;
  version: number;
}
export interface Roster {
  lesson: LessonRow;
  rows: RosterRow[];
}
export interface MarkCommand {
  status: AttendanceStatus;
  expectedVersion: number;
  commandId: string;
}
export type RegistrationGuardian = { id: string } | { name: string };
export interface StudentRegistration {
  name: string;
  campus: string;
  guardian: RegistrationGuardian;
  learning: boolean;
  billing: boolean;
  guardianSince: string;
  classIds: string[];
  startsOn: string;
}
export interface LessonDay {
  day: string;
  total: number;
}

export interface RegistrationOptions {
  classes: { id: string; name: string; campus: string }[];
}
export const isCommandId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(id);
export const seoulDay = (now = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

export function isCalendarDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function calendarMonthRange(month: string, period: 'month' | 'last' = 'month') {
  const first = new Date(month + '-01T12:00:00Z');
  if (period === 'last') first.setUTCMonth(first.getUTCMonth() - 1);
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
}
