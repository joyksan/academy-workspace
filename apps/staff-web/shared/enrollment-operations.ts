export const enrollmentActions = {
  pause: '휴원',
  withdraw: '과정 퇴원',
  resume: '휴원 복귀',
  readmit: '새 과정 재입학',
  renew: '계속 수강',
  transfer: '반 변경',
  end: '과목 종료',
  unanswered: '미응답',
  'plan-return': '복귀 예정 정정',
} as const;
export type EnrollmentAction = keyof typeof enrollmentActions;
export const reviewBases = {
  manual: '직접 정한 상담일',
  'two-lessons': '정규 수업 2회 이수',
  return: '휴원 복귀 확인',
} as const;
export type ReviewBasis = keyof typeof reviewBases;
export const reviewStatuses = {
  assigned: '담당 배정',
  contacted: '연락 기록',
  done: '처리 완료',
} as const;
export type ReviewStatus = keyof typeof reviewStatuses;
export interface PeriodRef {
  classId: string;
  startsOn: string;
}
export interface EnrollmentInput extends PeriodRef {
  action: EnrollmentAction;
  expected: number;
  effective: string;
  targetClass: string | null;
  plannedReturn: string | null;
  reason: string;
}
export interface EnrollmentChange extends EnrollmentInput {
  version: number;
  actorName: string;
  at: string;
}
export interface EnrollmentPeriod extends PeriodRef {
  name: string;
  endsOn: string | null;
  version: number;
  action: EnrollmentAction | null;
  plannedReturn: string | null;
  originClass: string;
  originStart: string;
  successor: boolean;
  secondLesson: string | null;
}
export interface ReviewInput extends PeriodRef {
  task: string;
  expected: number;
  basis: ReviewBasis;
  due: string;
  owner: string;
  status: ReviewStatus;
  reason: string;
  consultation: string | null;
}
export interface Review extends ReviewInput {
  version: number;
  actorName: string;
  ownerName: string;
  at: string;
}
export interface FamilyInput {
  kind: 'sibling' | 'guardian';
  target: string;
  linked: boolean;
  expected: number;
  since: string;
  learning: boolean;
  billing: boolean;
  reason: string;
}
export interface EnrollmentBoardRow {
  student: string;
  name: string;
  classId: string;
  className: string;
  startsOn: string;
  endsOn: string | null;
  action: EnrollmentAction | null;
  effective: string | null;
  plannedReturn: string | null;
  secondLesson: string | null;
  pendingReview: string | null;
  lastContact: string | null;
  ownerName: string | null;
  basis: ReviewBasis | null;
  paused: boolean;
  active: boolean;
}
export interface EnrollmentDetail {
  student: string;
  name: string;
  periods: EnrollmentPeriod[];
  history: EnrollmentChange[];
  reviews: Review[];
  classes: {
    id: string;
    name: string;
    campus: string;
    capacity: number | null;
    available: number | null;
  }[];
  billingCandidates: {
    classId: string;
    startsOn: string;
    endsOn: string | null;
    sourceClass: string;
    sourceStart: string;
    reason: string;
  }[];
  owners: { id: string; name: string }[];
  consultations: { id: string; title: string; day: string }[];
  family: { id: string; name: string; version: number; linked: boolean }[];
  guardians: {
    id: string;
    name: string;
    learning: boolean;
    billing: boolean;
    since: string;
    until: string | null;
  }[];
}
