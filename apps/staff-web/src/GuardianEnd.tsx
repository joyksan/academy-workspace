import { useContext, useState } from 'react';
import type { StudentDetail } from '../shared/school';
import { isCalendarDay, seoulDay } from '../shared/school';
import { ApiError, send } from './api';
import { StaffCalendar } from './StaffCalendar';
import { ToastContext } from './Toast';
import { DialogLayer, Modal } from './ui';

export function GuardianEnd({
  guardian,
  student,
  path,
  refresh,
}: {
  guardian: StudentDetail['guardians'][number];
  student: string;
  path: string;
  refresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [endsOn, setEnd] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState('');
  const toast = useContext(ToastContext);
  const dismiss = () => {
    if (!busy) setOpen(false);
  };
  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      await send(
        path + '/guardians/' + encodeURIComponent(guardian.id) + '/end',
        {
          commandId: key,
          since: guardian.since,
          expectedEnd: guardian.endsOn,
          endsOn,
        },
        'PUT',
      );
      setOpen(false);
      refresh();
      toast({ message: '보호자 관계 종료일을 저장했습니다.' });
    } catch (err) {
      const unknown = !(err instanceof ApiError) || err.status >= 500;
      setUncertain(unknown);
      setError(unknown ? '저장 결과를 확인하지 못했습니다. 다시 확인하세요.' : (err as Error).message);
      if (!unknown) refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="text-button"
        aria-label={guardian.name + ' 관계 종료일 설정'}
        onClick={() => {
          setEnd(guardian.endsOn ?? seoulDay());
          setKey(crypto.randomUUID());
          setError('');
          setUncertain(false);
          setOpen(true);
        }}
      >
        {guardian.endsOn ? '종료일 변경' : '관계 종료'}
      </button>
      <DialogLayer value={open ? 'end' : null}>
        {() => (
          <Modal title="보호자 관계 종료" closePlacement="footer" onClose={dismiss} className="consult-modal">
            <p>
              {student} · {guardian.name} ({guardian.id})
            </p>
            <div className="filter-field">
              <span>종료일</span>
              <StaffCalendar
                label="관계 종료일"
                value={endsOn}
                disabled={busy || uncertain}
                onChange={setEnd}
              />
            </div>
            <p className="consult-subject">
              선택한 날부터 이 학생의 학습 열람과 청구 수신 권한이 종료됩니다.
            </p>
            {error && <p role="alert">{error}</p>}
            <div className="consult-actions">
              <button type="button" data-initial className="button" disabled={busy} onClick={dismiss}>
                취소
              </button>
              <button
                type="button"
                className="primary"
                disabled={
                  busy || !isCalendarDay(endsOn) || endsOn < guardian.since || endsOn === guardian.endsOn
                }
                onClick={() => void save()}
              >
                {busy ? '저장 중' : uncertain ? '결과 확인' : '종료일 저장'}
              </button>
            </div>
          </Modal>
        )}
      </DialogLayer>
    </>
  );
}
