import type { RefundBasis, TuitionBasis, Withdrawal } from './tuition.ts';
import type { NoticeProvider, NoticeState } from './billing-notice.ts';

export type BillingProvider = 'manual' | 'local' | 'toss-test';
export const collectionMethods = { bank: '계좌 입금', terminal: '현장 카드', cash: '현금' } as const;
export type CollectionMethod = keyof typeof collectionMethods;
export interface DepositAccount {
  bank: string;
  number: string;
  holder: string;
}
export interface DepositInstructions extends DepositAccount {
  academy: string;
}
export interface CollectionSettings {
  merchant?: string | null;
  merchants?: { value: string; label: string }[];
  methods: CollectionMethod[];
  version: number;
  allowInvoiceShare: boolean;
  deposit: DepositInstructions | null;
}
export interface InvoiceLinkState {
  version: number;
  active: boolean;
  expires: string | null;
  unavailable: string | null;
}
export interface PayerInvoice {
  academy: string;
  student: string;
  amount: number;
  dueDay: string | null;
  settled: boolean;
  deposit: DepositAccount | null;
  checkout?: { orderId: string; clientKey: string };
  kakaoShareKey?: string;
}
export function payerInvoiceUrl(origin: string, token: string) {
  return new URL('/payment/invoice/#' + token, origin).href;
}
export type PaymentAction = 'receipt' | 'refund';
export const maxInvoiceAmount = 999_999_999;
export const providerLabel = { manual: '직접 수납', local: '로컬 모의 PG', 'toss-test': '토스 시험 상점' } as const;
export const entryLabel = { charge: '청구 발행', receipt: '수납', refund: '환불' } as const;
export interface BillingEntry {
  bankReceipt?: string | null;
  refundBasis?: RefundBasis | null;
  targetInvoice?: string | null;
  targetTitle?: string | null;
  kind: keyof typeof entryLabel;
  amount: number;
  at: string;
  actor: string | null;
  source?: string;
  reason: string | null;
  method: CollectionMethod | null;
  evidence: string | null;
  businessDay: string | null;
}
export const groupModes = {
  combined: '한 번에 납부',
  statement: '명세서로 안내·건별 납부',
  reissue: '한 건으로 재발행',
} as const;
export type InvoiceGroupMode = keyof typeof groupModes;
export interface GroupCommand {
  ids: string[];
  mode: InvoiceGroupMode;
  title: string;
  reason: string;
  dueDay: string | null;
  withLinks: boolean;
}
export interface GroupItem {
  id: string;
  title: string;
  amount: number;
  dueDay: string | null;
  tuition?: TuitionBasis | null;
  refunded?: number;
  remaining?: number;
}
export interface GroupResult {
  id: string;
  student: string;
  items: GroupItem[];
  links?: Record<string, string>;
}
export interface Invoice {
  guardian?: string;
  closure?: { reason: string; at: string; actor: string; replacement: string | null } | null;
  revisedFrom?: string | null;
  notice?: InvoiceRow['notice'];
  memberships?: { id: string; title: string; mode: InvoiceGroupMode; released: boolean; reason: string | null; at: string | null; actor: string | null }[] | null;
  groupMode?: 'combined' | 'reissue' | null;
  items?: GroupItem[] | null;
  groupCreated?: string | null;
  groupActor?: string | null;
  groupReason?: string | null;
  groupedInto?: { id: string; settled: boolean; mode: 'combined' | 'reissue'; refunded?: number } | null;
  tuition?: TuitionBasis | null;
  merchantClientKey?: string | null;
  merchantBound?: boolean;
  id: string;
  title: string;
  guardianName: string;
  dueDay: string | null;
  amount: number;
  provider: BillingProvider;
  received: number;
  refunded: number;
  unallocatedRefunded?: number;
  net: number;
  entries: BillingEntry[];
  pending: { id: string; kind: PaymentAction; amount: number } | null;
}
export interface BillingView {
  studentName: string;
  provider: BillingProvider;
  clientKey: string | null;
  methods: CollectionMethod[];
  recipients: { value: string; label: string }[];
  invoices: Invoice[];
}
export const invoiceStates = {
  unpaid: '수납 대기',
  paid: '수납 완료',
  partPaid: '부분 수납',
  partial: '부분 환불',
  refunded: '전액 환불',
} as const;
export type InvoiceState = keyof typeof invoiceStates;
export function invoiceState(received: number, refunded: number, amount = received): InvoiceState {
  if (!received) return 'unpaid';
  if (!refunded) return received < amount ? 'partPaid' : 'paid';
  return refunded < received ? 'partial' : 'refunded';
}
export function invoiceStatusLabel(invoice: Invoice) {
  if (invoice.closure) return invoice.closure.replacement ? '정정 전 청구' : '묶음 해제';
  if (invoice.groupedInto?.mode === 'combined') return '묶음 납부 대상';
  if (invoice.groupedInto?.mode === 'reissue') return '재발행으로 대체';
  return invoiceStates[invoiceState(invoice.received, invoice.refunded, invoice.amount)];
}

export interface InvoiceRow {
  matchedDay: string;
  guardian: string;
  groupMode: Invoice['groupMode'];
  id: string;
  method: CollectionMethod | null;
  student: string;
  studentName: string;
  guardianName: string;
  title: string;
  day: string;
  amount: number;
  received: number;
  refunded: number;
  status: InvoiceState;
  dueDay: string | null;
  overdue: boolean;
  pending: boolean;
  notice: { provider: NoticeProvider; state: NoticeState } | null;
}
export function invoiceQuickAction(
  invoice: Pick<InvoiceRow, 'received' | 'refunded'> & { amount?: number } & { pending: Invoice['pending'] | boolean },
): PaymentAction | 'retry' | null {
  if (invoice.pending) return 'retry';
  if (!invoice.received || (invoice.amount !== undefined && invoice.received < invoice.amount)) return 'receipt';
  return invoice.received > invoice.refunded ? 'refund' : null;
}
export type BillingFilter = InvoiceState | 'overdue' | 'all';
export interface InvoicePage {
  provider: BillingProvider;
  rows: InvoiceRow[];
  more: boolean;
  counts: Record<BillingFilter, number>;
}
export interface BillingAmounts {
  charged: number;
  received: number;
  refunded: number;
  net: number;
}
export interface BillingReport {
  month: string;
  outstanding: number;
  totals: BillingAmounts;
  days: (BillingAmounts & { day: string })[];
}
export interface BillingComparison {
  state: 'matched' | 'unconfirmed' | 'different';
  settled: boolean;
  ledgerBalance: number;
  providerBalance: number | null;
  checkedAt: string;
}
export interface IssueInvoice {
  tuition?: TuitionBasis;
  title: string;
  amount: number;
  guardian: string;
  dueDay?: string | null;
}
export interface PaymentCommand {
  withdrawal?: Withdrawal;
  targetInvoice?: string;
  kind: PaymentAction;
  amount: number;
  reason?: string;
  paymentKey?: string;
  method?: CollectionMethod;
  businessDay?: string;
  evidence?: string;
}
export const won = (amount: number) => new Intl.NumberFormat('ko-KR').format(amount) + '원';
