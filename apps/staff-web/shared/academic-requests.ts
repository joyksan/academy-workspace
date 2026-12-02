export const requestKinds = { absence: '결석 신청', consultation: '상담 희망' } as const;
export const requestStates = {
  submitted: '접수',
  accepted: '처리 중',
  completed: '처리 완료',
  declined: '반려',
  cancelled: '신청 취소',
} as const;
export const requestChannels = {
  student: '학생 포털',
  guardian: '보호자 포털',
  phone: '전화',
  visit: '방문',
} as const;
export type RequestState = keyof typeof requestStates;
export type RequestKind = keyof typeof requestKinds;
export type RequestChannel = keyof typeof requestChannels;
export type ApplicantRole = 'student' | 'guardian';
export interface AcademicRequest {
  id: string;
  student: string;
  kind: RequestKind;
  day: string;
  lesson: string | null;
  reason: string;
  state: RequestState;
  result: string;
  version: number;
  channel: RequestChannel;
  createdAt: string;
  updatedAt: string;
}
export interface DeskRequest extends AcademicRequest {
  name: string;
  consultation: string | null;
}
export interface RequestInput {
  command: string;
  expected: number;
  action: 'submit' | 'amend' | 'cancel' | 'process';
  kind?: RequestKind;
  day?: string;
  lesson?: string | null;
  reason?: string;
  state?: 'accepted' | 'completed' | 'declined';
  result?: string;
  consultation?: string | null;
  channel?: 'phone' | 'visit';
}
export interface PortalProfile {
  org: string;
  academy: string;
  student: string;
  name: string;
}
export interface RequestLesson {
  id: string;
  name: string;
  startsAt: string;
}
export interface PortalBinding {
  student: string;
  name: string;
  id: string | null;
  email: string | null;
  expiresAt: string | null;
  claimedAt: string | null;
}
export interface RequestGrant {
  guardian: string;
  name: string;
  startsOn: string;
  allowed: boolean;
  version: number;
}
