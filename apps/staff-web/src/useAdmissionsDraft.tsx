import { useLayoutEffect, useRef, useState } from 'react';
import { useDraftLeave } from './useDraftLeave';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';

export function useAdmissionsDraft<T extends object>(
  defaults: T,
  busy: boolean,
  modal?: {
    subject: string;
    returnFocus?: () => HTMLElement | null;
    saveUnconfirmed?: boolean;
  },
) {
  const [initial] = useState(defaults);
  const [draft, set] = useState(initial);
  const [discard, setDiscard] = useState<(() => void) | null>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const dirty = (Object.keys(initial) as (keyof T)[]).some((key) => draft[key] !== initial[key]);
  function confirmLeave(resume: () => void) {
    if (discard) return;
    previous.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDiscard(() => resume);
  }
  const needsConfirmation = dirty || !!modal?.saveUnconfirmed;
  const leaving = useDraftLeave(needsConfirmation, busy, confirmLeave);
  function requestLeave(resume: () => void) {
    if (busy || discard) return;
    if (needsConfirmation && !leaving.current) confirmLeave(resume);
    else resume();
  }
  useLayoutEffect(() => {
    if (discard) keep.current?.focus();
  }, [discard]);
  function continueWriting() {
    const focus = modal?.returnFocus?.() ?? previous.current;
    setDiscard(null);
    requestAnimationFrame(() => {
      if (focus?.isConnected) focus.focus({ preventScroll: true });
    });
  }
  function discardChanges() {
    if (!discard) return;
    leaving.current = true;
    set(initial);
    setDiscard(null);
    discard();
  }
  const confirmation = discard && (
    <div className="consult-discard" role="alert">
      <p>입력한 내용을 버릴까요?</p>
      <div className="consult-actions">
        <button
          type="button"
          ref={keep}
          className="button"
          onClick={continueWriting}
        >
          계속 작성
        </button>
        <button
          type="button"
          className="button"
          onClick={discardChanges}
        >
          입력 버리기
        </button>
      </div>
    </div>
  );
  return {
    draft,
    set: (next: T) => {
      leaving.current = false;
      set(next);
    },
    leaving,
    requestLeave,
    confirmation: modal ? (
      <UnsavedChangesDialog
        subject={modal.subject}
        open={!!discard}
        saveUnconfirmed={modal.saveUnconfirmed}
        onContinue={continueWriting}
        onDiscard={discardChanges}
      />
    ) : confirmation,
    confirming: !!discard,
  };
}
