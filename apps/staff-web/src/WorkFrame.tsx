import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ArrowLeft, Maximize2, Minimize2, X } from 'lucide-react';
import { SidebarExpand } from './SidebarControls';
import { selectHandlesEscape } from './selectKeyboard';

export interface FrameActions {
  full: boolean;
  expand: () => void;
  close: () => void;
  back?: () => void;
}
export function PanelCloseButton({
  title,
  close,
  className = 'icon-button panel-close',
}: {
  title: string;
  close: () => void;
  className?: string;
}) {
  const name = title + ' 닫기';
  return (
    <button type="button" className={className} onClick={close} aria-label={name} title={name}>
      <X size={16} aria-hidden />
    </button>
  );
}
export function WorkFrame({
  title,
  full,
  expand,
  close,
  back,
  action,
  children,
}: FrameActions & { title: string; action?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const seenEscape = useRef(new WeakSet<KeyboardEvent>());
  useLayoutEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true });
  }, [title]);
  useLayoutEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || seenEscape.current.has(event)) return;
      seenEscape.current.add(event);
      if (event.isComposing || event.keyCode === 229) return;
      if (
        event.target instanceof HTMLInputElement &&
        event.target.value &&
        event.target.closest('.staff-search')
      )
        return;
      if (
        event.defaultPrevented ||
        ref.current?.closest('[inert]') ||
        document.querySelector('dialog[open], [data-staff-popover]') ||
        selectHandlesEscape(event.target)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener('keydown', key, true);
    document.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [close]);
  return (
    <aside
      ref={ref}
      role="dialog"
      aria-modal="false"
      aria-label={title}
      tabIndex={-1}
      data-focus="work-detail"
      className="desk-frame"
    >
      <header className="desk-frame-head">
        <div className="frame-title-group">
          <SidebarExpand />
          {back && (
            <button type="button" className="text-button frame-back" onClick={back}>
              <ArrowLeft size={14} aria-hidden />
              돌아가기
            </button>
          )}
          <h2>{title}</h2>
        </div>
        <div className="desk-actions" data-toolbar-controls>
          {action}
          <button type="button" className="button panel-size" onClick={expand}>
            {full ? <Minimize2 size={14} /> : <Maximize2 size={14} />} {full ? '패널 보기' : '전체 보기'}
          </button>
          <PanelCloseButton title={title} close={close} />
        </div>
      </header>
      <div className="desk-frame-body">{children}</div>
    </aside>
  );
}
