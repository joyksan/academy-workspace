import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { ListSkeleton, RecordSkeleton, SkeletonLine } from './ListLoading';
import { RosterPendingRows, RosterSummary } from './RosterSummary';
import { StudentIdentity } from './StudentIdentity';
import { State } from './ui';
import { useSheetHorizontalAnchor } from './useSheetHorizontalAnchor';
import { recordListArea } from './routeRecordDesk';
import type { Route } from './navigation';

const PANEL_WIDTH_STORAGE_KEY = 'staff-panel-width';
const DEFAULT_PANEL_WIDTH = 440;
const MIN_PANEL_WIDTH = 360;
const MAX_PANEL_WIDTH = 680;
const MIN_LIST_WIDTH = 360;
const KEYBOARD_STEP = 20;

function readStoredWidth(key: string): number | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= MIN_PANEL_WIDTH && parsed <= MAX_PANEL_WIDTH
      ? Math.round(parsed)
      : null;
  } catch {
    return null;
  }
}

function writeStoredWidth(key: string, width: number | null) {
  try {
    if (width === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(width));
  } catch {}
}

export function RecordWorkspace({
  route,
  open,
  full,
  children,
}: {
  route: Route;
  open: boolean;
  full?: boolean;
  children: ReactNode;
}) {
  const academic = route.area === 'students' || route.area === 'attendance';
  const creating = route.record === 'new';
  const effectiveFull = open && (full ?? (!academic && route.full));
  const resizable = open && !effectiveFull;
  const hostRef = useRef<HTMLDivElement>(null);
  useSheetHorizontalAnchor(hostRef, [route.org,route.area,route.section,route.tab].join('/'));
  const [customWidth, setCustomWidth] = useState<number | null>(null);
  const latestWidth = useRef<number | null>(null);
  const [resizing, setResizing] = useState(false);

  useLayoutEffect(() => {
    const stored = readStoredWidth(PANEL_WIDTH_STORAGE_KEY);
    latestWidth.current = stored;
    setCustomWidth(stored);
  }, [route.area]);

  const layout = academic
    ? 'school-split' + (route.area === 'attendance' ? ' attendance-split' : '') + (open ? ' has-detail' : '')
    : 'consultation-desk' + (route.area === 'billing' ? ' finance-desk' : '');

  function maxAvailableWidth(): number {
    const width = hostRef.current?.getBoundingClientRect().width ?? 0;
    if (!width) return MAX_PANEL_WIDTH;
    return Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, Math.floor(width - MIN_LIST_WIDTH)));
  }

  function clampWidth(next: number): number {
    return Math.max(MIN_PANEL_WIDTH, Math.min(maxAvailableWidth(), Math.round(next)));
  }

  function currentDetailWidth(): number {
    if (customWidth !== null) return customWidth;
    const rendered = hostRef.current
      ?.querySelector<HTMLElement>(':scope > [data-split-pane="detail"]')
      ?.getBoundingClientRect().width;
    return rendered ? clampWidth(rendered) : DEFAULT_PANEL_WIDTH;
  }

  function onHandlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !resizable) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setResizing(true);
  }

  function onHandlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!resizing || !hostRef.current) return;
    const rect = hostRef.current.getBoundingClientRect();
    const clamped = clampWidth(rect.right - event.clientX);
    latestWidth.current = clamped;
    setCustomWidth(clamped);
  }

  function finishDrag() {
    if (!resizing) return;
    setResizing(false);
    if (latestWidth.current !== null) writeStoredWidth(PANEL_WIDTH_STORAGE_KEY, latestWidth.current);
  }

  function onHandleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!resizable) return;
    let next: number | null | undefined;
    if (event.key === 'ArrowLeft') next = clampWidth(currentDetailWidth() + KEYBOARD_STEP);
    else if (event.key === 'ArrowRight') next = clampWidth(currentDetailWidth() - KEYBOARD_STEP);
    else if (event.key === 'Home') next = null;
    else if (event.key === 'End') next = maxAvailableWidth();
    if (next === undefined) return;
    event.preventDefault();
    latestWidth.current = next;
    setCustomWidth(next);
    writeStoredWidth(PANEL_WIDTH_STORAGE_KEY, next);
  }

  function resetWidth() {
    latestWidth.current = null;
    setCustomWidth(null);
    writeStoredWidth(PANEL_WIDTH_STORAGE_KEY, null);
  }

  const hostStyle: CSSProperties | undefined =
    resizable && customWidth !== null
      ? ({ '--panel-custom-width': `${customWidth}px` } as CSSProperties)
      : undefined;

  return (
    <div
      ref={hostRef}
      className={'record-workspace ' + layout}
      style={hostStyle}
      data-master-detail={route.area}
      data-detail-open={open}
      data-full={effectiveFull}
      data-creating={(route.area === 'billing' && creating) || undefined}
      data-panel-resized={resizable && customWidth !== null ? 'true' : undefined}
      data-panel-resizing={resizing ? 'true' : undefined}
    >
      {children}
      {resizable && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="상세 패널 너비 조절"
          aria-valuemin={MIN_PANEL_WIDTH}
          aria-valuemax={MAX_PANEL_WIDTH}
          aria-valuenow={currentDetailWidth()}
          tabIndex={0}
          data-resizing={resizing || undefined}
          className="panel-resize-handle"
          title="드래그하여 패널 너비 조절 (더블클릭 초기화)"
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onKeyDown={onHandleKeyDown}
          onDoubleClick={resetWidth}
        />
      )}
    </div>
  );
}

// Only geometry is available until the workspace grants access to the requested area.
export function PendingWorkspace({ route, label }: { route: Route; label: string }) {
  const academic = route.area === 'students' || route.area === 'attendance';
  const lessonDesk = route.area === 'attendance' && (route.section === 'schedule' || route.section === 'makeup');
  const register = route.area === 'students' && route.section === 'register';
  const scheduleForm = (lessonDesk || register) && !!route.record;
  const split = academic
    ? (!lessonDesk && !register && !!route.selected) || scheduleForm || (route.area === 'students' && route.record === 'new')
    : (recordListArea(route.area) || (route.area === 'learning' && route.section === 'exams')) && !!route.record && !route.report;
  const status = (
    <span role="status" className="list-load-status">
      {label}
    </span>
  );
  if (!split) return <State title={label} loading />;
  const framed = !academic || scheduleForm || (route.area === 'students' && route.record === 'new');
  const panes = (
    <RecordWorkspace route={route} open full={framed && route.full}>
      <div className={academic ? 'school-list sheet-surface' : 'desk-list sheet-surface'} data-split-pane="list" aria-hidden="true">
        <ListSkeleton />
      </div>
      <div className={framed ? (academic ? 'registration-panel' : 'desk-panel') : 'school-detail'} data-split-pane="detail">
        <div className={framed ? 'desk-frame' : undefined}>
          <div className={framed ? 'desk-frame-head' : 'section-heading pending-academic-actions'}>{status}</div>
          <div className={framed ? 'desk-frame-body' : undefined} aria-busy="true">
            {route.area === 'students' && !framed && <StudentIdentity />}
            {route.area === 'attendance' && !scheduleForm ? (
              <>
                <RosterSummary />
                <RosterPendingRows />
              </>
            ) : (
              <RecordSkeleton />
            )}
          </div>
        </div>
      </div>
    </RecordWorkspace>
  );
  return academic ? (
    <div className="school-page sheet-page">
      {!(framed && route.full) && (
        <header className="page-heading pending-academic-heading" aria-hidden="true">
          <SkeletonLine />
        </header>
      )}
      {panes}
    </div>
  ) : (
    panes
  );
}
