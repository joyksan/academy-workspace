import { AttendanceDeviceReview } from './AttendanceDeviceReview';
import { dayLabel, RosterPendingRows, RosterSummary } from './RosterSummary';
import { RecordMetaGrid, RecordTabs } from './RecordPanel';
import { RecordWorkspace } from './RecordWorkspace';
import { useEffect, useLayoutEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  Package,
  UsersRound,
  MessageSquareText,
  ReceiptText,
  Plus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { Area, Org } from '../shared/contracts';
import { seoulDay } from '../shared/school';
import type { LessonDay, LessonRow, Roster, StudentDetail, StudentRow, StudentTimelineKind } from '../shared/school';
import { ApiError, apiResponse, isAccessDenied, resourceCachePolicy, useResource } from './api';
import { DataSheet, SheetFillerCell, type DataSheetColumn } from './DataSheet';
import { PageHeading } from './PageHeading';
import { StaffCalendar } from './StaffCalendar';
import { TeacherToday } from './PortalStaff';
import { LearningStudentWork } from './LearningWork';
import { LessonSchedule } from './LessonSchedule';
import { MakeupDesk } from './MakeupDesk';
import { StudentIdentity } from './StudentIdentity';
import { StudentRegistration } from './StudentRegistration';
import { GuardianEnd } from './GuardianEnd';
import { StaffSearchField } from './StaffSearchField';
import { SavedViews } from './SavedViews';
import { RecordSkeleton, ListLoadStatus, ListSkeleton } from './ListLoading';
import { PanelCloseButton } from './WorkFrame';
import { AttendanceGrid, Status } from './AttendanceGrid';
import { BillingSummary } from './BillingWork';
import { ConsultationSection } from './ConsultationSection';
import { canReturnCrossArea, start, urlFor } from './navigation';
import type { Navigate, Route } from './navigation';
import { dateLabel, State } from './ui';

interface PageProps {
  prefix: string;
  version: string;
  route: Route;
  go: Navigate;
}
interface ListProps extends PageProps {
  restore: (deferMissing?: boolean) => void;
}
const availableDay = (lessons: { day: string }[]) =>
  lessons.find((l) => l.day === seoulDay())?.day || lessons[0]?.day || seoulDay();
function LoadState({
  error,
  retry,
  label,
}: {
  error: Error | null | undefined;
  retry: () => void;
  label: string;
}) {
  const denied = error instanceof ApiError && (error.status === 403 || error.status === 404);
  return (
    <State
      kind={denied ? 'denied' : 'error'}
      title={
        denied ? '이 기록을 열 수 없습니다' : error ? label + ' 조회에 실패했습니다' : label + ' 불러오는 중'
      }
      loading={!error}
      action={error ? '다시 시도' : undefined}
      onAction={retry}
    />
  );
}
function backFromDetail(route: Route, go: Navigate) {
  if (history.state?.fromOrg === route.org) history.back();
  else go({ ...route, selected: '' }, { replace: true, target: 'heading' });
}
function closeAcademicPanel(route: Route, go: Navigate) {
  if (
    history.state?.fromAcademicList &&
    history.state.fromOrg === route.org &&
    history.state.fromArea === route.area
  ) {
    history.back();
    return;
  }
  const row = (route.area === 'attendance' ? 'lesson-' : 'student-') + route.selected;
  go({ ...route, selected: '' }, { replace: true, target: row });
}

function StudentTimelineSection({
  timeline,
  filter,
  onFilter,
}: {
  timeline: NonNullable<StudentDetail['timeline']>;
  filter: 'all' | StudentTimelineKind;
  onFilter: (kind: 'all' | StudentTimelineKind) => void;
}) {
  const kindLabels: Record<StudentTimelineKind, string> = {
    registration: '학적·보호자',
    attendance: '출결',
    consultation: '상담',
    billing: '청구',
    notice: '안내',
  };
  const kinds: StudentTimelineKind[] = ['registration', 'attendance', 'consultation', 'billing', 'notice'];
  const counts = new Map<StudentTimelineKind, number>();
  for (const item of timeline) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
  const filtered = filter === 'all' ? timeline : timeline.filter((e) => e.kind === filter);
  return (
    <section aria-label="활동·변경 이력">
      <h3>
        <ShieldCheck size={16} />
        활동·변경 이력
      </h3>
      <div className="timeline-filters" role="group" aria-label="이력 분류 필터">
        <button type="button" aria-pressed={filter === 'all'} onClick={() => onFilter('all')}>
          전체 <span>{timeline.length}</span>
        </button>
        {kinds.map((kind) => (
          <button key={kind} type="button" aria-pressed={filter === kind} onClick={() => onFilter(kind)}>
            {kindLabels[kind]} <span>{counts.get(kind) ?? 0}</span>
          </button>
        ))}
      </div>
      {filtered.length ? (
        <ol className="audit-timeline">
          {filtered.map((ev) => (
            <li key={ev.id}>
              <div className="timeline-entry-head">
                <span className="timeline-badge" data-kind={ev.kind}>
                  {kindLabels[ev.kind]}
                </span>
                <b>{ev.actor}</b>
                <span aria-hidden="true">·</span>
                <span>{ev.summary}</span>
              </div>
              <small>
                {dateLabel(ev.at, true)}
                {ev.detail ? ' · ' + ev.detail : ''}
              </small>
            </li>
          ))}
        </ol>
      ) : (
        <p className="empty-line">
          {timeline.length ? '선택한 분류의 이력이 없습니다.' : '변경 이력이 없습니다.'}
        </p>
      )}
    </section>
  );
}

function AcademicPanelActions({
  title,
  back,
  refresh,
  close,
  status,
}: {
  title: string;
  back: () => void;
  refresh: () => void;
  close: () => void;
  status: ReactNode;
}) {
  return (
    <div className="section-heading">
      <div className="frame-title-group">
        <button type="button" className="text-button academic-back" onClick={back}>
          <ArrowLeft size={15} />
          돌아가기
        </button>
        <span className="panel-title">{title}</span>
      </div>
      <div className="school-panel-actions">
        {status}
        <button
          type="button"
          className="icon-button"
          aria-label={title + ' 새로고침'}
          title={title + ' 새로고침'}
          onClick={refresh}
        >
          <RefreshCw size={16} aria-hidden />
        </button>
        <PanelCloseButton title={title} close={close} className="icon-button" />
      </div>
    </div>
  );
}
function AcademicTable({
  label,
  columns,
  busy,
  pending,
  message,
  empty,
  children,
}: {
  label: string;
  columns: DataSheetColumn[];
  busy: boolean;
  pending: boolean;
  message?: ReactNode;
  empty?: ReactNode;
  children: ReactNode;
}) {
  return (
    <DataSheet
      columns={columns}
      tableClassName="academic-table"
      tableLabel={label}
      tableBusy={busy}
      pending={pending}
      bodyState={empty}
      afterTable={message}
    >
      {children}
    </DataSheet>
  );
}

function openAcademicRow(event: MouseEvent<HTMLTableRowElement>) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || window.getSelection()?.toString())
    return;
  if (event.target instanceof Element && !event.target.closest('a, button'))
    event.currentTarget.querySelector<HTMLElement>('a, button')?.click();
}
function LessonButton({ row, open }: { row: LessonRow; open: () => void }) {
  return (
    <button
      className="lesson-link"
      data-focus={'lesson-' + row.id}
      onClick={open}
    >
      <time>{row.startsAt}</time>
      <span>
        <strong>{row.name}</strong>
        <small>
          {row.campus} · {row.kind} 수업
        </small>
      </span>
      <span className={'lesson-count' + (row.total > 0 && row.marked === row.total ? ' done' : '')}>
        {row.marked}/{row.total}
      </span>
      <ChevronRight size={16} />
    </button>
  );
}
export function SchoolHome({
  prefix,
  version,
  route,
  go,
  org,
  restore,
  areas,
}: ListProps & { org: Org; areas: Area[] }) {
  const lessons = useResource<LessonRow[]>(prefix + '/lessons', version);
  const students = useResource<{ total: number }>(prefix + '/student-count', version);
  useLayoutEffect(() => {
    restore(!lessons.data && !lessons.error);
  }, [lessons.data, lessons.error, restore]);
  const day = availableDay(lessons.data ?? []);
  const teacher = areas.includes('statements');
  const today = day === seoulDay();
  const items = lessons.data?.filter((row) => row.day === day) ?? [];
  const pending = items.filter((row) => row.marked < row.total);
  const groups = [
    { title: '출결 미기록', rows: pending, key: 'pending' },
    { title: '그 외 수업', rows: items.filter((row) => row.marked >= row.total), key: 'other' },
  ];
  const missing = items.reduce((sum, row) => sum + Math.max(0, row.total - row.marked), 0);
  const open = (lesson?: LessonRow, from = 'start-attendance') =>
    go(
      { ...start(org, 'attendance', true), day, selected: lesson?.id ?? '' },
      { from, target: lesson ? 'roster-heading' : 'heading' },
    );
  const shortcuts = [
    { id: 'students', label: '학생 목록', hint: '학생·수강 기록', Icon: UsersRound },
    { id: 'consultations', label: '상담 목록', hint: '상담 기록·후속 연락', Icon: MessageSquareText },
    { id: 'billing', label: '청구 목록', hint: '청구·수납·환불', Icon: ReceiptText },
    { id: 'inventory', label: '교재 재고', hint: '가용 수량·보관 위치', Icon: Package },
  ] as const;
  return (
    <div className="school-page overview-page">
      <PageHeading title="업무 목록" status={<ListLoadStatus fetching={lessons.loading} ready={!!lessons.data} />} />
      <div className="work-overview">
        <div className="work-overview-main">
          <div className="work-overview-intro">
            <div>
              <p className="work-overview-date"><CalendarDays size={15} aria-hidden />{dayLabel(seoulDay())}</p>
              <h2>{teacher ? '내 수업' : today ? '오늘의 수업' : '최근 수업 일정'}</h2>
              {!today && lessons.data && <p className="muted">출결부 바로가기에는 {dayLabel(day)} 수업이 표시됩니다.</p>}
            </div>
            {areas.includes('attendance') && <button className={pending.length ? 'primary' : 'button'} data-focus="start-attendance"
              disabled={!items.length || !!lessons.error} onClick={() => open(pending[0] ?? items[0])}>
              출결부 열기 <ArrowRight size={15} aria-hidden />
            </button>}
          </div>
          {teacher ? <TeacherToday org={org} version={version}/> :
            <section className="work-queue" aria-label="수업 현황" aria-busy={lessons.loading}>
              <div className="work-queue-bar">
                <span>{lessons.data && !lessons.error ? <><strong>{items.length}회 수업</strong><span>출결 미기록 {missing}건</span></> : '수업 일정'}</span>
                <button className="text-button" data-focus="schedule-all"
                  onClick={() => go({ ...start(route.org, 'attendance', true), day }, { from: 'schedule-all' })}>
                  출결 목록 <ArrowUpRight size={14} aria-hidden />
                </button>
              </div>
              {lessons.error ? <LoadState label="수업 일정" error={lessons.error} retry={() => void lessons.refetch()} /> :
                !lessons.data ? <ListSkeleton /> : !items.length ? <State title="예정된 수업이 없습니다" /> :
                  groups.filter((group) => group.rows.length).map((group) => (
                    <section key={group.key} className="work-queue-group" aria-labelledby={'queue-' + group.key}>
                      <h3 id={'queue-' + group.key}>{group.title} <span>{group.rows.length}</span></h3>
                      {group.rows.map((row) => <LessonButton key={row.id} row={row} open={() => open(row, 'lesson-' + row.id)} />)}
                    </section>
                  ))}
            </section>}
        </div>
        <nav className="work-shortcuts" aria-labelledby="shortcuts-title">
          <h2 id="shortcuts-title">업무 바로가기</h2>
          <div className="shortcut-items">
            {shortcuts.filter(({ id }) => areas.includes(id)).map(({ id, label, hint, Icon }) => (
              <button key={id} data-focus={'shortcut-' + id}
                onClick={() => go(start(org, id, true), { from: 'shortcut-' + id })}>
                <Icon size={16} aria-hidden />
                <span><strong>{label}</strong><small>{id === 'students' && students.data && !students.error ? students.data.total + '명 · ' : ''}{hint}</small></span>
                <ChevronRight size={14} aria-hidden />
              </button>
            ))}
          </div>
        </nav>
      </div>
    </div>
  );
}

