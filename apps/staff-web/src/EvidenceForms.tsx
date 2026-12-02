import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  applicantRoles,
  evidenceChannels,
  evidenceKinds,
  evidenceMaxBytes,
  evidenceStates,
  type EvidenceCase,
  type EvidenceDecision,
  type EvidenceGrant,
  type EvidenceRevision,
  type EvidenceRole,
  type StaffEvidence,
} from '../shared/evidence';
import { seoulDay } from '../shared/school';
import { isAccessDenied, send, useResource } from './api';
import { ListSkeleton } from './ListLoading';
import { Field } from './FormControls';
import { StaffSelect } from './StaffSelect';
import { useAdmissionsDraft } from './useAdmissionsDraft';
type Option = { id: string; name: string };
export interface EvidenceDetail {
  row: StaffEvidence;
  history: EvidenceRevision[];
  accounts: EvidenceGrant[];
  custody: { previous: string; successor: string; reason: string; at: string }[];
  decisions: EvidenceDecision[];
  enrollments: { id: string; name: string; start: string }[];
  invoices: { id: string; title: string }[];
}
export function useEvidenceCommand(refresh: () => void) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    pending = useRef(false),
    last = useRef({ intent: '', key: '' });
  async function save(path: string, data: object, complete?: () => void) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    const intent = JSON.stringify([path, data]);
    if (last.current.intent !== intent) last.current = { intent, key: crypto.randomUUID() };
    try {
      await send(path, { ...data, command: last.current.key }, 'PUT');
      last.current.intent = '';
      complete?.();
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장하지 못했습니다.');
      if (isAccessDenied(e)) refresh();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { save, busy, error, setError };
}
export function NewEvidence({
  base,
  version,
  done,
}: {
  base: string;
  version: string;
  done: (id: string) => void;
}) {
  const [id] = useState(() => crypto.randomUUID()),
    [q, setQ] = useState(''),
    [search, setSearch] = useState('');
  const options = useResource<{ students: Option[]; inquiries: Option[]; reviewers: Option[] }>(
    base + '/options?q=' + encodeURIComponent(search),
    version,
  );
  const save = useEvidenceCommand(() => {});
  const { draft, set, confirmation, leaving } = useAdmissionsDraft(
    {
      kind: 'admission',
      type: 'inquiries',
      target: '',
      title: '',
      form: '',
      channel: 'either',
      due: '',
      until: '',
      reviewer: '',
    },
    save.busy,
  );
  const choices = draft.type === 'inquiries' ? options.data?.inquiries : options.data?.students;
  function submit(e: FormEvent) {
    e.preventDefault();
    void save.save(
      base + '/cases/' + id,
      {
        kind: draft.kind,
        [draft.type === 'inquiries' ? 'inquiry' : 'student']: draft.target,
        title: draft.title,
        requiredForm: draft.form,
        channel: draft.channel,
        due: draft.due || null,
        keepUntil: draft.until || null,
        reviewer: draft.reviewer,
      },
      () => {
        leaving.current = true;
        done(id);
      },
    );
  }
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(q.trim());
          set({ ...draft, target: '' });
        }}
      >
        <label>
          대상 이름 검색
          <input type="search" maxLength={120} value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <button className="button">대상 검색</button>
      </form>
      <form className="phase-form" onSubmit={submit}>
        <fieldset disabled={save.busy}>
          <Field label="증빙 구분">
            {(field) => (
              <StaffSelect
                {...field}
                label="증빙 구분"
                name="evidence-kind"
                value={draft.kind}
                disabled={save.busy}
                options={Object.entries(evidenceKinds).map(([value, label]) => ({ value, label }))}
                onChange={(value) => set({ ...draft, kind: value })}
              />
            )}
          </Field>
          <Field label="대상 구분">
            {(field) => (
              <StaffSelect
                {...field}
                label="대상 구분"
                name="evidence-target-kind"
                value={draft.type}
                disabled={save.busy}
                options={[{ value: 'inquiries', label: '입학 문의' }, { value: 'students', label: '재원 학생' }]}
                onChange={(value) => set({ ...draft, type: value, target: '' })}
              />
            )}
          </Field>
          <Field label="신청 대상">
            {(field) => (
              <StaffSelect
                {...field}
                label="신청 대상"
                name="evidence-target"
                value={draft.target}
                placeholder="대상 선택" required disabled={save.busy || !choices?.length}
                options={(choices ?? []).map((o) => ({ value: o.id, label: o.name + ' · ' + o.id }))}
                onChange={(value) => set({ ...draft, target: value })}
              />
            )}
          </Field>
          <label>
            요청 서류
            <input
              required
              maxLength={160}
              value={draft.title}
              onChange={(e) => set({ ...draft, title: e.target.value })}
            />
          </label>
          <label>
            인정 형태
            <textarea
              required
              maxLength={500}
              value={draft.form}
              onChange={(e) => set({ ...draft, form: e.target.value })}
            />
          </label>
          <Field label="접수 방식">
            {(field) => (
              <StaffSelect
                {...field}
                label="접수 방식"
                name="evidence-channel"
                value={draft.channel}
                disabled={save.busy}
                options={Object.entries(evidenceChannels).map(([value, label]) => ({ value, label }))}
                onChange={(value) => set({ ...draft, channel: value })}
              />
            )}
          </Field>
          <label>
            제출 기한
            <input
              type="date"
              value={draft.due}
              onChange={(e) => set({ ...draft, due: e.target.value })}
            />
          </label>
          <label>
            파일 열람 종료일
            <input
              type="date"
              value={draft.until}
              onChange={(e) => set({ ...draft, until: e.target.value })}
            />
          </label>
          <Field label="확인 담당">
            {(field) => (
              <StaffSelect
                {...field}
                label="확인 담당"
                name="evidence-reviewer"
                value={draft.reviewer}
                placeholder="담당 선택" required disabled={save.busy || !options.data?.reviewers.length}
                options={(options.data?.reviewers ?? []).map((o) => ({ value: o.id, label: o.name }))}
                onChange={(value) => set({ ...draft, reviewer: value })}
              />
            )}
          </Field>
          <button className="primary" disabled={!draft.target || !draft.reviewer || !!confirmation}>
            서류 요청 등록
          </button>
        </fieldset>
        {confirmation}
        {save.error && <p role="alert">{save.error}</p>}
        {options.error && (
          <button type="button" className="button" onClick={() => void options.refetch()}>
            대상 다시 조회
          </button>
        )}
      </form>
    </>
  );
}
export function EvidenceHistory({
  base,
  rows,
  query = '',
}: {
  base: string;
  rows: EvidenceRevision[];
  query?: string;
}) {
  return (
    <details>
      <summary>서류 처리 이력</summary>
      <ol>
        {rows.map((r) => (
          <li key={r.version}>
            {r.version}판 · {evidenceStates[r.state]} ·{' '}
            {new Date(r.at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}
            {r.author && ' · ' + r.author}
            {r.note && <p>{r.note}</p>}
            {r.purged && <p>보관 기한 종료 · 파일 정리 완료</p>}
            {r.file && !r.purged && (
              <div>
                <a
                  href={
                    '/api' +
                    base +
                    '/files/' +
                    r.file +
                    (query ? query + '&preview=1' : '?preview=1')
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  미리보기 · {r.name}
                </a>{' '}
                <a href={'/api' + base + '/files/' + r.file + query} download>
                  파일 내려받기
                </a>
              </div>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}
export function EvidenceSubmission({
  base,
  row,
  staff,
  refresh,
  query = '',
}: {
  base: string;
  query?: string;
  row: EvidenceCase;
  staff: boolean;
  refresh: () => void;
}) {
  const choices = [
    ...(row.channel !== 'onsite' ? ['upload'] : []),
    ...(staff && row.channel !== 'online' ? ['onsite'] : []),
    ...(staff && row.state !== 'requested' ? ['supplement'] : []),
    ...(staff && row.state === 'submitted' ? ['verify'] : []),
  ];
  const save = useEvidenceCommand(refresh);
  const [method, setMethod] = useState(choices[0]),
    [note, setNote] = useState(''),
    [due, setDue] = useState(row.due ?? ''),
    [file, setFile] = useState<File | null>(null),
    [reading, setReading] = useState(false);
  const action = choices.includes(method) ? method : choices[0],
    labels: Record<string, string> = {
      upload: row.version ? '파일 교체' : '파일 제출',
      onsite: '현장 원본 확인',
      supplement: '보완 요청',
      verify: '제출판 확인',
    };
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (reading || save.busy) return;
    setReading(true);
    try {
      let data: string | undefined;
      if (action === 'upload') {
        if (!file || file.size === 0 || file.size > evidenceMaxBytes) {
          save.setError('PDF·PNG·JPEG 파일을 512KB 이하로 선택하세요.');
          return;
        }
        data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = () => reject(Error('파일을 읽지 못했습니다. 다시 선택하세요.'));
          reader.readAsDataURL(file);
        });
      }
      await save.save(base + '/revisions' + query, {
        action,
        expected: row.version,
        note,
        ...(action === 'supplement' ? { due: due || null } : {}),
        ...(data ? { data, name: file!.name } : {}),
      });
    } catch (e) {
      save.setError(e instanceof Error ? e.message : '파일을 읽지 못했습니다.');
    } finally {
      setReading(false);
    }
  }
  if (!choices.length) return null;
  return (
    <form className="phase-form" onSubmit={submit}>
      <fieldset disabled={save.busy || reading}>
        <legend>서류 처리</legend>
        <Field label="처리 방법">
          {(field) => (
            <StaffSelect
              {...field}
              label="처리 방법"
              name="evidence-method"
              value={action}
              disabled={save.busy || reading}
              options={choices.map((value) => ({ value, label: labels[value] }))}
              onChange={(value) => setMethod(value)}
            />
          )}
        </Field>
        {action === 'upload' && (
          <label>
            제출 파일 · PDF, PNG 또는 JPEG, 최대 512KB
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg"
              required
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </label>
        )}
        {action === 'supplement' && (
          <label>
            보완 기한
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
        )}
        <label>
          {action === 'supplement'
            ? '보완 사유'
            : action === 'onsite'
              ? '확인한 원본 종류와 내용'
              : '제출·정정 사유'}
          <textarea
            maxLength={1000}
            value={note}
            required={action === 'supplement' || action === 'onsite' || row.state === 'verified'}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        {save.error && <p role="alert">{save.error}</p>}
        <button className="primary">{labels[action]}</button>
      </fieldset>
    </form>
  );
}
export function EvidenceAccess({
  base,
  grants,
  refresh,
}: {
  base: string;
  grants: EvidenceGrant[];
  refresh: () => void;
}) {
  const [email, setEmail] = useState(''),
    [role, setRole] = useState<EvidenceRole>('candidate'),
    save = useEvidenceCommand(refresh);
  const update = (email: string, role: EvidenceRole, allowed: boolean) =>
    save.save(base + '/account', {
      email,
      role,
      allowed,
      expected:
        grants.find((g) => g.email === email.trim().toLowerCase() && g.role === role)?.version ?? 0,
    });
  return (
    <details>
      <summary>서류별 제출·열람 권한</summary>
      <form
        className="phase-form"
        onSubmit={(e) => {
          e.preventDefault();
          void update(email, role, true);
        }}
      >
        <label>
          허용할 계정 이메일
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <Field label="지원자 관계">
          {(field) => (
            <StaffSelect
              {...field}
              label="지원자 관계"
              name="evidence-relation"
              value={role}
              disabled={save.busy}
              options={Object.entries(applicantRoles).map(([value, label]) => ({ value, label }))}
              onChange={(value) => setRole(value as EvidenceRole)}
            />
          )}
        </Field>
        <button className="button" disabled={save.busy}>
          이 서류 권한 부여
        </button>
      </form>
      {grants
        .filter((g) => g.allowed)
        .map((g) => (
          <p key={g.email + g.role}>
            {g.email} · {applicantRoles[g.role]}{' '}
            <button
              className="button"
              disabled={save.busy}
              onClick={() => void update(g.email, g.role, false)}
            >
              권한 회수
            </button>
          </p>
        ))}
      {save.error && <p role="alert">{save.error}</p>}
    </details>
  );
}
export function EvidenceDecisionForm({
  base,
  detail,
  refresh,
}: {
  base: string;
  detail: EvidenceDetail;
  refresh: () => void;
}) {
  const { row, decisions, enrollments, invoices } = detail,
    old = decisions[0];
  const [id] = useState(() => old?.decision ?? crypto.randomUUID());
  const [policy, setPolicy] = useState(old?.policy ?? ''),
    [note, setNote] = useState(''),
    [start, setStart] = useState(old?.startsOn ?? seoulDay()),
    [end, setEnd] = useState(old?.endsOn ?? '');
  const [item, setItem] = useState(
    old?.invoice
      ? 'i/' + old.invoice
      : old?.classId
        ? 'c/' + JSON.stringify([old.classId, old.enrollmentStart])
        : '',
  );
  const save = useEvidenceCommand(refresh);
  function write(withdraw: boolean) {
    const enrollment = item.startsWith('c/') ? JSON.parse(item.slice(2)) : null;
    void save.save(base + '/decisions/' + id, {
      expected: old?.version ?? 0,
      basis: withdraw ? old?.basis : row.version,
      state: withdraw ? 'withdrawn' : 'approved',
      policy,
      note,
      startsOn: start,
      endsOn: end,
      invoice: item.startsWith('i/') ? item.slice(2) : null,
      classId: enrollment?.[0] ?? null,
      enrollmentStart: enrollment?.[1] ?? null,
    });
  }
  return (
    <details>
      <summary>{row.kind === 'scholarship' ? '장학 선정·재무 인계' : '입학 조건 확인'}</summary>
      {old && (
        <p>
          {old.version}판 ·{' '}
          {old.state === 'withdrawn'
            ? '결정 철회'
            : old.needsReview
              ? '증빙 변경 · 재확인 필요'
              : '결정 완료'}{' '}
          · 근거 {old.basis}판
        </p>
      )}
      <form
        className="phase-form"
        onSubmit={(e) => {
          e.preventDefault();
          write(false);
        }}
      >
        <fieldset disabled={save.busy}>
          <label>
            적용 정책판
            <input
              required
              maxLength={150}
              value={policy}
              onChange={(e) => setPolicy(e.target.value)}
            />
          </label>
          {row.kind === 'scholarship' && (
            <Field label="원 수강 또는 청구">
              {(field) => (
                <StaffSelect
                  {...field}
                  label="원 수강 또는 청구"
                  name="evidence-finance-source"
                  value={item}
                  placeholder="대상 선택" required disabled={save.busy}
                  options={[
                  ...enrollments.map((c) => ({ value: 'c/' + JSON.stringify([c.id, c.start]), label: c.name + ' · ' + c.start })),
                  ...invoices.map((i) => ({ value: 'i/' + i.id, label: i.title })),
                ]}
                  onChange={(value) => setItem(value)}
                />
              )}
            </Field>
          )}
          <label>
            적용 시작일
            <input required type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            적용 종료일
            <input
              type="date"
              required
              min={start}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
          <label>
            결정 또는 철회 사유
            <textarea
              required
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <button className="primary" disabled={row.state !== 'verified'}>
            {old ? '결정 정정' : '결정 확정'}
          </button>
          {old?.state === 'approved' && (
            <button
              className="button"
              type="button"
              disabled={!note.trim()}
              onClick={() => write(true)}
            >
              결정 철회
            </button>
          )}
        </fieldset>
      </form>
      {save.error && <p role="alert">{save.error}</p>}
    </details>
  );
}

export function EvidencePurge({
  base,
  detail,
  refresh,
}: {
  base: string;
  detail: EvidenceDetail;
  refresh: () => void;
}) {
  const [confirm, setConfirm] = useState(false),
    save = useEvidenceCommand(refresh);
  if (
    !detail.row.canManage ||
    !detail.row.keepUntil ||
    detail.row.keepUntil >= seoulDay() ||
    !detail.history.some((x) => x.file && !x.purged)
  )
    return null;
  return (
    <details>
      <summary>기한이 지난 첨부 정리</summary>
      <p>첨부 파일의 내용을 지우고 파일명·확인판·담당 이력은 보관합니다.</p>
      <label>
        <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />이
        서류의 첨부를 지우는 데 동의합니다.
      </label>
      <button
        className="button"
        disabled={!confirm || save.busy}
        onClick={() => void save.save(base + '/purge', { confirm: true })}
      >
        첨부 파일 정리
      </button>
      {save.error && <p role="alert">{save.error}</p>}
    </details>
  );
}

export function EvidenceTakeover({
  base,
  record,
  refresh,
}: {
  base: string;
  record: StaffEvidence;
  refresh: () => void;
}) {
  const [reason, setReason] = useState(''),
    save = useEvidenceCommand(refresh);
  return (
    <form
      className="phase-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save.save(base + '/custody', { previous: record.custodian, reason });
      }}
    >
      <p>기존 관리 담당자의 운영 권한이 종료됐습니다.</p>
      <label>
        관리 인수 사유
        <textarea
          maxLength={500}
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <button className="button" disabled={save.busy || !reason.trim()}>
        이 서류 관리 인수
      </button>
      {save.error && <p role="alert">{save.error}</p>}
    </form>
  );
}
