import type { DepositAccount } from './billing.ts';

export interface PortalChild {
  org: string;
  academy: string;
  student: string;
  name: string;
  learning: boolean;
  billing: boolean;
}
export interface PortalReport {
  id: string;
  period: 'week' | 'month';
  start: string;
  publishedAt: string;
  version: number;
}
export interface PortalInvoice {
  id: string;
  title: string;
  amount: number;
  dueDay: string | null;
  settled: boolean;
  received?: number;
  deposit?: Pick<DepositAccount, 'bank' | 'number' | 'holder'> | null;
  checkout?: { orderId: string; clientKey: string };
}
export interface PortalHousehold {
  child: PortalChild;
  reports: PortalReport[];
  invoices: PortalInvoice[];
}
export interface GuardianAccount {
  guardian: string;
  name: string;
  linked: string | null;
  email: string | null;
}
