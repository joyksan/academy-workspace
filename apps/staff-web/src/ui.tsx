import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode, RefObject } from 'react';
import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom';
import { CircleAlert, ClipboardList, Ellipsis, FileText, FileSpreadsheet, FileType, Folder, Inbox, LockKeyhole, RotateCw, X } from 'lucide-react';
import type { Kind } from '../shared/contracts';
import { selectHandlesEscape } from './selectKeyboard';

export function FileIcon({ kind, small = false }: { kind: Kind | 'folder'; small?: boolean }) {
  const Icon = { folder: Folder, TXT: FileText, CSV: FileSpreadsheet, PDF: FileType }[kind];
  return (
    <span className={'file-icon ' + kind.toLowerCase() + (small ? ' small' : '')}>
      <Icon aria-hidden size={small ? 16 : 20} />
    </span>
  );
}
export function Brand() {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden>
        <i />
        <i />
        <i />
      </span>
      <strong>
        학원 CRM<span>+</span>ERP
      </strong>
    </span>
  );
}
const DialogState = createContext({ open: true, finish: () => {} });

export function DialogLayer<T extends string | object>({
  value,
  children,
}: {
  value: T | null;
  children: (value: T) => ReactNode;
}) {
  const [last, setLast] = useState<T | null>(value);
  useLayoutEffect(() => {
    if (value !== null) setLast(() => value);
  }, [value]);
  const finish = useCallback(() => setLast(null), []);
  const shown = value ?? last;
  return shown === null ? null : (
    <DialogState.Provider value={{ open: value !== null, finish }}>{children(shown)}</DialogState.Provider>
  );
}
type ModalPlacement =
  | { closePlacement: 'header' | 'footer'; anchor?: never; align?: never }
  | { anchor: RefObject<HTMLButtonElement | null>; align: 'start' | 'end'; closePlacement?: never };

export function Modal({
  title,
  children,
  onClose,
  className = '',
  anchor,
  align = 'end',
  closePlacement,
  describedBy,
  dismissOnBackdrop = false,
}: ModalPlacement & {
  title: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
  describedBy?: string;
  dismissOnBackdrop?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pickerEscape = useRef(false);
  const { open, finish } = useContext(DialogState);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (open) {
      const overflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      dialog.showModal();
      dialog.querySelector<HTMLElement>('[data-initial]')?.focus({ preventScroll: true });
      // WebKit can keep the previous exit surface inert until the next frame on a quick reopen.
      const focusFrame = requestAnimationFrame(() => {
        if (dialog.open && !dialog.contains(document.activeElement)) {
          (dialog.querySelector<HTMLElement>('[data-initial]') ?? dialog).focus({ preventScroll: true });
        }
      });
      const trigger = anchor?.current;
      let active = true;
      const reposition =
        trigger &&
        autoUpdate(trigger, dialog, async () => {
          const { x, y } = await computePosition(trigger, dialog, {
            placement: `bottom-${align}`,
            strategy: 'fixed',
            middleware: [offset(6), flip({ padding: 4 }), shift({ padding: 4, crossAxis: true })],
          });
          if (active) Object.assign(dialog.style, { left: x + 'px', top: y + 'px' });
        });
      return () => {
        active = false;
        cancelAnimationFrame(focusFrame);
        reposition?.();
        dialog.close();
        document.body.style.overflow = overflow;
      };
    }
    // The native modal has released focus. Keep only its inert visual surface for the exit.
    let current = true;
    Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished)).then(() => {
      if (current) finish();
    });
    return () => {
      current = false;
    };
  }, [open, finish, anchor, align]);
  return createPortal(
    <>
      {!open && !anchor && <div className="dialog-exit-shade" aria-hidden="true" />}
      <dialog
        ref={ref}
        className={'modal ' + className}
        data-state={open ? 'open' : 'exiting'}
        aria-label={title}
        aria-describedby={describedBy}
        aria-hidden={open ? undefined : true}
        inert={!open}
        onKeyDownCapture={(e) => {
          if (e.key !== 'Escape') return;
          pickerEscape.current = selectHandlesEscape(e.target, e.currentTarget);
        }}
        onKeyUpCapture={(e) => {
          if (e.key === 'Escape') pickerEscape.current = false;
        }}
        onCancel={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          // WebKit can dispatch dialog cancel while Escape is closing a nested native picker.
          if (pickerEscape.current) {
            pickerEscape.current = false;
            return;
          }
          onClose();
        }}
        onClick={(e) => {
          if (dismissOnBackdrop && e.target === e.currentTarget) {
            const b = e.currentTarget.getBoundingClientRect();
            if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
              onClose();
          }
        }}
      >
        {!anchor && (
          <div className="dialog-header">
            <h2>{title}</h2>
            {closePlacement === 'header' && (
              <button className="icon-button" aria-label={title + ' 닫기'} onClick={onClose}>
                <X size={16} />
              </button>
            )}
          </div>
        )}
        {children}
      </dialog>
    </>,
    document.body,
  );
}
export function State({
  title,
  message,
  action,
  onAction,
  loading,
  kind = 'empty',
  illustrated = false,
}: {
  title: string;
  message?: string;
  action?: string;
  onAction?: () => void;
  loading?: boolean;
  kind?: 'empty' | 'error' | 'denied';
  illustrated?: boolean;
}) {
  const Icon = loading ? Ellipsis : {
    empty: illustrated ? ClipboardList : Inbox,
    error: CircleAlert,
    denied: LockKeyhole,
  }[kind];
  return (
    <section
      className={illustrated ? 'state state--illustrated' : 'state'}
      data-kind={loading ? 'loading' : kind}
      role={!loading && kind === 'error' ? 'alert' : 'status'}
    >
      {illustrated ? (
        <span className="state-art" aria-hidden>
          <span className="state-art-sheet"><Icon size={34} strokeWidth={1.5} /></span>
        </span>
      ) : <Icon size={26} aria-hidden />}
      <strong>{title}</strong>
      {message && <p>{message}</p>}
      {action && (
        <button type="button" className="button compact" onClick={onAction}>
          {action === '다시 시도' && <RotateCw size={14} />} {action}
        </button>
      )}
    </section>
  );
}
const short = new Intl.DateTimeFormat('ko-KR', { month: 'short', day: 'numeric', timeZone: 'Asia/Seoul' });
const full = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Seoul',
});
export const dateLabel = (iso: string, long = false) => (long ? full : short).format(new Date(iso));
const schoolDay = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  timeZone: 'UTC',
});
export const schoolDayLabel = (day: string) => schoolDay.format(new Date(day + 'T12:00:00Z'));
