import { useContext, useRef, useState } from 'react';
import { Link2 } from 'lucide-react';
import { payerInvoiceUrl, type InvoiceLinkState } from '../shared/billing';
import { ApiError, send, useResource } from './api';
import { ToastContext } from './Toast';
import { dateLabel } from './ui';

export function InvoicePayerLink({ path, scope, paid, online }: { online?: boolean; path: string; scope: string; paid: boolean }) {
  const link = useResource<InvoiceLinkState>(path, scope);
  const [issued, setIssued] = useState<{ version: number; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const toast = useContext(ToastContext);
  const draft = useRef<{ version: number; command: string; action: 'issue' | 'revoke' } | null>(null);
  const info = link.data;
  const url = info?.active && issued?.version === info.version ? issued.url : '';

  async function change(revoke: boolean) {
    if (!info || busy) return;
    setBusy(true);
    setError('');
    try {
      const action = revoke ? 'revoke' : 'issue';
      if (!draft.current || draft.current.version !== info.version || draft.current.action !== action) {
        draft.current = { version: info.version, command: crypto.randomUUID(), action };
      }
      const request = draft.current;
      const updated = await send<InvoiceLinkState & { token: string | null }>(path, request, 'PUT');
      setIssued(
        updated.token && updated.active
          ? { version: updated.version, url: payerInvoiceUrl(location.origin, updated.token) }
          : null,
      );
      draft.current = null;
      await link.refetch();
      toast({
        message: revoke
          ? '대납 링크를 회수했습니다.'
          : updated.token
            ? '대납 링크를 발급했습니다.'
            : '이미 발급한 링크입니다. 주소가 필요하면 재발급해 주세요.',
      });
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) draft.current = null;
      setError(cause instanceof Error ? cause.message : '링크 상태를 확인하세요.');
      await link.refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="billing-notice" aria-label={online ? '카드 대납 링크' : '계좌 대납 링크'}>
      <header>
        <h4>
          <Link2 size={16} aria-hidden />
          {online ? '카드 대납 링크' : '계좌 대납 링크'}
        </h4>
      </header>
      {!info ? (
        <p role="status">
          {link.error ? '링크를 조회하지 못했습니다.' : '링크를 불러오는 중입니다.'}
          {link.error && (
            <button className="text-button" onClick={() => void link.refetch()}>
              다시 조회
            </button>
          )}
        </p>
      ) : (
        <>
          <div className="notice-action">
            <span>
              {info.active
                ? dateLabel(info.expires!, true) + '까지 유효'
                : (info.unavailable ?? '발급 가능한 청구')}
            </span>
            <div className="payer-actions">
              {info.active && (
                <button className="text-button" disabled={busy} onClick={() => void change(true)}>
                  링크 회수
                </button>
              )}
              {!paid && !info.unavailable && (
                <button className="button compact" disabled={busy} onClick={() => void change(false)}>
                  {info.active ? '링크 재발급' : '링크 발급'}
                </button>
              )}
            </div>
          </div>
          {info.active && !paid && !info.unavailable && <small>재발급하면 기존 링크가 만료됩니다.</small>}
          {url && (
            <div className="payer-copy">
              <input
                ref={input}
                readOnly
                aria-label="한 건 대납 주소"
                value={url}
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                className="button compact"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(url);
                    toast({ message: '대납 주소를 복사했습니다.' });
                  } catch {
                    input.current?.focus();
                    input.current?.select();
                    setError('선택된 주소를 복사해 주세요.');
                  }
                }}
              >
                주소 복사
              </button>
            </div>
          )}
        </>
      )}
      {error && (
        <p className="school-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
