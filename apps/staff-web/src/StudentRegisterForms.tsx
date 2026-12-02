import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type {
  RegisterOptions,
  RegisterPreview,
  RegisterProfile,
  RegisterStudent,
  RegisterIssueDetail,
} from '../shared/student-register';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';
import { useStaffCommand } from './useStaffCommand';
import { useAdmissionsDraft } from './useAdmissionsDraft';
import { downloadStaffFile } from './SelectionExport';
import { isAccessDenied, send, useResource } from './api';

export function RegisterSourceForm({
  src,
  base,
  canPrint,
  refresh,
  done,
}: {
  src: RegisterStudent;
  base: string;
  canPrint: boolean;
  refresh: () => void;
  done: () => void;
}) {
  const req = useStaffCommand(refresh);
  const { draft, set, confirmation, leaving } = useAdmissionsDraft(
    {
      registrationNumber: src.registrationNumber,
      address: src.address,
      phone: src.phone,
      periods: src.periods,
      subjects: src.enrollments.map(
        (e) =>
          src.subjects
            .find((s) => s.classId === e.classId && s.startsOn === e.startsOn)
            ?.subjects.join(', ') ?? '',
      ),
      reason: '',
    },
    req.busy,
  );
  function save(e: FormEvent) {
    e.preventDefault();
    if (!canPrint || req.busy || !draft.reason.trim() || confirmation) return;
    const profile: RegisterProfile = {
      registrationNumber: draft.registrationNumber,
      address: draft.address,
      phone: draft.phone,
      periods: draft.periods,
      subjects: src.enrollments.map((e, i) => ({
        classId: e.classId,
        startsOn: e.startsOn,
        subjects: draft.subjects[i]
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean),
      })),
    };
    void req.run(
      base + '/students/' + encodeURIComponent(src.id) + '/commands/',
      { expected: src.version, reason: draft.reason, profile },
      true,
      () => {
        leaving.current = true;
        done();
      },
    );
  }
  return (
    <form className="phase-form" onSubmit={save}>
      <p>
        {src.name} · {src.id} · 원본 {src.version}판
      </p>
      <fieldset disabled={!canPrint || req.uncertain || req.busy || !!confirmation}>
        {(['registrationNumber', 'address', 'phone'] as const).map((key, i) => (
          <label key={key}>
            {['등록번호', '주소', '전화번호'][i]}
            <input
              maxLength={[80, 250, 60][i]}
              value={draft[key]}
              onChange={(e) => set({ ...draft, [key]: e.target.value })}
            />
          </label>
        ))}
        <section aria-label="학원 입퇴원 이력">
          <h3>학원 입퇴원 이력</h3>
          {draft.periods.map((p, i) => (
            <div key={i}>
              <StaffCalendar
                label={i + 1 + '차 입원일'}
                value={p.admittedOn}
                emptyLabel="입원일 선택"
                optional
                onChange={(v) =>
                  set({
                    ...draft,
                    periods: draft.periods.map((r, n) => (i === n ? { ...r, admittedOn: v } : r)),
                  })
                }
              />
              <StaffCalendar
                label={i + 1 + '차 퇴원일'}
                value={p.leftOn ?? ''}
                emptyLabel="계속 재원"
                optional
                onChange={(v) =>
                  set({
                    ...draft,
                    periods: draft.periods.map((r, n) =>
                      i === n ? { ...r, leftOn: v || null } : r,
                    ),
                  })
                }
              />
              <button
                type="button"
                className="text-button"
                onClick={() => set({ ...draft, periods: draft.periods.filter((_, n) => n !== i) })}
              >
                {i + 1}차 삭제
              </button>
            </div>
          ))}
          <button
            type="button"
            className="button"
            onClick={() =>
              set({ ...draft, periods: [...draft.periods, { admittedOn: '', leftOn: null }] })
            }
          >
            입원 이력 추가
          </button>
        </section>
        {src.enrollments.map((e, i) => (
          <label key={e.classId + e.startsOn}>
            {e.className} 교습과목 · {e.startsOn} ~ {e.endsOn ?? '수강 중'}
            <input
              aria-label={e.className + ' ' + e.startsOn + ' 교습과목'}
              value={draft.subjects[i]}
              placeholder="여러 과목은 쉼표로 구분"
              onChange={(ev) =>
                set({
                  ...draft,
                  subjects: draft.subjects.map((s, n) => (i === n ? ev.target.value : s)),
                })
              }
            />
          </label>
        ))}
        {canPrint && (
          <label>
            원본 확인 사유
            <input
              value={draft.reason}
              maxLength={500}
              required
              onChange={(e) => set({ ...draft, reason: e.target.value })}
            />
          </label>
        )}
      </fieldset>
      {req.error && <p role="alert">{req.error}</p>}
      {confirmation}
      {canPrint && (
        <button
          className="primary"
          disabled={
            req.busy ||
            !!confirmation ||
            !draft.reason.trim() ||
            draft.periods.some((p) => !p.admittedOn)
          }
        >
          {req.uncertain ? '저장 결과 확인' : '대장 원본 저장'}
        </button>
      )}
    </form>
  );
}

