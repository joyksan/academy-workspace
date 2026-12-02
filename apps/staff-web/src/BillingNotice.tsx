import { useContext, useState } from 'react';
import { ChevronRight, MessageSquareText } from 'lucide-react';
import { noticeStates, type BillingNoticeView } from '../shared/billing-notice';
import { isAccessDenied, send, useResource } from './api';
import { ToastContext } from './Toast';
import { dateLabel, DialogLayer, Modal } from './ui';

export function BillingNotice({
  path,
  scope,
  guardian,
  refreshList,
}: {
  path: string;
  scope: string;
  guardian: string;
  refreshList: () => void;
}) {
  const { data, error, refetch } = useResource<BillingNoticeView>(path, scope);
  const toast = useContext(ToastContext);
  const [busy, setBusy] = useState(false),
    [problem, setProblem] = useState(''),
    [confirm, setConfirm] = useState(false);
  async function run(action: 'submit' | 'result') {
    if (busy) return;
    setConfirm(false);
    setBusy(true);
    setProblem('');
    try {
      await send(action === 'submit' ? path : path + '/result', {}, action === 'submit' ? 'PUT' : 'POST');
      const fresh = await refetch();
      if (fresh.data && !fresh.isError)
        toast({
          message:
            action === 'submit'
              ? '청구 안내 요청을 확인했습니다.'
              : fresh.data.state === 'accepted' || fresh.data.state === 'requested'
                ? '공급자 결과를 기다리고 있습니다.'
                : '발송 결과를 확인했습니다.',
        });
    } catch (cause) {
      await refetch();
      setProblem(cause instanceof Error ? cause.message : '발송 상태를 다시 확인하세요.');
    } finally {
      setBusy(false);
      refreshList();
    }
  }
  if (isAccessDenied(error)) return null;
  return (
    <section className="billing-notice" aria-label="청구 안내">
      <header>
        <h4>
          <MessageSquareText size={16} aria-hidden />
          청구 안내
        </h4>
        {data?.provider && <small>{data.provider === 'local' ? '로컬 모의 알림톡' : '지정 수신자 시험 알림톡'}</small>}
      </header>
      {data ? (
        <>
          <div className="notice-action">
            <span>
              {data.state ? noticeStates[data.state] : (data.unavailable ?? '수신인 · ' + guardian)}
            </span>
            {!data.state && !data.unavailable && (
              <button
                className="button compact"
                disabled={busy}
                onClick={() => (data.provider === 'local' ? void run('submit') : setConfirm(true))}
              >
                안내 요청
              </button>
            )}
            {(data.state === 'accepted' || data.state === 'requested') && (
              <button className="button compact" disabled={busy} onClick={() => void run('result')}>
                결과 확인
              </button>
            )}
          </div>
          {data.history.length > 0 && (
            <details className="invoice-history">
              <summary>
                <ChevronRight size={15} aria-hidden />
                안내 이력 <span>{data.history.length}</span>
              </summary>
              <ol>
                {data.history.map((e) => (
                  <li key={e.state}>
                    <strong>{noticeStates[e.state]}</strong>
                    <small>
                      {dateLabel(e.at, true)} · {e.actor}
                    </small>
                  </li>
                ))}
              </ol>
            </details>
          )}
        </>
      ) : error ? (
        <p role="alert">
          청구 안내를 불러오지 못했습니다.{' '}
          <button className="text-button" onClick={() => void refetch()}>
            다시 조회
          </button>
        </p>
      ) : (
        <p role="status">청구 안내를 불러오는 중입니다.</p>
      )}
      {problem && <p role="alert">{problem}</p>}
      <DialogLayer value={confirm ? 'confirm' : null}>
        {() => (
          <Modal title="시험 알림톡 요청" closePlacement="footer" onClose={() => setConfirm(false)}>
            <p className="consult-subject">
              {guardian}에게 연결된 지정 시험 번호로 이 청구의 항목과 금액을 보냅니다.
            </p>
            <div className="consult-actions">
              <button className="button" data-initial onClick={() => setConfirm(false)}>
                취소
              </button>
              <button className="primary" onClick={() => void run('submit')}>
                시험 발송 요청
              </button>
            </div>
          </Modal>
        )}
      </DialogLayer>
    </section>
  );
}
