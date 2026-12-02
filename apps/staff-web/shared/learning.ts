import type { EvidenceValues, LearningEvidence } from './learning-evidence.ts';
import { attendanceLabels, type AttendanceStatus } from './school.ts';

export const learningKinds = { assessment: '평가', assignment: '과제' } as const;
export const learningStates = {
  unrecorded: '미기록',
  scored: '점수 입력',
  absent: '결시',
  complete: '완료',
  partial: '일부 수행',
  incomplete: '미수행',
} as const;
export type LearningKind = keyof typeof learningKinds;
export type LearningState = keyof typeof learningStates;
export type ReportPeriod = 'week' | 'month';
export interface LearningItem {
  id: string;
  title: string;
  lesson: string;
  kind: LearningKind;
  maximum: number | null;
}
export interface MarkValue {
  status: LearningState;
  score: number | null;
  comment: string;
  version: number;
}
export interface LearningRow extends MarkValue {
  attempt?: number;
  evidence?: LearningEvidence | null;
  student: string;
  name: string;
}
export interface LearningDetail {
  item: LearningItem;
  rows: LearningRow[];
}
export interface MarkRevision extends MarkValue {
  attempt?: number;
  evidence?: LearningEvidence | null;
  at: string;
  author: string;
}
export interface ReportLesson {
  lesson: string;
  day: string;
  startsAt: string;
  className: string;
  classId: string;
  status: AttendanceStatus | null;
  version: number;
}
export interface ReportItem extends LearningItem, MarkValue {
  attempt?: number;
  evidence?: EvidenceValues | null;
  day: string;
  className: string;
  author: string | null;
}
export interface ReportSnapshot {
  student: string;
  name: string;
  period: ReportPeriod;
  start: string;
  end: string;
  lessons: ReportLesson[];
  items: ReportItem[];
}
export interface ReportPreview {
  snapshot: ReportSnapshot;
  digest: string;
  latestVersion: number;
}
export interface ReportSummary {
  id: string;
  period: ReportPeriod;
  start: string;
  version: number;
  actor: string;
  publishedAt: string;
  withdrawnBy: string | null;
  withdrawnAt: string | null;
}
export interface RecentLearningReport extends ReportSummary {
  student: string;
  name: string;
}
export interface PublishedReport extends ReportSummary {
  snapshot: ReportSnapshot;
}
export function markText(mark: Pick<ReportItem, 'status' | 'score' | 'maximum'>) {
  return mark.status === 'scored'
    ? mark.score + ' / ' + mark.maximum + '점'
    : learningStates[mark.status];
}
export function attendanceSummary(lessons: ReportLesson[]) {
  const counts = { present: 0, late: 0, absent: 0, unrecorded: 0 };
  for (const lesson of lessons) counts[lesson.status ?? 'unrecorded']++;
  return (Object.keys(counts) as (keyof typeof counts)[])
    .map(
      (key) => (key === 'unrecorded' ? '미기록' : attendanceLabels[key]) + ' ' + counts[key] + '회',
    )
    .join(' · ');
}
