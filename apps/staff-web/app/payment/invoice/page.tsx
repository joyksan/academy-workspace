import type { Metadata } from 'next';
import { PayerInvoicePage } from '../../../src/PayerInvoicePage';

export const metadata: Metadata = {
  title: '청구 납부 안내',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};
export default function Page() {
  return <PayerInvoicePage />;
}
