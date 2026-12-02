import { useState } from 'react';
import { applicantRoles, type EvidenceRole } from '../shared/evidence';
import type { LevelTestRoster } from '../shared/level-tests';
import { StaffSelect } from './StaffSelect';
import { useResource, send } from './api';
type Release = {
  email: string;
  inquiry: string;
  role: EvidenceRole;
  version: number;
  source: number;
  allowed: boolean;
  scores: Record<string, number>;
};
export function ExamAccess({
  base,
  version,
  roster,
}: {
  base: string;
  version: string;
  roster: LevelTestRoster;
}) {
  const path = base.replace(/\/level-tests$/, '/exam-access') + '/' + roster.session.id;
  const staff = useResource<
    { actor: string; name: string; allowed: boolean; canAssign: boolean; version: number }[]
  >(path + '/assignees', version);
  const releases = useResource<Release[]>(path + '/releases', version);
  const [pendingAssignee, setPendingAssignee] = useState<{ actor: string; allowed: boolean } | null>(
    null,
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [email, setEmail] = useState(''),
    [role, setRole] = useState<EvidenceRole>('candidate');
  const [inquiry, setInquiry] = useState(''),
    [sections, setSections] = useState<string[]>([]),
    [retry, setRetry] = useState({ intent: '', key: '' });
  async function apply(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
      await Promise.all([staff.refetch(), releases.refetch()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }
  const member = roster.rows.find((r) => r.inquiryId === inquiry && r.status === 'graded');
  function publish(
    id: string,
    body: {
      email: string;
      role: EvidenceRole;
      source: number;
      sections: string[];
      allowed: boolean;
      expected: number;
    },
  ) {
    const intent = JSON.stringify([id, body]),
      key = retry.intent === intent ? retry.key : crypto.randomUUID();
    setRetry({ intent, key });
    return send(path + '/releases/' + id + '/' + key, body, 'PUT');
  }
  return (
    <details>
      <summary>시험 담당·결과 공개</summary>
      <fieldset disabled={busy}>
        <legend>채점 담당</legend>
        {staff.error ? (
          <button className="button" onClick={() => void staff.refetch()}>
            담당 목록 다시 조회
          </button>
        ) : (
          staff.data?.map((s) => (
            <label key={s.actor}>
              <input
                type="checkbox"
                checked={pendingAssignee?.actor === s.actor ? pendingAssignee.allowed : s.allowed}
                onChange={(event) => {
                  const allowed = event.currentTarget.checked;
                  setPendingAssignee({ actor: s.actor, allowed });
                  void apply(() =>
                    send(
                      path + '/assignees/' + encodeURIComponent(s.actor),
                      { expected: s.version, allowed },
                      'PUT',
                    ),
                  ).finally(() => setPendingAssignee(null));
                }}
              />
              {s.name}
              {!s.canAssign && ' · 배정 해제만 가능'}
            </label>
          ))
        )}
      </fieldset>
      <span className="sr-only" role="status">{pendingAssignee && '담당 배정을 저장하고 있습니다.'}</span>
      <form
        className="phase-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!member) return;
          const old = releases.data?.find(
            (x) =>
              x.inquiry === inquiry && x.email === email.trim().toLowerCase() && x.role === role,
          );
          void apply(() =>
            publish(inquiry, {
              email: email.trim(),
              role,
              source: member.version,
              sections,
              allowed: true,
              expected: old?.version ?? 0,
            }),
          );
        }}
      >
        <fieldset disabled={busy}>
          <legend>결과 공개</legend>
          <div className="staff-field">
            <span>공개할 응시자</span>
            <StaffSelect required disabled={busy} label="공개할 응시자" name="result-candidate"
              value={inquiry} placeholder="응시자 선택"
              options={roster.rows.filter((r) => r.status === 'graded')
                .map((r) => ({ value: r.inquiryId, label: r.inquiryName }))}
              onChange={(value) => {
                setInquiry(value);
                setSections([]);
              }} />
          </div>
          <label>
            수신 계정 이메일
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <div className="staff-field">
            <span>수신자 관계</span>
            <StaffSelect disabled={busy} label="수신자 관계" name="result-recipient-role"
              value={role} options={Object.entries(applicantRoles).map(([value, label]) => ({ value, label }))}
              onChange={(value) => setRole(value as EvidenceRole)} />
          </div>
          {member && (
            <fieldset>
              <legend>공개 영역 · 채점 {member.version}판</legend>
              {Object.entries(member.scores).map(([k, v]) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={sections.includes(k)}
                    onChange={(e) =>
                      setSections(
                        e.target.checked ? [...sections, k] : sections.filter((x) => x !== k),
                      )
                    }
                  />
                  {k} · {v}점
                </label>
              ))}
            </fieldset>
          )}
          <button className="primary" disabled={!sections.length || !member || !releases.data}>
            선택한 결과 공개
          </button>
        </fieldset>
      </form>
      {releases.error ? (
        <button className="button" onClick={() => void releases.refetch()}>
          공개 이력 다시 조회
        </button>
      ) : (
        <ul>
          {releases.data?.map((x) => (
            <li key={x.inquiry + '/' + x.role + '/' + x.email}>
              {roster.rows.find((r) => r.inquiryId === x.inquiry)?.inquiryName} · {x.email} ·{' '}
              {applicantRoles[x.role]} · {x.version}판 ·{' '}
              {x.allowed ? Object.keys(x.scores).join(', ') : '회수'}
              {x.allowed && (
                <button
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    void apply(() =>
                      publish(x.inquiry, {
                        email: x.email,
                        role: x.role,
                        expected: x.version,
                        source: x.source,
                        sections: [],
                        allowed: false,
                      }),
                    )
                  }
                >
                  공개 회수
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
export function PortalExamResults({
  role,
  version,
  query,
}: {
  role: EvidenceRole;
  version: string;
  query: string;
}) {
  const list = useResource<
    {
      org: string;
      academy: string;
      session: string;
      title: string;
      name: string;
      day: string;
      version: number;
      source: number;
      scores: Record<string, number>;
    }[]
  >('/portal/exam-results/' + role + query, version);
  return (
    <section className="card portal-card">
      <h2>공개된 입학 시험 결과</h2>
      {list.error ? (
        <button className="button" onClick={() => void list.refetch()}>
          시험 결과 다시 조회
        </button>
      ) : !list.data ? (
        <span role="status">조회 중</span>
      ) : list.data.length ? (
        <ul className="portal-list">
          {list.data.map((r) => (
            <li key={[r.org, r.session, r.name, r.version].join('/')}>
              <div>
                <strong>
                  {r.name} · {r.title}
                </strong>
                <span>
                  {r.academy} · {r.day} · 채점 {r.source}판
                </span>
                {Object.entries(r.scores).map(([k, v]) => (
                  <p key={k}>
                    {k} · {v}점
                  </p>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p>공개된 시험 결과가 없습니다.</p>
      )}
    </section>
  );
}
