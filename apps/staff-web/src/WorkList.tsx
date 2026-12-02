import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import { PageHeading } from './PageHeading';
import { StaffSearchField } from './StaffSearchField';
import { ListLoadStatus, ListSkeleton } from './ListLoading';
import type { StudentRow } from '../shared/school';
import { isAccessDenied, useResource } from './api';
import { urlFor, type Navigate, type Route } from './navigation';
import { State } from './ui';

export interface WorkProps {
  prefix: string;
  version: string;
  route: Route;
  go: Navigate;
  restore: (deferMissing?: boolean) => void;
  notify: (message: string) => void | Promise<void>;
}
export interface ResultPage<T> {
  rows: T[];
  more: boolean;
}

export function closeWork(route: Route, go: Navigate) {
  if (
    history.state?.fromOrg === route.org &&
    history.state?.fromArea === route.area &&
    (history.state?.fromWorkList || history.state?.fromAcademicList)
  ) {
    history.back();
  } else {
    const prefixes: Partial<Record<Route['area'], string>> = { billing: 'invoice-', consultations: 'consult-', admissions: 'inquiry-' };
    const target =
      route.record && route.record !== 'new'
        ? (prefixes[route.area] ?? '') + route.record
        : route.area === 'students'
          ? 'register-student'
          : 'work-create';
    go({ ...route, selected: '', record: '', full: false }, { replace: true, target });
  }
}

export function RecordLink({
  to,
  go,
  from,
  children,
  label,
  target = 'work-detail',
  className,
}: {
  to: Route;
  go: Navigate;
  from: string;
  children: ReactNode;
  label?: string;
  target?: string;
  className?: string;
}) {
  return (
    <a
      href={urlFor(to)}
      className={className ?? 'record-link'}
      data-focus={from}
      aria-label={label}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        go(to, { from, target });
      }}
    >
      {children}
    </a>
  );
}

export function WorkList({
  route,
  go,
  restore,
  title,
  createLabel,
  searchLabel,
  searchPlaceholder = searchLabel,
  searchFocus,
  ready,
  fetching,
  error,
  retry,
  empty,
  emptyAction,
  illustratedEmpty,
  more,
  filters,
  metrics,
  headingTools,
  headerActions,
  searchTools,
  savedViews,
  footer,
  children,
}: Omit<WorkProps, 'notify'> & {
  title: string;
  createLabel: string;
  searchLabel: string;
  searchPlaceholder?: string;
  searchFocus?: string;
  ready: boolean;
  fetching: boolean;
  error: Error | null;
  retry: () => void;
  empty: string | null;
  emptyAction?: { label: string; run: () => void };
  illustratedEmpty?: boolean;
  more: boolean;
  filters?: ReactNode;
  metrics?: ReactNode;
  headingTools?: ReactNode;
  headerActions?: ReactNode;
  searchTools?: ReactNode;
  savedViews?: ReactNode;
  footer?: ReactNode;
  children: ReactNode | ((status: ReactNode) => ReactNode);
}) {
  useLayoutEffect(() => {
    if (!route.record) restore(!ready && !error);
  }, [ready, error, route, restore]);
  const newFocus = 'work-create';
  const openCreate = () =>
    go({ ...route, selected: '', record: 'new', full: false }, { from: newFocus, target: 'create-student' });
  const status = isAccessDenied(error) ? (
    <State kind="denied" title="이 목록의 열람 권한이 필요합니다" />
  ) : error ? (
    <State kind="error" title="목록을 열 수 없습니다" action="다시 시도" onAction={retry} />
  ) : !ready ? (
    <ListSkeleton />
  ) : empty ? (
    <State illustrated={illustratedEmpty} title={empty} action={emptyAction?.label} onAction={emptyAction?.run} />
  ) : null;
  const search = (
    <StaffSearchField
      label={searchLabel}
      placeholder={searchPlaceholder}
      focusKey={searchFocus}
      value={route.q}
      onChange={(q) => go({ ...route, q, page: 1 }, { edit: true })}
    />
  );
  const showPaging = route.page > 1 || more;
  const paging = showPaging && (
    <div className="work-paging">
      <button
        className="text-button"
        disabled={route.page === 1}
        onClick={() => go({ ...route, page: route.page - 1 })}
      >
        이전
      </button>
      <span>{route.page}페이지</span>
      <button
        className="text-button"
        disabled={!more}
        onClick={() => go({ ...route, page: route.page + 1 })}
      >
        다음
      </button>
    </div>
  );
  return (
    <div className="school-page work-page sheet-page">
      <PageHeading tools={headingTools} title={title} status={<ListLoadStatus fetching={fetching} ready={ready} />}>
        <div className="work-header-actions" data-toolbar-controls>
          {headerActions}
          <button
            className="primary"
            data-focus={newFocus}
            disabled={route.record === 'new'}
            onClick={openCreate}
          >
            <Plus size={14} />
            {createLabel}
          </button>
        </div>
      </PageHeading>
      {metrics}
      <section className="work-list sheet-surface" aria-label={title + ' 목록'} aria-busy={fetching}>
        <div className="list-tools">
          {searchTools || savedViews ? (
            <div className="work-query">
              {search}
              <div className="work-query-tools" data-toolbar-controls>
                {searchTools}
                {savedViews}
              </div>
            </div>
          ) : (
            search
          )}
          {filters}
        </div>
        {typeof children === 'function' ? children(status) : (status ?? children)}
        {(footer || paging) && (
          <div className="sheet-footer">
            {footer}
            {paging}
          </div>
        )}
      </section>
    </div>
  );
}