export function Students({
  canLearn,
  prefix,
  version,
  route,
  go,
  restore,
  operator,
}: ListProps & { operator: boolean; canLearn:boolean }) {
  const query = new URLSearchParams(route.q ? { q: route.q } : {});
  const suffix = query.size ? '?' + query : '';
  const path = prefix + '/students' + suffix;
  const list = useInfiniteQuery({
    queryKey: ['staff', version, path, 'pages'],
    initialPageParam: '' as string,
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams(query);
      if (pageParam) params.set('cursor', pageParam);
      const response = await apiResponse(prefix + '/students' + (params.size ? '?' + params : ''), { signal });
      return { rows: (await response.json()) as StudentRow[], next: response.headers.get('X-Next-Cursor') };
    },
    getNextPageParam: (last) => last.next ?? undefined,
    retry: false,
    refetchOnWindowFocus: false,
    ...resourceCachePolicy(path),
  });
  const count = useResource<{ total: number }>(prefix + '/student-count' + suffix, version);
  const error = list.isFetchNextPageError && !isAccessDenied(list.error) ? null : list.error;
  const rows = useMemo(() => {
    if (error || !list.data) return null;
    return [...new Map(list.data.pages.flatMap((page) => page.rows.map((student) => [student.id, student] as const))).values()];
  }, [error, list.data]);
  const canFetchMore = !!list.hasNextPage && !list.isFetching;
  const creating = operator && route.record === 'new';
  const fullRegistration = creating && route.full;
  useLayoutEffect(() => {
    if (!route.selected && !creating) restore(!rows && !error);
  }, [rows, error, route, creating, restore]);
  const open = (s: StudentRow) =>
    go({ ...route, selected: s.id, record: '', tab: '', full: false }, { replace: creating, from: 'student-' + s.id, target: 'student-heading' });
  return (
    <div className="school-page sheet-page">
      {!fullRegistration && (
        <PageHeading title="학생" status={<ListLoadStatus fetching={list.isFetching} ready={!!rows} />}>
          {operator && <button className="primary" data-focus="register-student" disabled={creating}
            onClick={() => go({ ...route, selected: '', record: 'new', tab: '', full: false }, { from: 'register-student', target: 'register-name' })}>
            <Plus size={14} aria-hidden />학생 등록
          </button>}
        </PageHeading>
      )}
      <RecordWorkspace route={route} open={!!route.selected || creating} full={fullRegistration}>
        <section className="school-list sheet-surface" aria-label="학생 목록" data-split-pane="list">
          <div className="list-tools academic-view-tools" data-toolbar-controls>
            <StaffSearchField
              label="학생 이름 또는 학번"
              placeholder="이름 또는 학번 검색"
              focusKey="student-list-search"
              value={route.q}
              onChange={(q) => go({ ...route, q, selected: '' }, { edit: true })}
            />
            <span className="academic-count">학생 {rows && count.data ? count.data.total + '명' : '—'}</span>
            {operator && <button type="button" className="button" data-focus="register-desk"
              onClick={() => go({ ...start(route.org, 'students', true), section: 'register' }, { from: 'register-desk' })}>
              수강생 대장
            </button>}
            <SavedViews key={version} {...{ prefix, version, route, go, operator }} />
          </div>
          <AcademicTable
            label="학생 명부"
            columns={[
              { key: 'student', label: '학생', width: 180, sticky: 'primary' },
              { key: 'id', label: '학번', width: 96 },
              { key: 'campus', label: '캠퍼스', width: 120 },
              { key: 'classes', label: '수강 반', width: 280 },
            ]}
            busy={list.isFetching}
            pending={list.isFetching && !rows}
            message={error ? <LoadState label="학생 목록" error={error} retry={() => void list.refetch()} /> : null}
            empty={rows?.length === 0 ? (
              <State
                illustrated
                title={route.q ? '찾은 학생이 없습니다' : '표시할 학생이 없습니다'}
                message={route.q ? '이름이나 학번을 다시 확인하거나 검색 조건을 지워 보세요.' : undefined}
                action={route.q ? '검색 조건 지우기' : operator ? '첫 학생 등록' : undefined}
                onAction={
                  route.q
                    ? () => go({ ...route, q: '', selected: '' }, { target: 'student-list-search' })
                    : operator
                      ? () => go({ ...route, selected: '', record: 'new', full: false }, { from: 'register-student', target: 'register-name' })
                      : undefined
                }
              />
            ) : null}
          >
            {rows?.map((s) => (
              <tr key={s.id} onClick={openAcademicRow} data-selected={s.id === route.selected}>
                <td className="sheet-sticky-primary">
                  <a
                    href={urlFor({ ...route, selected: s.id, record: '', full: false })}
                    className="student-link register-link"
                    data-focus={'student-' + s.id}
                    aria-label={s.name + ' ' + s.id + ' 학생 상세'}
                    aria-current={s.id === route.selected ? 'true' : undefined}
                    onClick={(e) => {
                      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                      e.preventDefault();
                      open(s);
                    }}
                  >
                    <strong>{s.name}</strong>
                  </a>
                </td>
                <td>{s.id}</td>
                <td>{s.campus}</td>
                <td>{s.classes.join(' · ') || '수강 반 없음'}</td>
                <SheetFillerCell />
              </tr>
            ))}
          </AcademicTable>
          {rows && (list.hasNextPage || list.data!.pages.length > 1 || count.error) && (
            <div className="sheet-footer student-paging">
              {count.error && <button type="button" className="text-button" onClick={() => void count.refetch()}>학생 수 다시 조회</button>}
              {(list.hasNextPage || list.data!.pages.length > 1) && (
                <button type="button" className="text-button" aria-disabled={!canFetchMore}
                  onClick={() => { if (canFetchMore) void list.fetchNextPage(); }}>
                  {list.isFetchingNextPage ? '학생을 불러오는 중' : list.isFetchNextPageError ? '다음 학생 다시 조회' : list.hasNextPage ? '학생 더 보기' : '모든 학생을 불러왔습니다'}
                </button>
              )}
            </div>
          )}
        </section>
        {creating && <StudentRegistration key={version} {...{ prefix, version, route, go, restore }} />}
        {!creating && route.selected && (
          <StudentPanel
            key={route.org + route.selected}
            prefix={prefix}
            version={version}
            id={route.selected}
            tab={route.tab}
            onTab={(nextTab) => go({ ...route, tab: nextTab === 'overview' ? '' : nextTab }, { edit: true })}
            go={go}
            org={route.org}
            operator={operator} canLearn={canLearn}
            restore={restore}
            crossOrigin={canReturnCrossArea(route)}
            back={() => backFromDetail(route, go)}
            close={() => closeAcademicPanel(route, go)}
          />
        )}
      </RecordWorkspace>
    </div>
  );
}
function StudentPanel({
  canLearn,
  prefix,
  version,
  id,
  tab,
  onTab,
  go,
  org,
  operator,
  restore,
  crossOrigin,
  back,
  close,
}: {
  prefix: string;
  version: string;
  id: string;
  tab: string;
  onTab: (next: string) => void;
  go: Navigate;
  org: Org;
  operator: boolean;
  restore: (deferMissing?: boolean) => void;
  canLearn: boolean;
  crossOrigin: boolean;
  back: () => void;
  close: () => void;
}) {
  const today = seoulDay();
  const [asOf, setAsOf] = useState(today);
  const [timelineFilter, setTimelineFilter] = useState<'all' | StudentTimelineKind>('all');
  useEffect(() => {
    setTimelineFilter('all');
  }, [id]);
  const cache = useQueryClient();
  const studentPath = prefix + '/students/' + encodeURIComponent(id);
  const endpoint = studentPath + '?asOf=';
  const detail = useResource<StudentDetail>(endpoint + today, version);
  const refresh = () =>
    cache.invalidateQueries({
      predicate: ({ queryKey: [, scope, path] }) =>
        scope === version &&
        typeof path === 'string' &&
        (path.startsWith(endpoint) || path.startsWith(studentPath + '/')),
    });
  const historical = operator && asOf !== today;
  const past = useResource<StudentDetail>(historical && detail.data ? endpoint + asOf : null, version);
  const relations = historical ? past : detail;
  const denied = past.error instanceof ApiError && [403, 404].includes(past.error.status);
  const student = denied ? undefined : detail.data;
  const timeline = student?.timeline ?? null;
  const tabs = [
    { id: 'overview', label: '개요' },
    { id: 'attendance', label: '출결', count: student?.attendance.length },
    { id: 'consultations', label: '상담' },
    ...(canLearn ? [{ id: 'learning', label: '학습 기록' }] : []),
    ...(operator ? [{ id: 'billing', label: '청구' }] : []),
    ...(timeline ? [{ id: 'history', label: '이력', count: timeline.length }] : []),
  ];
  const activeTab = tabs.some((item) => item.id === tab) ? tab : 'overview';
  useLayoutEffect(() => {
    if (student || detail.error) restore(!!student);
  }, [student, detail.error, restore]);
  return (
    <article className={'school-detail' + (crossOrigin ? ' cross-origin' : '')} aria-label="학생 상세" data-split-pane="detail">
      <AcademicPanelActions
        title="학생 상세"
        back={back}
        close={close}
        refresh={() => void refresh()}
        status={<ListLoadStatus fetching={detail.loading || past.loading} ready={!!student} />}
      />
      <div aria-busy={detail.loading || past.loading}>
        {!student ? (
          denied || detail.error ? (
            <LoadState
              label="학생 상세"
              error={denied ? past.error : detail.error}
              retry={() => void refresh()}
            />
          ) : (
            <><StudentIdentity /><RecordSkeleton /></>
          )
        ) : (
          <>
            <StudentIdentity student={student} />
            <RecordTabs label="학생 상세 탭" tabs={tabs} active={activeTab} onChange={onTab} />
            <div
              role="tabpanel"
              id={'record-tabpanel-' + activeTab}
              aria-labelledby={'record-tab-' + activeTab}
              className="record-tab-panel"
            >
              {activeTab === 'overview' && (
                <>
                  <RecordMetaGrid
                    items={[
                      { label: '학번', value: student.id },
                      { label: '캠퍼스', value: student.campus },
                      { label: '수강 반', value: student.classes.join(' · ') || '수강 반 없음' },
                      {
                        label: '최근 출결',
                        value: student.attendance[0] ? (
                          <>
                            <span>
                              {student.attendance[0].name} · {dayLabel(student.attendance[0].day)}
                            </span>
                            <Status value={student.attendance[0].status} />
                          </>
                        ) : (
                          '기록 없음'
                        ),
                      },
                    ]}
                  />
                  {operator && <button type="button" className="text-button" data-focus="student-enrollment"
                    onClick={() => go({ ...start(org, 'consultations', true), section: 'continuity', record: id }, { from: 'student-enrollment' })}>
                    수강·상담 인계
                  </button>}
                  <section>
                    <div className="section-heading">
                      <h3>보호자 관계</h3>
                      {operator && (
                        <div className="asof">
                          기준일 <StaffCalendar label="보호자 기준일" value={asOf} onChange={setAsOf} />
                        </div>
                      )}
                    </div>
                    {!relations.data ? (
                      <LoadState
                        label="보호자 관계"
                        error={relations.error}
                        retry={() => void relations.refetch()}
                      />
                    ) : relations.data.guardians.length ? (
                      relations.data.guardians.map((g) => (
                        <div className="guardian-line" key={g.id}>
                          <strong>{g.name}</strong>
                          <small>
                            {[g.learning ? '학습 열람' : '', g.billing ? '청구 수신' : '']
                              .filter(Boolean)
                              .join(' · ') || '권한 없음'}
                            {g.endsOn && ' · ' + g.endsOn + '부터 종료'}
                          </small>
                          {operator && !historical && <GuardianEnd guardian={g} student={student.name}
                            path={studentPath} refresh={() => { void cache.invalidateQueries({
                              predicate: ({queryKey: [,scope,path]}) => scope === version && typeof path === 'string' && path.startsWith(prefix + '/'),
                            }); }} />}
                        </div>
                      ))
                    ) : (
                      <p className="empty-line">이 날짜에 유효한 보호자 관계가 없습니다.</p>
                    )}
                  </section>
                </>
              )}
              {activeTab === 'attendance' && (
                <section>
                  <h3>출결 기록</h3>
                  {student.attendance.length ? (
                    student.attendance.map((a) => (
                      <div key={a.lesson} className="guardian-line">
                        <span>
                          {a.name}
                          <small>{dayLabel(a.day)}</small>
                        </span>
                        <Status value={a.status} />
                      </div>
                    ))
                  ) : (
                    <p className="empty-line">기록된 출결이 없습니다.</p>
                  )}
                </section>
              )}
              {activeTab === 'consultations' && (
                <ConsultationSection
                  path={prefix + '/students/' + encodeURIComponent(id) + '/consultations'}
                  scope={version}
                  subject={student.name + ' (' + student.id + ')'}
                  org={org}
                  student={id}
                  go={go}
                  restore={restore}
                />
              )}
              {activeTab === 'learning' && <><LearningStudentWork prefix={prefix} version={version} student={id}/>
                {operator && <button className="button" onClick={()=>go({...start(org,'reports',true),selected:id})}>학습 리포트 열기</button>}</>}
              {activeTab === 'billing' && operator && (
                <BillingSummary
                  path={prefix + '/students/' + encodeURIComponent(id) + '/billing'}
                  scope={version}
                  go={go}
                  restore={restore}
                  org={org}
                  student={id}
                />
              )}
              {activeTab === 'history' && timeline && (
                <>
                  {student.inquiries.map((entry) => <button className="text-button" key={entry.id}
                    onClick={() => go({...start(org,'admissions',true),record:entry.id})}>
                    입학 문의 열기 · {entry.course}
                  </button>)}
                <StudentTimelineSection
                  timeline={timeline}
                  filter={timelineFilter}
                  onFilter={setTimelineFilter}
                /></>
              )}
            </div>
          </>
        )}
      </div>
    </article>
  );
}

