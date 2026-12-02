import { RecordWorkspace } from './RecordWorkspace';
import { SavedViews } from './SavedViews';
import { useLayoutEffect, useRef, useState } from 'react';
import { Tag } from 'lucide-react';
import {
  clearDeskFilters,
  deskParams,
  type DeskFilters,
  type DeskOverview,
  type DeskPage,
} from '../shared/consultations';
import { useResource } from './api';
import { ConsultationCategoryAction } from './ConsultationCategoryAction';
import { SelectionExport } from './SelectionExport';
import { ConsultationExport } from './ConsultationExport';
import { ConsultationPanel } from './ConsultationPanel';
import { ConsultationTable, type Selection } from './ConsultationTable';
import { DeskFiltersBar, DeskFilterSummary, DeskMetrics } from './ConsultationToolbar';
import { ConsultationTagForm, type ManageTags, type TagScope } from './ConsultationTags';
import { start } from './navigation';
import { StaffSelect } from './StaffSelect';
import { StaffPopover } from './StaffPopover';
import { WorkFrame } from './WorkFrame';
import { RecordLink, WorkList, type WorkProps } from './WorkList';
import { WorkBatchActions } from './WorkListControls';

interface TagSession extends TagScope {
  key: number;
  trigger: HTMLButtonElement;
  fromDetail: boolean;
}

export function ConsultationWork(props: WorkProps & { canOpenBilling: boolean }) {
  const { route, prefix, version } = props;
  const base = prefix + '/consultations',
    query = deskParams(route.consult, route.q, route.page).toString();
  const list = useResource<DeskPage>(base + '?' + query, version);
  const metrics = useResource<DeskOverview>(base + '/overview', version);
  const listBox = useRef<HTMLDivElement>(null);
  const open = !!route.record;
  const [tagging, setTagging] = useState<TagSession | null>(null);
  const [bulkFull, setBulkFull] = useState(false);
  const tagSequence = useRef(0);
  const tagAnchor = useRef<HTMLButtonElement | null>(null);
  const tagBusy = useRef(false);
  const manage: ManageTags = (scope, trigger) => {
    tagAnchor.current = trigger;
    tagBusy.current = false;
    if (!scope.subject) setBulkFull(false);
    setTagging({
      ...scope,
      key: ++tagSequence.current,
      trigger,
      fromDetail: !!trigger.closest('.desk-panel'),
    });
  };
  useLayoutEffect(() => {
    tagSequence.current++;
    setTagging(null);
    setBulkFull(false);
  }, [route.record, query]);
  function closeTags(session: TagSession, restore = true, force = false) {
    if (session.key !== tagSequence.current || (!force && tagBusy.current)) return;
    const id = session.records[0]?.id;
    setTagging(null);
    setBulkFull(false);
    if (!restore) return;
    requestAnimationFrame(() => {
      if (document.querySelector('dialog[open]') || !listBox.current) return;
      const fallback =
        (session.fromDetail ? document.querySelector<HTMLElement>('[data-focus="detail-tags"]') : null) ??
        listBox.current.querySelector<HTMLElement>('[data-focus="consult-' + id + '"]') ??
        listBox.current.querySelector<HTMLElement>('input[type="search"]');
      (session.trigger.isConnected ? session.trigger : fallback)?.focus({ preventScroll: true });
    });
  }
  useLayoutEffect(() => {
    if (open && !listBox.current?.getClientRects().length) window.scrollTo(0, 0);
  }, [open, route.full, route.record]);
  const bulkTagging = tagging && !tagging.subject ? tagging : null;
  const popoverTagging = tagging && tagging.subject ? tagging : null;
  return (
    <RecordWorkspace route={route} open={open || !!bulkTagging} full={bulkTagging ? bulkFull : route.full}>
      <div ref={listBox} className="desk-list" data-split-pane="list">
        <DeskList
          key={route.org}
          {...props}
          base={base}
          query={query}
          list={list}
          metrics={metrics}
          manage={manage}
        />
      </div>
      {bulkTagging ? (
        <div className="desk-panel" data-split-pane="detail">
          <WorkFrame
            title="일괄 태그 관리"
            full={bulkFull}
            expand={() => setBulkFull((f) => !f)}
            close={() => closeTags(bulkTagging)}
          >
            <ConsultationTagForm
              key={bulkTagging.key}
              base={base}
              scope={bulkTagging}
              autoFocus
              onBusyChange={(b) => {
                tagBusy.current = b;
              }}
              close={() => closeTags(bulkTagging)}
              finish={async (message) => {
                if (bulkTagging.key !== tagSequence.current || !listBox.current) return;
                tagBusy.current = false;
                await props.notify(message);
                closeTags(bulkTagging, true, true);
              }}
            />
          </WorkFrame>
        </div>
      ) : (
        open && (
          <div className="desk-panel" data-split-pane="detail">
            <ConsultationPanel key={route.selected + '/' + route.record} {...props} manage={manage} />
          </div>
        )
      )}
      {popoverTagging && (
        <StaffPopover
          key={popoverTagging.key}
          id="desk-tag-popover"
          label="태그 관리"
          anchor={tagAnchor}
          placement="bottom-start"
          dismiss={(restore) => closeTags(popoverTagging, restore)}
          className="desk-tag-popover"
        >
          <ConsultationTagForm
            base={base}
            scope={popoverTagging}
            onBusyChange={(b) => {
              tagBusy.current = b;
            }}
            close={() => closeTags(popoverTagging, true)}
            finish={async (message) => {
              if (popoverTagging.key !== tagSequence.current || !listBox.current) return;
              tagBusy.current = false;
              await props.notify(message);
              closeTags(popoverTagging, true, true);
            }}
          />
        </StaffPopover>
      )}
    </RecordWorkspace>
  );
}

