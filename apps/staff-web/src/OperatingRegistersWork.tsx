import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import styles from './OperatingRegisters.module.css';
import { ArrowRight, ClipboardList } from 'lucide-react';
import { calendarMonthRange, isCalendarDay, seoulDay } from '../shared/school';
import {
  operatingBooks,
  campusLabel,
  receiptFields,
  locationLabels,
  type OperatingOptions,
  type OperatingPreview,
  type OperatingIssue,
  type OperatingSnapshot,
  type OperatingKind,
} from '../shared/operating-registers';
import { isAccessDenied, useResource } from './api';
import { DataSheet, sheetWidth, SheetFillerCell } from './DataSheet';
import { RecordActionMenu } from './RecordActionMenu';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';
import { PageHeading } from './PageHeading';
import { ListLoadStatus, RecordSkeleton } from './ListLoading';
import { RecordWorkspace } from './RecordWorkspace';
import { WorkFrame } from './WorkFrame';
import { RecordLink, type WorkProps } from './WorkList';
import { DialogLayer, Modal, State } from './ui';
import {
  OperatingSourceForm,
  OperatingIssueForm,
  LocationForm,
  OperatingPermissionForm,
} from './OperatingRegistersForms';

export function OperatingRegistersWork(props: WorkProps) {
  const conditions = useRef<HTMLButtonElement>(null);
  const { prefix, version, route, go, restore } = props,
    base = prefix + '/operating-registers';
  const [month] = useState(() => calendarMonthRange(seoulDay().slice(0, 7)));
  const [from, setFrom] = useState(month.from),
    [to, setTo] = useState(month.to);
  const campus = route.selected,
    branchQuery = new URLSearchParams({ campus }).toString();
  const options = useResource<OperatingOptions>(base + '/options?' + branchQuery, version),
    available = options.data;
  const kind = Object.hasOwn(operatingBooks, route.q)
    ? (route.q as OperatingKind)
    : ((Object.keys(operatingBooks).find(
        (k) => available?.kinds[k as OperatingKind].readable,
      ) as OperatingKind) ?? 'cash');
  const rights = available?.kinds[kind],
    rec = route.record;
  const preview = useResource<OperatingPreview>(
    rights?.readable && kind !== 'students'
      ? base + '/' + kind + '/preview?' + new URLSearchParams({ from, to, campus })
      : null,
    version,
  );
  const issue = useResource<OperatingIssue & { snapshot: OperatingSnapshot }>(
    rec.startsWith('issue:') && rights?.readable
      ? base + '/' + kind + '/issues/' + rec.slice(6) + '?' + branchQuery
      : null,
    version,
  );
  const list = { ...route, record: '', full: false },
    focus = (r: string) => 'book-' + r,
    close = () =>
      go(list, {
        replace: true,
        target: ['new', 'permission', 'location', 'preview'].includes(rec) ? 'book-actions' : focus(rec),
      });
  const refresh = () => {
    void options.refetch();
    if (rights?.readable && kind !== 'students') void preview.refetch();
  };
  const done = () => {
      close();
      refresh();
    },
    tools = { base, refresh, done, campus };
  const loadError = options.error ?? preview.error;
  const snap = preview.data?.snapshot,
    row = snap?.rows.find((r) => rec === 'row:' + r.source);
  const actions: Record<string, string> = {
    preview: '서식 미리보기',
    issue: '발급·정정',
    new: '직원 원본 등록',
    location: '서류 비치 확인',
    permission: '장부 권한',
  };
  const link = (id: string, label: string, className?: string) => (
    <RecordLink to={{ ...route, record: id }} go={go} from={focus(id)} className={className}>
      {label}
    </RecordLink>
  );
  useLayoutEffect(() => {
    restore(!options.error && !preview.error);
  }, [restore, options.error, options.data, preview.data, preview.error, rec]);
  return (
    <RecordWorkspace route={route} open={!!rec} full={!!rec && route.full}>
      <section className="desk-list sheet-surface" data-split-pane="list">
        <PageHeading
          title="운영 장부"
          status={<ListLoadStatus fetching={options.loading || preview.loading} ready={!!available} />}
        >
          {rights?.printable && kind !== 'students' && snap && link('issue', actions.issue, 'primary')}
          <RecordActionMenu
            label="장부 작업"
            focusKey="book-actions"
            go={go}
            actions={[
              ...(rights?.readable && snap && kind !== 'students' ? ['preview'] : []),
              ...(rights?.printable && kind === 'staff' ? ['new'] : []),
              ...(rights?.printable ? ['permission', 'location'] : []),
            ].map((id) => ({ label: actions[id], route: { ...list, record: id } }))}
          />
        </PageHeading>
        <div className={styles.toolbar}>
          <StaffSelect
            label="장부 선택"
            leadingIcon={<ClipboardList size={16} />}
            name="operating-book"
            value={rights?.readable ? kind : ''}
            placeholder="장부 선택"
            disabled={!available || !Object.values(available.kinds).some((book) => book.readable)}
            options={(Object.entries(operatingBooks) as [OperatingKind, string][])
              .filter(([key]) => available?.kinds[key].readable)
              .map(([value, label]) => ({ value, label }))}
            onChange={(value) => go({ ...list, q: value })}
          />
          <BookFilters
            anchor={conditions}
            campus={campus}
            from={from}
            to={to}
            month={month}
            dates={kind !== 'students'}
            campuses={available?.campuses ?? (campus ? [campus] : [])}
            apply={(selected, start, end) => {
              setFrom(start);
              setTo(end);
              if (selected !== campus || rec) go({ ...list, selected }, { target: 'register-conditions' });
            }}
          />
        </div>
        {available && (
          <details className={'list-caption ' + styles.locations}>
            <summary>준영구 비치 서류</summary>
            {Object.entries(locationLabels).map(([k, v]) => {
              const d = available.locations.find((l) => l.source === k);
              return (
                <p key={k}>
                  {v} · {d ? d.data.location + ' · ' + d.data.day : '위치 미확인'}
                </p>
              );
            })}
          </details>
        )}
        {isAccessDenied(loadError) ? (
          <State kind="denied" title="이 장부의 열람 권한이 필요합니다" />
        ) : loadError ? (
          <State kind="error" title={loadError.message} action="다시 조회" onAction={refresh} />
        ) : available && !rights?.readable ? (
          <State kind="denied" title="이 장부의 열람 권한이 필요합니다" />
        ) : kind === 'students' && rights?.readable ? (
          campus ? (
            <section className="settlement-section">
              {available?.classes.length ? (
                available.classes.map((c) => (
                  <p key={c.id}>
                    <RecordLink
                      to={{ ...list, area: 'students', selected: c.id, q: '', section: 'register' }}
                      go={go}
                      from={'book-class-' + c.id}
                      target="heading"
                    >
                      {c.name} · {c.campus}
                    </RecordLink>
                  </p>
                ))
              ) : (
                <State title="이 지점에 등록된 반이 없습니다" />
              )}
            </section>
          ) : (
            <div className={styles.studentRegisterEntry}>
              <RecordLink
                to={{ ...list, area: 'students', selected: '', q: '', section: 'register' }}
                go={go}
                from="book-students"
                target="heading"
                className="button"
              >
                <ClipboardList size={16} aria-hidden />
                반별 수강생 대장 열기
                <ArrowRight size={14} aria-hidden />
              </RecordLink>
            </div>
          )
        ) : snap && rights?.readable ? (
          <>
            <p className="list-caption">
              {campusLabel(snap.campus)} · {snap.template} · {snap.summary}
            </p>
            <DataSheet
              columns={[
                { key: 'record', label: '업무 원본', sticky: 'primary', width: 220 },
                { key: 'day', label: '기준일', width: sheetWidth.date },
                { key: 'info', label: '확인할 항목' },
              ]}
              tableLabel={operatingBooks[kind]}
              regionLabel={snap.rows.length ? operatingBooks[kind] + ' 가로 스크롤' : undefined}
              tableBusy={preview.loading}
              bodyState={
                !snap.rows.length ? (
                  <State
                    title="해당 기간에 기록이 없습니다"
                    message={`${campusLabel(snap.campus)} · ${snap.from} ~ ${snap.to}`}
                    action="조회 범위 바꾸기"
                    onAction={() => conditions.current?.click()}
                  />
                ) : null
              }
            >
              {snap.rows.map((r) => (
                <tr key={r.source} data-selected={rec === 'row:' + r.source}>
                  <td className="sheet-sticky-primary">{link('row:' + r.source, r.name)}</td>
                  <td>{r.day || '미확인'}</td>
                  <td>{r.missing.join(' · ') || '확인됨'}</td>
                  <SheetFillerCell />
                </tr>
              ))}
            </DataSheet>
            {!!preview.data?.issues.length && (
              <section className="settlement-section">
                <h2>발급 이력</h2>
                {preview.data.issues.map((i) => (
                  <p key={i.id}>
                    {link('issue:' + i.id, i.version + '판 · ' + i.reason)} · {i.issuer} ·{' '}
                    {new Date(i.at).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}
                  </p>
                ))}
              </section>
            )}
          </>
        ) : (
          <RecordSkeleton />
        )}
      </section>
      {!!rec && (
        <div className="desk-panel" data-split-pane="detail">
          <WorkFrame
            title={actions[rec] || row?.name || (rec.startsWith('issue:') ? '발급판' : '원본 상세')}
            close={close}
            full={route.full}
            expand={() => go({ ...route, full: !route.full }, { edit: true })}
          >
            {!(available && rights?.readable) ? (
              <State kind="denied" title="장부 열람 권한을 확인하세요" />
            ) : rec === 'preview' && snap ? (
              <BookPreview snapshot={snap} />
            ) : rec === 'permission' && rights.printable ? (
              <OperatingPermissionForm {...tools} kind={kind} options={available} />
            ) : rec === 'location' && rights.printable ? (
              <LocationForm {...tools} options={available} />
            ) : rec === 'issue' && rights.printable && preview.data ? (
              <OperatingIssueForm
                key={kind + '/' + campus + '/' + from + '/' + to}
                {...tools}
                preview={preview.data}
              />
            ) : rec === 'new' && kind === 'staff' && rights.printable ? (
              <OperatingSourceForm {...tools} kind="staff" options={available} />
            ) : issue.data ? (
              <>
                <p>
                  {issue.data.snapshot.template} · {issue.data.version}판 · {issue.data.reason}
                </p>
                <p>{issue.data.snapshot.summary}</p>
                <BookPreview snapshot={issue.data.snapshot} />
                {rights.printable && (
                  <a
                    className="button"
                    href={
                      '/api' + base + '/' + kind + '/issues/' + issue.data.id + '/pdf?' + branchQuery
                    }
                    download
                  >
                    PDF 내려받기
                  </a>
                )}
              </>
            ) : row && snap ? (
              <SourceDetail
                key={row.source + '/' + row.version}
                editor={
                  rights.printable &&
                  !row.correction &&
                  !row.cancelledAllocation &&
                  (kind === 'staff' || kind === 'receipts')
                    ? (cancel) => (
                        <OperatingSourceForm
                          {...tools}
                          kind={kind}
                          row={row}
                          options={available}
                          cancel={cancel}
                        />
                      )
                    : undefined
                }
              >
                <dl className="record-meta-grid">
                  {snap.columns.map((k, i) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{row.cells[i] || '미입력'}</dd>
                    </div>
                  ))}
                </dl>
                {kind === 'cash' && linkToCash()}
                {kind === 'receipts' && row.invoice && (
                  <RecordLink
                    to={{
                      ...list,
                      section: '',
                      record: row.invoice,
                      billingStudent: row.student ?? '',
                      q: '',
                    }}
                    go={go}
                    from="book-invoice"
                  >
                    원 청구·환불 열기
                  </RecordLink>
                )}
              </SourceDetail>
            ) : issue.loading || preview.loading ? (
              <RecordSkeleton />
            ) : (
              <State title={issue.error?.message || '이 기록을 열 수 없습니다'} />
            )}
          </WorkFrame>
        </div>
      )}
    </RecordWorkspace>
  );
  function linkToCash() {
    return (
      <RecordLink
        to={{
          ...list,
          section: 'ledger',
          q: '',
          record: row?.source ?? '',
          billingPeriod: row?.day.slice(0, 7) ?? '',
        }}
        go={go}
        from="cash-source"
      >
        원 거래 열기
      </RecordLink>
    );
  }
}

