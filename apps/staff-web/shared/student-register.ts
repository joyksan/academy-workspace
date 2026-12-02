export const registerTemplate = '별지 제25호서식 · 2019. 1. 10.';
export interface RegisterPeriod {
  admittedOn: string;
  leftOn: string | null;
}
export interface RegisterEnrollment {
  classId: string;
  startsOn: string;
  subjects: string[];
}
export interface RegisterProfile {
  registrationNumber: string;
  address: string;
  phone: string;
  periods: RegisterPeriod[];
  subjects: RegisterEnrollment[];
}
export interface RegisterStudent extends RegisterProfile {
  id: string;
  name: string;
  version: number;
  enrollments: { classId: string; className: string; startsOn: string; endsOn: string | null }[];
}
export interface RegisterScope {
  classId: string;
  day: string;
  subject: string;
}
export interface RegisterRow {
  student: string;
  name: string;
  registrationNumber: string;
  address: string;
  phone: string;
  admittedOn: string | null;
  leftOn: string | null;
  profileVersion: number;
  missing: string[];
  enrollments: { startsOn: string; endsOn: string | null; subjects: string[] }[];
}
export interface RegisterSnapshot extends RegisterScope {
  className: string;
  campus?: string;
  template: string;
  rows: RegisterRow[];
}
export interface RegisterIssue {
  id: string;
  version: number;
  issuedAt: string;
  issuer: string;
  reason: string;
  digest: string;
}
export interface RegisterPreview {
  snapshot: RegisterSnapshot;
  digest: string;
  issues: RegisterIssue[];
  subjects: string[];
}
export interface RegisterIssueDetail extends RegisterIssue {
  snapshot: RegisterSnapshot;
}
export interface RegisterOptions {
  classes: { id: string; name: string; campus: string }[];
  canPrint: boolean;
  colleagues: { id: string; name: string; canPrint: boolean; version: number }[];
}