type Resource<T> = ReturnType<typeof useResource<T>>;
function DeskList(
  props: WorkProps & {
    canOpenBilling: boolean;
    base: string;
    query: string;
    list: Resource<DeskPage>;
    metrics: Resource<DeskOverview>;
    manage: ManageTags;
  },
) {
  const { route, go, base, query, list, metrics } = props;
  const [selection, setSelection] = useState<{ scope: string; items: Selection }>({
    scope: '',
    items: new Set<string>(),
  });
  const allRecords = useRef<HTMLInputElement>(null);
  const scope = props.version + '|' + query;
  useLayoutEffect(() => {
    setSelection((previous) => (previous.scope === scope ? previous : { scope, items: new Set<string>() }));
  }, [scope]);
  const rows = list.data?.rows ?? [];
  const selected =
    selection.scope === scope
      ? new Set([...selection.items].filter((id) => rows.some((r) => r.id === id)))
      : new Set<string>();
  const select = (items: Selection) => setSelection({ scope, items });
  function change(patch: Partial<DeskFilters>, reset = false, returnToSearch = false) {
    go(
      {
        ...route,
        ...(route.record === 'new' ? {} : { selected: '', record: '', full: false }),
        page: 1,
        q: reset ? '' : route.q,
        consult: { ...(reset ? clearDeskFilters : route.consult), ...patch },
      },
      returnToSearch ? { target: 'consultation-search' } : { edit: true },
    );
  }
  const missing = route.consult.view === 'missing';
  const active = !!route.q || Object.values(route.consult).some(Boolean);
  return (
    <>
      <WorkList
        {...props}
        title="상담"
        createLabel="상담 작성"
        searchLabel={missing ? '학생 이름·학번 검색' : '학생·상담자·내용 검색'}
        searchPlaceholder={missing ? '학생 검색' : '상담 검색'}
        searchFocus="consultation-search"
        illustratedEmpty
        ready={!!list.data}
        fetching={list.loading}
        error={list.error}
        retry={() => void list.refetch()}
        more={!!list.data?.more}
        empty={
          list.data && (missing ? !list.data.students.length : !rows.length)
            ? missing
              ? route.q
                ? '찾은 학생이 없습니다'
                : '이번 달 상담 기록이 없는 학생이 없습니다'
              : active
                ? '조건에 맞는 상담이 없습니다'
                : '등록된 상담이 없습니다'
            : null
        }
        emptyAction={
          list.data && (missing ? !list.data.students.length : !rows.length)
            ? active
              ? { label: '검색 조건 지우기', run: () => change(clearDeskFilters, true, true) }
              : !missing
                ? {
                    label: '첫 상담 작성',
                    run: () =>
                      go({ ...route, selected: '', record: 'new', full: false }, { from: 'work-create', target: 'create-student' }),
                  }
                : undefined
            : undefined
        }
        savedViews={<>{props.canOpenBilling && <StaffSelect name="consultation-desk" label="상담 업무 선택" value="records"
          options={[{ value: 'records', label: '상담 내역' }, { value: 'continuity', label: '재원·상담 인계' }, { value: 'requests', label: '학생·보호자 신청' }]}
          onChange={(section) => go({ ...start(route.org, 'consultations', true), section })} />}
          <SavedViews key={props.version} prefix={props.prefix} version={props.version}
          route={route} go={go} operator={props.canOpenBilling} /></>}
        headerActions={
          <ConsultationExport
            key={scope}
            base={base}
            query={route.q}
            filters={route.consult}
            overview={metrics.data}
            disabled={!list.data}
            denied={() => {
              void list.refetch();
              void metrics.refetch();
            }}
          />
        }
        metrics={
          <DeskMetrics
            data={metrics.data}
            filters={route.consult}
            focus={change}
            retry={metrics.error ? () => void metrics.refetch() : undefined}
          />
        }
        filters={<DeskFiltersBar filters={route.consult} data={metrics.data} change={change} />}
        searchTools={
          <DeskFilterSummary
            filters={route.consult}
            query={route.q}
            data={metrics.data}
            count={list.data && (missing ? list.data.students.length : rows.length)}
            change={change}
          />
        }
      >
        {(status) =>
          missing ? (
            (status ?? (
              <ul className="desk-missing">
                {list.data?.students.map((s) => (
                  <li key={s.id}>
                    <span>
                      <strong>{s.name}</strong>
                      <small>
                        {s.id} · {s.campus}
                      </small>
                    </span>
                    <RecordLink
                      from={'missing-' + s.id}
                      to={{ ...route, selected: s.id, record: 'new' }}
                      go={go}
                      className="button"
                    >
                      상담 작성
                    </RecordLink>
                  </li>
                ))}
              </ul>
            ))
          ) : (
            <ConsultationTable
              all={allRecords}
              rows={rows}
              route={route}
              go={go}
              selected={selected}
              change={select}
              manage={props.manage}
              status={status}
              empty={!!list.data && !list.error && !list.loading && rows.length === 0}
              loading={!list.data && !list.error}
            />
          )
        }
      </WorkList>
      {selected.size > 0 && (
        <WorkBatchActions
          selectionControl={allRecords}
          label="선택한 상담 작업"
          count={selected.size}
          clearLabel="선택 해제"
          clear={() => {
            select(new Set());
            allRecords.current?.focus({ preventScroll: true });
          }}
        >
          <button
            type="button"
            aria-label="일괄 태그 관리"
            onClick={(e) =>
              props.manage({ records: rows.filter((row) => selected.has(row.id)) }, e.currentTarget)
            }
          >
            <Tag size={15} aria-hidden />
            <span><span className="batch-long-label">일괄 </span>태그 관리</span>
          </button>
          <ConsultationCategoryAction rows={rows.filter((row) => selected.has(row.id))}
            base={base} notify={props.notify} />
          <SelectionExport path={base + '/export/selected'} subject="상담"
            ids={[...selected]} refresh={() => void list.refetch()} />
        </WorkBatchActions>
      )}
    </>
  );
}