export function Attendance(props: ListProps & { operator: boolean; notify: (message: string) => void; shuttleAvailable:boolean }) {
  if (props.route.section === 'makeup') {
    return props.operator && props.route.selected ? <MakeupDesk key={props.version + props.route.selected} {...props} /> :
      <State kind="denied" title="보강 명부를 열 수 없습니다" action="수업별 출결로" onAction={() =>
        props.go({ ...props.route, selected: '', record: '', section: '', full: false }, { replace: true })} />;
  }
  if (props.route.section === 'schedule') {
    return props.operator ? <LessonSchedule key={props.version} {...props} /> :
      <State kind="denied" title="시간표 편성 권한이 없습니다" action="수업별 출결로" onAction={() =>
        props.go({ ...props.route, selected: '', section: '', record: '', full: false }, { replace: true })} />;
  }
  return <AttendanceList {...props} />;
}
function AttendanceList({ prefix, version, route, go, restore, operator, shuttleAvailable }: ListProps & { operator: boolean; shuttleAvailable:boolean }) {
  const days = useResource<LessonDay[]>(prefix + '/lesson-days', version);
  const roster = useResource<Roster>(route.selected ? prefix + '/lessons/' + encodeURIComponent(route.selected) : null, version);
  const actualDay = roster.data?.lesson.day;
  const resolvingLesson = !!route.selected && !actualDay && !roster.error;
  const day = actualDay || route.day || (days.data && !resolvingLesson ? availableDay(days.data) : '');
  const list = useResource<LessonRow[]>(day ? prefix + '/lessons?day=' + day : null, version);
  const lessonCounts = useMemo(() => new Map(days.data?.map(({ day, total }) => [day, total])), [days.data]);
  const dayLessons = days.data && list.data;
  const knownDays = Array.from(lessonCounts.keys()).filter((date) => (lessonCounts.get(date) ?? 0) > 0).sort();
  const otherDay = knownDays.find((date) => date > day) ?? knownDays.findLast((date) => date < day);
  const error = days.error || list.error;
  const loading = days.loading || list.loading || (!day && resolvingLesson);
  useLayoutEffect(() => {
    if (actualDay && route.day !== actualDay) go({ ...route, day: actualDay }, { edit: true });
  }, [actualDay, route, go]);
  useLayoutEffect(() => {
    if (!route.selected) restore(!dayLessons && !error);
  }, [dayLessons, error, route, restore]);
  return (
    <div className="school-page sheet-page">
      <PageHeading
        title="수업별 출결"
        status={<ListLoadStatus fetching={loading} ready={!!dayLessons} />}
      >
        <StaffCalendar
          label="수업일"
          focusKey="attendance-day"
          value={day}
          emptyLabel="수업일"
          disabled={!days.data || !day}
          lessonCounts={lessonCounts}
          onChange={(picked) => {
            if (picked !== day) go({ ...route, day: picked, selected: '' }, { edit: true });
          }}
        />
      </PageHeading>
      <RecordWorkspace route={route} open={!!route.selected}>
        <section className="school-list sheet-surface" aria-label="수업 목록" data-split-pane="list">
          <div className="list-caption academic-view-tools" data-toolbar-controls>
            수업 일정 <span className="academic-view-date">{day ? dayLabel(day) : '—'}</span>
            {operator && <button className="button" data-focus="schedule-desk" disabled={!days.data || !day} onClick={() =>
              go({ ...route, selected: '', record: '', section: 'schedule', full: false, day }, { from: 'schedule-desk' })}>
              시간표 편성
            </button>}
            {operator && <AttendanceDeviceReview prefix={prefix} version={version} refresh={()=>{
              if (route.selected) void roster.refetch();
              if (day) void list.refetch();
            }} />}
            {shuttleAvailable && <button type="button" className="button"
              onClick={()=>go({...route,area:'shuttle',day,selected:'',record:'',section:'',tab:'',full:false})}>셔틀 운행으로</button>}
            <SavedViews key={version} {...{ prefix, version, route, go, operator }} />
          </div>
          <AcademicTable
            label="수업별 출결 목록"
            columns={[
              { key: 'lesson', label: '시작 · 수업', width: 240, sticky: 'primary' },
              { key: 'campus', label: '캠퍼스', width: 120 },
              { key: 'kind', label: '구분', width: 100 },
              { key: 'marked', label: '출결 기록', width: 112, align: 'end' },
            ]}
            busy={loading}
            pending={loading && !dayLessons && !error}
            message={
              error ? (
                <LoadState label="수업" error={error} retry={() => {
                  if (days.error) void days.refetch();
                  if (list.error) void list.refetch();
                }} />
              ) : null
            }
            empty={!loading && !error && dayLessons?.length === 0 ? (
              <State
                illustrated
                title="이 날짜에 조회할 수업이 없습니다"
                message={otherDay ? '달력에서 다른 수업일도 선택할 수 있습니다.' : undefined}
                action={otherDay ? dayLabel(otherDay) + ' 수업 보기' : undefined}
                onAction={otherDay ? () =>
                  go({ ...route, day: otherDay, selected: '' }, { target: 'attendance-day' }) : undefined}
              />
            ) : null}
          >
            {dayLessons?.map((lesson) => (
              <tr key={lesson.id} onClick={openAcademicRow} data-selected={lesson.id === route.selected}>
                <td className="sheet-sticky-primary">
                  <button
                    type="button"
                    className="register-link attendance-lesson-link"
                    data-focus={'lesson-' + lesson.id}
                    aria-current={lesson.id === route.selected ? 'true' : undefined}
                    onClick={() =>
                      go(
                        { ...route, day, selected: lesson.id },
                        { from: 'lesson-' + lesson.id, target: 'roster-heading' },
                      )
                    }
                  >
                    <time>{lesson.startsAt}</time>
                    <span>
                      <strong>{lesson.name}</strong>
                    </span>
                  </button>
                </td>
                <td>{lesson.campus}</td>
                <td>{lesson.kind}</td>
                <td className="sheet-align-end">
                  <span
                    className={
                      'lesson-count' + (lesson.total > 0 && lesson.marked === lesson.total ? ' done' : '')
                    }
                  >
                    <span className="sr-only">기록 </span>
                    {lesson.marked} / {lesson.total}
                    <span className="sr-only">명</span>
                  </span>
                </td>
                <SheetFillerCell />
              </tr>
            ))}
          </AcademicTable>
        </section>
        {route.selected && (
          <RosterPanel
            key={route.org + route.selected}
            prefix={prefix}
            result={roster}
            lessonId={route.selected}
            openMakeup={operator ? () => go({ ...route, section: 'makeup', record: '', full: false }, { from: 'roster-makeup' }) : undefined}
            restore={restore}
            crossOrigin={canReturnCrossArea(route)}
            back={() => backFromDetail(route, go)}
            close={() => closeAcademicPanel({ ...route, day }, go)}
          />
        )}
      </RecordWorkspace>
    </div>
  );
}
function RosterPanel({
  prefix,
  result,
  lessonId,
  openMakeup,
  restore,
  crossOrigin,
  back,
  close,
}: {
  prefix: string;
  result: ReturnType<typeof useResource<Roster>>;
  lessonId: string;
  openMakeup?: () => void;
  restore: () => void;
  crossOrigin: boolean;
  back: () => void;
  close: () => void;
}) {
  const cache = useQueryClient();
  const refresh = () =>
    cache.invalidateQueries({
      predicate: (q) => typeof q.queryKey[2] === 'string' && q.queryKey[2].startsWith(prefix + '/'),
    });
  const data = result.data;
  useLayoutEffect(() => {
    if (data || result.error) restore();
  }, [data, result.error, restore]);
  return (
    <article className={'school-detail roster-detail' + (crossOrigin ? ' cross-origin' : '')} aria-label="수업 명부" data-split-pane="detail">
      <AcademicPanelActions
        title="수업 명부"
        back={back}
        close={close}
        refresh={() => void refresh()}
        status={<ListLoadStatus fetching={result.loading} ready={!!data} />}
      />
      <div aria-busy={result.loading}>
        {result.error ? (
          <LoadState label="수업 명부" error={result.error} retry={() => void result.refetch()} />
        ) : (
          <>
            <RosterSummary data={data} />
            {!data ? <RosterPendingRows /> : data.rows.length ? (
              <AttendanceGrid
                rows={data.rows}
                path={prefix + '/lessons/' + encodeURIComponent(lessonId) + '/attendance/'}
                refresh={refresh}
              />
            ) : (
              <State title="배정된 학생이 없습니다" />
            )}
            {data && openMakeup && <button type="button" className="button" data-focus="roster-makeup" onClick={openMakeup}>결석 보강</button>}
          </>
        )}
      </div>
    </article>
  );
}
