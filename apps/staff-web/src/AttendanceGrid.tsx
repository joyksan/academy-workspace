import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { Check, Pencil, TriangleAlert } from 'lucide-react';
import { attendanceLabels } from '../shared/school';
import type { AttendanceStatus, MarkCommand, RosterRow } from '../shared/school';
import { ApiError, send } from './api';
import { StaffPopover } from './StaffPopover';
import { ToastContext } from './Toast';

export function Status({ value }: { value: AttendanceStatus | null }) {
  return (
    <span className={'att-status ' + (value ?? 'unmarked')}>
      <i />
      {value ? attendanceLabels[value] : '미기록'}
    </span>
  );
}

export function AttendanceGrid({
  rows,
  path,
  refresh,
}: {
  rows: RosterRow[];
  path: string;
  refresh: () => Promise<void>;
}) {
  const [cell, setCell] = useState(rows[0]?.id);
  const setNotice = useContext(ToastContext);
  const [issues, setIssues] = useState<Record<string, string>>({});
  function report(id: string, message: string) {
    setIssues((previous) => {
      if ((previous[id] ?? '') === message) return previous;
      const next = { ...previous };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });
  }
  const activeCell = rows.some((row) => row.id === cell) ? cell : rows[0]?.id;
  const ref = useRef<HTMLDivElement>(null);
  return (
    <>
      <div
        role="grid"
        aria-label="학생 출결 입력"
        ref={ref}
        onKeyDown={(e) => {
          const target = e.target as HTMLElement;
          const index = rows.findIndex(
            (r) => r.id === target.closest<HTMLElement>('[data-student-cell]')?.dataset.studentCell,
          );
          if (index < 0) return;
          const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rows.length - 1 }[e.key];
          if (next === undefined) return;
          e.preventDefault();
          const id = rows[Math.min(rows.length - 1, Math.max(0, next))].id;
          setCell(id);
          ref.current
            ?.querySelector<HTMLButtonElement>('[data-student-cell="' + CSS.escape(id) + '"]')
            ?.focus();
        }}
      >
        {rows.map((row) => (
          <MarkRow
            key={row.id}
            row={row}
            path={path + encodeURIComponent(row.id)}
            refresh={refresh}
            active={row.id === activeCell}
            focus={() => setCell(row.id)}
            issue={issues[row.id]}
            report={(message) => report(row.id, message)}
            saved={(status) =>
              setNotice({
                message:
                  row.name + '(' + row.id + ') · ' + attendanceLabels[status] + ' 기록을 저장했습니다.',
              })
            }
          />
        ))}
      </div>
      <div className="roster-issues" role="alert">
        {rows
          .filter((row) => issues[row.id])
          .map((row) => (
            <p id={'mark-issue-' + row.id} key={row.id}>
              <TriangleAlert size={16} aria-hidden="true" />
              <span>
                <strong>
                  {row.name}({row.id})
                </strong>{' '}
                · {issues[row.id]}
              </span>
            </p>
          ))}
      </div>
    </>
  );
}
function MarkRow({
  row,
  path,
  refresh,
  active,
  focus,
  issue,
  report,
  saved,
}: {
  row: RosterRow;
  path: string;
  refresh: () => Promise<void>;
  active: boolean;
  focus: () => void;
  issue?: string;
  report: (message: string) => void;
  saved: (status: AttendanceStatus) => void;
}) {
  const [editing, setEditing] = useState<{ version: number; status: AttendanceStatus | null } | null>(null);
  const [draft, setDraft] = useState<MarkCommand | null>(null),
    [busy, setBusy] = useState(false);
  const cell = useRef<HTMLButtonElement>(null),
    editor = useRef<HTMLDivElement>(null);
  const returnFocus = useRef(false);
  const subject = row.name + ' ' + row.id;
  useLayoutEffect(() => {
    if (editing) {
      const input =
        editor.current?.querySelector<HTMLInputElement>('input:checked') ??
        editor.current?.querySelector<HTMLInputElement>('input');
      input?.focus();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      cell.current?.focus();
    }
  }, [editing]);
  function finish(restore = true) {
    returnFocus.current = restore;
    setDraft(null);
    setEditing(null);
  }
  function begin() {
    focus();
    setEditing({ version: draft?.expectedVersion ?? row.version, status: row.status });
    if (!draft) report('');
  }
  async function save() {
    if (!draft || busy) return;
    setBusy(true);
    report('');
    try {
      await send(path, draft, 'PUT');
      await refresh();
      finish();
      saved(draft.status);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await refresh();
        finish();
        report('다른 직원이 먼저 저장했습니다. 최신 상태를 확인하세요.');
      } else if (err instanceof ApiError && [403, 404].includes(err.status)) {
        await refresh();
        finish();
        report('수업 접근 권한이 변경되었습니다.');
      } else report('저장 결과를 확인하지 못했습니다. 같은 선택으로 다시 저장하세요.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mark-row" role="row">
      <div className="mark-person" role="rowheader">
        <strong>{row.name}</strong>
        <small>
          {row.id} · {row.campus}
        </small>
      </div>
      <div role="gridcell" className="mark-cell">
        <button
          ref={cell}
          type="button"
          className="mark-cell-button"
          data-student-cell={row.id}
          tabIndex={active ? 0 : -1}
          aria-label={subject + ' 출결 ' + (row.status ? attendanceLabels[row.status] + ' 정정' : '입력')}
          aria-describedby={issue ? 'mark-issue-' + row.id : undefined}
          onFocus={focus}
          aria-haspopup="dialog"
          aria-expanded={!!editing}
          aria-controls={editing ? 'mark-editor-' + row.id : undefined}
          onClick={() => {
            if (!editing) begin();
            else if (!busy) finish();
          }}
        >
          <Status value={row.status} />
          {issue ? <TriangleAlert size={14} aria-hidden="true" /> : <Pencil size={14} />}
        </button>
        {editing && (
          <StaffPopover
            anchor={cell}
            id={'mark-editor-' + row.id}
            label={subject + ' 출결 편집'}
            className="mark-popover"
            dismiss={(restore) => {
              if (busy) return;
              if (!restore && draft && issue) {
                setEditing(null);
                return;
              }
              finish(restore);
              report('');
            }}
          >
            <div
              ref={editor}
              className="inline-mark"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.target instanceof HTMLInputElement && draft) {
                  e.preventDefault();
                  void save();
                }
              }}
            >
              <div className="mark-choices" role="radiogroup" aria-label={subject + ' 출결 상태'}>
                {(Object.entries(attendanceLabels) as [AttendanceStatus, string][]).map(([value, label]) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name={'attendance-' + row.id}
                      value={value}
                      disabled={busy}
                      checked={(draft?.status ?? editing.status) === value}
                      onChange={() => {
                        report('');
                        setDraft(
                          value === editing.status
                            ? null
                            : {
                                status: value,
                                expectedVersion: editing.version,
                                commandId: crypto.randomUUID(),
                              },
                        );
                      }}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
              <div className="mark-actions">
                <button
                  className="button compact"
                  aria-label={subject + ' 출결 저장'}
                  aria-describedby={issue ? 'mark-issue-' + row.id : undefined}
                  disabled={!draft || busy}
                  onClick={save}
                >
                  <Check size={14} />
                  {busy ? '저장 중' : issue ? '다시 저장' : '저장'}
                </button>
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() => {
                    finish();
                    report('');
                  }}
                >
                  취소
                </button>
              </div>
            </div>
          </StaffPopover>
        )}
      </div>
    </div>
  );
}
