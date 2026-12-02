import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  invoiceQuickAction,
  type BillingView,
  type Invoice,
  type InvoicePage,
  type InvoiceRow,
  type PaymentAction,
} from '../shared/billing';
import { api, isAccessDenied } from './api';
import { BillingEditor } from './BillingEditor';
import { ToastContext } from './Toast';
import { DialogLayer } from './ui';
import type { WorkProps } from './WorkList';

interface Transaction {
  action: PaymentAction | 'retry';
  id: string;
  path: string;
  student: string;
  data: BillingView;
  invoice: Invoice;
}

export function useInvoiceQuickAction(
  { prefix, route, version, notify }: WorkProps,
  listPath: string,
  refreshList: () => void,
) {
  const [transaction, setTransaction] = useState<Transaction | null>(null);
  const [loading, setLoading] = useState('');
  const pending = useRef<AbortController | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const listSurface = useRef<HTMLElement | null>(null);
  const returnFocus = useRef<'row' | 'search' | null>(null);
  const cache = useQueryClient();
  const toast = useContext(ToastContext);
  useEffect(() => {
    if (route.record) {
      setTransaction(null);
      setLoading('');
    }
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [route.record]);

  function cancelLookup() {
    if (!pending.current) return;
    pending.current.abort();
    pending.current = null;
    setLoading('');
  }

  async function open(row: InvoiceRow, action: Transaction['action'], button: HTMLButtonElement) {
    if (pending.current || transaction) return;
    opener.current = button;
    listSurface.current = button.closest('.finance-list');
    button.focus({ preventScroll: true });
    const lookup = new AbortController();
    pending.current = lookup;
    setLoading(row.id);
    const path = prefix + '/students/' + encodeURIComponent(row.student) + '/billing';
    try {
      const data = await api<BillingView>(path, { signal: lookup.signal });
      if (lookup.signal.aborted) return;
      const invoice = data.invoices.find((i) => i.id === row.id);
      if (!invoice || invoice.closure || invoice.groupedInto || invoiceQuickAction(invoice) !== action) {
        toast({ message: '청구 상태가 바뀌었습니다. 목록에서 다시 확인하세요.' });
        refreshList();
        return;
      }
      setTransaction({ action, id: crypto.randomUUID(), path, student: row.student, data, invoice });
    } catch (error) {
      if (lookup.signal.aborted) return;
      toast({
        message: isAccessDenied(error)
          ? '이 청구를 열 수 없습니다.'
          : '청구를 불러오지 못했습니다. 다시 시도하세요.',
      });
      refreshList();
    } finally {
      if (pending.current === lookup) {
        pending.current = null;
        setLoading('');
      }
    }
  }
  function close(focus: 'row' | 'search' = 'row') {
    returnFocus.current = focus;
    setTransaction(null);
  }
  useLayoutEffect(() => {
    if (transaction || !returnFocus.current) return;
    const button = opener.current;
    const target =
      returnFocus.current === 'row' && button?.isConnected && button.getClientRects().length
        ? button
        : listSurface.current?.querySelector<HTMLInputElement>('input[type="search"]');
    returnFocus.current = null;
    target?.focus({ preventScroll: true });
  }, [transaction]);
  const editor = (
    <DialogLayer value={transaction}>
      {(t) => (
        <BillingEditor
          key={t.id}
          {...t}
          subject={t.data.studentName + ' (' + t.student + ')'}
          org={route.org}
          close={close}
          refresh={refreshList}
          denied={() => {
            close();
            refreshList();
          }}
          saved={async (message) => {
            await notify(message);
            const fresh = cache.getQueryData<InvoicePage>(['staff', version, listPath]);
            close(fresh?.rows.some((row) => row.id === t.invoice.id) ? 'row' : 'search');
          }}
        />
      )}
    </DialogLayer>
  );
  return { open, cancelLookup, loading, editor };
}