function SourceDetail({
  children,
  editor,
}: {
  children: ReactNode;
  editor?: (cancel: () => void) => ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLDivElement>(null);
  const wasEditing = useRef(false);
  useLayoutEffect(() => {
    if (editing)
      form.current?.querySelector<HTMLElement>('select:not(:disabled),input:not(:disabled)')?.focus();
    if (!editing && wasEditing.current) editButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  if (editing && editor) return <div ref={form}>{editor(() => setEditing(false))}</div>;
  return (
    <>
      {editor && (
        <button type="button" className="button" ref={editButton} onClick={() => setEditing(true)}>
          원본 편집
        </button>
      )}
      {children}
    </>
  );
}

function BookFilters({
  anchor,
  campus,
  from,
  to,
  month,
  dates,
  campuses,
  apply,
}: {
  anchor: RefObject<HTMLButtonElement | null>;
  campus: string;
  from: string;
  to: string;
  month: { from: string; to: string };
  dates: boolean;
  campuses: string[];
  apply: (campus: string, from: string, to: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ campus, from, to });
  const valid =
    !dates ||
    (isCalendarDay(draft.from) &&
      isCalendarDay(draft.to) &&
      draft.from <= draft.to &&
      Date.parse(draft.to) - Date.parse(draft.from) <= 366 * 86_400_000);
  function dismiss() {
    setOpen(false);
    requestAnimationFrame(() => anchor.current?.focus({ preventScroll: true }));
  }
  function update(selected: string, start: string, end: string) {
    dismiss();
    apply(selected, start, end);
  }
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="button"
        aria-haspopup="dialog"
        data-focus="register-conditions"
        aria-expanded={open}
        onClick={() => {
          anchor.current?.focus({ preventScroll: true });
          setDraft({ campus, from, to });
          setOpen(true);
        }}
      >
        점검 조건
      </button>
      {campus && (
        <button
          className="filter-chip"
          aria-label={campusLabel(campus) + ' 해제'}
          onClick={() => update('', from, to)}
        >
          {campusLabel(campus)} ×
        </button>
      )}
      {dates && (from !== month.from || to !== month.to) && (
        <button
          className="filter-chip"
          aria-label="점검 기간 해제"
          onClick={() => update(campus, month.from, month.to)}
        >
          {from} ~ {to} ×
        </button>
      )}
      <DialogLayer value={open ? 'register-conditions' : null}>
        {() => (
          <Modal title="점검 조건" anchor={anchor} align="start" className="period-popover" onClose={dismiss} dismissOnBackdrop>
            <h2>점검 조건</h2>
            <form
              className={styles.filterForm}
              onSubmit={(event) => {
                event.preventDefault();
                if (valid) update(draft.campus, draft.from, draft.to);
              }}
            >
              <div className="filter-field">
                <span>점검 지점</span>
                <StaffSelect
                  label="점검 지점"
                  name="operating-campus"
                  value={draft.campus ? 'campus:' + draft.campus : 'all'}
                  options={[
                    { value: 'all', label: '학원 전체' },
                    ...campuses.map((c) => ({ value: 'campus:' + c, label: campusLabel(c) })),
                  ]}
                  onChange={(value) => setDraft((previous) => ({ ...previous, campus: value === 'all' ? '' : value.slice(7) }))}
                />
              </div>
              {dates && ([
                ['from', '점검 시작일'],
                ['to', '점검 종료일'],
              ] as const).map(([field, label]) => (
                <div key={field} className="filter-field">
                  <span>{label}</span>
                  <StaffCalendar
                    label={label}
                    value={draft[field]}
                    onChange={(day) => setDraft((previous) => ({ ...previous, [field]: day }))}
                  />
                </div>
              ))}
              {!valid && <p role="alert">종료일은 시작일부터 366일 이내로 선택하세요.</p>}
              <div className="desk-actions">
                <button type="button" className="button" onClick={dismiss}>취소</button>
                <button type="submit" className="button primary" disabled={!valid}>적용</button>
              </div>
            </form>
          </Modal>
        )}
      </DialogLayer>
    </>
  );
}
function BookPreview({ snapshot: s }: { snapshot: OperatingSnapshot }) {
  const rows = s.rows.filter((r) => !r.excluded);
  if (s.kind === 'receipts')
    return (
      <section aria-label="영수증 서식 미리보기">
        {rows.map((r) => (
          <div key={r.source} className="card settlement-section">
            <h3>
              {r.data.substitute ? '대체 전표 확인 내역' : '교습비등 영수증 원부 · 교습비등 영수증'}
            </h3>
            <dl className="record-meta-grid">
              {Object.entries(receiptFields)
                .filter(([k]) => r.data[k] && k !== 'external' && k !== 'merchant')
                .map(([k, label]) => (
                  <div key={k}>
                    <dt>{label}</dt>
                    <dd>
                      {k === 'substitute'
                        ? r.data[k] === 'card'
                          ? '카드 매출전표'
                          : '현금영수증'
                        : r.data[k]}
                    </dd>
                  </div>
                ))}
            </dl>
            {r.cells[7] && <p>같은 청구의 환불 · {r.cells[7]}</p>}
            {r.missing.length > 0 && <p>확인할 항목 · {r.missing.join(' · ')}</p>}
          </div>
        ))}
        {s.rows
          .filter((r) => r.correction)
          .map((r) => (
            <p key={r.source}>
              {r.day} · {r.correction} · {r.cells[7]}
            </p>
          ))}
        {!rows.length && <State title="학원 명의로 수납한 기록이 없습니다" />}
      </section>
    );
  return (
    <DataSheet
      resizeColumns={false}
      tableLabel={operatingBooks[s.kind] + ' 서식 미리보기'}
      columns={s.columns.map((label, i) => ({ key: String(i), label, width: i === 2 ? 180 : 105 }))}
    >
      {rows.map((r) => (
        <tr key={r.source}>
          {r.cells.map((v, i) => (
            <td key={i}>{v || '—'}</td>
          ))}
          <SheetFillerCell />
        </tr>
      ))}
    </DataSheet>
  );
}
