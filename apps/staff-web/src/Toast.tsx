import { createContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CircleCheck } from 'lucide-react';

export interface ToastNotice {
  message: string;
}

export const ToastContext = createContext<(notice: ToastNotice | null) => void>(() => {});

export function Toast({ notice }: { notice: ToastNotice | null }) {
  const [dismissed, setDismissed] = useState<ToastNotice | null>(null);
  const visible = !!notice && notice !== dismissed;
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setDismissed(notice), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  return createPortal(
    <div className="toast-region" role="status" aria-live="polite" aria-atomic="true">
      <div className="save-toast" data-visible={visible} aria-hidden={!visible}>
        <CircleCheck size={18} aria-hidden="true" />
        {notice?.message}
      </div>
    </div>,
    document.body,
  );
}
