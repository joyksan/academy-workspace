export const evidenceKinds = { admission: '입학', scholarship: '장학' } as const;
export const evidenceStates = {
  requested: '제출 대기',
  submitted: '확인 대기',
  supplement: '보완 요청',
  verified: '확인 완료',
} as const;
export const evidenceChannels = {
  online: '온라인',
  onsite: '현장',
  either: '온라인·현장',
} as const;
export const applicantRoles = {
  candidate: '등록 전 지원자',
  student: '학생 본인',
  guardian: '보호자',
} as const;
export type EvidenceRole = keyof typeof applicantRoles;
export interface EvidenceCase {
  org: string;
  id: string;
  kind: keyof typeof evidenceKinds;
  title: string;
  requiredForm: string;
  channel: keyof typeof evidenceChannels;
  due: string | null;
  keepUntil: string | null;
  version: number;
  state: keyof typeof evidenceStates;
  note: string;
  file: string | null;
  fileName: string | null;
}
export interface StaffEvidence extends EvidenceCase {
  student: string | null;
  inquiry: string | null;
  name: string;
  reviewer: string;
  canReview: boolean;
  canManage: boolean;
  custodian: string;
  canTakeOver: boolean;
}
export interface EvidenceRevision {
  version: number;
  action: string;
  state: EvidenceCase['state'];
  file: string | null;
  name: string | null;
  note: string;
  at: string;
  author?: string;
  purged?: boolean;
}
export interface EvidenceGrant {
  email: string;
  role: EvidenceRole;
  allowed: boolean;
  version: number;
}
export interface EvidenceDecision {
  decision: string;
  version: number;
  kind: EvidenceCase['kind'];
  caseId: string;
  basis: number;
  student: string | null;
  invoice: string | null;
  classId: string | null;
  enrollmentStart: string | null;
  policy: string;
  startsOn: string;
  endsOn: string;
  note: string;
  state: 'approved' | 'withdrawn';
  needsReview: boolean;
}
export const evidenceMaxBytes = 524288;
