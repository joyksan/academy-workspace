export interface SettlementUnit {
  contract: string;
  teacher: string;
  kind: 'student' | 'makeup' | 'renewal';
  day: string;
  className: string;
  source: string;
  unit: number;
}
export interface SettlementContract {
  classIds?: string[];
  perStudent?: number;
  perMakeup?: number;
  perRenewal?: number;
  id: string;
  teacher: string;
  name: string;
  startsOn: string;
  endsOn: string;
  base: number;
  baseDay: number;
  rate: number;
  reason: string;
}
export interface SettlementLine {
  kind: 'base' | 'receipt' | 'refund' | 'extra' | SettlementUnit['kind'];
  label: string;
  amount: number;
  className?: string;
  net?: number;
  rate?: number;
  day?: string;
  originalMonth?: string;
  count?: number;
  unit?: number;
}
export interface Statement {
  teacher: string;
  name: string;
  month: string;
  total: number;
  lines: SettlementLine[];
}
export interface Movement {
  invoice: string;
  reference: string;
  item: string | null;
  title: string;
  day: string;
  kind: 'receipt' | 'refund';
  net: number;
  share: number | null;
  allocation: string | null;
  version: number;
  className: string | null;
  teacher: string | null;
  contract: string | null;
  rate: number | null;
  serviceFrom: string | null;
  serviceTo: string | null;
  evidence: string | null;
  sourceMonth: string;
  postedBefore: boolean;
  priorMonth: string | null;
  carryReason: string | null;
}
export interface SettlementExtra {
  personnelRequest?: string | null;
  originalDay?: string | null;
  id: string;
  teacher: string;
  name: string;
  amount: number;
  label: string;
  reason: string;
}
export interface SettlementReport {
  units?: SettlementUnit[];
  month: string;
  contracts: SettlementContract[];
  extras: SettlementExtra[];
  movements: Movement[];
  statements: Statement[];
  ledger: number;
  attributed: number;
  unresolved: number;
}
export interface SettlementPreview {
  report: SettlementReport;
  digest: string;
  closed: boolean;
  closedBy?: string;
  closedAt?: string;
}
export interface AllocationSource {
  postedMonths: string[];
  history: {
    version: number;
    className: string;
    teacher: string;
    evidence: string;
    from: string;
    to: string;
    author: string;
  }[];
  invoice: string;
  title: string;
  student: string;
  amount: number;
  version: number;
  enrollments: {
    classId: string;
    name: string;
    startsOn: string;
    endsOn: string | null;
    teachers: string[];
  }[];
}
