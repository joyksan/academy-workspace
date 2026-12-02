import { useRef, useState } from 'react';
import { ListFilter } from 'lucide-react';
import { type ConsultationRow } from '../shared/consultations';
import { ApiError, isAccessDenied, send } from './api';
import { typeOptions } from './ConsultationFields';
import { StaffSelect } from './StaffSelect';
import { DialogLayer, Modal } from './ui';

type Target = Pick<ConsultationRow, 'id' | 'category' | 'version'>;

export function ConsultationCategoryAction({ rows, base, notify }: {
  rows: Target[]; base: string; notify: (message: string) => void | Promise<void>;
}) {
  const [targets, setTargets] = useState<Target[] | null>(null);
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setTargets(rows)}>
        <ListFilter size={15} aria-hidden /> 유형 변경
      </button>
      <DialogLayer value={targets}>
        {(records) => <CategoryForm base={base} records={records}
          close={() => setTargets(null)} notify={notify} />}
      </DialogLayer>
    </>
  );
}

function CategoryForm({ records, base, close, notify }: {
  records: Target[]; base: string; close: () => void; notify: (message: string) => void | Promise<void>;
}) {
  const [category, setCategory] = useState('choose');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const commandId = useRef<string | null>(null);
  const affected = category !== 'choose' ? records.filter((row) => row.category !== category).length : 0;
  async function save() {
    if (!affected || busy) return;
    setBusy(true);
    setError('');
    commandId.current ??= crypto.randomUUID();
    try {
      await send(base + '/category', {
        category, commandId: commandId.current, items: records.map(({ id, version }) => ({ id, version })),
      });
      close();
      await notify('상담 ' + affected + '건의 유형을 변경했습니다.');
    } catch (err) {
      if (isAccessDenied(err) || (err instanceof ApiError && err.status === 409)) {
        close();
        await notify('목록이 변경되었습니다. 선택할 상담을 다시 확인하세요.');
      } else if (err instanceof ApiError && err.status === 400) {
        commandId.current = null;
        setError(err.message);
      } else {
        setError('저장 결과를 확인하지 못했습니다. 같은 작업으로 다시 시도하세요.');
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="상담 유형 변경" closePlacement="footer" onClose={() => { if (!busy) close(); }}>
      <div className="desk-tag-form">
        <p className="desk-tag-scope">선택한 상담 {records.length}건</p>
        <div className="consult-label">
          <span>변경할 유형</span>
          <StaffSelect label="변경할 유형" name="batch-category" value={category}
            options={[{ value: 'choose', label: '유형 선택' }, ...typeOptions]}
            disabled={busy || !!commandId.current} onChange={setCategory} />
        </div>
        {category !== 'choose' && !affected && <p className="consult-meta">선택한 상담이 모두 이 유형입니다.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="desk-actions">
          <button type="button" className="button" disabled={busy} onClick={close}>취소</button>
          <button type="button" className="primary" disabled={busy || !affected} onClick={() => void save()}>
            {busy ? '저장 중' : affected ? affected + '건 유형 변경' : '유형 변경'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
