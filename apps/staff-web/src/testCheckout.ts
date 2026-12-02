import type { Invoice } from '../shared/billing';

interface TossCheckout {
  payment(options: { customerKey: string }): {
    requestPayment(options: {
      method: 'CARD';
      amount: { currency: 'KRW'; value: number };
      orderId: string;
      orderName: string;
      windowTarget?: 'self';
      successUrl: string;
      failUrl: string;
    }): Promise<void>;
  };
}
declare global {
  interface Window {
    TossPayments?: ((key: string) => TossCheckout) & { ANONYMOUS: string };
  }
}
let sdk: Promise<void> | null = null;
function loadCheckout() {
  if (window.TossPayments) return Promise.resolve();
  if (!sdk)
    sdk = new Promise<void>((resolve, reject) => {
      const tag = document.createElement('script');
      tag.src = 'https://js.tosspayments.com/v2/standard';
      tag.referrerPolicy = 'no-referrer';
      tag.onload = () => resolve();
      tag.onerror = () => {
        tag.remove();
        sdk = null;
        reject(Error('시험 결제창을 불러오지 못했습니다. 다시 시도하세요.'));
      };
      document.head.appendChild(tag);
    });
  return sdk;
}
export interface CheckoutAttempt {
  org: string;
  student: string;
  orderId: string;
  amount: number;
  command: string;
}
export const attemptKey = (command: string) => 'staff-test-checkout/' + command;
export const invoiceURL = (a: CheckoutAttempt) =>
  '/s/' + encodeURIComponent(a.org) + '/billing/?student=' + encodeURIComponent(a.student) + '&record=' + encodeURIComponent(a.orderId);
export async function openTestCheckout(
  invoice: Invoice,
  clientKey: string | null,
  org: string,
  student: string,
  command: string,
) {
  const attempt: CheckoutAttempt = { org, student, orderId: invoice.id, amount: invoice.amount, command };
  sessionStorage.setItem(attemptKey(command), JSON.stringify(attempt));
  const url = new URL('/payment/return/', location.origin);
  url.searchParams.set('attempt', command);
  return requestCardPayment(invoice.id, invoice.amount, clientKey, url, 'self');
}

export async function requestCardPayment(
  orderId: string,
  amount: number,
  clientKey: string | null,
  url: URL,
  windowTarget?: 'self',
) {
  if (!clientKey?.startsWith('test_ck_')) throw Error('PG 시험 상점 설정을 확인하세요.');
  await loadCheckout();
  const toss = window.TossPayments;
  if (!toss) throw Error('시험 결제창을 다시 열어 주세요.');
  const payment = toss(clientKey).payment({ customerKey: toss.ANONYMOUS });
  await payment.requestPayment({
    method: 'CARD',
    amount: { currency: 'KRW', value: amount },
    orderId,
    orderName: '학원 청구 시험 결제',
    ...(windowTarget && { windowTarget }),
    successUrl: url.href + '&result=success',
    failUrl: url.href + '&result=fail',
  });
}
