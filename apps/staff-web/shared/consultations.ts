export const consultationBodyLimit = 4000;
export const consultationTypes = {
  unclassified: '미분류',
  general: '일반',
  learning: '학습',
  attendance: '출결',
  guidance: '진로',
} as const;
export const followupKinds = { contact: '추가 연락', share: '원장 공유' } as const;
export type ConsultationType = keyof typeof consultationTypes;
export type FollowupKind = keyof typeof followupKinds;
export interface Followup {
  kind: FollowupKind;
  owner: string;
  due: string;
  done: boolean;
}
export interface ConsultationDetails {
  title: string;
  category: ConsultationType;
  followups: Followup[];
}
export const emptyDetails: ConsultationDetails = { title: '', category: 'unclassified', followups: [] };
export function consultationTitle(title: string, body: string) {
  return title || body.trim().split(/[\r\n]/, 1)[0];
}
export function followupStatus(items: Followup[]) {
  return items.some((a) => !a.done) ? '후속 대기' : items.length ? '조치 완료' : '후속 기록 없음';
}

export type TagChange =
  { operation: 'add' | 'remove'; tag: string } | { operation: 'rename'; tag: string; newTag: string };

// A no-op returns the original array so both the preview and the version writer can detect it.
export function applyConsultationTag(tags: string[], change: TagChange): string[] {
  const { tag } = change;
  if (change.operation === 'add') return tags.includes(tag) ? tags : [...tags, tag];
  if (!tags.includes(tag)) return tags;
  if (change.operation === 'rename') {
    if (tag === change.newTag) return tags;
    if (!tags.includes(change.newTag)) return tags.map((item) => (item === tag ? change.newTag : item));
  }
  return tags.filter((item) => item !== tag);
}

export interface ConsultationFields {
  day: string;
  counselor: string;
  body: string;
}
export interface ConsultationCommand extends ConsultationFields, Partial<ConsultationDetails> {
  expectedVersion: number;
  commandId: string;
}
export interface ConsultationVersion extends ConsultationFields, ConsultationDetails {
  tags: string[];
  version: number;
  counselorName: string;
  editor: string;
  at: string;
}
export interface Consultation extends ConsultationVersion {
  id: string;
  enteredBy: string;
}
export interface ConsultationList {
  studentName: string;
  records: Consultation[];
  counselors: { value: string; label: string }[];
  owners: { value: string; label: string }[];
  currentActor: string;
  canReadHistory: boolean;
}

export interface ConsultationRow extends ConsultationDetails {
  id: string;
  student: string;
  studentName: string;
  day: string;
  counselorName: string;
  preview: string;
  version: number;
  tags: string[];
}

export interface DeskFilters {
  period: string;
  category: string;
  follow: string;
  counselor: string;
  owner: string;
  view: string;
}
export const clearDeskFilters: DeskFilters = {
  period: '',
  category: '',
  follow: '',
  counselor: '',
  owner: '',
  view: '',
};
export const deskFilterKeys = Object.keys(clearDeskFilters) as (keyof DeskFilters)[];
export type ConsultationDateRange = { from: string; to: string };

export { calendarMonthRange as consultationMonthRange } from './school.ts';

export function consultationExportName(missing: boolean, range: ConsultationDateRange | null) {
  const title = missing ? '미상담 학생' : '상담 목록';
  return title + (range ? '_' + range.from + '_' + range.to : '') + '.xlsx';
}

export function deskParams(filters: DeskFilters, q: string, page = 1) {
  const params = new URLSearchParams();
  for (const key of deskFilterKeys) if (filters[key]) params.set(key, filters[key]);
  if (q) params.set('q', q);
  if (page > 1) params.set('page', String(page));
  return params;
}
export interface MissingStudent {
  id: string;
  name: string;
  campus: string;
}
export interface DeskPage {
  rows: ConsultationRow[];
  students: MissingStudent[];
  more: boolean;
}
export interface DeskOverview {
  month: string;
  monthly: number;
  pending: number;
  missing: number;
  actor: string;
  staff: { value: string; label: string }[];
}
