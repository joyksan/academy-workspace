import { useEffect, useRef } from 'react';

export function requestDraftLeave(resume: () => void) {
  return window.dispatchEvent(new CustomEvent('staff-leave-draft', { cancelable: true, detail: resume }));
}

export function useDraftLeave(dirty: boolean, busy: boolean, ask: (resume: () => void) => void) {
  const leaving = useRef(false);
  useEffect(() => {
    if (!dirty && !busy) return;
    function guard(event: Event) {
      if (leaving.current) return;
      event.preventDefault();
      if (!busy) ask((event as CustomEvent<() => void>).detail);
    }
    function unload(event: BeforeUnloadEvent) {
      if (!leaving.current) event.preventDefault();
    }
    window.addEventListener('staff-leave-draft', guard);
    window.addEventListener('beforeunload', unload);
    return () => {
      window.removeEventListener('staff-leave-draft', guard);
      window.removeEventListener('beforeunload', unload);
    };
  }, [dirty, busy, ask]);
  return leaving;
}
