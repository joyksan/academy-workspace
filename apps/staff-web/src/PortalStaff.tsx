'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { GuardianAccount } from '../shared/portal';
import { isCalendarDay, seoulDay, type LessonRow } from '../shared/school';
import { send, useResource } from './api';
import { ListLoadStatus, ListSkeleton } from './ListLoading';
import '../app/portal.css';

type TeachingDay = { day: string; lessons: (LessonRow & { hasAssessment: boolean })[] };

export function TeacherToday({ org, version }: { org: string; version: string }) {
  const [day, setDay] = useState(seoulDay);
  useEffect(() => {
    const saved = new URLSearchParams(location.search).get('day');
    if (saved && isCalendarDay(saved)) setDay(saved);
  }, []);
  const result = useResource<TeachingDay>(
    '/school/' + encodeURIComponent(org) + '/teacher-day?day=' + day,
    version,
  );
  const refetch = result.refetch;
  useEffect(() => {
    function recheck() {
      if (!document.hidden) void refetch();
    }
    window.addEventListener('pageshow', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      window.removeEventListener('pageshow', recheck);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, [refetch]);
  function changeDay(value: string) {
    if (!isCalendarDay(value)) return;
    setDay(value);
    const url = new URL(location.href);
    url.searchParams.set('day', value);
    history.replaceState(history.state, '', url);
  }
  const base = '/s/' + encodeURIComponent(org);
  return (
    <section className="card portal-staff" aria-labelledby="portal-today-title">
      <div className="portal-title">
        <h2 id="portal-today-title">담당 수업</h2>
        <a href={base + '/statements/'}>내 정산 명세</a>
      </div>
      <label>
        수업일 <input type="date" value={day} onChange={(e) => changeDay(e.target.value)} />
      </label>
      <button className="button" onClick={() => void refetch()}>
        담당 수업 다시 조회
      </button>
      <ListLoadStatus fetching={result.loading} ready={!!result.data} />
      {result.error ? (
        <p role="alert">
          {result.error.message}{' '}
          <button className="button" onClick={() => void result.refetch()}>
            다시 조회
          </button>
        </p>
      ) : !result.data ? (
        <ListSkeleton />
      ) : result.data.lessons.length ? (
        <ul className="portal-list">
          {result.data.lessons.map((lesson) => (
            <li key={lesson.id}>
              <div>
                <strong>{lesson.name}</strong>
                <span>
                  {lesson.startsAt} · {lesson.kind} · 출결 {lesson.marked}/{lesson.total}
                </span>
              </div>
              <div className="portal-actions">
                <a href={base + '/attendance/?' + new URLSearchParams({ day, lesson: lesson.id })}>
                  출결 명부
                </a>
                {lesson.hasAssessment && (
                  <a href={base + '/learning/?' + new URLSearchParams({ day, lesson: lesson.id })}>
                    평가 입력
                  </a>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p>이 날의 담당 수업이 없습니다.</p>
      )}
    </section>
  );
}

export function GuardianAccountLink({ org, version }: { org: string; version: string }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [revision, setRevision] = useState(0);
  const [target, setTarget] = useState<GuardianAccount | null>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const prefix = '/school/' + encodeURIComponent(org) + '/portal-accounts';
  const list = useResource<GuardianAccount[]>(
    prefix + '?q=' + encodeURIComponent(filter),
    version + '/' + revision,
  );
  const selection = list.data?.find((r) => r.guardian === target?.guardian);
  async function update(e: FormEvent, remove = false) {
    e.preventDefault();
    if (!selection || busy) return;
    setBusy(true);
    setMessage('');
    try {
      await send(
        prefix + '/' + encodeURIComponent(selection.guardian),
        { email: remove ? null : email.trim(), expected: selection.linked },
        'PUT',
      );
      setTarget(null);
      setEmail('');
      setMessage(remove ? '계정 연결을 해제했습니다.' : '보호자 계정을 연결했습니다.');
      setRevision((v) => v + 1);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '계정 연결을 저장하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="portal-staff guardian-manager" aria-labelledby="guardian-link-title">
      <div className="guardian-manager-intro">
        <h2 id="guardian-link-title">연결할 보호자 찾기</h2>
        <p>연결 전 이름과 보호자 코드를 확인하세요.</p>
      </div>
      <form
        className="portal-actions"
        onSubmit={(e) => {
          e.preventDefault();
          setTarget(null);
          setFilter(query.trim());
        }}
      >
        <label>
          보호자 찾기
          <input type="search" placeholder="이름 또는 보호자 코드" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={120} />
        </label>
        <button className="button">검색</button>
      </form>
      <ListLoadStatus fetching={list.loading} ready={!!list.data} />
      {list.error ? (
        <p role="alert">
          {list.error.message}{' '}
          <button className="button" onClick={() => void list.refetch()}>
            다시 조회
          </button>
        </p>
      ) : !list.data ? (
        <ListSkeleton />
      ) : list.data.length === 0 ? (
        <p>조건에 맞는 보호자가 없습니다.</p>
      ) : (
        <><h3 className="guardian-results-title">보호자 <span>{list.data.length}명 표시</span></h3>
        <ul className="portal-list">
          {list.data.map((row) => (
            <li key={row.guardian}>
              <div>
                <strong>
                  {row.name} · {row.guardian}
                </strong>
                <span className="guardian-account-state" data-linked={row.linked ? 'true' : undefined}>{row.email ?? '미연결'}</span>
              </div>
              <button
                className="button"
                aria-expanded={selection?.guardian === row.guardian}
                onClick={() => {
                  setTarget(row);
                  setEmail(row.email ?? '');
                  setMessage('');
                }}
              >
                계정 선택
              </button>
              {selection?.guardian === row.guardian && (
                <form className="portal-edit" onSubmit={(e) => void update(e)}>
                  <label>
                    {row.name} 계정 이메일{' '}
                    <input
                      type="email"
                      autoComplete="off"
                      required
                      value={email}
                      maxLength={254}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </label>
                  <button className="primary" disabled={busy}>
                    연결 저장
                  </button>
                  {row.linked && (
                    <button
                      className="button"
                      type="button"
                      disabled={busy}
                      onClick={(e) => void update(e, true)}
                    >
                      연결 해제
                    </button>
                  )}
                  <button className="button" type="button" disabled={busy} onClick={() => setTarget(null)}>
                    닫기
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul></>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
