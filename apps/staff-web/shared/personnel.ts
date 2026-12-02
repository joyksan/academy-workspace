export const personnelKinds = { attendance: '근태 정정', leave: '휴가', expense: '지출 결재' } as const;
export const personnelStates = {
  pending: '대기',
  approved: '승인',
  rejected: '반려',
  withdrawn: '철회',
} as const;
export type PersonnelKind = keyof typeof personnelKinds;
export type PersonnelStatus = keyof typeof personnelStates;
export interface ClockRow {
  direction: 'in' | 'out';
  time: string;
  source: string;
}
export interface ExpenseItem {
  label: string;
  amount: number;
}
export interface PersonnelRow {
  id: string;
  employee: string;
  name: string;
  reviewer: string;
  reviewerName: string;
  day: string;
  ends: string;
  kind: PersonnelKind;
  status: PersonnelStatus;
  version: number;
  reason: string;
  evidence: string | null;
  detail: {
    start?: string;
    end?: string;
    original?: ClockRow[];
    previous?: { start: string; end: string; id: string } | null;
    items?: ExpenseItem[];
    category?: string;
  };
  decision: { reason: string; accepted?: number[]; month?: string; adjustment?: number } | null;
  decidedBy: string | null;
  decidedAt: string | null;
  canReview: boolean;
}
export interface LeaveGrant {
  id: string;
  employee: string;
  starts: string;
  ends: string;
  days: number;
  used: number;
}
export interface PersonnelBoard {
  actor: string;
  operator: boolean;
  day: string;
  clocks: ClockRow[];
  effective: { start: string; end: string; id: string } | null;
  requests: PersonnelRow[];
  staff: { id: string; name: string; role: string }[];
  grants: LeaveGrant[];
  delegation: { delegate: string; starts: string; ends: string; revision: number; active: boolean } | null;
}
