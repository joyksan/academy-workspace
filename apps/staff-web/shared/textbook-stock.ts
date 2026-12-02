// Integer textbook quantities. A planner never mutates the input balances.
export const maxTextbookQuantity = 999_999;
export const isTextbookQuantity = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maxTextbookQuantity;

export type StockMovement =
  | { kind: 'receive' | 'issue' | 'student-return' | 'supplier-return'; warehouse: string; quantity: number }
  | { kind: 'transfer'; warehouse: string; destination: string; quantity: number }
  | { kind: 'count'; warehouse: string; counted: number; atCutoff: number };

export type StockLine = { warehouse: string; delta: number; remaining: number };

export function planStockMovement(
  movement: StockMovement,
  balances: ReadonlyMap<string, number>,
): { lines: StockLine[] } | { error: 'quantity' | 'warehouse' | 'insufficient' } {
  if (!movement.warehouse || !balances.has(movement.warehouse)) return { error: 'warehouse' };
  const lines: StockLine[] = [];
  function line(warehouse: string, delta: number) {
    const remaining = balances.get(warehouse)! + delta;
    if (remaining < 0) return 'insufficient' as const;
    if (!isTextbookQuantity(remaining)) return 'quantity' as const;
    lines.push({ warehouse, delta, remaining });
  }
  if (movement.kind === 'count') {
    if (!isTextbookQuantity(movement.counted) || !isTextbookQuantity(movement.atCutoff))
      return { error: 'quantity' };
    const error = line(movement.warehouse, movement.counted - movement.atCutoff);
    return error ? { error } : { lines };
  }
  if (!isTextbookQuantity(movement.quantity) || movement.quantity === 0) return { error: 'quantity' };
  if (movement.kind === 'transfer') {
    if (movement.warehouse === movement.destination || !balances.has(movement.destination))
      return { error: 'warehouse' };
    const error = line(movement.warehouse, -movement.quantity) ?? line(movement.destination, movement.quantity);
    return error ? { error } : { lines };
  }
  const delta = (movement.kind === 'issue' || movement.kind === 'supplier-return' ? -1 : 1) * movement.quantity;
  const error = line(movement.warehouse, delta);
  return error ? { error } : { lines };
}

export interface TextbookWarehouse {
  id: string;
  name: string;
  campus: string;
}
export interface TextbookStockRow {
  id: string;
  sku: string;
  title: string;
  edition: string;
  quantity: number;
  locations: TextbookWarehouse[];
  locationCount: number;
}
export interface TextbookStockBoard {
  rows: TextbookStockRow[];
  more: boolean;
  warehouses: TextbookWarehouse[];
  warehousesMore: boolean;
}
export interface TextbookIssue {
  id: string;
  name: string;
  className: string;
  day: string;
  available: number;
}
export interface TextbookCount {
  id: string;
  book: string;
  warehouse: string;
  cutoff: string;
  basis: number;
  status: 'open' | 'cancelled' | 'confirmed';
}

export interface TextbookOrder {
  id: string;
  book: string;
  warehouse: string;
  supplier: string;
  reference: string;
  quantity: number;
  received: number;
  held: number;
  stage: 'requested' | 'approved' | 'dispatched';
}

export type TextbookBillLine = { name: string; billed: number; price: number };
export type TextbookBillMatch = {
  bill: string; document: string; version: number; lineNumber: number; stale: boolean;
  item: TextbookBillLine; ordered: number; received: number; returned: number;
};

export type TextbookSupplyReceipt = { id: string; reference: string; quantity: number; returned: number };
export type TextbookSupplyReturn = {
  id: string; reference: string; receiptReference: string; quantity: number;
  status: 'sent' | 'accepted' | 'rejected';
  recoveryReference: string | null; recovered:number;
};

export type TextbookSource = 'unclassified' | 'academy' | 'published';
export type TextbookLedgerEntry = {
  id: string; at: string; kind: string; book: string; warehouse: string; delta: number; remaining: number;
};
export type TextbookMovementDetail = {
  id: string; kind: string; at: string; recordedAt: string; reason: string;
  title: string; edition: string; sku: string;
  original: string | null; purchaseReference: string | null; deliveryReference: string | null;
  returnReference: string | null; recoveryReference: string | null;
  lines: { id: string; warehouse: string; delta: number; remaining: number }[];
};
export type TextbookCatalogDetail = {
  id: string; sku: string; title: string; edition: string; sourceKind: TextbookSource;
  publisher: string | null; isbn: string | null; revisionDay: string | null;
  metadataVersion:number; metadataReason:string|null;
  balances: (TextbookWarehouse & { quantity: number })[];
  more: boolean; ledger: TextbookLedgerEntry[];
};
export type TextbookWarehouseDetail = TextbookWarehouse & {
  books: { id: string; title: string; sku: string; edition: string; quantity: number }[];
  more: boolean; ledger: TextbookLedgerEntry[];
};

// Keep all stored ISBNs in one 13-digit representation, independent of internal SKUs.
export function normalizeTextbookIsbn(value: string): string | null {
  const isbn = value.toUpperCase().replace(/[\s-]/g, '');
  if (/^[0-9]{9}[0-9X]$/.test(isbn)) {
    const sum = Array.from(isbn).reduce((n, v, i) => n + (v === 'X' ? 10 : Number(v)) * (10 - i), 0);
    if (sum % 11) return null;
    return isbn13('978' + isbn.slice(0,9));
  }
  return /^(978|979)[0-9]{10}$/.test(isbn) && isbn13(isbn.slice(0,12)) === isbn ? isbn : null;
}

function isbn13(base: string): string {
  const sum = Array.from(base).reduce((n, v, i) => n + Number(v) * (i % 2 === 0 ? 1 : 3), 0);
  return base + (10 - sum % 10) % 10;
}

export type TextbookReplenishment = {
  id: string; book: string; title: string; edition: string; minimum: number; target: number;
  quantity: number; expected: number; suggested: number;
};

export type TextbookInspection = {
  id: string; delivery: string; label: string; note: string; quantity: number;
  status:'held'|'accept'|'return'|'mixed'; remaining:number; accepted:number; returned:number;
  resultNote:string|null; shipmentReference:string|null;
  outcomes:{id:string;status:'accept'|'return';note:string;quantity:number;shipmentReference:string|null}[];
};
