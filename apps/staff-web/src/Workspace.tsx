'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import {
  Settings,
  Bus,
  BookOpen,
  BookOpenCheck,
  Check,
  ChevronDown,
  ChevronRight,
  CircleUserRound,
  CreditCard,
  Folder,
  FolderOpen,
  Home as HomeIcon,
  Inbox,
  LayoutGrid,
  Menu,
  MessageCircle,
  Monitor,
  Moon,
  Plug,
  Search,
  ShieldCheck,
  Sun,
  UsersRound,
  LogOut,
  MessageSquareText,
  ReceiptText,
} from 'lucide-react';
import { billingReportTitle } from '../shared/billing-period';
import { seoulDay } from '../shared/school';
import { areas, folderName } from '../shared/contracts';
import type { Actor, Area, AuditEntry, DemoCase, Notice, Org, SchoolSessionResponse, Session, Space } from '../shared/contracts';
import { api, ApiError, isAccessDenied, send, useResource } from './api';
import { start, useNavigation } from './navigation';
import { requestDraftLeave } from './useDraftLeave';
import type { Route } from './navigation';
import { Brand, dateLabel, DialogLayer, Modal, State } from './ui';
import { PageGroupContext, PageHeading } from './PageHeading';
import { SidebarExpand, SidebarExpandContext, SidebarToggle } from './SidebarControls';
import { PendingWorkspace } from './RecordWorkspace';
import { Files, PendingFiles } from './Files';
import { Home } from './Home';
import { Palette } from './Palette';
import { workspaceAreaName, workspaceDestinations } from './workspaceDestinations';
import { StaffSelect } from './StaffSelect';
import { StaffLogin } from './StaffLogin';
import { StudentRegisterDesk } from './StudentRegisterDesk';
import { SchoolHome, Students, Attendance } from './SchoolPages';
import { EnrollmentOperations } from './EnrollmentOperations';
import { AcademicRequestsDesk } from './AcademicRequestsDesk';
import { ConsultationWork } from './ConsultationWork';
import { SettlementMine, SettlementWork } from './SettlementWork';
import { LearningWork } from './LearningWork';
import { LearningReports } from './LearningReports';
import { LevelTestsWork } from './LevelTestsWork';
import { AdmissionsWork } from './AdmissionsWork';
import { AcademySettings } from './AcademySettings';
import { BillingWork } from './BillingWork';
import { FinanceLedgerWork } from './FinanceLedgerWork';
import { BankReconciliationWork } from './BankReconciliationWork';
import { RatePolicyDesk } from './RatePolicyDesk';
import { OperatingRegistersWork } from './OperatingRegistersWork';
import { PersonnelWork } from './PersonnelWork';
import { ShuttlePage } from './ShuttlePage';
import { TextbookStockWork } from './TextbookStockWork';
import { Toast, ToastContext, type ToastNotice } from './Toast';
import { useTheme, type Theme } from './useTheme';

const workspaceGroups: { key: string; label: string; areas: Area[] }[] = [
  { key: 'crm', label: '입학·학생', areas: ['admissions', 'students', 'consultations'] },
  { key: 'academic', label: '수업·학습', areas: ['attendance', 'learning', 'reports'] },
  { key: 'finance', label: '재무', areas: ['billing', 'settlements'] },
  { key: 'operations', label: '현장 운영', areas: ['inventory', 'shuttle'] },
  { key: 'personal', label: '인사·정산 명세', areas: ['personnel', 'statements'] },
  { key: 'resources', label: '자료', areas: ['files'] },
];
const areaGroup: Record<Area, string> = {
  work: '워크스페이스', chat: '채팅', settings: '학원 설정', files: '자료', students: '학사', attendance: '학사',
  learning: '학사', reports: '학사', admissions: 'CRM', consultations: 'CRM',
  billing: '재무', settlements: '재무', statements: '내 업무', personnel: '내 업무', inventory: '현장 운영', shuttle: '현장 운영',
};
const settingsGroups = [
  {
    label: '학원 운영',
    items: [
      { id: 'integrations', name: '외부 서비스 연동', Icon: Plug },
      { id: 'billing', name: '결제·수납', Icon: CreditCard },
      { id: 'guardians', name: '보호자 계정 연결', Icon: UsersRound },
    ],
  },
] as const;
const areaIcons = {
  inventory: BookOpen,
  shuttle: Bus,
  personnel: UsersRound,
  work: LayoutGrid, chat: MessageCircle, files: FolderOpen, students: UsersRound, attendance: BookOpenCheck,
  learning: BookOpenCheck, reports: BookOpenCheck, settlements: ReceiptText, statements: ReceiptText, admissions: Inbox, consultations: MessageSquareText, billing: ReceiptText, settings: Settings,
};

type Panel = 'workspace' | 'menu' | 'org' | 'global' | 'work' | 'notices' | 'profile' | 'audit' | null;
const modes = [
  { id: 'system', name: '시스템', Icon: Monitor },
  { id: 'light', name: '밝게', Icon: Sun },
  { id: 'night', name: '야간', Icon: Moon },
] as const;
const savedTheme = (actor: Actor): Theme => {
  try {
    const v = localStorage.getItem('staff-web-theme-' + actor);
    if (v === 'light' || v === 'system') return v;
  } catch {}
  return 'night';
};
let tabId: string;
const getTabId = () => (tabId ??= crypto.randomUUID());
const announceChange = (school = false) => {
  if (typeof BroadcastChannel !== 'undefined') {
    const ch = new BroadcastChannel(school ? 'staff-academic-auth' : 'staff-prototype');
    ch.postMessage({ sender: getTabId() });
    ch.close();
  }
};

