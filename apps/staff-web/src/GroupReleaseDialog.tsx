import { useState } from 'react';
import { ApiError, send } from './api';
import { Modal } from './ui';

export function GroupReleaseDialog({
  org,
  group,
  command,
  title,
  statement,
  close,
  saved,
}: {
  org: string;
  group: string;
  command: string;
  title: string;
  statement: boolean;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const label = statement ? '명세서 해제' : '묶음 해제';
  return (
    <Modal
      title={label}
      closePlacement="footer"
      className="consult-modal"
      onClose={() => {
        if (!busy) close();
      }}
    >
      <p className="consult-subject">{title}</p>
      <p>
        {statement
          ? '이 명세서에서 발급한 납부 링크를 회수합니다. 각 청구의 수납 내역은 유지됩니다.'
          : '묶음의 납부 링크를 회수하고 원 청구를 다시 수납 대기 목록에 표시합니다.'}
      </p>
      <form
        className="consult-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || !reason.trim()) return;
          setBusy(true);
          setError('');
          try {
            await send(
              '/school/' + org + '/billing/groups/' + group + '/releases/' + command,
              { reason: reason.trim() },
              'PUT',
            );
            await saved();
          } catch (err) {
            setUncertain(!(err instanceof ApiError) || err.status >= 500);
            setError(err instanceof Error ? err.message : '해제 결과를 확인하지 못했습니다.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="consult-label">
          해제 사유
          <input
            data-initial
            required
            maxLength={120}
            disabled={busy || uncertain}
            value={reason}
            onChange={(e) => setReason(e.currentTarget.value)}
          />
        </label>
        {error && (
          <p className="school-error" role="alert">
            {error}
          </p>
        )}
        <div className="consult-actions">
          <button className="button" type="button" disabled={busy} onClick={close}>
            취소
          </button>
          <button className="primary" disabled={busy || !reason.trim()}>
            {busy ? '처리 중' : uncertain ? '같은 요청으로 재확인' : label}
          </button>
        </div>
      </form>
    </Modal>
  );
}
