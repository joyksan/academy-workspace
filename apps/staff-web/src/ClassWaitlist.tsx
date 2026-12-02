import { useLayoutEffect, useRef, useState } from 'react';
import type { ClassWaitlistDetail } from '../shared/class-waitlist';
import { seoulDay, type RegistrationOptions } from '../shared/school';
import { isAccessDenied, send, useResource } from './api';
import { ListLoadStatus, RecordSkeleton } from './ListLoading';
import { DataSheet, SheetFillerCell } from './DataSheet';
import { State } from './ui';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';

interface Props {
  prefix: string;
  version: string;
  inquiry?: string;
  registered?: boolean;
  openInquiry: (id: string) => void;
  openRegistration?: () => void;
  restore?: (defer: boolean) => void;
  selection?: { classId: string; on: string; change: (classId: string, on: string) => void };
}
const statusNames = { waiting: '대기 중', withdrawn: '대기 취소', promoted: '수강 확정' };
const time = (value: string) => new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });

function SelectedClass({
  prefix,
  version,
  inquiry,
  classId,
  on,
  registered,
  openInquiry,
  openRegistration,
  restore,
}: Props & { classId: string; on: string }) {
  const base = prefix + '/admissions/waitlist/classes/' + encodeURIComponent(classId);
  const view = useResource<ClassWaitlistDetail>(
    base + '?on=' + encodeURIComponent(on) + (inquiry ? '&inquiry=' + encodeURIComponent(inquiry) : ''),
    version,
  );
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    restore?.(!view.data && !view.error);
  }, [view.data, view.error, restore]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [capacityDraft, editCapacity] = useState<{ version: number; text: string } | null>(null);
  const attempt = useRef({ signature: '', key: '' });
  const inFlight = useRef(false);
  async function save(path: string, payload: object, success: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setFeedback('');
    const signature = JSON.stringify([path, payload]);
    if (attempt.current.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
    try {
      await send(base + path + '/' + attempt.current.key, payload, 'PUT');
      if (!mounted.current) return;
      attempt.current.signature = '';
      setFeedback(success);
      if (path === '/capacity') editCapacity(null);
      await view.refetch();
    } catch (err) {
      if (!mounted.current) return;
      setError(err instanceof Error ? err.message : '저장 결과를 확인하지 못했습니다. 다시 시도하세요.');
      await view.refetch();
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  if (view.error)
    return (
      <p role="alert">
        {isAccessDenied(view.error)
          ? '대기 명단 열람 권한을 확인하세요.'
          : '정원과 대기 명단을 불러오지 못했습니다.'}{' '}
        <button type="button" className="button" onClick={() => void view.refetch()}>
          다시 조회
        </button>
      </p>
    );
  const detail = view.data;
  if (!detail) return <RecordSkeleton />;
  const latest = detail.history[0];
  const active = latest?.status === 'waiting';
  const capacity = capacityDraft?.text ?? detail.capacity?.toString() ?? '';
  const capacityChanged = capacityDraft !== null && capacityDraft.version !== detail.capacityVersion;
  const setStatus = (action: 'join' | 'cancel' | 'promote', success: string) =>
    void save(
      '/inquiries/' + inquiry,
      {
        action,
        expected: latest?.id ?? null,
        ...(action === 'promote' ? { startsOn: on } : {}),
      },
      success,
    );

  return (
    <div>
      <ListLoadStatus fetching={view.loading} ready />
      <p>
        기준일 수강 {detail.enrolled}명 · 이후 최대 수강 {detail.peak}명 · 정원{' '}
        {detail.capacity === null ? '미설정' : detail.capacity + '명'}
      </p>
      <details>
        <summary>정원 변경</summary>
        <form
          className="phase-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (capacityChanged || !capacityDraft) return;
            void save(
              '/capacity',
              {
                capacity: capacity === '' ? null : Number(capacity),
                expected: capacityDraft?.version ?? detail.capacityVersion,
              },
              '정원을 저장했습니다.',
            );
          }}
        >
          <label>
            반 정원{' '}
            <input
              aria-label="반 정원"
              type="number"
              min={0}
              max={2147483647}
              step={1}
              placeholder="미설정"
              disabled={busy}
              value={capacity}
              onChange={(event) =>
                editCapacity({
                  version: capacityDraft?.version ?? detail.capacityVersion,
                  text: event.target.value,
                })
              }
            />
          </label>
          <button type="submit" className="button" disabled={busy || !capacityDraft || capacityChanged}>
            정원 저장
          </button>
          {capacityChanged && (
            <div role="status">
              <p>
                다른 직원이 정원을 변경했습니다. 현재 정원은{' '}
                {detail.capacity === null ? '미설정' : detail.capacity + '명'}입니다.
              </p>
              <button
                type="button"
                className="button"
                onClick={() => {
                  editCapacity(null);
                  setError('');
                }}
              >
                최신 정원 불러오기
              </button>
            </div>
          )}
        </form>
      </details>
      {inquiry ? (
        <h4>접수순 대기 명단 · {detail.waiting.length}명</h4>
      ) : (
        <h2>접수순 대기 명단 · {detail.waiting.length}명</h2>
      )}
      {!inquiry ? (
        <DataSheet
          tableLabel="반별 대기자"
          regionLabel="대기자 명단 가로 스크롤"
          columns={[
            { key: 'queue', label: '순번', width: 56 },
            { key: 'student', label: '학생', width: 140 },
            { key: 'joined', label: '접수 일시', width: 190 },
          ]}
          tableBusy={view.loading}
          afterTable={!detail.waiting.length && <State title="대기자가 없습니다." />}
        >
          {detail.waiting.map((entry, index) => (
            <tr key={entry.id}>
              <td>{index + 1}</td>
              <td>
                <button
                  className="register-link"
                  type="button"
                  aria-label={entry.name + ' 문의 열기'}
                  data-focus={'queue-inquiry-' + entry.inquiry}
                  onClick={() => openInquiry(entry.inquiry)}
                >
                  {entry.name}
                </button>
              </td>
              <td>{time(entry.joinedAt)}</td>
              <SheetFillerCell />
            </tr>
          ))}
        </DataSheet>
      ) : detail.waiting.length > 0 ? (
        <ol>
          {detail.waiting.map((entry) => (
            <li key={entry.id}>
              {entry.inquiry === inquiry ? (
                <strong>{entry.name}</strong>
              ) : (
                <button
                  className="button"
                  type="button"
                  data-focus={'queue-inquiry-' + entry.inquiry}
                  onClick={() => openInquiry(entry.inquiry)}
                >
                  {entry.name} 문의 열기
                </button>
              )}
              {' · ' + time(entry.joinedAt)}
            </li>
          ))}
        </ol>
      ) : (
        <State title="대기자가 없습니다." />
      )}
      {inquiry && (
        <div className="consult-actions">
          {active ? (
            <>
              {!registered ? (
                <button type="button" className="primary" disabled={busy} onClick={openRegistration}>
                  학적 전환 열기
                </button>
              ) : (
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => setStatus('promote', '선택한 기준일부터 수강을 확정했습니다.')}
                >
                  수강 추가 확정
                </button>
              )}
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => setStatus('cancel', '대기를 취소했습니다.')}
              >
                대기 취소
              </button>
            </>
          ) : (
            !registered && (
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => setStatus('join', '이 문의를 대기 명단에 추가했습니다.')}
              >
                대기 접수
              </button>
            )
          )}
        </div>
      )}
      {active && (
        <p>
          {registered
            ? '기준일이 추가 수강의 시작일입니다.'
            : '학적 전환에서 실제 수강할 반과 시작일을 선택하세요.'}
        </p>
      )}
      {detail.history.length > 0 && (
        <details>
          <summary>이 문의의 대기 이력</summary>
          <ul>
            {detail.history.map((entry) => (
              <li key={entry.id}>
                {time(entry.joinedAt)} · {entry.joinedBy} 접수 · {statusNames[entry.status]}
                {entry.closedAt && ' · ' + time(entry.closedAt) + ' ' + entry.closedBy}
                {entry.startsOn && ' · ' + entry.startsOn + ' 수강 시작'}
              </li>
            ))}
          </ul>
        </details>
      )}
      <p role="status">{feedback}</p>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function ClassWaitlist(props: Props & { inquiry: string; openRegistration: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>반 정원·대기</summary>
      {open && <ClassQueueDesk {...props} />}
    </details>
  );
}