export function Workspace({ school = false }: { school?: boolean }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <Entry school={school} />
    </QueryClientProvider>
  );
}
function sessionScope(s: Session) {
  return [s.actor, s.org, s.memberships.find((m) => m.id === s.org)?.role].join('/');
}
function Entry({ school }: { school: boolean }) {
  const [user, updateUser] = useState<Session | null>(null);
  const currentUser = useRef<Session | null>(null);
  const setUser = useCallback((next: Session | null) => {
    currentUser.current = next;
    updateUser(next);
  }, []);
  const [error, setError] = useState(false);
  const [resumeNotice, setResumeNotice] = useState<ToastNotice | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [showFilePreview, setShowFilePreview] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const cache = useQueryClient();
  useEffect(() => {
    let current = true,
      sequence = 0;
    const load = (resume = false) => {
      setError(false);
      const previous = currentUser.current;
      const request = ++sequence;
      const session = school
        ? api<SchoolSessionResponse>('/school/session')
        : api<Session>('/session').then((session) => ({ session, showFilePreview: false }));
      session
        .then(({ session: s, showFilePreview }) => {
          if (!current || request !== sequence || currentUser.current !== previous) return;
          setShowFilePreview(showFilePreview === true);
          if (!s) {
            cache.clear();
            setUser(null);
            setSignedOut(true);
            return;
          }
          const pathOrg = location.pathname.match(/^\/s\/([A-Za-z0-9_-]{1,24})\//)?.[1] as Org | undefined;
          const next = school && pathOrg && s.memberships.some((m) => m.id === pathOrg) ? { ...s, org: pathOrg } : s;
          const sameScope = previous && sessionScope(previous) === sessionScope(next);
          if (previous && !sameScope) cache.clear();
          setSignedOut(false);
          setResumeNotice(null);
          setUser(next);
          if (resume && sameScope) void cache.invalidateQueries({ queryKey: ['staff'] });
        })
        .catch((err) => {
          if (!current || request !== sequence || currentUser.current !== previous) return;
          if (resume && previous && !isAccessDenied(err)) {
            setResumeNotice({ message: '연결을 확인하지 못했습니다. 입력한 내용은 열려 있습니다.' });
            return;
          }
          cache.clear();
          setUser(null);
          if (school && err instanceof ApiError && err.status === 401) setSignedOut(true);
          else setError(true);
        });
    };
    load();
    const refresh = () => {
      if (document.visibilityState === 'visible') load(true);
    };
    const ch =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(school ? 'staff-academic-auth' : 'staff-prototype')
        : null;
    if (ch)
      ch.onmessage = (event) => {
        if (event.data?.sender !== getTabId()) {
          cache.clear();
          setUser(null);
          load();
        }
      };
    document.addEventListener('visibilitychange', refresh);
    const expire = () => {
      sequence++;
      cache.clear();
      setUser(null);
      setSignedOut(true);
    };
    if (school) window.addEventListener('staff-login-expired', expire);
    return () => {
      current = false;
      ch?.close();
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('staff-login-expired', expire);
    };
  }, [cache, school, attempt, setUser]);
  if (school && signedOut && !error && !user)
    return (
      <StaffLogin
        showFilePreview={showFilePreview}
        onLogin={() => {
          cache.clear();
          setSignedOut(false);
          setAttempt((n) => n + 1);
          announceChange(true);
        }}
      />
    );
  if (!user)
    return (
      <main className="boot">
        <Brand />
        <State
          title={error ? '직원 웹을 열지 못했습니다' : '직원 웹을 여는 중'}
          loading={!error}
          action={error ? '다시 시도' : undefined}
          onAction={() => location.reload()}
        />
      </main>
    );
  return (
    <Shell
      key={sessionScope(user)}
      user={user}
      setUser={setUser}
      resumeNotice={resumeNotice}
      school={school}
      onLogout={() => {
        cache.clear();
        setSignedOut(true);
        setUser(null);
        setAttempt((n) => n + 1);
        announceChange(true);
      }}
    />
  );
}

function Shell({
  user,
  setUser,
  resumeNotice,
  school,
  onLogout,
}: {
  user: Session;
  setUser: (u: Session) => void;
  resumeNotice: ToastNotice | null;
  school: boolean;
  onLogout: () => void;
}) {
  const role = user.memberships.find((m) => m.id === user.org)!;
  const landing = (roleName: string) => school ? (roleName === '운영 담당' ? 'students' : 'attendance') : 'work';
  const { route, go, closeFile, restore, animateSplit } = useNavigation(user.org, school, landing(role.role));
  const [navFolders, setNavFolders] = useState<Record<string, boolean>>({});
  const activeFolder = workspaceGroups.find((group) => group.areas.includes(route.area))?.key;
  useEffect(() => {
    if (activeFolder) setNavFolders((current) => ({ ...current, [activeFolder]: true }));
  }, [activeFolder, route.org, route.area, route.section]);
  const [panel, setPanel] = useState<Panel>(null);
  const opener = useRef('global');
  const returnToOpener = useRef(false);
  const settingsPage = route.area === 'settings';
  const modeState = settingsPage ? 'settings' : route.area === 'chat' ? 'chat' : 'workspace';
  const lastWorkspaceRoute = useRef<Route | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [savedNotice, setSavedNotice] = useState<ToastNotice | null>(null);
  useEffect(() => {
    if (resumeNotice) setSavedNotice(resumeNotice);
  }, [resumeNotice]);
  const [theme, setTheme] = useState<Theme>(() => savedTheme(user.actor));
  const [railPreference, setRailPreference] = useState<boolean | null>(() => {
    try {
      const stored = localStorage.getItem('staff-web-rail-' + user.actor);
      return stored === null ? null : stored === 'collapsed';
    } catch {
      return null;
    }
  });
  const [compactWidth, setCompactWidth] = useState(() => matchMedia('(max-width: 1199px)').matches);
  const [mobileWidth, setMobileWidth] = useState(() => matchMedia('(max-width: 767px)').matches);
  useEffect(() => {
    const media = matchMedia('(max-width: 1199px)');
    const mobile = matchMedia('(max-width: 767px)');
    const update = () => setCompactWidth(media.matches);
    const updateMobile = () => setMobileWidth(mobile.matches);
    media.addEventListener('change', update);
    mobile.addEventListener('change', updateMobile);
    return () => {
      media.removeEventListener('change', update);
      mobile.removeEventListener('change', updateMobile);
    };
  }, []);
  const collapsed = railPreference ?? compactWidth;
  const railFocus = useRef(false);
  function toggleRail() {
    railFocus.current = document.activeElement?.hasAttribute('data-rail-control') === true;
    setRailPreference(!collapsed);
    try {
      localStorage.setItem('staff-web-rail-' + user.actor, collapsed ? 'expanded' : 'collapsed');
    } catch {}
  }
  useLayoutEffect(() => {
    if (!railFocus.current) return;
    railFocus.current = false;
    const control = collapsed ? 'expand' : 'collapse';
    const visible = Array.from(document.querySelectorAll<HTMLButtonElement>(`[data-rail-control="${control}"]`))
      .find((element) => element.getClientRects().length > 0);
    visible?.focus({ preventScroll: true });
  }, [collapsed]);
  const cache = useQueryClient();
  const scope = sessionScope(user);
  const version = [scope, revision].join('/');
  const prefix = (school ? '/school/' : '/w/') + user.org;
  const allowed = route.org === user.org;
  const { data: space, error } = useResource<Space>(allowed && !busy ? prefix + '/space' : null, version, true);
  const loadingWorkspace = busy || (!space && !error);
  const hasPageHeader = loadingWorkspace
    ? !school && route.area === 'files'
    : !!space && (!school || space.areas.includes(route.area));
  const [readPending, setReadPending] = useState(false);
  const unread = space?.notices.filter((n) => !n.read).length ?? 0;
  const refresh = () => setRevision((n) => n + 1);
  const notify = (message: string) => {
    setSavedNotice({ message });
    return cache.invalidateQueries({ queryKey: ['staff'] });
  };
  const openPanel = useCallback((p: Panel, from: string) => {
    opener.current = from;
    setFeedback('');
    setPanel(p);
  }, []);
  const closePanel = () => {
    returnToOpener.current = true;
    setPanel(null);
  };
  useLayoutEffect(() => {
    if (panel || !returnToOpener.current) return;
    returnToOpener.current = false;
    document.querySelector<HTMLElement>('[data-focus="' + CSS.escape(opener.current) + '"]')?.focus();
  }, [panel]);
  useEffect(() => {
    setTheme(savedTheme(user.actor));
  }, [user.actor]);
  useTheme(theme);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !e.isComposing && space && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        openPanel('global', 'global');
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [space, openPanel]);
  useLayoutEffect(() => {
    if (space && !route.file && !panel && (!school || route.area === 'work' || route.area === 'chat' || route.area === 'settings'))
      restore();
  }, [space, route, panel, restore, school]);
  useEffect(() => {
    const destination = workspaceDestinations(route.area, school, role.role === '운영 담당')?.find((item) => item.section === route.section);
    const title = route.report ? billingReportTitle(route.report)
      : route.area === 'attendance' && route.section === 'schedule' ? '시간표 편성' : (destination || areas[route.area]).name;
    document.title = (allowed ? title : '조직 확인') + ' · 학원 CRM+ERP';
  }, [route.area, route.section, route.report, allowed, school, role.role]);
  const nav = (area: Area, folder = '', destination = '') => {
    setPanel(null);
    setFeedback('');
    const section = area === 'learning' && space?.assignedExams && !space.areas.includes('consultations') ? 'exams' : destination;
    go({ ...start(user.org, area, school), folder, section, ...(area === 'attendance' && section === 'schedule' ? { tab: 'rooms' } : {}) }, { from: opener.current });
  };
  const openFile = (id: string, from: string) => {
    setPanel(null);
    setFeedback('');
    go(
      { ...(route.area === 'files' && allowed ? route : start(user.org, 'files')), file: id },
      { from, replace: !!route.file },
    );
  };
  async function switchTo(kind: 'org' | 'actor', value: Org | Actor, target?: Route) {
    if (busy) return;
    if (school && !requestDraftLeave(() => void switchTo(kind, value, target))) {
      setPanel(null);
      return;
    }
    setBusy(true);
    setFeedback('');
    try {
      let next: Session;
      if (school) {
        if (kind !== 'org') return;
        await api('/school/' + value + '/space');
        next = { ...user, org: value as Org };
      } else next = await send<Session>(kind === 'org' ? '/session/org' : '/demo/actor', { [kind]: value });
      await cache.cancelQueries();
      cache.clear();
      setPanel(null);
      setSavedNotice(null);
      setUser(next);
      setTheme(savedTheme(next.actor));
      go(target ?? start(next.org, landing(next.memberships.find((m) => m.id === next.org)!.role), school), { replace: true });
      refresh();
      if (!school) announceChange();
    } catch {
      setFeedback('전환하지 못했습니다. 다시 선택해 주세요.');
    } finally {
      setBusy(false);
    }
  }
  async function signOut() {
    if (!requestDraftLeave(() => void signOut())) {
      setPanel(null);
      return;
    }
    setBusy(true);
    try {
      await send('/auth/sign-out', {});
      onLogout();
    } catch {
      setFeedback('로그아웃하지 못했습니다. 다시 시도해 주세요.');
      setBusy(false);
    }
  }
  async function updateNoticesOptimistic(
    endpoint: string,
    markRead: (notices: Notice[]) => Notice[],
  ): Promise<boolean> {
    if (readPending) return false;
    setReadPending(true);
    setFeedback('');
    const spaceKey = ['staff', version, prefix + '/space'];
    await cache.cancelQueries({ queryKey: spaceKey });
    const prevSpace = cache.getQueryData<Space>(spaceKey);
    cache.setQueryData<Space>(spaceKey, (prev) =>
      prev ? { ...prev, notices: markRead(prev.notices) } : prev,
    );
    try {
      await send(endpoint, {}, 'PUT');
      void cache.invalidateQueries({
        predicate: (q) =>
          Array.isArray(q.queryKey) &&
          q.queryKey[0] === 'staff' &&
          (q.queryKey[2] === prefix + '/space' || (!school && q.queryKey[2] === prefix + '/audit')),
      });
      return true;
    } catch {
      if (prevSpace !== undefined) cache.setQueryData(spaceKey, prevSpace);
      setFeedback('읽음 처리를 마치지 못했습니다. 다시 시도해 주세요.');
      return false;
    } finally {
      setReadPending(false);
    }
  }
  async function notice(item: Notice, from: string, open: boolean) {
    const ok = await updateNoticesOptimistic(prefix + '/notices/' + item.id + '/read', (list) =>
      list.map((n) => (n.id === item.id ? { ...n, read: true } : n)),
    );
    if (!ok) return;
    if (open && school) {
      setPanel(null);
      const target = item.targetArea && space?.areas.includes(item.targetArea) ? item.targetArea : 'work';
      go(
        target === 'work'
          ? start(user.org, 'work', true)
          : { ...start(user.org, target, true), selected: item.targetStudent ?? '', record: item.targetId ?? '' },
        { from },
      );
    } else if (open && item.file) openFile(item.file, from);
    else if (open) {
      setPanel(null);
      go(start(user.org, 'files'));
      setFeedback('공유가 종료되었습니다. 이용 가능한 폴더를 표시합니다.');
    }
  }
  async function readAllNotices() {
    if (!school) return;
    await updateNoticesOptimistic(prefix + '/notices/read-all', (list) =>
      list.map((n) => (n.read ? n : { ...n, read: true })),
    );
  }
  async function scenario(action: DemoCase) {
    try {
      await send(prefix + '/demo/case', { action });
      await cache.cancelQueries();
      cache.clear();
      setPanel(null);
      refresh();
      if (action !== 'fail-list') announceChange();
      setFeedback(
        {
          move: '가명 파일의 이름과 위치를 변경했습니다.',
          revoke: '현재 직원의 가명 파일 공유가 해제되었습니다.',
          'fail-list': '목록 조회 실패 사례를 적용했습니다.',
          reset: '현재 조직의 시안 데이터를 복원했습니다.',
        }[action],
      );
    } catch {
      setFeedback('사례를 적용하지 못했습니다. 다시 시도해 주세요.');
    }
  }
  function workspaceBadge() {
    return (
      <button
        className="sidebar-foot"
        data-focus="workspace-info"
        aria-label="워크스페이스 정보"
        title="워크스페이스 정보"
        onClick={() =>
          openPanel('workspace', document.querySelector('dialog[open]') ? 'menu' : 'workspace-info')
        }
      >
        <span className="foot-icon">
          <ShieldCheck size={17} />
        </span>
        <span>
          {role.name}
          <small>{role.role} · 가명 데이터</small>
        </span>
      </button>
    );
  }
  const canSettings = !!space?.areas.includes('settings');
  const onWorkOverview = school && route.area === 'work';
  useLayoutEffect(() => {
    if (!allowed || !space?.areas.includes(route.area)) return;
    if (modeState === 'workspace' && !onWorkOverview) {
      lastWorkspaceRoute.current = route;
      return;
    }
    const saved = history.state?.drawerReturn;
    if (saved?.scope === scope && saved.route?.org === user.org && saved.route.area !== 'chat' &&
        saved.route.area !== 'settings' && (!school || saved.route.area !== 'work') && space.areas.includes(saved.route.area)) {
      lastWorkspaceRoute.current = saved.route;
    } else if (lastWorkspaceRoute.current) {
      history.replaceState({ ...history.state, drawerReturn: { scope, route: lastWorkspaceRoute.current } }, '');
    }
  }, [allowed, modeState, onWorkOverview, route, school, scope, space, user.org]);
  function switchMode(target: 'workspace' | 'chat' | 'settings') {
    setPanel(null);
    if (target === modeState && !onWorkOverview) return;
    if (target === 'workspace') {
      const previous = lastWorkspaceRoute.current;
      go(previous && previous.org === user.org && space?.areas.includes(previous.area)
        ? previous : start(user.org, landing(role.role), school), { replace: true, from: 'mode-home' });
    } else {
      nav(target);
    }
  }
  const activeTab = modeState === 'settings' ? 'settings' : modeState === 'chat' ? 'chat' : 'home';
  const modeContent = useRef<HTMLDivElement>(null);
  const lastMode = useRef(modeState);
  useLayoutEffect(() => {
    const previous = lastMode.current;
    lastMode.current = modeState;
    if (previous === modeState || mobileWidth || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const order = ['workspace', 'chat', 'settings'];
    const offset = order.indexOf(modeState) > order.indexOf(previous) ? 8 : -8;
    const animation = modeContent.current?.animate(
      [{ opacity: 0, transform: `translateX(${offset}px)` }, { opacity: 1, transform: 'translateX(0)' }],
      { duration: 180, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    );
    return () => animation?.cancel();
  }, [modeState, mobileWidth]);
  function modeSwitcher() {
    return (
      <div className="nav-mode-switcher" role="group" aria-label="사이드바 모드">
        <button
          type="button"
          data-mode-tab="home"
          data-focus="mode-home"
          data-name="홈"
          data-active={activeTab === 'home'}
          aria-label="홈"
          title="홈"
          aria-pressed={activeTab === 'home'}
          onClick={() => switchMode('workspace')}
        >
          <HomeIcon size={15} aria-hidden />
          <span>홈</span>
        </button>
        {space?.areas.includes('chat') && <button
          type="button"
          data-mode-tab="chat"
          data-name="채팅"
          data-active={activeTab === 'chat'}
          aria-label="채팅"
          title="채팅"
          aria-pressed={activeTab === 'chat'}
          onClick={() => switchMode('chat')}
        >
          <MessageCircle size={15} aria-hidden />
          <span>채팅</span>
        </button>}
        {canSettings && (
          <button
            type="button"
            data-mode-tab="settings"
            data-name={areas.settings.name}
            data-active={activeTab === 'settings'}
            aria-label="설정"
            title={areas.settings.name}
            aria-pressed={activeTab === 'settings'}
            onClick={() => switchMode('settings')}
          >
            <Settings size={15} aria-hidden />
            <span>설정</span>
          </button>
        )}
      </div>
    );
  }
  function menuItems(drawer = false) {
    if (modeState === 'settings') {
      return (
        <nav className="nav-items settings-nav" aria-label="학원 설정 메뉴">
          {settingsGroups.map((group) => (
            <div key={group.label} className="workspace-group" role="group" aria-label={group.label}>
              <div className="nav-group-label" aria-hidden>{group.label}</div>
              {group.items.map(({ id, name, Icon }) => {
                const active = settingsPage && (route.section || 'integrations') === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-label={name}
                    title={name}
                    data-name={name}
                    data-focus={'settings-' + id}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      setPanel(null);
                      setFeedback('');
                      if (active) return;
                      go(
                        { ...start(user.org, 'settings', true), section: id === 'integrations' ? '' : id },
                        { from: 'settings-' + id },
                      );
                    }}
                  >
                    <Icon size={15} aria-hidden />
                    <span>{name}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
      );
    }
    if (modeState === 'chat') {
      return (
        <nav className="nav-items chat-nav" aria-label="채팅 메뉴">
          <div className="workspace-group" role="group" aria-label="대화">
            <div className="nav-group-label" aria-hidden>대화</div>
            <button type="button" aria-current="page" aria-label="새 대화" title="새 대화" data-name="새 대화" onClick={() => setPanel(null)}>
              <MessageCircle size={15} aria-hidden /><span>새 대화</span>
            </button>
          </div>
          <div className="workspace-group" role="group" aria-label="멘션 · DM">
            <div className="nav-group-label" aria-hidden>멘션 · DM</div>
            <p className="sidebar-chat-empty">도착한 멘션이나 직접 메시지가 없습니다.</p>
            {unread > 0 && (
              <button
                type="button"
                className="sidebar-chat-action"
                onClick={() => openPanel('notices', drawer ? 'menu' : 'notices')}
              >
                <Inbox size={15} aria-hidden />
                <span>알림 보기</span>
                <span className="nav-badge" aria-hidden="true">{unread}</span>
              </button>
            )}
          </div>
        </nav>
      );
    }
    return (
      <>
        <nav className="nav-items workspace-tree" aria-label="업무">
          {space?.areas.includes('work') && <button type="button" className="nav-overview" data-name="업무 목록"
            aria-current={route.area === 'work' ? 'page' : undefined} onClick={() => nav('work')}>
            <LayoutGrid size={15} aria-hidden /><span>업무 목록</span>
          </button>}
          {workspaceGroups.map((group) => {
            const visible = group.areas.filter((id) => space?.areas.includes(id) || (id === 'files' && school && space));
            const expanded = navFolders[group.key] ?? (activeFolder === group.key || group.key === 'crm' || group.key === 'academic');
            if (!visible.length) return null;
            const branchId = 'workspace-branch-' + (drawer ? 'drawer-' : 'rail-') + group.key;
            return (
              <div key={group.label} className="workspace-group" role="group" aria-label={group.label}>
                <button type="button" className="workspace-folder" aria-expanded={expanded} aria-controls={branchId}
                  data-active-branch={activeFolder === group.key || undefined}
                  onClick={() => setNavFolders((current) => ({ ...current, [group.key]: !expanded }))}>
                  <ChevronRight size={13} aria-hidden /><span>{group.label}</span>
                </button>
                <div className="workspace-children" id={branchId} hidden={!expanded}>
                {visible.map((id) => {
                  if (id === 'files' && school) return <a key={id} className="nav-link" href={'/w/' + user.org + '/files/'} title={areas.files.name}>
                    <FolderOpen size={15} aria-hidden /><span>{areas.files.name}</span>
                  </a>;
                  const destinations = workspaceDestinations(id, school, role.role === '운영 담당');
                  if (destinations) return destinations.map(({ section, name, Icon }) => (
                    <button key={id + '/' + section} type="button" title={name} aria-label={name} data-name={name}
                      aria-current={route.area === id && (id === 'attendance'
                        ? (route.section === 'schedule') === (section === 'schedule')
                        : route.section === section) ? 'page' : undefined}
                      onClick={() => nav(id, '', section)}>
                      <Icon size={15} aria-hidden /><span>{name}</span>
                    </button>
                  ));
                  const Icon = areaIcons[id];
                  const name = workspaceAreaName(id, !!space?.assignedExams && !space.areas.includes('consultations'));
                  return (
                    <button
                      type="button"
                      key={id}
                      aria-label={name}
                      title={name}
                      data-name={name}
                      aria-current={route.area === id ? 'page' : undefined}
                      onClick={() => nav(id)}
                    >
                      <Icon size={15} aria-hidden /><span>{name}</span>
                    </button>
                  );
                })}
                </div>
              </div>
            );
          })}
        </nav>
        {!school && !!space?.folders.length && (
          <div className="nav-shortcuts">
            <div className="nav-group-label">폴더 바로가기</div>
            {space.folders
              .filter((f) => !f.parent)
              .map((f) => (
                <button key={f.id} title={f.name} onClick={() => nav('files', f.id)}>
                  <Folder size={16} />
                  <span>{f.name}</span>
                </button>
              ))}
          </div>
        )}
        {!school && (
          <a className="workspace-link" href="/" title="학사 업무로">
            <BookOpenCheck size={17} /> <span>학사 업무로</span>
          </a>
        )}
      </>
    );
  }
  const activeGroup = allowed && space?.areas.includes(route.area) ? areaGroup[route.area] : undefined;
  const orgControl =
    user.memberships.length > 1 ? (
      <button className="org-button" data-focus="org" onClick={() => openPanel('org', 'org')}>
        <span className="org-initial">{user.org}</span>
        <span className="org-name">{role.name}</span>
        <ChevronDown size={13} />
      </button>
    ) : (
      <span className="org-button">
        <span className="org-initial">{user.org}</span>
        <span className="org-name">{role.name}</span>
      </span>
    );
  const searchTrigger = (
    <button
      className="global-trigger"
      data-focus="global"
      aria-label="전체 검색"
      title="전체 검색 (⌘/Ctrl + K)"
      onClick={() => openPanel('global', 'global')}
    >
      <Search size={15} />
      <span>전체 검색</span>
      <kbd>⌘K</kbd>
    </button>
  );
  const accountTools = (
    <div className="account-tools">
      <button
        className="icon-button bell"
        data-focus="notices"
        aria-label={'알림, 읽지 않음 ' + unread + '건'}
        title={'알림, 읽지 않음 ' + unread + '건'}
        onClick={() => openPanel('notices', 'notices')}
      >
        <Inbox size={16} aria-hidden />
        {unread > 0 && <i />}
      </button>
      <button
        className="avatar"
        data-focus="profile"
        aria-label="내 프로필"
        title={user.name}
        onClick={() => openPanel('profile', 'profile')}
      >
        {user.name.slice(-2)}
      </button>
    </div>
  );
  return (
    <ToastContext.Provider value={setSavedNotice}>
      <PageGroupContext.Provider value={activeGroup}>
      <SidebarExpandContext.Provider value={collapsed && !mobileWidth ? toggleRail : null}>
        <a className="skip" href="#main">
          본문으로 이동
        </a>
        <div className="shell" data-rail-collapsed={collapsed} data-rail-motion={railPreference !== null || undefined}>
          <aside className="sidebar" id="workspace-sidebar" data-mode={modeState}>
            <div className="sidebar-top">
              {!mobileWidth && <div className="sidebar-org-control">{orgControl}</div>}
              <div className="sidebar-top-actions">
                {!mobileWidth && (
                  <button
                    type="button"
                    className="icon-button sidebar-inbox-button"
                    data-focus="notices"
                    aria-label={'알림, 읽지 않음 ' + unread + '건'}
                    title={'알림, 읽지 않음 ' + unread + '건'}
                    onClick={() => openPanel('notices', 'notices')}
                  >
                    <Inbox size={15} aria-hidden />
                    {unread > 0 && (
                      <span className="inbox-badge" aria-hidden="true">
                        {unread > 99 ? '99+' : unread}
                      </span>
                    )}
                  </button>
                )}
                {!mobileWidth && !collapsed && <SidebarToggle expanded onClick={toggleRail} />}
              </div>
            </div>
            {!mobileWidth && <div className="sidebar-search">{searchTrigger}</div>}
            {!mobileWidth && modeSwitcher()}
            <div className="sidebar-mode-content" ref={modeContent}>{menuItems(false)}</div>
            {!mobileWidth && (
              <div className="sidebar-bottom">
                <button
                  type="button"
                  className="sidebar-user"
                  data-focus="profile"
                  aria-label="내 프로필"
                  title={user.name}
                  onClick={() => openPanel('profile', 'profile')}
                >
                  <span className="avatar" aria-hidden="true">
                    {user.name.slice(-2)}
                  </span>
                  <span className="sidebar-user-meta">
                    <strong>{user.name}</strong>
                    <small>{role.role}</small>
                  </span>
                </button>
                <button
                  type="button"
                  className="icon-button workspace-info-trigger"
                  data-focus="workspace-info"
                  aria-label="워크스페이스 정보"
                  title="워크스페이스 정보"
                  onClick={() => openPanel('workspace', 'workspace-info')}
                >
                  <ShieldCheck size={15} aria-hidden />
                </button>
              </div>
            )}
          </aside>
          <div className="workspace-inset">
            {mobileWidth && (
              <header className="appbar">
                <button
                  className="icon-button menu-trigger"
                  data-focus="menu"
                  aria-label="업무 메뉴 열기"
                  onClick={() => openPanel('menu', 'menu')}
                >
                  <Menu size={19} />
                </button>
                {orgControl}
                <div className="utilities">
                  {searchTrigger}
                  {accountTools}
                </div>
              </header>
            )}
            <main id="main" className="content">
            {collapsed && !mobileWidth && (!allowed || !hasPageHeader) && (
              <header className="rail-expand-fallback"><SidebarExpand /></header>
            )}
            {feedback && !panel && (
              <p className="feedback" role="status">
                {feedback}
              </p>
            )}
            {!allowed ? (
              <State kind="denied"
                title="현재 조직에서 열 수 없는 주소입니다"
                action={
                  user.memberships.some((m) => m.id === route.org)
                    ? '학원 ' + route.org + ' 열기'
                    : '업무 목록으로'
                }
                onAction={() =>
                  user.memberships.some((m) => m.id === route.org)
                    ? void switchTo('org', route.org, route)
                    : nav('work')
                }
              />
            ) : loadingWorkspace ? (
              school ? <PendingWorkspace route={route} label={busy ? '조직 정보를 확인하는 중' : '자료를 읽는 중'} />
                : route.area === 'files' ? <PendingFiles open={!!route.file} label={busy ? '조직 정보를 확인하는 중' : '자료를 읽는 중'} />
                : <State title={busy ? '조직 정보를 확인하는 중' : '자료를 읽는 중'} loading />
            ) : error && !space ? (
              <State kind="error" title="자료를 불러오지 못했습니다" action="다시 시도" onAction={refresh} />
            ) : (
              space &&
              (school ? (
                !space.areas.includes(route.area) ? (
                  <State kind="denied" title="이 업무를 열 수 없습니다" action="업무 목록으로" onAction={() => nav('work')} />
                ) : route.area === 'settings' ? (
                  <AcademySettings key={scope} scope={scope} prefix={prefix} version={version} route={route} animateSplit={animateSplit} />
                ) : route.area === 'chat' ? (
                  <div className="school-page chat-page">
                    <PageHeading title="새 대화" />
                    <div className="chat-welcome">
                      <MessageCircle size={28} aria-hidden />
                      <h2>업무 에이전트</h2>
                      <p>이 학원에는 아직 대화 서비스가 연결되지 않았습니다.</p>
                    </div>
                  </div>
                ) : route.area === 'learning' && (route.section === 'exams' || !space.areas.includes('consultations')) ? (
                  space.assignedExams
                    ? <LevelTestsWork key={scope} {...{ prefix, version, route, go, restore }} assigned />
                    : <State title="배정된 입학 시험이 없습니다" action="수업별 출결로" onAction={() => nav('attendance')} />
                ) : route.area === 'learning' ? (
                  <LearningWork key={scope} openExams={space.assignedExams ? () => go({ ...start(route.org, 'learning', true), section: 'exams' }, { from: 'assigned-exams' }) : undefined} prefix={prefix} version={version} lesson={route.selected} initialItem={route.record} onLesson={(selected) => go({ ...route, selected, record: '' })}/>
                ) : route.area === 'reports' ? (
                  <LearningReports key={scope} {...{ prefix, version, restore }}
                    student={route.selected} report={route.record}
                    onStudent={(selected, record = '') =>
                      go({ ...route, selected, record }, record ? { from: 'learning-report-' + record } : { edit: true })
                    }
                  />
                ) : route.area === 'shuttle' ? (
                  <ShuttlePage key={scope} {...{prefix,version,route,go}} operator={role.role === '운영 담당'} />
                ) : route.area === 'inventory' ? (
                  <TextbookStockWork key={scope} {...{prefix,version,route,go,restore,notify}}/>
                ) : route.area === 'settlements' ? (
                  <SettlementWork key={scope} prefix={prefix} version={version} sourceId={route.record}/>
                ) : route.area === 'personnel' ? (
                  <PersonnelWork key={scope} {...{prefix,version,route,go,restore}}/>
                ) : route.area === 'statements' ? (
                  <SettlementMine key={scope} prefix={prefix} version={version}/>
                ) : route.area === 'admissions' ? (
                  <AdmissionsWork key={scope} prefix={prefix} version={version} route={route} go={go} restore={restore} />
                ) : route.area === 'billing' && route.section === 'registers' ? (
                  <OperatingRegistersWork key={scope} {...{prefix,version,route,go,restore,notify}}/>
                ) : route.area === 'billing' && route.section === 'rates' ? (
                  <RatePolicyDesk key={scope} {...{prefix,version,route,go,restore,notify}}/>
                ) : route.area === 'billing' && route.section === 'bank' ? (
                  <BankReconciliationWork key={scope} {...{prefix,version,route,go,restore,notify}}/>
                ) : route.area === 'billing' && ['ledger','suppliers'].includes(route.section) ? (
                  <FinanceLedgerWork key={scope+route.section} {...{prefix,version,route,go,restore,notify}} />
                ) : route.area === 'billing' ? (
                  <BillingWork
                    key={user.org}
                    prefix={prefix}
                    version={version}
                    route={route}
                    go={go}
                    restore={restore}
                    notify={notify}
                    animateSplit={animateSplit}
                  />
                ) : route.area === 'consultations' && route.section ? (
                  role.role !== '운영 담당' ? <State kind="denied" title="이 업무를 열 수 없습니다" action="상담 목록으로" onAction={() => nav('consultations')} />
                    : route.section === 'continuity'
                      ? <EnrollmentOperations key={scope} {...{ prefix, version, route, go, restore, notify }} />
                      : <AcademicRequestsDesk key={scope} org={route.org} {...{ version, route, go, restore }} />
                ) : route.area === 'consultations' ? (
                  <ConsultationWork
                    key={user.org}
                    canOpenBilling={space.areas.includes('billing')}
                    prefix={prefix}
                    version={version}
                    route={route}
                    go={go}
                    restore={restore}
                    notify={notify}
                  />
                ) : route.area === 'work' ? (
                  <SchoolHome
                    areas={space.areas}
                    prefix={prefix}
                    version={version}
                    org={user.org}
                    go={go}
                    route={route}
                    restore={restore}
                  />
                ) : route.area === 'students' && route.section === 'register' ? (
                  role.role === '운영 담당'
                    ? <StudentRegisterDesk key={scope} {...{ prefix, version, route, go, restore, notify }} />
                    : <State kind="denied" title="이 대장을 열 수 없습니다" action="학생 목록으로" onAction={() => nav('students')} />
                ) : route.area === 'students' ? (
                  <Students
                    prefix={prefix}
                    version={version}
                    route={route}
                    go={go}
                    restore={restore}
                    operator={role.role === '운영 담당'} canLearn={space.areas.includes('learning')}
                  />
                ) : (
                  <Attendance prefix={prefix} version={version} route={route} go={go} restore={restore}
                    operator={role.role === '운영 담당'} notify={notify} shuttleAvailable={space.areas.includes('shuttle')} />
                )
              ) : route.area === 'work' ? (
                <Home
                  space={space}
                  openFiles={() => nav('files')}
                  openFile={(f, from) => openFile(f.id, from)}
                  findWork={() => openPanel('work', 'work-search')}
                  showNotices={() => openPanel('notices', 'home-notices')}
                  openNotice={(n, from) => void notice(n, from, true)}
                />
              ) : (
                <Files
                  space={space}
                  route={route}
                  go={go}
                  close={closeFile}
                  restore={restore}
                  version={version}
                  refresh={refresh}
                />
              ))
            )}
          </main>
        </div>
      </div>
      </SidebarExpandContext.Provider>
      </PageGroupContext.Provider>
      <Toast notice={savedNotice} />
      <DialogLayer key={user.org} value={panel}>
        {(shown) => (
          <>
            {shown === 'menu' && (
              <Modal dismissOnBackdrop closePlacement="header" title="업무 메뉴" onClose={closePanel} className="drawer nav-drawer">
                {modeSwitcher()}
                {menuItems(true)}
                {workspaceBadge()}
              </Modal>
            )}
            {shown === 'workspace' && (
              <Modal dismissOnBackdrop closePlacement="header" title="워크스페이스 정보" onClose={closePanel}>
                <dl className="workspace-info">
                  <dt>현재 조직</dt>
                  <dd>{role.name}</dd>
                  <dt>내 업무 권한</dt>
                  <dd>{role.role}</dd>
                  <dt>이용 가능 업무</dt>
                  <dd>{space?.areas.map((id) => areas[id].name).join(' · ')}</dd>
                  <dt>데이터 환경</dt>
                  <dd>가명 데이터</dd>
                </dl>
                {space?.areas.includes('settings') && (
                  <button className="button" onClick={() => nav('settings')}>
                    학원 설정 열기
                  </button>
                )}
                {user.memberships.length > 1 && (
                  <button className="button" onClick={() => setPanel('org')}>
                    조직 전환
                  </button>
                )}
              </Modal>
            )}
            {shown === 'org' && (
              <Modal dismissOnBackdrop closePlacement="header" title="조직 전환" onClose={closePanel}>
                {user.memberships.map((m) => (
                  <button
                    key={m.id}
                    className="choice-row"
                    disabled={busy}
                    onClick={() => (m.id === user.org ? closePanel() : void switchTo('org', m.id))}
                  >
                    <span className="org-initial">{m.id}</span>
                    <span>
                      {m.name}
                      <small>{m.role}</small>
                    </span>
                    {m.id === user.org && <Check />}
                  </button>
                ))}
                {feedback && <p role="status">{feedback}</p>}
              </Modal>
            )}
            {(shown === 'global' || shown === 'work') && space && (
              <Palette
                scope={shown === 'work' ? 'work' : 'all'}
                space={space}
                version={version}
                close={closePanel}
                openArea={(area, section) => nav(area, '', section)}
                operator={role.role === '운영 담당'}
                openFile={(id) => openFile(id, opener.current)}
                school={school}
                openStudent={(id) => {
                  setPanel(null);
                  go(
                    { ...start(user.org, 'students', true), selected: id },
                    { from: opener.current, target: 'student-heading' },
                  );
                }}
                openConsultation={(student, id) => {
                  setPanel(null);
                  go(
                    { ...start(user.org, 'consultations', true), selected: student, record: id },
                    { from: opener.current, target: 'work-detail' },
                  );
                }}
                openInvoice={(student, id) => {
                  setPanel(null);
                  go(
                    { ...start(user.org, 'billing', true), selected: student, record: id },
                    { from: opener.current, target: 'work-detail' },
                  );
                }}
                profile={() => setPanel('profile')}
              />
            )}
            {shown === 'notices' && (
              <Modal dismissOnBackdrop closePlacement="header" title="알림" onClose={closePanel} className="drawer">
                {school && unread > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '0 4px 6px' }}>
                    <button
                      type="button"
                      className="text-button"
                      disabled={readPending}
                      onClick={() => void readAllNotices()}
                    >
                      모두 읽음
                    </button>
                  </div>
                )}
                {space?.notices.length === 0 && <State title="알림이 없습니다" />}
                {space?.notices.map((n) => (
                  <div className="notice-row" key={n.id}>
                    <button onClick={() => void notice(n, 'notices', true)} disabled={readPending}>
                      <i className={!n.read ? 'unread' : ''} />
                      <span>
                        {n.title}
                        <small>
                          {n.file
                            ? folderName(
                                space.folders,
                                space.files.find((f) => f.id === n.file)?.parent ?? '',
                              ) + ' · '
                            : ''}
                          {dateLabel(n.date)}
                        </small>
                      </span>
                      <ChevronRight size={14} />
                    </button>
                    {!n.read && (
                      <button
                        className="text-button"
                        disabled={readPending}
                        onClick={() => void notice(n, 'notices', false)}
                      >
                        읽음 처리
                      </button>
                    )}
                  </div>
                ))}
                {feedback && <p role="status">{feedback}</p>}
              </Modal>
            )}
            {shown === 'profile' && (
              <Modal dismissOnBackdrop closePlacement="header" title="내 프로필" onClose={closePanel} className="drawer">
                <div className="profile-person">
                  <CircleUserRound size={34} />
                  <span>
                    <strong>{user.name}</strong>
                    <small>
                      {role.name} · {role.role}
                    </small>
                  </span>
                </div>
                <fieldset>
                  <legend>화면 테마</legend>
                  <div className="theme-choices">
                    {modes.map(({ id, name, Icon }) => (
                      <label key={id}>
                        <input
                          type="radio"
                          name="theme"
                          value={id}
                          checked={theme === id}
                          onChange={() => {
                            setTheme(id);
                            try {
                              localStorage.setItem('staff-web-theme-' + user.actor, id);
                            } catch {}
                          }}
                        />
                        <Icon size={16} />
                        {name}
                      </label>
                    ))}
                  </div>
                </fieldset>
                {!school && user.actor === 'M1' && user.org === 'A' && (
                  <button className="choice-row" onClick={() => setPanel('audit')}>
                    <ShieldCheck size={18} />
                    변경 이력
                    <ChevronRight size={15} />
                  </button>
                )}
                {school ? (
                  <button className="choice-row" disabled={busy} onClick={() => void signOut()}>
                    <LogOut size={17} />
                    로그아웃
                  </button>
                ) : (
                  <details className="demo">
                    <summary>가명 시나리오</summary>
                    <div className="select-label">
                      시안 계정
                      <StaffSelect
                        name="demo-actor"
                        label="시안 계정"
                        value={user.actor}
                        disabled={busy}
                        onChange={(value) => void switchTo('actor', value as Actor)}
                        options={[
                          { value: 'M1', label: '윤서진 · 학원 A/B' },
                          { value: 'T1', label: '한도윤 · 학원 A' },
                        ]}
                      />
                    </div>
                    {user.org === 'A' && (
                      <>
                        {user.actor === 'M1' && (
                          <button onClick={() => void scenario('move')}>
                            폴더 가의 독해 자료 이동·이름 변경
                          </button>
                        )}
                        <button onClick={() => void scenario('revoke')}>
                          현재 직원의 해당 독해 자료 공유 해제
                        </button>
                      </>
                    )}
                    <button onClick={() => void scenario('fail-list')}>다음 목록 조회 실패</button>
                    {user.actor === 'M1' && (
                      <button onClick={() => void scenario('reset')}>현재 조직 사례 초기화</button>
                    )}
                  </details>
                )}
                {feedback && <p role="status">{feedback}</p>}
              </Modal>
            )}
            {shown === 'audit' && <Audit prefix={prefix} version={version} close={closePanel} />}
          </>
        )}
      </DialogLayer>
    </ToastContext.Provider>
  );
}
function Audit({ prefix, version, close }: { prefix: string; version: string; close: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const { data, error } = useResource<AuditEntry[]>(prefix + '/audit', version + attempt);
  const fieldNames: Record<string, string> = {
    name: '파일명',
    parent: '상위 폴더 ID',
    actor: '직원',
    active: '공유',
    notice_id: '알림 ID',
  };
  const fields = (value: Record<string, unknown> | null) =>
    value
      ? Object.entries(value)
          .map(([k, v]) => (fieldNames[k] ?? k) + ' ' + (typeof v === 'boolean' ? (v ? '허용' : '해제') : v))
          .join(' · ')
      : '—';
  return (
    <Modal dismissOnBackdrop closePlacement="header" title="변경 이력" onClose={close} className="drawer">
      {!data ? (
        <State
          title={error ? '이력을 불러오지 못했습니다' : '이력을 읽는 중'}
          action={error ? '다시 시도' : undefined}
          onAction={() => setAttempt((x) => x + 1)}
        />
      ) : data.length === 0 ? (
        <State title="기록된 변경이 없습니다" />
      ) : (
        data.map((e) => (
          <article className="audit-row" key={e.id}>
            <strong>
              {
                { files: '자료 정보', grants: '자료 공유', reads: '알림 읽음', originals: '원본 열기 요청' }[
                  e.entity
                ]
              }{' '}
              · {e.target}
            </strong>
            <small>
              {dateLabel(e.at, true)} · {e.actor}
            </small>
            {e.entity !== 'originals' && (
              <dl>
                <dt>변경 전</dt>
                <dd>{fields(e.before_value)}</dd>
                <dt>변경 후</dt>
                <dd>{fields(e.after_value)}</dd>
              </dl>
            )}
            <small>요청 ID {e.request_id}</small>
          </article>
        ))
      )}
    </Modal>
  );
}
