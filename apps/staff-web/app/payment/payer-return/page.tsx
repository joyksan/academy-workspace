'use client';

import { useEffect, useState } from 'react';
import { useTheme } from '../../../src/useTheme';
import { api } from '../../../src/api';
import { won, payerInvoiceUrl } from '../../../shared/billing';

interface ReturnData {
  token: string;
  orderId: string;
  amount: number;
  paymentKey: string;
  storageKey: string;
}
export default function PayerReturn() {
  useTheme('system');
  const [result, setResult] = useState<ReturnData | null>(null);
  const [back, setBack] = useState('');
  const [message, setMessage] = useState('결제 인증 결과를 확인하는 중입니다.');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const storageKey = 'payer-checkout/' + query.get('attempt');
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
      if (!saved || !/^[0-9a-f]{64}$/.test(saved.token)) throw Error();
      setBack(payerInvoiceUrl(location.origin, saved.token));
      if (query.get('result') === 'fail') {
        sessionStorage.removeItem(storageKey);
        setMessage('결제 인증이 취소됐습니다.');
        return;
      }
      const paymentKey = query.get('paymentKey');
      if (
        query.get('result') !== 'success' ||
        !paymentKey ||
        saved.orderId !== query.get('orderId') ||
        String(saved.amount) !== query.get('amount')
      )
        throw Error();
      setResult({ ...saved, paymentKey, storageKey });
      setMessage('');
    } catch {
      setMessage('결제 인증 정보를 확인할 수 없습니다. 원래 청구 링크를 열어 주세요.');
    }
  }, []);
  async function confirm() {
    if (!result || busy) return;
    setBusy(true);
    try {
      const { token, orderId, amount, paymentKey } = result;
      await api('/payer/invoice/confirm', {
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, orderId, amount, paymentKey }),
      });
      sessionStorage.removeItem(result.storageKey);
      location.replace(back);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '승인 결과를 다시 확인해 주세요.');
      setBusy(false);
    }
  }
  return (
    <main className="billing-return">
      <h1>시험 결제 확인</h1>
      {result && (
        <p>
          납부할 금액 <strong>{won(result.amount)}</strong>
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {result && (
        <button className="primary" disabled={busy} onClick={() => void confirm()}>
          {busy ? '승인 확인 중' : '시험 결제 승인'}
        </button>
      )}
      {back && (
        <a className="text-button" href={back}>
          청구로 돌아가기
        </a>
      )}
    </main>
  );
}
