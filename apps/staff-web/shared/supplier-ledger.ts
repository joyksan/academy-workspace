export type SupplierItem = {
  name: string;
  ordered: number;
  received: number;
  billed: number;
  price: number;
};
export type SupplierState = {
  items: SupplierItem[];
  paid: number;
  credit: number;
  held: boolean;
  pending: { amount: number; reference: string } | null;
};
export type SupplierStockLine = {
  lineNumber: number; ordered: number; received: number; returned: number; references: string[];
};
export type SupplierStockEvidence = { stale: boolean; lines: SupplierStockLine[] };
export type SupplierBill = {
  id: string;
  supplier: string;
  document: string;
  campus: string;
  subject: string;
  day: string;
  due: string;
  terms: 'received' | 'advance';
  version: number;
  state: SupplierState;
  stock?: SupplierStockEvidence;
};
export type SupplierEvent = {
  version: number;
  day: string;
  kind: string;
  reason: string;
  reference: string;
  cash: number;
  creditDocument?: string | null;
};
export const supplierActions = {
  open: '명세 등록',
  revise: '검수·명세 정정',
  hold: '지급 보류',
  release: '보류 해제',
  pay: '지급 기록',
  pending: '이체 확인 대기',
  'confirm-payment': '이체 완료 확인',
  'cancel-pending': '이체 미실행 확인',
  refund: '반품 환급 수령',
  offset: '다른 명세와 상계',
  'receive-offset': '상계액 적용',
} as const;
export function supplierAmounts(state: SupplierState, terms: SupplierBill['terms'], stock?: SupplierStockEvidence) {
  const face = state.items.reduce((sum, item) => sum + item.billed * item.price, 0);
  const eligible = state.items.reduce((sum, item, index) => {
    const physical = stock?.lines.find((r) => r.lineNumber === index + 1);
    const received = physical ? Math.min(item.received, Math.max(0, physical.received - physical.returned)) : item.received;
    const quantity = terms === 'received' ? Math.min(item.billed, received) : item.billed;
    return sum + quantity * item.price;
  }, 0);
  const applied = state.paid + state.credit;
  return {
    face,
    balance: face - applied,
    available: state.held || state.pending || (terms === 'received' && stock?.stale) ? 0 : Math.max(0, eligible - applied),
  };
}
export type FinanceRow = {
  id: string;
  day: string;
  kind: string;
  label: string;
  reference: string;
  campus: string;
  subject: string;
  income: number;
  expense: number;
  bill: string | null;
  invoice: string | null;
  student: string | null;
};

export type SupplierReturnCreditBoard = {
  candidates: { sent: string; reference: string; orderReference: string; quantity: number; version: number; lineNumber: number }[];
  evidence: { id: string; sent: string; reference: string; document: string; day: string; amount: number;
    note: string; version: number; lineNumber: number; remaining: number }[];
  more: boolean;
};