export function RegisterIssueForm({
  preview: p,
  base,
  refresh,
  done,
}: {
  preview: RegisterPreview;
  base: string;
  refresh: () => void;
  done: (id: string) => void;
}) {
  const req = useStaffCommand(refresh),
    { draft, set, confirmation, leaving } = useAdmissionsDraft({ reason: '' }, req.busy);
  const { classId, day, subject } = p.snapshot,
    version = p.issues[0]?.version ?? 0;
  return (
    <form
      className="phase-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!draft.reason.trim() || confirmation || req.busy) return;
        void req.run<{ id: string }>(
          base + '/issues/commands/',
          { classId, day, subject, digest: p.digest, expected: version, reason: draft.reason },
          true,
          (r) => {
            leaving.current = true;
            done(r.id);
          },
        );
      }}
    >
      <p>
        {p.snapshot.className} · {subject} · {day} · {p.snapshot.rows.length}건 · {version + 1}판
      </p>
      <label>
        {version ? '정정 사유' : '발급 사유'}
        <input
          required
          maxLength={500}
          disabled={req.busy || req.uncertain || !!confirmation}
          value={draft.reason}
          onChange={(e) => set({ reason: e.target.value })}
        />
      </label>
      {req.error && <p role="alert">{req.error}</p>}
      {confirmation}
      <button className="primary" disabled={req.busy || !!confirmation || !draft.reason.trim()}>
        {req.uncertain ? '발급 결과 확인' : version ? '정정판 발급' : '정식 대장 발급'}
      </button>
    </form>
  );
}

export function RegisterDownload({
  base,
  issue,
  refresh,
}: {
  base: string;
  issue: RegisterIssueDetail;
  refresh: () => void;
}) {
  const active = useRef<AbortController | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useLayoutEffect(() => () => active.current?.abort(), [base, issue.id]);
  async function download() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      await downloadStaffFile(
        base + '/issues/' + issue.id + '/pdf',
        '수강생 대장 ' + issue.snapshot.day + ' ' + issue.version + '판.pdf',
        { signal: controller.signal },
      );
    } catch (e) {
      if (!controller.signal.aborted) {
        setError('PDF를 내려받지 못했습니다. 출력 권한을 확인하세요.');
        if (isAccessDenied(e)) refresh();
      }
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <>
      <button className="button" disabled={busy} onClick={() => void download()}>
        {busy ? '내려받는 중' : '대장 PDF 내려받기'}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export function RegisterPermissions({
  options,
  base,
  done,
  refresh,
}: {
  options: RegisterOptions;
  base: string;
  done: () => void;
  refresh: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const { draft, set, confirmation, leaving } = useAdmissionsDraft(
    { id: '', allowed: false, reason: '' },
    busy,
  );
  const person = options.colleagues.find((e) => e.id === draft.id);
  if (!options.colleagues.length) return <p>출력 권한을 변경할 다른 운영 담당이 없습니다.</p>;
  return (
    <form
      className="phase-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!person || busy || confirmation || !draft.reason.trim()) return;
        setBusy(true);
        setError('');
        try {
          await send(
            base + '/permissions/' + encodeURIComponent(person.id),
            { allowed: draft.allowed, expected: person.version, reason: draft.reason },
            'PUT',
          );
          leaving.current = true;
          done();
        } catch (e) {
          setError(e instanceof Error ? e.message : '권한 설정을 저장하지 못했습니다.');
          refresh();
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy || !!confirmation}>
        <label>
          운영 담당
          <StaffSelect
            name="registerEmployee"
            label="운영 담당"
            value={draft.id || 'none'}
            options={[
              { value: 'none', label: '담당 선택' },
              ...options.colleagues.map((c) => ({ value: c.id, label: c.name })),
            ]}
            onChange={(id) =>
              set({
                ...draft,
                id,
                allowed: options.colleagues.find((c) => c.id === id)?.canPrint ?? false,
              })
            }
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={draft.allowed}
            onChange={(e) => set({ ...draft, allowed: e.target.checked })}
          />
          원본 정정·발급·PDF 출력 허용
        </label>
        <label>
          권한 변경 사유
          <input
            required
            maxLength={500}
            value={draft.reason}
            onChange={(e) => set({ ...draft, reason: e.target.value })}
          />
        </label>
      </fieldset>
      {confirmation}
      {error && <p role="alert">{error}</p>}
      <button
        className="primary"
        disabled={
          !person ||
          person.canPrint === draft.allowed ||
          !draft.reason.trim() ||
          busy ||
          !!confirmation
        }
      >
        출력 권한 저장
      </button>
    </form>
  );
}

export function RegisterHistory({
  base,
  version,
  source,
}: {
  base: string;
  version: string;
  source: boolean;
}) {
  const [open, setOpen] = useState(false);
  const history = useResource<
    { at: string; actor: string; action?: string; version?: number; reason?: string }[]
  >(open ? base : null, version);
  return (
    <section>
      <button className="button" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {source ? '원본 변경 이력' : '열람·출력 이력'}
      </button>
      {open &&
        (history.error ? (
          <p role="alert">
            이력을 열 수 없습니다.{' '}
            <button type="button" className="text-button" onClick={() => void history.refetch()}>
              다시 조회
            </button>
          </p>
        ) : !history.data ? (
          <p role="status">이력을 불러오는 중입니다.</p>
        ) : !history.data.length ? (
          <p>기록된 이력이 없습니다.</p>
        ) : (
          <ol className="exam-entries">
            {history.data.map((r, i) => (
              <li key={i}>
                <strong>
                  {source
                    ? r.version + '판'
                    : r.action === 'download'
                      ? 'PDF 다운로드'
                      : '발급판 열람'}{' '}
                  · {r.actor}
                </strong>
                <time dateTime={r.at}>
                  {new Date(r.at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}
                </time>
                {r.reason && <span>{r.reason}</span>}
              </li>
            ))}
          </ol>
        ))}
    </section>
  );
}
