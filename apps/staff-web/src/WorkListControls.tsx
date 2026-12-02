import { useLayoutEffect, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export const monthLabel = (month: string) => month.slice(0, 4) + '년 ' + Number(month.slice(5)) + '월';

export function WorkMetrics({
  label,
  period,
  scope,
  context,
  children,
}: {
  label: string;
  period: ReactNode;
  scope?: string;
  context?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="work-metrics" aria-label={label}>
      <header>
        <div className="work-metrics-period">{period}{scope && <small>{scope}</small>}</div>
        {context}
      </header>
      {children}
    </section>
  );
}

export function WorkBatchActions({
  label,
  count,
  clearLabel,
  selectionControl,
  clear,
  children,
}: {
  label: string;
  count: number;
  clearLabel: string;
  selectionControl: RefObject<HTMLInputElement | null>;
  clear: () => void;
  children: ReactNode;
}) {
  // A portal is outside the list's responsive layout. Follow its selection control's visibility.
  const [visible, setVisible] = useState(false);
  useLayoutEffect(() => {
    const field = selectionControl.current;
    if (!field) return;
    const update = () => setVisible(field.getClientRects().length > 0);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(field);
    return () => observer.disconnect();
  }, [selectionControl]);
  if (!visible) return null;
  return createPortal(
    <div className="work-batch" role="group" aria-label={label}>
      <strong aria-live="polite">{count}건 선택</strong>
      {children}
      <button type="button" aria-label={clearLabel} title={clearLabel} onClick={clear}>
        <X size={16} aria-hidden />
      </button>
    </div>,
    document.body,
  );
}