export function DraftStudentHeading({
  label,
  subject,
  change,
  disabled,
  focusKey,
}: {
  label: string;
  subject: string;
  change: () => void;
  disabled: boolean;
  focusKey?: string;
}) {
  return (
    <div className="draft-student-heading">
      <div>
        <span>{label}</span>
        <h3>{subject}</h3>
      </div>
      <button
        type="button"
        className="text-button"
        disabled={disabled}
        data-focus={focusKey}
        onClick={change}
      >
        학생 변경
      </button>
    </div>
  );
}

export function StudentChoiceStep({
  prefix,
  version,
  select,
  cancel,
}: {
  prefix: string;
  version: string;
  select: (id: string) => void;
  cancel: () => void;
}) {
  const [q, setQ] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const list = useResource<StudentRow[]>(prefix + '/students?q=' + encodeURIComponent(q), version);
  return (
    <div className="student-choice-step">
      <div className="list-heading-line">
        <h3>학생 선택</h3>
        <ListLoadStatus fetching={list.loading} ready={!!list.data} />
      </div>
      <StaffSearchField
        label="학생 이름 또는 학번"
        placeholder="이름 또는 학번 검색"
        value={q}
        onChange={setQ}
        focusKey="create-student"
        inputRef={input}
        initial
      />
      <div className="work-students" aria-busy={list.loading}>
        {list.error ? (
          <State kind="error" title="학생 목록을 열 수 없습니다" action="다시 시도" onAction={() => void list.refetch()} />
        ) : !list.data ? (
          <ListSkeleton />
        ) : !list.data.length ? (
          <State title="찾은 학생이 없습니다" action={q ? '검색어 지우기' : undefined} onAction={() => {
            setQ('');
            input.current?.focus();
          }} />
        ) : (
          list.data.map((s) => (
            <button key={s.id} className="student-link" onClick={() => select(s.id)}>
              <span>
                <strong>{s.name}</strong>
                <small>
                  {s.id} · {s.campus}
                </small>
              </span>
              <ChevronRight size={15} />
            </button>
          ))
        )}
      </div>
      <div className="consult-actions">
        <button type="button" className="button" onClick={cancel}>
          취소
        </button>
      </div>
    </div>
  );
}
