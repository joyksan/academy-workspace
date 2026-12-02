import { useId } from 'react';
import { DialogLayer, Modal } from './ui';

export function UnsavedChangesDialog({
  subject,
  open,
  saveUnconfirmed = false,
  onContinue,
  onDiscard,
}: {
  subject: string;
  open: boolean;
  saveUnconfirmed?: boolean;
  onContinue: () => void;
  onDiscard: () => void;
}) {
  const description = useId();
  return (
    <DialogLayer value={open ? 'unsaved-changes' : null}>
      {() => (
        <Modal
          title={saveUnconfirmed ? '저장 결과 미확인' : '저장하지 않은 변경사항'}
          className="unsaved-changes"
          describedBy={description}
          closePlacement="footer"
          onClose={onContinue}
        >
          <p id={description}>
            {saveUnconfirmed
              ? '계속 작성으로 돌아가면 같은 요청의 저장 결과를 다시 확인할 수 있습니다.'
              : `나가면 ${subject} 내용이 사라집니다.`}
          </p>
          <div className="consult-actions">
            <button type="button" className="primary" data-initial onClick={onContinue}>
              계속 작성
            </button>
            <button type="button" className="button" onClick={onDiscard}>
              {saveUnconfirmed ? '창 닫기' : '버리고 나가기'}
            </button>
          </div>
        </Modal>
      )}
    </DialogLayer>
  );
}
