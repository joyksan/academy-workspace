'use client';

import { useEffect, useRef, useState } from 'react';
import { Copy, RefreshCw, Share2 } from 'lucide-react';
import { payerInvoiceUrl, won, type PayerInvoice } from '../shared/billing';
import { requestCardPayment } from './testCheckout';
import { api, ApiError } from './api';
import { PayerShareDialog, type InvoiceShare } from './PayerShareDialog';
import { SkeletonLine } from './ListLoading';
import { Toast, type ToastNotice } from './Toast';
import { DialogLayer } from './ui';
import { useTheme } from './useTheme';

export function PayerInvoicePage() {
  const [data, setData] = useState<PayerInvoice | null>(null);
  const [message, setMessage] = useState('청구를 불러오는 중입니다.');
  const [paying, setPaying] = useState(false);
  const paymentLock = useRef(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<ToastNotice | null>(null);
  const [share, setShare] = useState<InvoiceShare | null>(null);
  useTheme('system');
  const refresh = useRef<(intent?: 'refresh' | 'share') => void>(() => {});
  useEffect(() => {
    let active: AbortController | null = null;
    let displayedToken = '';
    async function read(intent?: 'refresh' | 'share') {
      active?.abort();
      const request = new AbortController();
      active = request;
      const token = location.hash.slice(1);
      if (!intent || token !== displayedToken) setData(null);
      setShare(null);
      setNotice(null);
      if (!/^[0-9a-f]{64}$/.test(token)) {
        setData(null);
        setMessage('유효한 청구 링크를 열어 주세요.');
        setLoading(false);
        return;
      }
      setMessage(intent && token === displayedToken ? '납부 상태를 확인하는 중입니다.' : '청구를 불러오는 중입니다.');
      setLoading(true);
      try {
        const invoice = await api<PayerInvoice>('/payer/invoice', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
          credentials: 'omit',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          signal: request.signal,
        });
        if (!request.signal.aborted && location.hash.slice(1) === token) {
          displayedToken = token;
          setData(invoice);
          setMessage(invoice.settled ? '수납 확인' : '수납 대기');
          if (intent === 'share' && (invoice.checkout || invoice.deposit) && !invoice.settled)
            setShare({ url: payerInvoiceUrl(location.origin, token), kakaoKey: invoice.kakaoShareKey });
        }
      } catch (error) {
        if (!request.signal.aborted) {
          displayedToken = '';
          setData(null);
          setMessage(
            error instanceof ApiError && error.status === 404
              ? '이 링크는 사용할 수 없습니다. 학원에 새 링크를 요청해 주세요.'
              : '청구를 조회하지 못했습니다. 다시 조회해 주세요.',
          );
        }
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    }
    refresh.current = read;
    const reload = () => void read();
    const visible = () => {
      if (!document.hidden) void read();
    };
    void read();
    window.addEventListener('hashchange', reload);
    window.addEventListener('pageshow', reload);
    document.addEventListener('visibilitychange', visible);
    return () => {
      active?.abort();
      window.removeEventListener('hashchange', reload);
      window.removeEventListener('pageshow', reload);
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);
  async function pay() {
    if (!data?.checkout || paymentLock.current) return;
    paymentLock.current = true;
    setPaying(true);
    const attempt = crypto.randomUUID();
    try {
      const token = location.hash.slice(1);
      const current = await api<PayerInvoice>('/payer/invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
        credentials: 'omit',
      });
      if (
        location.hash.slice(1) !== token ||
        !current.checkout ||
        current.checkout.orderId !== data.checkout.orderId
      ) {
        refresh.current();
        return;
      }
      const url = new URL('/payment/payer-return/', location.origin);
      url.searchParams.set('attempt', attempt);
      sessionStorage.setItem(
        'payer-checkout/' + attempt,
        JSON.stringify({ token, orderId: current.checkout.orderId, amount: current.amount }),
      );
      await requestCardPayment(current.checkout.orderId, current.amount, current.checkout.clientKey, url);
    } catch {
      setNotice({ message: '결제창을 열지 못했거나 결제가 취소됐습니다. 납부 상태를 확인하세요.' });
    } finally {
      paymentLock.current = false;
      setPaying(false);
    }
  }
  return (
    <main className="billing-return payer-invoice" data-toolbar-controls>
      <header>
        <p className="payer-academy">{data?.academy}</p>
        <div className="payer-heading" data-toolbar-controls>
          <h1>청구 납부 안내</h1>
          {(data?.deposit || data?.checkout) && !data.settled && (
            <button
              className="button"
              aria-haspopup="dialog"
              aria-disabled={loading}
              onClick={() => { if (!loading) refresh.current('share'); }}
            >
              <Share2 size={16} aria-hidden /> 청구서 전달
            </button>
          )}
        </div>
      </header>
      <section className="payer-total" aria-label="청구 내역">
        <span role="status" className="payer-status" data-settled={loading ? undefined : data?.settled}>{message}</span>
        {(data || loading) && (
          <>
            <div className="payer-amount">
              <span>{data?.settled ? '청구 금액' : '납부할 금액'}</span>
              <strong>{data ? won(data.amount) : <SkeletonLine />}</strong>
            </div>
            <dl>
              <dt>학생</dt><dd>{data ? data.student : <SkeletonLine />}</dd>
              <dt>납부기한</dt><dd>{data ? (data.dueDay?.replaceAll('-', '.') ?? '기한 없음') : <SkeletonLine />}</dd>
            </dl>
          </>
        )}
      </section>
      <div className="payer-instructions">
        {data?.deposit && (
          <>
            <h2>입금 계좌</h2>
            <dl>
              <dt>은행</dt>
              <dd>{data.deposit.bank}</dd>
              <dt>계좌번호</dt>
              <dd className="payer-account-number">
                <span>{data.deposit.number}</span>
                <button className="text-button" aria-label="계좌번호 복사" onClick={async () => {
                  try { await navigator.clipboard.writeText(data.deposit!.number); setNotice({message:'계좌번호를 복사했습니다.'}); }
                  catch { setNotice({message:'계좌번호를 선택해 복사해 주세요.'}); }
                }}><Copy size={16} aria-hidden /></button>
              </dd>
              <dt>예금주</dt>
              <dd>{data.deposit.holder}</dd>
            </dl>
            <p>은행에서 이체해 주세요. 학원이 입금을 확인하면 수납 상태가 바뀝니다.</p>
          </>
        )}
        {data?.checkout && <button className="primary" disabled={paying || loading} onClick={() => void pay()}>
          {paying ? '결제창 여는 중' : '카드·간편결제 시험'}
        </button>}
        {data?.settled && <p>이미 수납된 청구입니다. 추가로 납부할 금액이 없습니다.</p>}
      </div>
      <button className="button" aria-disabled={loading} onClick={() => { if (!loading) refresh.current('refresh'); }}>
        <RefreshCw size={16} aria-hidden />
        납부 상태 다시 조회
      </button>
      <DialogLayer value={share}>
        {(target) => (
          <PayerShareDialog key={target.url} target={target} onClose={() => setShare(null)} notify={setNotice} />
        )}
      </DialogLayer>
      {notice && <Toast notice={notice} />}
    </main>
  );
}
