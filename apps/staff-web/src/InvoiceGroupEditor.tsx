import { useId, useRef, useState } from 'react';
import {
  groupModes,
  payerInvoiceUrl,
  won,
  type GroupCommand,
  type GroupResult,
  type InvoiceGroupMode,
  type InvoiceRow,
} from '../shared/billing';
import { send } from './api';
import { Field, Spinner } from './FormControls';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';
import { Modal, schoolDayLabel } from './ui';

const descriptions = {
  combined: '원 청구별 금액을 보존하고 보호자가 합계를 한 번에 납부합니다. 기존 건별 납부 링크는 만료됩니다.',
  statement: '각 청구의 금액과 납부기한을 한 장에 표시합니다. 수납과 환불은 건별로 처리합니다.',
  reissue:
    '기존 청구와 납부 링크를 마감하고 새 번호 한 건으로 발행합니다. 대체 사유는 원 청구와 함께 남습니다.',
};
const options = Object.entries(groupModes).map(([value, label]) => ({ value, label }));

export interface StatementPreview {
  result: GroupResult;
  title: string;
  org: string;
  student: string;
  studentName: string;
  guardianName: string;
  rows: InvoiceRow[];
  total: number;
  withLinks: boolean;
}

export function validateInvoiceGroupRows(rows: InvoiceRow[]): string {
  if (!rows.length) return '묶을 청구를 선택하세요.';
  const first = rows[0];
  if (rows.some((r) => r.student !== first.student || r.guardian !== first.guardian))
    return '학생과 청구 수신 보호자가 같은 청구를 선택하세요.';
  if (rows.some((r) => r.received || r.pending || r.groupMode))
    return '미납 상태의 원 청구만 묶을 수 있습니다.';
  return '';
}

export function InvalidGroupModal({ message, close }: { message: string; close: () => void }) {
  const explanationId = useId();
  return (
    <Modal title="청구 묶기" closePlacement="header" onClose={close} describedBy={explanationId}>
      <p id={explanationId}>{message}</p>
    </Modal>
  );
}

