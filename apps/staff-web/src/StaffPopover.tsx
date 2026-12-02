import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { autoUpdate, computePosition, flip, offset, shift, type Placement } from '@floating-ui/dom';
import { selectHandlesEscape } from './selectKeyboard';

export function StaffPopover({
  id,
  label,
  anchor,
  dismiss,
  placement = 'bottom-end',
  children,
  className = '',
}: {
  id: string;
  label: string;
  anchor: RefObject<HTMLElement | null>;
  dismiss: (restore: boolean) => void;
  placement?: Placement;
  children: ReactNode;
  className?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const onDismiss = useRef(dismiss);
  useLayoutEffect(() => {
    onDismiss.current = dismiss;
  }, [dismiss]);
  useLayoutEffect(() => {
    const node = panel.current!,
      trigger = anchor.current;
    if (!trigger) return;
    node.showPopover?.();
    let active = true;
    const place = autoUpdate(trigger, node, async () => {
      const { x, y } = await computePosition(trigger, node, {
        placement,
        strategy: 'fixed',
        middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8, crossAxis: true })],
      });
      if (active) Object.assign(node.style, { left: x + 'px', top: y + 'px' });
    });
    const initial =
      node.querySelector<HTMLElement>('[data-initial], input:checked') ??
      node.querySelector<HTMLElement>('input,select,button,a[href]');
    initial?.focus({ preventScroll: true });
    function outside(event: Event) {
      const target = event.target;
      if (event.type === 'focusin' && target === document.body) return;
      if (target instanceof Node && !node.contains(target) && !trigger!.contains(target))
        onDismiss.current(false);
    }
    function key(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof Element && target.closest('dialog[open]') && !node.contains(target)) return;
      if (selectHandlesEscape(event.target, node)) return;
      event.preventDefault();
      event.stopPropagation();
      onDismiss.current(true);
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    window.addEventListener('keydown', key, true);
    return () => {
      active = false;
      place();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      window.removeEventListener('keydown', key, true);
      if (node.isConnected) node.hidePopover?.();
    };
  }, [anchor, placement]);
  return (
    <div
      id={id}
      ref={panel}
      popover="manual"
      data-staff-popover=""
      role="dialog"
      aria-label={label}
      className={'staff-popover ' + className}
    >
      {children}
    </div>
  );
}
