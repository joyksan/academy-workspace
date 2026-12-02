import { useEffect, useRef, useState } from 'react';
import type { PortalBinding, RequestGrant } from '../shared/academic-requests';
import { send, useResource } from './api';
import { RequestStudentSelect } from './AcademicRequestsDesk';
import { ListLoadStatus } from './ListLoading';

function LinkEditor({
  student,
  base,
  version,
  back,
  reload,
}: {
  student: PortalBinding;
  base: string;
  version: string;
  back: () => void;
  reload: () => void;
}) {
  const [email, setEmail] = useState(student.email ?? ''),
    [expires, setExpires] = useState(''),
    [code, setCode] = useState('');
  const [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const current = useRef(true),
    lock = useRef(false),
    last = useRef({ intent: '', code: '' }),
    expected = useRef(student.id);
  useEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
    };
  }, []);
  const grants = useResource<RequestGrant[]>(base + '/settings', version);
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    try {
      await fn();
    } catch (e) {
      if (current.current) setMessage(e instanceof Error ? e.message : '처리하지 못했습니다.');
    } finally {
      lock.current = false;
      if (current.current) setBusy(false);
    }
  }
  async function issue() {
    const expiresAt = new Date(expires).toISOString(),
      intent = JSON.stringify([email.trim(), expiresAt]);
    if (last.current.intent !== intent) last.current = { intent, code: crypto.randomUUID() };
    const next = last.current.code;
    const result = await send<{ id: string }>(
      base + '/link',
      { expected: expected.current, code: next, email: email.trim(), expiresAt },
      'PUT',
    );
    if (current.current) {
      expected.current = result.id;
      setCode(next);
      setMessage('확인한 학생에게 연결 코드와 만료 시각을 전달하세요.');
    }
  }
  return (
    <div className="portal-edit">
      <button className="button" onClick={back}>
        학생 목록으로
      </button>
      <h3>
        {student.name} · {student.student}
      </h3>
      <p>
        {code
          ? '연결 대기'
          : student.claimedAt
            ? '학생 계정 연결됨'
            : student.id
              ? '발급한 코드 있음'
              : '학생 계정 미연결'}
      </p>
      <form
        className="phase-form"
        onSubmit={(e) => {
          e.preventDefault();
          void run(issue);
        }}
      >
        <label>
          학생 계정 이메일
          <input
            type="email"
            required
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label>
          코드 만료 시각
          <input
            type="datetime-local"
            required
            value={expires}
            onChange={(e) => setExpires(e.target.value)}
          />
        </label>
        <button className="primary" disabled={busy}>
          {expected.current ? '연결 코드 교체' : '연결 코드 발급'}
        </button>
      </form>
      {code && (
        <p>
          일회용 연결 코드 <output aria-label="발급한 학생 연결 코드">{code}</output>
        </p>
      )}
      {expected.current && (
        <button
          className="button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await send(base + '/link', { expected: expected.current, code: null }, 'PUT');
              if (current.current) {
                setCode('');
                expected.current = null;
                reload();
              }
            })
          }
        >
          학생 연결 해제
        </button>
      )}
      <h3>보호자 신청권</h3>
      <ListLoadStatus fetching={grants.loading} ready={!!grants.data} />
      {grants.error ? (
        <button className="button" onClick={() => void grants.refetch()}>
          보호자 관계 다시 조회
        </button>
      ) : !grants.data ? null : grants.data.length === 0 ? (
        <p>현재 연결된 보호자가 없습니다.</p>
      ) : (
        <ul className="portal-list">
          {grants.data.map((g) => (
            <li key={g.guardian + '/' + g.startsOn}>
              <span>
                {g.name} · {g.guardian} · {g.allowed ? '신청 가능' : '신청권 없음'}
              </span>
              <button
                className="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await send(
                      base + '/grants/' + encodeURIComponent(g.guardian),
                      { allowed: !g.allowed, startsOn: g.startsOn, expected: g.version },
                      'PUT',
                    );
                    await grants.refetch();
                  })
                }
              >
                {g.allowed ? '신청권 회수' : '신청권 부여'}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p role="status">{message}</p>
    </div>
  );
}
export function AcademicRequestsSettings({ org, version }: { org: string; version: string }) {
  const [target, setTarget] = useState<PortalBinding | null>(null),
    [rev, setRev] = useState(0);
  const base = '/school/' + encodeURIComponent(org) + '/academic-requests';
  return (
    <section className="card portal-staff">
      <h2>학생 계정과 신청권</h2>
      {target ? (
        <LinkEditor
          key={target.student}
          student={target}
          version={version + '/' + rev}
          base={base + '/students/' + encodeURIComponent(target.student)}
          back={() => setTarget(null)}
          reload={() => {
            setTarget(null);
            setRev((v) => v + 1);
          }}
        />
      ) : (
        <RequestStudentSelect prefix={base} version={version + '/' + rev} select={setTarget} />
      )}
    </section>
  );
}
