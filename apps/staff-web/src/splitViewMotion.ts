import { useCallback, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { recordListArea } from './routeRecordDesk';
import type { Route } from './navigation';

function hasDetail(route: Route) {
  if (recordListArea(route.area)) return !!route.record;
  switch (route.area) {
    case 'learning':
      return route.section === 'exams' && !!route.record;
    case 'files':
      return !!route.file;
    case 'students':
      return !!(route.selected || route.record);
    case 'attendance':
      return route.section === 'schedule' || route.section === 'makeup' ? !!route.record : !!route.selected;
    default:
      return false;
  }
}

export function routeSplitChange(from: Route, to: Route) {
  const open = hasDetail(to);
  return from.org === to.org && from.school === to.school && from.area === to.area &&
    hasDetail(from) !== open
    ? { area: to.area, open }
    : null;
}

type SplitViewChange = { area: Route['area']; open: boolean };
export type AnimateSplit = (change: SplitViewChange | null, update: () => void) => void;

// History is committed by the caller. Only the visual change of an already mounted split is animated.
export function useSplitViewMotion(): AnimateSplit {
  const cancel = useRef<null | (() => void)>(null);
  useLayoutEffect(() => () => cancel.current?.(), []);
  return useCallback((change, update) => {
    const interrupted = !!cancel.current;
    cancel.current?.();
    if (
      !change ||
      interrupted ||
      document.hidden ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      update();
      return;
    }
    const host = document.querySelector<HTMLElement>('[data-master-detail="' + change.area + '"]');
    if (!host || (host.dataset.detailOpen === 'true') === change.open) {
      update();
      return;
    }
    const list = host.querySelector<HTMLElement>(":scope > [data-split-pane='list']");
    const beforeWidth = list?.getBoundingClientRect().width ?? 0;
    function sizeList() {
      const afterWidth = list?.getBoundingClientRect().width ?? 0;
      if (!list || !beforeWidth || !afterWidth || Math.abs(beforeWidth - afterWidth) < 1) return;
      // Resizing a scrollable board under a pressed card cancels the browser's native drag.
      if (list.querySelector('[draggable="true"]')) return;
      list.style.setProperty('--split-list-from', beforeWidth + 'px');
      list.style.setProperty('--split-list-to', afterWidth + 'px');
      list.dataset.splitResize = direction;
    }
    function releaseList() {
      if (!list?.hasAttribute('data-split-resize')) return;
      delete list.dataset.splitResize;
      list.style.removeProperty('--split-list-from');
      list.style.removeProperty('--split-list-to');
    }
    const direction = change.open ? 'open' : 'close';
    // Snapping the live list on pointerdown can move the pressed button before click.
    const pressingList = (event: Event) =>
      event.type === 'pointerdown' && event.target instanceof Node &&
      !!list?.hasAttribute('data-split-resize') && list.contains(event.target);
    if (typeof document.startViewTransition !== 'function') {
      host.dataset.splitFallback = direction;
      flushSync(update);
      sizeList();
      let frame = requestAnimationFrame(() => {
        frame = 0;
        const animations = host
          .getAnimations({ subtree: true })
          .filter((a) => a instanceof CSSAnimation && a.animationName.startsWith('split-'));
        void Promise.allSettled(animations.map((a) => a.finished)).then(() => {
          if (cancel.current === clean) clean();
        });
      });
      function clean() {
        cancelAnimationFrame(frame);
        releaseList();
        delete host!.dataset.splitFallback;
        window.removeEventListener('pointerdown', interrupt, true);
        window.removeEventListener('keydown', clean, true);
        cancel.current = null;
      }
      function interrupt(event: Event) {
        if (!pressingList(event)) clean();
      }
      cancel.current = clean;
      window.addEventListener('pointerdown', interrupt, true);
      window.addEventListener('keydown', clean, true);
      return;
    }
    const root = document.documentElement;
    const barBottom = document.querySelector('.appbar')?.getBoundingClientRect().bottom ?? 0;
    root.style.setProperty('--split-bar-edge', Math.max(0, barBottom) + 'px');
    root.dataset.staffSplitMotion = direction;
    host.dataset.splitMotion = direction;
    let current = true;
    let applied = false;
    let transition: ViewTransition;
    const apply = () => {
      if (!current || applied) return;
      applied = true;
      flushSync(update);
      sizeList();
    };
    const skip = (event: Event) => {
      if (pressingList(event)) return;
      transition.skipTransition();
      // Mount the destination before this input reaches its document-level handlers.
      apply();
    };
    function clean() {
      current = false;
      releaseList();
      delete host!.dataset.splitMotion;
      delete host!.dataset.splitPlaying;
      delete root.dataset.staffSplitMotion;
      root.style.removeProperty('--split-bar-edge');
      window.removeEventListener('pointerdown', skip, true);
      window.removeEventListener('keydown', skip, true);
      cancel.current = null;
    }
    try {
      transition = document.startViewTransition(apply);
    } catch {
      clean();
      update();
      return;
    }
    cancel.current = () => {
      clean();
      transition.skipTransition();
    };
    // A second input always takes precedence over the decorative transition.
    window.addEventListener('pointerdown', skip, true);
    window.addEventListener('keydown', skip, true);
    // Start the live list at the same paint as the panel snapshot.
    void transition.ready.then(() => {
      if (current) host.dataset.splitPlaying = '';
    }, () => {});
    void transition.finished.then(
      () => {
        if (current) clean();
      },
      () => {
        if (current) clean();
      },
    );
  }, []);
}
