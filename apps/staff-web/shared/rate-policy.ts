export const feeUnits = { month: '월 정액', lesson: '회차 단가', package: '등록 패키지' } as const;
export const feeConditions = {
  sibling: '형제 재원',
  multiple: '다과목 수강',
  scholarship: '확인된 장학',
} as const;
export type FeeRule = {
  kind: keyof typeof feeConditions;
  amount: number;
  priority: number;
  stack: boolean;
  from: string;
  until: string | null;
  policy: string;
};
export type FeeSettings = {
  from: string;
  until: string | null;
  unit: keyof typeof feeUnits;
  amount: number;
  basisDay: number;
  dueDay: number;
  credit: boolean;
  material?: boolean;
  scheduled: boolean;
  retroactive: boolean;
  rules: FeeRule[];
};
export type FeePolicy = {
  id: string;
  classId: string;
  className: string;
  item: string;
  version: number;
  settings: FeeSettings;
};
export type FeeDiscount = FeeRule & { applied: number; sources: string[] };
export type FeeBalance = {
  id: string;
  source: string;
  reason: string;
  remaining: number;
  applied: number;
};
export type FeeSnapshot = {
  item: string;
  title: string;
  student: string;
  name: string;
  classId: string;
  className: string;
  startsOn: string;
  cycle: string;
  day: string;
  due: string;
  version: number;
  settings: FeeSettings;
  units: number;
  lessons: string[];
  gross: number;
  eligible: { sibling: string[]; multiple: string[] };
  discounts: FeeDiscount[];
  discount: number;
  credits: FeeBalance[];
  credit: number;
  net: number;
};
export type FeeRow = FeeSnapshot & {
  key: string;
  digest: string;
  payers: { id: string; name: string }[];
  occurrence: string | null;
  invoice: string | null;
  voided: boolean;
};
export type FeeArrear = {
  invoice: string;
  student: string;
  name: string;
  title: string;
  due: string;
  days: number;
  amount: number;
  received: number;
  remaining: number;
};
export type FeeDesk = {
  scheduleActive: boolean;
  students: { id: string; name: string }[];
  policies: FeePolicy[];
  rows: FeeRow[];
  arrears: FeeArrear[];
  classes: { id: string; name: string }[];
};
export type FeeOrigin = {
  id: string;
  snapshot: FeeSnapshot;
  invoice: string | null;
  guardian: string;
  mode: string;
  reason: string | null;
  at: string;
};
export type FeeReview = {
  scholarshipApplied: boolean;
  handover: { day: string; quantity: number; note: string; actor: string } | null;
  delta: number;
  expected: number;
  digest: string;
  decisions: string[];
  totalDiscount: number;
  history: {
    sequence: number;
    adjustment: number;
    reason: string;
    credit: string | null;
    resultingInvoice: string | null;
  }[];
};
