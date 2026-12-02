import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Area, Kind, Org } from '../shared/contracts';
import { schoolAreas } from '../shared/contracts';
import { routeSplitChange, useSplitViewMotion } from './splitViewMotion';
import { recordListArea } from './routeRecordDesk';
import { requestDraftLeave } from './useDraftLeave';
import { isCalendarDay } from './calendarDays';
import { clearDeskFilters, deskFilterKeys, type DeskFilters } from '../shared/consultations';
import { billingRange, isBillingDate, type BillingDate } from '../shared/billing-period';

export type Sort = 'name' | 'name-desc' | 'newest' | 'oldest';
export interface Route {
  org: Org;
  area: Area;
  folder: string;
  q: string;
  types: Kind[];
  parents: string[];
  sort: Sort;
  file: string;
  school: boolean;
  selected: string;
  day: string;
  record: string;
  page: number;
  status: string;
  billingStudent: string;
  billingPeriod: string;
  billingDate: BillingDate;
  ledgerCampus?: string;
  ledgerSubject?: string;
  report: string;
  section: string;
  tab: string;
  consult: DeskFilters;
  full: boolean;
}
export const start = (org: Org, area: Area = 'work', school = false): Route => ({
  org,
  area,
  folder: '',
  q: '',
  types: [],
  parents: [],
  sort: 'name',
  file: '',
  school,
  selected: '',
  day: '',
  record: '',
  page: 1,
  status: '',
  billingStudent: '',
  billingPeriod: '',
  billingDate: 'issued',
  report: '',
  section: '',
  tab: '',
  consult: clearDeskFilters,
  full: false,
});
export const classQueueRecord = 'class-waitlist';
function deskSection(route: Route) {
  return route.area === 'admissions' && route.section === 'list' ? '' : route.section;
}
function crossesAdmissionsDesk(from: Route, to: Route) {
  return from.area === 'admissions' && to.area === 'admissions' &&
    (deskSection(from) !== deskSection(to) || (from.record === classQueueRecord) !== (to.record === classQueueRecord));
}

const workSections: Partial<Record<Area, readonly string[]>> = {
  billing: ['rates', 'bank', 'ledger', 'suppliers', 'registers'],
  admissions: ['list', 'tests', 'waitlist', 'evidence'],
  attendance: ['schedule', 'makeup'],
  consultations: ['continuity', 'requests'],
  settings: ['billing', 'guardians'],
  learning: ['exams'],
  students: ['register'],
};

function workSection(area: Area, value: string | null) {
  return value && workSections[area]?.includes(value) ? value : '';
}

function canExpandRecord(area: Area, section: string) {
  return recordListArea(area) || area === 'students' || (area === 'learning' && section === 'exams') || (area === 'attendance' && !!workSection(area, section));
}

