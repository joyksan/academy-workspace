import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import {
  followupKinds,
  followupStatus,
  consultationTitle,
  type ConsultationRow,
} from '../shared/consultations';
import { DataSheet, sheetWidth, SheetCheckboxCell, SheetFillerCell, type DataSheetColumn } from './DataSheet';
import { TypeBadge } from './ConsultationFields';
import { ConsultationTagChips, type ManageTags } from './ConsultationTags';
import { schoolDayLabel } from './ui';
import { RecordLink, type WorkProps } from './WorkList';

export type Selection = Set<string>;
export function ConsultationTable({
  all,
  rows,
  route,
  go,
  selected,
  change,
  manage,
  status,
  empty,
  loading,
}: {
  all: RefObject<HTMLInputElement | null>;
  rows: ConsultationRow[];
  selected: Selection;
  change: (selection: Selection) => void;
  manage: ManageTags;
  status: ReactNode;
  empty: boolean;
  loading: boolean;
} & Pick<WorkProps, 'route' | 'go'>) {
  const results = useRef<HTMLDivElement>(null);
  const hasRows = rows.length > 0;
  useLayoutEffect(() => {
    const node = results.current;
    if (!node || !hasRows) return;
    const measure = () =>
      node.style.setProperty('--last-results-height', node.getBoundingClientRect().height + 'px');
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasRows]);
  useLayoutEffect(() => {
    if (all.current) all.current.indeterminate = selected.size > 0 && selected.size < rows.length;
  }, [all, selected, rows]);
  const pending = loading && !hasRows;
  const columns: DataSheetColumn[] = [
    {
      key: 'check',
      kind: 'check',
      sticky: 'check',
      className: 'desk-check-col',
      label: '',
      headerContent: (
        <label className="sheet-check-label desk-check">
          <input
            ref={all}
            type="checkbox"
            aria-label="이 페이지 전체 선택"
            disabled={!hasRows}
            checked={rows.length > 0 && selected.size === rows.length}
            onChange={(e) => change(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())}
          />
        </label>
      ),
    },
    { key: 'student', label: '학생', width: 116, sticky: 'primary', className: 'desk-student-col' },
    { key: 'type', label: '유형', width: 72, className: 'desk-type-col' },
    { key: 'title', label: '상담 제목', width: 260, className: 'desk-summary' },
    { key: 'status', label: '후속 상태', width: 108, className: 'desk-status-col' },
    { key: 'date', label: '상담일', width: sheetWidth.date, className: 'desk-date-col' },
    { key: 'counselor', label: '상담자', width: 84, className: 'desk-counselor-col' },
    { key: 'tags', label: '태그', width: 160, className: 'desk-tags-col' },
  ];
  const message =
    status && (hasRows || !pending) ? (
      <div className="desk-list-message" aria-busy={loading}>
        {status}
      </div>
    ) : null;
  return (
    <div className="desk-results" ref={results} data-pending={pending}>
      <DataSheet
        columns={columns}
        scrollClassName="desk-table-scroll"
        tableClassName="desk-table"
        regionLabel="상담 내역"
        tableBusy={loading}
        pending={pending}
        bodyState={empty ? status : undefined}
        afterTable={empty ? undefined : message}
      >
        {rows.map((row) => {
          const to = { ...route, selected: row.student, record: row.id, full: false },
            from = 'consult-' + row.id;
          const title = row.title || consultationTitle('', row.preview).slice(0, 120);
          const pendingFollowups = row.followups.filter((f) => !f.done);
          return (
            <tr
              key={row.id}
              data-active={route.record === row.id}
              data-selected={selected.has(row.id)}
              onClick={(e) => {
                if (
                  e.target instanceof Element &&
                  !e.target.closest('a,button,input,label') &&
                  !window.getSelection()?.toString()
                )
                  go(to, { from, target: 'work-detail' });
              }}
            >
              <SheetCheckboxCell className="desk-check-col" labelClassName="desk-check">
                <input
                  type="checkbox"
                  aria-label={row.studentName + ' ' + row.student + ' ' + title + ' 선택'}
                  checked={selected.has(row.id)}
                  onChange={(e) => {
                    const next = new Set(selected);
                    if (e.target.checked) next.add(row.id);
                    else next.delete(row.id);
                    change(next);
                  }}
                />
              </SheetCheckboxCell>
              <td className="desk-student-col sheet-sticky-primary">
                <div className="desk-person">
                  <strong title={row.studentName}>{row.studentName}</strong>
                  <span>{row.student}</span>
                </div>
              </td>
              <td className="desk-type-col"><TypeBadge category={row.category} /></td>
              <td className="desk-summary">
                <RecordLink
                  to={to}
                  from={from}
                  go={go}
                  label={title + ' · ' + row.studentName + ' ' + row.student + ' ' + schoolDayLabel(row.day) + ' 상담 열기'}
                >
                  <span title={title}>{title}</span>
                </RecordLink>
              </td>
              <td className="desk-status-col">
                <span
                  className="desk-state"
                  data-tone={pendingFollowups.length ? 'pending' : row.followups.length ? 'done' : 'none'}
                  title={pendingFollowups.map((item) => followupKinds[item.kind]).join(' · ') || undefined}
                >
                  {followupStatus(row.followups)}
                </span>
              </td>
              <td className="desk-date-col">
                <time dateTime={row.day} title={schoolDayLabel(row.day)}>{row.day}</time>
              </td>
              <td className="desk-counselor-col" title={row.counselorName}>{row.counselorName}</td>
              <td className="desk-tags-col">
                <ConsultationTagChips
                  record={row}
                  subject={row.studentName + ' (' + row.student + ') · ' + title}
                  manage={manage}
                />
              </td>
              <SheetFillerCell />
            </tr>
          );
        })}
      </DataSheet>
    </div>
  );
}
