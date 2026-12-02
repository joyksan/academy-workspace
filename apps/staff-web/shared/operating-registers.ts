export const operatingBooks = {
  cash: '수입·지출 장부',
  receipts: '교습비등 영수증 원부',
  staff: '직원 명부',
  students: '수강생 대장',
} as const;
export type OperatingKind = keyof typeof operatingBooks;
export type IssuedKind = Exclude<OperatingKind, 'students'>;
export const unassignedCampus = ':unassigned';
export const campusLabel = (campus: string) =>
  campus === unassignedCampus ? '지점 미귀속' : campus || '학원 전체';
export const templates = {
  cash: '수입·지출 내역 · 2026-07-16',
  receipts: '별지 제24호서식 · 2017-03-21',
  staff: '별지 제26호서식 · 2016-04-20',
} as const;
export const locationLabels = { rules: '학원 원칙', registration: '학원설립·운영등록증명서' } as const;
export const staffFields = {
  serial: '일련번호',
  position: '직명',
  name: '성명',
  birth: '생년월일',
  address: '주소',
  phone: '전화번호',
  school: '출신학교',
  duty: '담당업무',
  hired: '채용 연월일',
  left: '해임 연월일',
} as const;
export const receiptFields = {
  serial: '일련번호',
  period: '연월(분기)',
  registration: '납부자 등록(신고)번호',
  payer: '납부자 성명',
  birth: '납부자 생년월일',
  subject: '교습과목',
  start: '교습 시작일',
  end: '교습 종료일',
  issuer: '발행 주체',
  tuition: '교습비',
  other: '기타경비',
  otherDetail: '기타경비 내역',
  external: '별도 사업자 판매액',
  merchant: '별도 판매자',
  substitute: '대체 전표 종류',
  voucher: '대체 전표 번호',
  learner: '전표 학습자 성명',
  voucherSubject: '전표 교습과목',
  voucherStart: '전표 교습 시작일',
  voucherEnd: '전표 교습 종료일',
} as const;
export interface OperatingRow {
  source: string;
  name: string;
  version: number;
  day: string;
  cells: string[];
  missing: string[];
  data: Record<string, string>;
  amount?: number;
  invoice?: string;
  student?: string;
  excluded?: boolean;
  correction?: string;
  cancelledAllocation?: boolean;
  campus?: string;
}
export interface OperatingSnapshot {
  organization: string;
  campus: string;
  kind: IssuedKind;
  from: string;
  to: string;
  template: string;
  columns: string[];
  rows: OperatingRow[];
  summary: string;
}
export interface OperatingIssue {
  id: string;
  version: number;
  issuer: string;
  at: string;
  reason: string;
  digest: string;
}
export interface OperatingPreview {
  snapshot: OperatingSnapshot;
  digest: string;
  issues: OperatingIssue[];
}
export interface BookPermission {
  readable: boolean;
  printable: boolean;
  version: number;
}
export interface OperatingOptions {
  actor: string;
  campuses: string[];
  classes: { id: string; name: string; campus: string }[];
  kinds: Record<OperatingKind, BookPermission>;
  staff: { id: string; name: string; active: boolean; role: string }[];
  colleagues: { id: string; name: string; kind: OperatingKind; rights: BookPermission }[];
  locations: {
    source: keyof typeof locationLabels;
    version: number;
    data: { location: string; day: string };
  }[];
}
