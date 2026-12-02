'use client';

import { useEffect, useState } from 'react';
import { api, isAccessDenied, send } from '../../../src/api';
import type { PortalInvoice } from '../../../shared/portal';
import { isCommandId } from '../../../shared/school';
import { won } from '../../../shared/billing';
import { useTheme } from '../../../src/useTheme';
import '../../portal.css';

interface Attempt {
  org: string;
  child: string;
  invoice: string;
  amount: number;
}
export default function GuardianPaymentReturn() {
  useTheme('system');
  const [attempt, setAttempt] = useState<(Attempt & { key: string; storageKey: string }) | null>(null);
  const [back, setBack] = useState('/portal/'),
    [message, setMessage] = useState('결제 인증 정보를 확인하고 있습니다.');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active: AbortController | null = null;
    async function read() {
      active?.abort();
      const request = new AbortController();
      active = request;
      setAttempt(null);
      setMessage('결제 인증 정보를 확인하고 있습니다.');
      if (document.hidden) return;
      const query = new URLSearchParams(location.search);
      try {
        if (!isCommandId(query.get('attempt'))) throw Error();
        const storageKey = 'guardian-checkout/' + query.get('attempt');
        const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null') as Attempt | null;
        if (
          !saved ||
          !isCommandId(saved.invoice) ||
          !Number.isSafeInteger(saved.amount) ||
          typeof saved.child !== 'string' ||
          typeof saved.org !== 'string'
        )
          throw Error();
        const invoice = await api<PortalInvoice>(
          '/portal/' +
            encodeURIComponent(saved.org) +
            '/children/' +
            encodeURIComponent(saved.child) +
            '/invoices/' +
            saved.invoice,
          { signal: request.signal },
        );
        if (request.signal.aborted) return;
        if (invoice.id !== saved.invoice || invoice.amount !== saved.amount) throw Error();
        setBack(
          '/portal/?' + new URLSearchParams({ org: saved.org, child: saved.child, invoice: saved.invoice }),
        );
        if (invoice.settled) {
          sessionStorage.removeItem(storageKey);
          setMessage('수납을 확인했습니다.');
          return;
        }
        if (query.get('result') === 'fail') {
          sessionStorage.removeItem(storageKey);
          setMessage('결제를 취소했습니다. 청구에서 납부 상태를 확인해 주세요.');
          return;
        }
        const key = query.get('paymentKey');
        if (
          !key ||
          query.get('result') !== 'success' ||
          query.get('orderId') !== saved.invoice ||
          query.get('amount') !== String(saved.amount)
        )
          throw Error();
        setAttempt({ ...saved, key, storageKey });
        setMessage('');
      } catch {
        if (!request.signal.aborted)
          setMessage('이 결제 인증 정보를 확인할 수 없습니다. 포털에서 청구를 다시 열어 주세요.');
      }
    }
    const refresh = () => {
      void read();
    };
    refresh();
    window.addEventListener('pageshow', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active?.abort();
      window.removeEventListener('pageshow', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  async function confirm() {
    if (!attempt || busy) return;
    setBusy(true);
    try {
      await send(
        '/portal/' +
          encodeURIComponent(attempt.org) +
          '/children/' +
          encodeURIComponent(attempt.child) +
          '/invoices/' +
          attempt.invoice +
          '/confirm',
        { orderId: attempt.invoice, amount: attempt.amount, paymentKey: attempt.key },
      );
      sessionStorage.removeItem(attempt.storageKey);
      location.replace(back);
    } catch (e) {
      if (isAccessDenied(e)) setAttempt(null);
      setMessage(e instanceof Error ? e.message : '납부 상태를 다시 확인해 주세요.');
      setBusy(false);
    }
  }
  return (
    <main className="portal-shell">
      <h1>청구 납부 확인</h1>
      {attempt && (
        <>
          <p>
            납부 금액 <strong>{won(attempt.amount)}</strong>
          </p>
          <button className="primary" disabled={busy} onClick={() => void confirm()}>
            {busy ? '승인 확인 중' : '시험 결제 승인'}
          </button>
        </>
      )}
      <p role="status">{message}</p>
      <a href={back}>청구로 돌아가기</a>
    </main>
  );
}
