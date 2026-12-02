import { useLayoutEffect, type RefObject } from 'react';

// A little tolerance for touch / fractional scroll offsets, but no "right" anchor
// on a table which already fit before the pane changed.
const END_TOLERANCE = 8;
const changed = (a: number, b: number) => Math.abs(a - b) > 0.5;

type Metrics = { width: number; max: number; left: number };
type Anchor = Metrics & { preferred: number; end: boolean; hidden?: boolean };
const metrics = (sheet: HTMLElement): Metrics => ({
  width: sheet.clientWidth,
  max: Math.max(0, sheet.scrollWidth - sheet.clientWidth),
  left: sheet.scrollLeft,
});
const atEnd = ({ max, left }: Metrics) => max > END_TOLERANCE && max - left <= END_TOLERANCE;
const listSheetSelector = '[data-split-pane="list"] .table-scroll';

/** Preserve the viewed columns, independently of the split-panel motion and row focus. */
export function useSheetHorizontalAnchor(hostRef: RefObject<HTMLDivElement | null>, identity: string) {
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || typeof ResizeObserver !== 'function') return;
    const anchors = new Map<HTMLElement, Anchor>();
    const contentOwners = new Map<Element,HTMLElement>();
    const watchedContent = new Map<HTMLElement,Element>();
    function resize(sheet: HTMLElement) {
      const prev = anchors.get(sheet);
      if (!prev) return;
      const next = metrics(sheet);
      if (next.width === 0) {
        prev.hidden = true;
        return;
      }
      if (!prev.hidden && next.width === prev.width && next.max === prev.max) return;
      // An intentional column drag owns its current horizontal position.
      if (sheet.querySelector('.sheet-column-resize[data-dragging]')) {
        anchors.set(sheet, { ...next, preferred: next.left, end: atEnd(next) });
        return;
      }
      const left = prev.end ? next.max : Math.max(0, Math.min(next.max, prev.preferred));
      // Browser clamping/scroll events after resize should not become user navigation.
      if (changed(next.left,left)) sheet.scrollLeft = left;
      anchors.set(sheet,{ ...next, left:sheet.scrollLeft, preferred:prev.preferred, end:prev.end });
    }
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) resize(contentOwners.get(entry.target) ?? entry.target as HTMLElement);
    });
    function clearContent(sheet: HTMLElement) {
      const node = watchedContent.get(sheet);
      if (!node) return;
      observer.unobserve(node);
      contentOwners.delete(node);
      watchedContent.delete(sheet);
    }
    function register() {
      for (const [sheet] of anchors) {
        if (!host!.contains(sheet) || sheet.closest('[data-master-detail]') !== host) {
          observer.unobserve(sheet);
          anchors.delete(sheet);
          clearContent(sheet);
        }
      }
      for (const node of host!.querySelectorAll<HTMLElement>(listSheetSelector)) {
        if (node.closest('[data-master-detail]') !== host) continue;
        if (!anchors.has(node)) {
          const now = metrics(node);
          anchors.set(node,{ ...now, preferred:now.left, end:atEnd(now) });
          observer.observe(node);
        }
        const content = node.firstElementChild;
        if (content !== watchedContent.get(node)) {
          clearContent(node);
          if (content) {
            watchedContent.set(node, content);
            contentOwners.set(content, node);
            observer.observe(content);
          }
        }
      }
    }
    function remember(sheet: HTMLElement) {
      const prev = anchors.get(sheet);
      if (!prev) return;
      const now = metrics(sheet);
      if (prev.hidden || now.width === 0 || now.width !== prev.width || now.max !== prev.max || !changed(now.left,prev.left)) return;
      anchors.set(sheet,{ ...now, preferred:now.left, end:atEnd(now) });
    }
    function scroll(event: Event) {
      if (event.target instanceof HTMLElement) remember(event.target);
    }
    function beforePointer() {
      // Capture any last pointer-wheel movement before the panel begins to change width.
      for (const [sheet] of anchors) remember(sheet);
    }
    let frame = 0;
    const mutations = new MutationObserver(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        register();
      });
    });
    register();
    mutations.observe(host,{ childList:true,subtree:true });
    host.addEventListener('scroll',scroll,true);
    host.addEventListener('pointerdown',beforePointer,true);
    host.addEventListener('keydown',beforePointer,true);
    return () => {
      mutations.disconnect();
      observer.disconnect();
      cancelAnimationFrame(frame);
      host.removeEventListener('scroll',scroll,true);
      host.removeEventListener('pointerdown',beforePointer,true);
      host.removeEventListener('keydown',beforePointer,true);
    };
  },[hostRef,identity]);
}
