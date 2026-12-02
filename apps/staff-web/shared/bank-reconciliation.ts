import type { RefundBasis, TuitionBasis } from './tuition.ts';
import type { PaymentCommand } from './billing.ts';

export type BankCommand =
  | {
      kind: 'receipt';
      purpose?: 'tuition' | 'settlement';
      account: string;
      reference: string;
      payer: string;
      day: string;
      amount: number;
    }
  | {
      kind: 'allocate';
      receipt: string;
      day: string;
      reason: string;
      items: { invoice: string; amount: number }[];
    }
  | { kind: 'reverse'; receipt: string; allocation: string; day: string; reason: string }
  | {
      kind: 'credit' | 'return';
      receipt: string;
      student?: string;
      amount: number;
      day: string;
      reason: string;
    }
  | {
      kind: 'line';
      channel: 'pg' | 'terminal';
      merchant: string;
      reference: string;
      issuer: string;
      paymentKey?: string;
      cancelKey?: string;
      orderId?: string;
      tradeDay: string;
      dueDay: string;
      gross: number;
      fee: number;
      net: number;
    }
  | {
      kind: 'match';
      line: string;
      invoice: string;
      entry: string;
      day: string;
      bankReference: string;
      bankReceipt?: string;
      actual: number;
      reason: string;
    }
  | {
      kind: 'policy';
      allowCredit?: boolean;
      allowReturn?: boolean;
      expected: number;
      threshold: number;
      approver?: string;
      delegate?: string;
      startsOn?: string;
      endsOn?: string;
    }
  | { kind: 'request'; invoice: string; approver: string; payment: PaymentCommand }
  | { kind: 'decide'; request: string; allowed: boolean; reason: string };
export interface BankInvoice {
  id: string;
  title: string;
  student: string;
  name: string;
  amount: number;
  received: number;
  refunded: number;
  provider: string;
  groupMode: string | null;
  items: { id: string; title: string; amount: number }[];
  tuition: boolean;
}
export interface BankReceipt {
  purpose: 'tuition' | 'settlement';
  id: string;
  account: string;
  reference: string;
  payer: string;
  day: string;
  amount: number;
  remaining: number;
}
export interface Allocation {
  id: string;
  receipt: string;
  invoice: string;
  title: string;
  name: string;
  day: string;
  amount: number;
  reason: string;
  reverses: string | null;
  reversed: boolean;
}
export interface BankLine {
  bankReceipt: string | null;
  id: string;
  channel: 'pg' | 'terminal';
  cancelKey: string | null;
  merchant: string;
  reference: string;
  issuer: string;
  paymentKey: string | null;
  orderId: string | null;
  tradeDay: string;
  dueDay: string;
  gross: number;
  fee: number;
  net: number;
  actual: number | null;
  day: string | null;
  confirmed: boolean | null;
  invoice: string | null;
  bankReference: string | null;
}
export interface BankPosting {
  evidence: string | null;
  invoice: string;
  reference: string;
  title: string;
  name: string;
  day: string;
  amount: number;
  merchant: string | null;
  method: string | null;
  paymentKey: string | null;
}
export interface RefundRequest {
  day: string;
  id: string;
  invoice: string;
  title: string;
  name: string;
  approver: string;
  owner: string;
  payment: PaymentCommand;
  snapshot: {
    received: number;
    refunded: number;
    title: string;
    tuition: TuitionBasis | null;
    basis: RefundBasis | null;
    target: { id: string; title: string; amount: number } | null;
    priorTargetRefund: number | null;
    course?: { id: string; name: string; startsOn: string; source: string } | null;
    targetTitle: string | null;
  };
  allowed: boolean | null;
  decisionReason: string | null;
  decidedBy: string | null;
  state: string | null;
}
export interface RefundPolicy {
  allowCredit: boolean;
  allowReturn: boolean;
  version: number;
  threshold: number;
  approver: string | null;
  delegate: string | null;
  startsOn: string | null;
  endsOn: string | null;
}
export interface BankBoard {
  receipts: BankReceipt[];
  allocations: Allocation[];
  dispositions: {
    id: string;
    receipt: string;
    kind: 'credit' | 'return';
    student: string | null;
    day: string;
    amount: number;
    reason: string;
  }[];
  lines: BankLine[];
  postings: BankPosting[];
  invoices: BankInvoice[];
  requests: RefundRequest[];
  policy: RefundPolicy;
  operators: { id: string; name: string }[];
  students: { id: string; name: string }[];
  actor: string;
}