function subjectParam(area: Area, section: string, record: string) {
  if (area === 'billing' && section === 'registers') return 'campus';
  if (area === 'inventory') return 'warehouse';
  if (area === 'students' && section === 'register') return 'class';
  if (area === 'admissions' && (section === 'waitlist' || record === classQueueRecord)) return 'class';
  return area === 'attendance' || area === 'learning' ? 'lesson' : 'student';
}
export function urlFor(r: Route) {
  const p = new URLSearchParams();
  if (r.folder) p.set('folder', r.folder);
  if (r.q) p.set(r.area === 'students' && r.section === 'register' ? 'subject' : 'q', r.q);
  for (const kind of r.types) p.append('type', kind);
  for (const parent of r.parents) p.append('parent', parent);
  if (r.sort !== 'name') p.set('sort', r.sort);
  if (r.file) p.set('file', r.file);
  if (r.school && r.selected) p.set(subjectParam(r.area, r.section, r.record), r.selected);
  if (r.school && r.record) p.set('record', r.record);
  if (r.school && r.page > 1) p.set('page', String(r.page));
  if (r.area === 'billing' && r.billingStudent) p.set('billingStudent', r.billingStudent);
  if (r.area === 'billing' && r.billingPeriod) p.set('period', r.billingPeriod);
  if (r.area === 'billing' && r.billingDate !== 'issued') p.set('dateBy', r.billingDate);
  if (r.area === 'billing' && r.section === 'ledger') {
    if (r.tab === 'accruals') p.set('tab', r.tab);
    if (r.ledgerCampus) p.set('campus',r.ledgerCampus);
    if (r.ledgerSubject) p.set('subject',r.ledgerSubject);
  }
  if (r.area === 'attendance' && r.section === 'schedule' && ['week', 'rooms', 'teachers'].includes(r.tab)) p.set('tab', r.tab);
  if (workSection(r.area, r.section)) p.set('section', r.section);
  if (r.area === 'billing' && r.status) p.set('status', r.status);
  if (r.area === 'consultations') {
    for (const key of deskFilterKeys) if (r.consult[key]) p.set(key, r.consult[key]);
  }
  if (r.area === 'billing' && r.report) p.set('report', r.report);
  if (r.area === 'students' && r.selected && r.tab && r.tab !== 'overview') p.set('tab', r.tab);
  if (canExpandRecord(r.area, r.section) && r.full && r.record) p.set('full', '1');
  if (r.school && r.day) p.set('day', r.day);
  return (r.school ? '/s/' : '/w/') + r.org + '/' + r.area + (p.size ? '?' + p.toString() : '');
}
function current(org: Org, school: boolean, landing: Area) {
  const match = location.pathname.match(
    school ? /^\/s\/([A-Za-z0-9_-]{1,24})\/([a-z]+)\/?$/ : /^\/w\/(A|B)\/(work|files)\/?$/,
  );
  if (!match || (school && !schoolAreas.some((area) => area === match[2]))) return start(org, landing, school);
  const r = start(match[1] as Org, match[2] as Area, school);
  if (r.area === 'work') return r;
  const p = new URLSearchParams(location.search);
  const section = workSection(r.area, p.get('section'));
  const record = p.get('record') ?? '';
  const period = p.get('period');
  const dateBy = p.get('dateBy');
  const sort = p.get('sort');
  const day = p.get('day') ?? '';
  const tab = p.get('tab') ?? '';
  const validTab = (section === 'ledger' && tab === 'accruals') ||
    (r.area === 'attendance' && section === 'schedule' && ['week', 'rooms', 'teachers'].includes(tab)) ||
    (r.area === 'students' && ['attendance', 'consultations', 'learning', 'billing', 'history'].includes(tab));
  const consult = { ...clearDeskFilters };
  if (r.area === 'consultations') for (const key of deskFilterKeys) consult[key] = p.get(key) ?? '';
  return {
    ...r,
    consult,
    billingPeriod: r.area === 'billing' && billingRange(period) ? period! : '',
    billingDate: r.area === 'billing' && isBillingDate(dateBy) ? dateBy : r.billingDate,
    report: r.area === 'billing' && billingRange(p.get('report')) ? p.get('report')! : '',
    section,
    ledgerCampus: section==='ledger' ? p.get('campus') ?? '' : '',
    ledgerSubject: section==='ledger' ? p.get('subject') ?? '' : '',
    tab: validTab ? tab : '',
    full: canExpandRecord(r.area, p.get('section') ?? '') && !!p.get('record') && p.get('full') === '1',
    q: p.get(r.area === 'students' && section === 'register' ? 'subject' : 'q') ?? '',
    folder: p.get('folder') ?? '',
    file: p.get('file') ?? '',
    selected: p.get(subjectParam(r.area, section, record)) ?? '',
    record,
    status: p.get('status') ?? '',
    billingStudent: r.area === 'billing' ? p.get('billingStudent') ?? '' : '',
    page: /^\d{1,6}$/.test(p.get('page') ?? '') ? Math.max(1, Number(p.get('page'))) : 1,
    day: isCalendarDay(day) ? day : '',
    types: [...new Set(p.getAll('type').filter((x): x is Kind => ['PDF', 'TXT', 'CSV'].includes(x)))],
    parents: [...new Set(p.getAll('parent'))],
    sort: (['name-desc', 'oldest', 'newest'].includes(sort ?? '') ? sort : 'name') as Sort,
  };
}