export function StatementModal({ state, close }: { state: StatementPreview; close: () => void }) {
  const { result, title, org, student, studentName, guardianName, rows, total, withLinks } = state;
  return (
    <Modal
      title="청구 명세서"
      closePlacement="footer"
      className="consult-modal group-statement"
      onClose={close}
    >
      <h3>{title}</h3>
      <p className="consult-subject">
        학원 {org} · {studentName} ({student}) · {guardianName}
      </p>
      <ul className="finance-preview">
        {(result.items ?? rows).map((item) => (
          <li key={item.id}>
            <div>
              <strong>{item.title}</strong>
              <small>{item.dueDay ? '납부기한 ' + schoolDayLabel(item.dueDay) : '기한 없음'}</small>
            </div>
            <span>
              {won(item.amount)}{' '}
              {result.links?.[item.id] && (
                <a
                  href={payerInvoiceUrl(location.origin, result.links[item.id])}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={item.title + ' 납부'}
                >
                  납부하기
                </a>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className="invoice-due">
        합계 {won(total)} · {rows.length}건
      </p>
      {withLinks && !result.links && (
        <p role="status">이미 생성한 명세서입니다. 납부 주소가 필요하면 각 청구 상세에서 재발급하세요.</p>
      )}
      <div className="consult-actions">
        <button data-initial className="button" onClick={close}>
          닫기
        </button>
        <button className="primary" onClick={() => window.print()}>
          명세서 인쇄
        </button>
      </div>
    </Modal>
  );
}

export function InvoiceGroupForm({
  rows,
  org,
  prefix,
  onGrouped,
  onStatement,
  close,
}: {
  rows: InvoiceRow[];
  org: string;
  prefix: string;
  onGrouped: (id: string, student: string) => void;
  onStatement: (statement: StatementPreview) => void;
  close: () => void;
}) {
  const [mode, setMode] = useState<InvoiceGroupMode>('statement');
  const [title, setTitle] = useState('청구 명세서');
  const [dueDay, setDueDay] = useState('');
  const [reason, setReason] = useState('');
  const [withLinks, setWithLinks] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const touch = (key: string) => setTouched((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const lastRequest = useRef<{ key: string; body: string } | null>(null);
  const first = rows[0];
  const invalid = validateInvoiceGroupRows(rows);
  const total = rows.reduce((sum, item) => sum + item.amount, 0);

  async function save() {
    if (locked.current || invalid || !title.trim() || (mode === 'reissue' && !reason.trim())) return;
    const body: GroupCommand = {
      ids: rows.map((r) => r.id).sort(),
      mode,
      title: title.trim(),
      dueDay: mode === 'statement' ? null : dueDay || null,
      reason: mode === 'reissue' ? reason.trim() : '',
      withLinks: mode === 'statement' && withLinks,
    };
    const serialized = JSON.stringify(body);
    if (lastRequest.current?.body !== serialized)
      lastRequest.current = { key: crypto.randomUUID(), body: serialized };
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await send<GroupResult>(
        prefix + '/billing/groups/' + lastRequest.current.key,
        body,
        'PUT',
      );
      if (mode === 'statement') {
        onStatement({
          result,
          title: title.trim(),
          org,
          student: first.student,
          studentName: first.studentName,
          guardianName: first.guardianName,
          rows,
          total,
          withLinks,
        });
      } else {
        onGrouped(result.id, result.student);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '선택한 청구를 다시 확인하세요.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="invoice-group-panel">
      <p className="consult-subject">
        학원 {org} · {first.studentName} ({first.student}) · {first.guardianName}
      </p>
      <ul className="finance-preview">
        {rows.map((item) => (
          <li key={item.id}>
            <div>
              <strong>{item.title}</strong>
              <small>{item.dueDay ? '납부기한 ' + schoolDayLabel(item.dueDay) : '기한 없음'}</small>
            </div>
            <span>{won(item.amount)}</span>
          </li>
        ))}
      </ul>
      <p className="invoice-due">
        합계 {won(total)} · {rows.length}건
      </p>
      <form
        className="consult-form billing-form invoice-group-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="consult-label">
          묶는 방식
          <StaffSelect
            label="묶는 방식"
            name="group-mode"
            options={options}
            value={mode}
            disabled={busy}
            onChange={(value) => {
              const next = value as InvoiceGroupMode;
              if (['청구 명세서', '묶음 청구', '재발행 청구'].includes(title))
                setTitle(
                  next === 'statement' ? '청구 명세서' : next === 'combined' ? '묶음 청구' : '재발행 청구',
                );
              setMode(next);
              setError('');
            }}
          />
        </div>
        <p className="consult-subject">{descriptions[mode]}</p>
        <Field
          label={mode === 'statement' ? '명세서 제목' : '새 청구 제목'}
          error={
            touched.title && !title.trim()
              ? mode === 'statement'
                ? '명세서 제목을 입력하세요.'
                : '새 청구 제목을 입력하세요.'
              : undefined
          }
          reserveSlot
          className="consult-label"
        >
          {(fp) => (
            <input
              {...fp}
              required
              disabled={busy}
              value={title}
              maxLength={80}
              onBlur={() => touch('title')}
              onChange={(e) => setTitle(e.target.value)}
            />
          )}
        </Field>
        {mode === 'statement' ? (
          <label className="group-link-option">
            <input
              type="checkbox"
              checked={withLinks}
              disabled={busy}
              onChange={(e) => setWithLinks(e.target.checked)}
            />
            <span>항목별 납부 링크 포함 (기존 링크 재발급)</span>
          </label>
        ) : (
          <div className="consult-label">
            새 납부기한
            <StaffCalendar
              label="새 납부기한"
              value={dueDay}
              onChange={setDueDay}
              optional
              disabled={busy}
            />
          </div>
        )}
        {mode === 'reissue' && (
          <Field
            label="재발행 사유"
            error={touched.reason && !reason.trim() ? '재발행 사유를 입력하세요.' : undefined}
            reserveSlot
            className="consult-label"
          >
            {(fp) => (
              <input
                {...fp}
                required
                value={reason}
                maxLength={120}
                disabled={busy}
                onBlur={() => touch('reason')}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
        )}
        {error && (
          <p className="school-error" role="alert">
            {error}
          </p>
        )}
        <div className="consult-actions">
          <button type="button" className="button" disabled={busy} onClick={close}>
            취소
          </button>
          <button
            className="primary"
            aria-busy={busy || undefined}
            disabled={busy || !!invalid || !title.trim() || (mode === 'reissue' && !reason.trim())}
          >
            {busy && <Spinner />}
            {busy
              ? '처리 중'
              : mode === 'statement'
                ? '명세서 만들기'
                : mode === 'combined'
                  ? '묶음 청구 만들기'
                  : '청구 재발행'}
          </button>
        </div>
      </form>
    </div>
  );
}
