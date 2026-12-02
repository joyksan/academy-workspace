import type { Metadata } from 'next';
import { GuardianPortal } from '../../src/PortalHome';

export const metadata: Metadata = { title: '보호자 포털 · 학원 CRM+ERP', referrer: 'no-referrer' };
export default function PortalPage() {
  return <GuardianPortal />;
}