interface Position {
  target: string;
  top: number;
  list: number;
}
function navigationState() {
  const { drawerReturn, fromOrg, fromArea, fromAcademicList, fromWorkList, fromAdmissionsDesk, fromScheduleDesk, position, returnFocus, staffStep = 0 } = history.state ?? {};
  return { drawerReturn, fromOrg, fromArea, fromAcademicList, fromWorkList, fromAdmissionsDesk, fromScheduleDesk, position, returnFocus, staffStep };
}
export function canReturnCrossArea(route: Route) {
  if (typeof window === 'undefined') return false;
  const state = history.state;
  return state?.fromOrg === route.org && Boolean(
    state.fromArea && (state.fromArea !== route.area || state.fromAdmissionsDesk || state.fromScheduleDesk)
  );
}
function canLeave(from: Route, to: Route, resume: () => void) {
  if ((from.area === 'learning' && from.section !== 'exams') || from.area === 'inventory') {
    const sameEditor = to.org === from.org && to.area === from.area && to.section === from.section &&
      to.selected === from.selected && to.record === from.record;
    return sameEditor || requestDraftLeave(resume);
  }
  if (from.area === 'shuttle') {
    const sameDay=to.org===from.org&&to.area===from.area&&to.day===from.day;
    return sameDay||requestDraftLeave(resume);
  }
  if (from.area === 'settings' && !from.section) {
    const staysInIntegrations = to.org === from.org && to.area === 'settings' && !to.section;
    return staysInIntegrations || requestDraftLeave(resume);
  }
  if (
    (!recordListArea(from.area) && !(from.area === 'students' && (from.record === 'new' || from.section === 'register')) &&
      !(from.area === 'learning' && from.section === 'exams') &&
      !(from.area === 'attendance' && workSection('attendance', from.section))) ||
    !from.record ||
    (from.area === to.area &&
      from.org === to.org &&
      from.selected === to.selected &&
      from.record === to.record && deskSection(from) === deskSection(to) && !crossesAdmissionsDesk(from, to) &&
      (from.area !== 'attendance' || (from.section === to.section && from.day === to.day)))
  )
    return true;
  return requestDraftLeave(resume);
}
export function useNavigation(org: Org, school = false, landing: Area = 'work') {
  const [route, setRoute] = useState(() => current(org, school, landing));
  const active = useRef(route);
  const step = useRef(0);
  const animateSplit = useSplitViewMotion();
  const display = useCallback(
    (to: Route, motion = true, onCommit?: () => void) => {
      const from = active.current;
      active.current = to;
      animateSplit(motion ? routeSplitChange(from, to) : null, () => {
        setRoute(to);
        onCommit?.();
      });
    },
    [animateSplit],
  );
  const pending = useRef<Position | null>({
    target: route.record && !route.report ? 'work-detail' : 'heading',
    top: 0,
    list: 0,
  });
  const nextFocus = useRef<string | null>(navigationState().returnFocus ?? null);
  const editedList = useRef<Pick<Route, 'q' | 'section' | 'status' | 'page' | 'consult' | 'billingStudent' | 'billingPeriod' | 'billingDate'> | null>(null);
  const restore = useCallback((deferMissing = false) => {
    const pos = pending.current;
    if (!pos || route !== active.current) return;
    const requested = document.querySelector<HTMLElement>('[data-focus="' + CSS.escape(pos.target) + '"]');
    if (deferMissing && (!requested || requested.matches(':disabled'))) return;
    const target = requested ?? document.querySelector<HTMLElement>('[data-focus="heading"]');
    if (!target || !target.getClientRects().length || target.closest('[inert]') || document.querySelector('dialog[open]')) return;
    target.focus({ preventScroll: true });
    if (document.activeElement !== target) return;
    pending.current = null;
    window.scrollTo(0, pos.top);
    const list = document.querySelector('.table-scroll');
    if (list) list.scrollTop = pos.list;
  }, [route]);
  useLayoutEffect(() => {
    if (!location.pathname.startsWith(school ? '/s/' : '/w/'))
      history.replaceState({}, '', urlFor(current(org, school, landing)));
    step.current = navigationState().staffStep;
    history.replaceState({ ...history.state, staffStep: step.current }, '');
    let undo = false;
    const back = () => {
      if (undo) {
        undo = false;
        return;
      }
      let next = current(org, school, landing);
      const destination = navigationState().staffStep;
      const delta = destination - step.current;
      if (delta && !canLeave(active.current, next, () => history.go(delta))) {
        undo = true;
        history.go(-delta);
        return;
      }
      if (
        editedList.current &&
        next.org === active.current.org &&
        next.area === active.current.area &&
        !next.record &&
        !next.report
      ) {
        next = { ...next, ...editedList.current };
        history.replaceState(history.state, '', urlFor(next));
      }
      editedList.current = null;
      const saved: Position = history.state?.position ?? { target: 'heading', top: 0, list: 0 };
      pending.current = { ...saved, target: delta === -1 && nextFocus.current ? nextFocus.current : saved.target };
      nextFocus.current = navigationState().returnFocus ?? null;
      step.current = destination;
      display(next);
    };
    const previous = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    window.addEventListener('popstate', back);
    return () => {
      window.removeEventListener('popstate', back);
      history.scrollRestoration = previous;
    };
  }, [org, school, landing, display]);
  const go = (
    to: Route,
    options: {
      replace?: boolean;
      edit?: boolean;
      from?: string;
      target?: string;
      motion?: boolean;
      onCommit?: () => void;
    } = {},
  ) => {
    to = { ...to, school };
    const from = active.current;
    function apply() {
      if (
        recordListArea(from.area) &&
        to.area === from.area &&
        from.org === to.org &&
        !crossesAdmissionsDesk(from, to) &&
        from.record &&
        to.record
      ) {
        const { q, section, status, billingStudent, billingPeriod, billingDate, page, consult } = to;
        if (from.q !== q || from.section !== section || from.status !== status || from.billingStudent !== billingStudent ||
          from.billingPeriod !== billingPeriod || from.billingDate !== billingDate || from.page !== page || from.consult !== consult) {
          editedList.current = { q, section, status, billingStudent, billingPeriod, billingDate, page, consult };
        }
      } else {
        editedList.current = null;
      }
      if (options.edit) {
        history.replaceState(navigationState(), '', urlFor(to));
      } else {
        const position: Position = {
          target: options.from || 'heading',
          top: window.scrollY,
          list: document.querySelector('.table-scroll')?.scrollTop ?? 0,
        };
        pending.current = { target: options.target || (to.file ? 'reader' : 'heading'), top: 0, list: 0 };
        const switchRecord =
          from.org === to.org &&
          (recordListArea(from.area) || (from.area === 'attendance' && workSection('attendance', from.section) && from.section === to.section && from.selected === to.selected)) &&
          to.area === from.area &&
          !crossesAdmissionsDesk(from, to) && deskSection(from) === deskSection(to) &&
          !!from.record &&
          !!to.record;
        if (options.replace || switchRecord) {
          const sameList =
            to.org === from.org &&
            from.area === 'files' &&
            from.file &&
            to.file &&
            history.state?.fromArea === 'files';
          nextFocus.current =
            sameList || (switchRecord && history.state?.fromArea === from.area) ? options.from || null : null;
          const origin = to.org === from.org ? navigationState() : {};
          history.replaceState(
            { ...origin, staffStep: step.current, position: undefined, returnFocus: nextFocus.current },
            '',
            urlFor(to),
          );
        } else {
          nextFocus.current = null;
          const fromScheduleDesk = from.area === 'attendance' && from.section === 'schedule' &&
            to.area === 'attendance' && to.section !== 'schedule' && !!to.selected;
          history.replaceState({ ...navigationState(), position }, '', urlFor(from));
          history.pushState(
            {
              fromOrg: from.org,
              fromArea: from.area,
              fromAdmissionsDesk: !!from.record && crossesAdmissionsDesk(from, to),
              fromScheduleDesk,
              fromAcademicList: (from.area === 'students' || from.area === 'attendance') && !fromScheduleDesk && !from.selected && !from.record,
              fromWorkList: from.area === to.area && !from.record && !from.file,
              staffStep: ++step.current,
            },
            '',
            urlFor(to),
          );
        }
      }
      display(to, options.motion, options.onCommit);
    }
    if (canLeave(from, to, apply)) apply();
  };
  const closeFile = (removed = false) => {
    if (
      history.state?.fromOrg === route.org &&
      history.state?.fromArea === 'files' &&
      history.state?.fromWorkList
    ) {
      if (removed) nextFocus.current = 'heading';
      history.back();
    } else {
      const target = !removed && route.file ? 'row-' + route.file : 'heading';
      go({ ...route, file: '' }, { replace: true, target });
    }
  };
  return { route, go, closeFile, restore, animateSplit };
}
export type Navigate = ReturnType<typeof useNavigation>['go'];
