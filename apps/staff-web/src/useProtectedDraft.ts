import { useRef, type FocusEvent } from 'react';
import { useAdmissionsDraft } from './useAdmissionsDraft';

export function useProtectedDraft<T extends object>(
  initial: T,
  busy: boolean,
  saveUnconfirmed: boolean,
  subject: string,
) {
  const lastField = useRef<HTMLElement | null>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const form = useAdmissionsDraft(initial, busy, {
    subject,
    saveUnconfirmed,
    returnFocus: () => saveUnconfirmed ? retry.current : lastField.current,
  });
  function captureField({ target, currentTarget }: FocusEvent<HTMLElement>) {
    if (target instanceof HTMLElement && currentTarget.contains(target) &&
        target.matches('input:not([type=search]), textarea, select, [role=combobox], .calendar-trigger, button[aria-pressed]')) {
      lastField.current = target;
    }
  }
  return { ...form, captureField, retry };
}
