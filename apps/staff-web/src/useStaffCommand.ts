import { useLayoutEffect, useRef, useState } from 'react';
import { ApiError, isAccessDenied, send } from './api';
export function useStaffCommand(refresh: () => void) {
  const [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState(false),
    [error, setError] = useState('');
  const last = useRef({ intent: '', key: '' }),
    pending = useRef(false),
    active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function run<T>(path: string, body: object, write: boolean, done: (v: T) => void) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    const intent = JSON.stringify([path, body]);
    if (write && last.current.intent !== intent)
      last.current = { intent, key: crypto.randomUUID() };
    try {
      const result = await send<T>(
        path + (write ? last.current.key : ''),
        body,
        write ? 'PUT' : 'POST',
      );
      if (active.current) {
        setUncertain(false);
        done(result);
      }
    } catch (e) {
      if (!active.current) return;
      const unknown = write && (!(e instanceof ApiError) || e.status >= 500);
      setUncertain(unknown);
      setError(
        unknown
          ? '저장 결과를 확인할 수 없습니다. 같은 내용으로 다시 확인하세요.'
          : e instanceof Error
            ? e.message
            : '요청을 마치지 못했습니다.',
      );
      if (isAccessDenied(e) || (e instanceof ApiError && e.status === 409)) refresh();
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }
  return { busy, uncertain, error, clear: () => setError(''), resetIntent: () => { last.current = { intent: '', key: '' }; }, run };
}
