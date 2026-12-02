'use client';
import { useEffect, useState } from 'react';
import { won } from '../../../shared/billing';
import { send, ApiError } from '../../../src/api';
import { attemptKey, invoiceURL, type CheckoutAttempt } from '../../../src/testCheckout';
import { Brand } from '../../../src/ui';

export default function PaymentReturn() {
  const [attempt, setAttempt] = useState<CheckoutAttempt | null>(null);
  const [paymentKey, setPaymentKey] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(location.search),
      id = q.get('attempt');
    let saved: CheckoutAttempt | null = null;
    try {
      saved = id && JSON.parse(sessionStorage.getItem(attemptKey(id)) || 'null');
    } catch {
      /* Unavailable browser storage. */
    }
    if (!saved || saved.command !== id || !['A', 'B'].includes(saved.org) || !saved.student) {
      setError('이 브라우저에서 시작한 시험 결제를 찾을 수 없습니다.');
      return;
    }
    setAttempt(saved);
    if (q.get('result') !== 'success') {
      setError('결제 인증을 마치지 않았습니다.');
      return;
    }
    if (
      q.get('orderId') !== saved.orderId ||
      q.get('amount') !== String(saved.amount) ||
      !q.get('paymentKey')
    ) {
      setError('인증 결과가 청구 정보와 일치하지 않습니다.');
      return;
    }
    setPaymentKey(q.get('paymentKey')!);
  }, []);
  async function confirm() {
    if (!attempt || !paymentKey || busy) return;
    setBusy(true);
    setError('');
    try {
      const path =
        '/school/' +
        encodeURIComponent(attempt.org) +
        '/students/' +
        encodeURIComponent(attempt.student) +
        '/billing/' +
        encodeURIComponent(attempt.orderId);
      await send(
        path + '/operations/' + attempt.command,
        { kind: 'receipt', amount: attempt.amount, paymentKey },
        'PUT',
      );
      sessionStorage.removeItem(attemptKey(attempt.command));
      location.replace(invoiceURL(attempt));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '승인 결과를 확인하지 못했습니다. 다시 확인하세요.');
      setBusy(false);
    }
  }
  return (
    <main className="billing-return">
      <Brand />
      <h1>시험 결제 확인</h1>
      {paymentKey && attempt && (
        <p>
          인증 금액 <strong>{won(attempt.amount)}</strong>
        </p>
      )}
      {error && (
        <p className="school-error" role="alert">
          {error}
        </p>
      )}
      {paymentKey && (
        <button className="primary" disabled={busy} onClick={() => void confirm()}>
          {busy ? '승인 확인 중' : '시험 수납 승인'}
        </button>
      )}
      <a className="text-button" href={attempt ? invoiceURL(attempt) : '/'}>
        {attempt ? '청구 상세로 돌아가기' : '직원 웹 열기'}
      </a>
    </main>
  );
}
