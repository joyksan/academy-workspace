import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import './styles.css';
import './school.css';
import './billing.css';
import './controls.css';
import './calendar.css';
import './consultations.css';
import './split-motion.css';
import './filter-layout.css';
import './finance.css';
import './work-list.css';
import './record-workspace.css';
import './sheet.css';
import './forms.css';
import './admissions.css';
import './settlement.css';

export const metadata: Metadata = { title: '직원 웹 · 학원 CRM+ERP', icons: { icon: 'data:,' } };
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko" data-theme="night" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