export function ClassQueueDesk(props: Props) {
  const [localClass, selectClass] = useState('');
  const [localDay, selectDay] = useState(seoulDay);
  const on = props.selection?.on || localDay;
  const classes = useResource<RegistrationOptions>(props.prefix + '/registrations/options', props.version);
  const selected = props.selection?.classId || localClass || classes.data?.classes[0]?.id;
  function select(classId: string) {
    if (props.selection) props.selection.change(classId, on);
    else selectClass(classId);
  }
  function setOn(day: string) {
    if (props.selection) props.selection.change(selected || '', day);
    else selectDay(day);
  }
  if (classes.error)
    return (
      <button type="button" className="button" onClick={() => void classes.refetch()}>
        반 목록 다시 조회
      </button>
    );
  if (!classes.data) return <RecordSkeleton />;
  if (!selected) return <p>배정할 수 있는 반이 없습니다.</p>;
  return (
    <>
      <div className="phase-form">
        <label>
          대기 반{' '}
          <StaffSelect
            label="대기 반"
            name="waitClass"
            value={selected}
            onChange={select}
            options={classes.data.classes.map((c) => ({ value: c.id, label: c.name + ' · ' + c.campus }))}
          />
        </label>
        <div>
          <span>기준일</span> <StaffCalendar label="정원 기준일" value={on} onChange={setOn} />
        </div>
      </div>
      <SelectedClass
        key={[props.version, props.prefix, props.inquiry, selected, on].join('/')}
        {...props}
        classId={selected}
        on={on}
      />
    </>
  );
}
