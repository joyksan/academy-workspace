import { useId, useRef, useState, type PointerEvent } from 'react';
import { Ellipsis } from 'lucide-react';
import { StaffPopover } from './StaffPopover';

export function SheetColumnResize({ label, width, min, max, initial, change, preview, fit }: {
  label: string; width: number; min: number; max: number; initial: number;
  change: (width: number) => void;
  preview: (width: number | null) => void;
  fit: () => void;
}) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const suppressClick = useRef(false);
  const close = (restore: boolean) => {
    setOpen(false);
    if (restore) menuButton.current?.focus({ preventScroll: true });
  };
  const drag = useRef<{ id: number; x: number; left: number; width: number } | null>(null);
  const clamp = (size: number) => Math.max(min, Math.min(max, Math.round(size)));
  const value = (event: PointerEvent<HTMLSpanElement>) => {
    const start = drag.current!;
    const scroll = event.currentTarget.closest<HTMLElement>('.sheet-scroll');
    const pinned = event.currentTarget.closest('.sheet-sticky-primary') &&
      scroll && getComputedStyle(event.currentTarget).getPropertyValue('--sheet-sticky-disabled').trim() !== '1';
    return clamp(start.width + event.clientX - start.x + (pinned ? 0 : (scroll?.scrollLeft ?? 0) - start.left));
  };
  function stop(event: PointerEvent<HTMLSpanElement>, commit: boolean) {
    if (drag.current?.id !== event.pointerId) return;
    const next = commit ? value(event) : width;
    suppressClick.current ||= !commit || Math.abs(event.clientX - drag.current.x) >= 4;
    if (suppressClick.current && commit && next !== width) change(next);
    drag.current = null;
    delete event.currentTarget.dataset.dragging;
    preview(null);
  }

  return <><span ref={anchor} className="sheet-column-resize" data-sheet-width-control="" role="separator" tabIndex={0}
    aria-label={label + ' 열 너비'} aria-orientation="vertical" aria-valuenow={width}
    aria-valuemin={min} aria-valuemax={max} aria-valuetext={width + ' 픽셀'}
    title="드래그로 조절 · 두 번 클릭으로 내용에 맞추기"
    onPointerDown={(event) => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault(); event.stopPropagation();
      suppressClick.current = false;
      event.currentTarget.focus({ preventScroll: true });
      drag.current = {
        id: event.pointerId, x: event.clientX, width,
        left: event.currentTarget.closest<HTMLElement>('.sheet-scroll')?.scrollLeft ?? 0,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.dataset.dragging = 'true';
    }}
    onPointerMove={(event) => {
      if (drag.current?.id !== event.pointerId) return;
      suppressClick.current ||= Math.abs(event.clientX - drag.current.x) >= 4;
      if (suppressClick.current) {
        if (open) close(false);
        preview(value(event));
      }
    }}
    onPointerUp={(event) => stop(event, true)}
    onPointerCancel={(event) => stop(event, false)}
    onLostPointerCapture={(event) => stop(event, false)}
    onClick={(event) => event.stopPropagation()}
    onDoubleClick={(event) => {
      event.stopPropagation();
      if (!suppressClick.current) fit();
    }}
    onKeyDown={(event) => {
      const step = event.shiftKey ? 32 : 8;
      const next = { ArrowLeft: width - step, ArrowRight: width + step, Home: min, End: max, Enter: initial }[event.key];
      if (event.key === 'Escape' && drag.current) {
        const id = drag.current.id;
        drag.current = null;
        suppressClick.current = true;
        delete event.currentTarget.dataset.dragging;
        preview(null);
        if (event.currentTarget.hasPointerCapture(id)) event.currentTarget.releasePointerCapture(id);
      } else if (event.key === ' ') fit();
      else if (next === undefined) return;
      else change(clamp(next));
      event.preventDefault();
      event.stopPropagation();
    }} />
    <button type="button" className="sheet-column-options" data-sheet-width-control="" ref={menuButton}
      aria-label={label + ' 열 옵션'} aria-haspopup="dialog" aria-expanded={open}
      aria-controls={open ? id : undefined} onClick={(event) => { event.stopPropagation(); setOpen((v) => !v); }}>
      <Ellipsis size={14} aria-hidden />
    </button>
    {open && <StaffPopover id={id} label={label + ' 열 너비 설정'} anchor={menuButton} dismiss={close} className="sheet-width-popover">
      <button type="button" className="text-button" onClick={() => { fit(); close(true); }}>내용에 맞추기</button>
      <button type="button" className="text-button" aria-disabled={width <= min} onClick={() => { if (width > min) change(clamp(width - 16)); }}>좁히기</button>
      <button type="button" className="text-button" aria-disabled={width >= max} onClick={() => { if (width < max) change(clamp(width + 16)); }}>넓히기</button>
      <button type="button" className="text-button" onClick={() => { change(initial); close(true); }}>기본값</button>
    </StaffPopover>}
  </>;
}
