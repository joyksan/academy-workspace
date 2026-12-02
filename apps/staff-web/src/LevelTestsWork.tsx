import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { InquiryDetail } from '../shared/admissions';
import {
  levelTestStates,
  type LevelTestEntry,
  type LevelTestRoster,
  type LevelTestSession,
} from '../shared/level-tests';
import { useResource } from './api';
import {
  GradeForm,
  NewLevelTest,
  scoreText,
  useLevelTestCommand,
  type ExamContext,
} from './LevelTestsForms';
import { ListLoadStatus, ListSkeleton, RecordSkeleton } from './ListLoading';
import { ExamAccess } from './ExamAccess';
import { PageHeading } from './PageHeading';
import { RecordWorkspace } from './RecordWorkspace';
import { StaffSelect } from './StaffSelect';
import { WorkFrame } from './WorkFrame';
import { closeWork } from './WorkList';
import { canReturnCrossArea, type Navigate, type Route } from './navigation';
import { requestDraftLeave } from './useDraftLeave';

type Props = {
  assigned?: boolean;
  navigation?: ReactNode;
  prefix: string;
  version: string;
  route: Route;
  go: Navigate;
  restore: (deferMissing?: boolean) => void;
};
const sessionLabel = (s: LevelTestSession) => s.day + ' ' + s.time + ' · ' + s.name;

function InquiryBookings({ base, version, row }: ExamContext & { row: InquiryDetail }) {
  const sessions = useResource<LevelTestSession[]>(base, version);
  const bookings = useResource<LevelTestEntry[]>(base + '/inquiries/' + row.id, version);
  const [choice, select] = useState('');
  const command = useLevelTestCommand({ base, version });
  if (sessions.error || bookings.error)
    return (
      <button
        type="button"
        className="button"
        onClick={() => {
          void sessions.refetch();
          void bookings.refetch();
        }}
      >
        시험 예약 다시 조회
      </button>
    );
  if (!sessions.data || !bookings.data)
    return (
      <>
        <ListLoadStatus fetching ready={false} />
        <ListSkeleton />
      </>
    );
  const bySession = new Map(sessions.data.map((s) => [s.id, s]));
  const byBooking = new Map(bookings.data.map((r) => [r.sessionId, r]));
  const available = sessions.data.filter(
    (s) =>
      s.booked < s.capacity &&
      (!byBooking.has(s.id) || byBooking.get(s.id)?.status === 'cancelled'),
  );
  const chosen = available.find((s) => s.id === choice);
  function change(sessionId: string, action: 'reserve' | 'cancel') {
    void command.submit<LevelTestEntry>(
      base + '/sessions/' + sessionId + '/inquiries/' + row.id,
      {
        action,
        expected: byBooking.get(sessionId)?.version ?? 0,
      },
      () => {
        select('');
        command.setNotice(action === 'reserve' ? '좌석을 예약했습니다.' : '예약을 취소했습니다.');
      },
    );
  }
  return (
    <div>
      <ListLoadStatus fetching={sessions.loading || bookings.loading} ready />
      {bookings.data.length ? (
        <ul className="exam-entries">
          {bookings.data.map((booking) => {
            const session = bySession.get(booking.sessionId);
            return (
              <li key={booking.sessionId}>
                <strong>{session ? sessionLabel(session) : '시험 회차'}</strong>
                <span>
                  <strong>{levelTestStates[booking.status]}</strong>
                  {booking.status === 'graded' ? ' · ' + scoreText(booking.scores) : ''}
                </span>
                {booking.note && <span>{booking.note}</span>}
                {booking.status === 'reserved' && (
                  <button
                    className="button"
                    type="button"
                    disabled={command.busy}
                    onClick={() => change(booking.sessionId, 'cancel')}
                  >
                    예약 취소
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p>예약 이력이 없습니다.</p>
      )}
      {!row.student &&
        (available.length ? (
          <div className="phase-form">
            <fieldset disabled={command.busy}>
              <label>
                예약할 회차
                <StaffSelect
                  name="examSession"
                  label="예약할 회차"
                  value={chosen?.id ?? 'none'}
                  onChange={select}
                  options={[
                    { value: 'none', label: '회차 선택' },
                    ...available.map((s) => ({
                      value: s.id,
                      label: sessionLabel(s) + ' · 잔여 ' + (s.capacity - s.booked) + '석',
                    })),
                  ]}
                />
              </label>
              <button
                className="button"
                type="button"
                disabled={!chosen}
                onClick={() => chosen && change(chosen.id, 'reserve')}
              >
                좌석 예약
              </button>
            </fieldset>
          </div>
        ) : (
          <p>예약 가능한 회차가 없습니다.</p>
        ))}
      {command.error && <p role="alert">{command.error}</p>}
      <span role="status">{command.notice}</span>
    </div>
  );
}

export function InquiryLevelTests({
  prefix,
  version,
  row,
}: Pick<Props, 'prefix' | 'version'> & { row: InquiryDetail }) {
  const [open, toggle] = useState(false);
  return (
    <section className="level-test-disclosure">
      <button type="button" className="button" aria-expanded={open} onClick={() => toggle(!open)}>
        시험 예약·결과
      </button>
      {open && <InquiryBookings base={prefix + '/level-tests'} version={version} row={row} />}
    </section>
  );
}

function Roster({
  base,
  version,
  roster,
  openInquiry,
}: ExamContext & { roster: LevelTestRoster; openInquiry?: (id: string) => void }) {
  const [editing, edit] = useState<LevelTestEntry | null>(null);
  const [notice, announce] = useState('');
  const { session, rows } = roster;
  const selected = rows.find(
    (row) => row.inquiryId === editing?.inquiryId && row.status !== 'cancelled',
  );
  const rosterElement = useRef<HTMLElement>(null);
  const returnTo = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (editing) {
      rosterElement.current
        ?.querySelector<HTMLElement>(
          '[name="testStatus"]:not([type="hidden"]), [aria-label="응시 상태"][role="combobox"]',
        )
        ?.focus();
    } else if (returnTo.current) {
      const rowButton = rosterElement.current?.querySelector<HTMLElement>(
        '[data-exam-inquiry="' + CSS.escape(returnTo.current) + '"]',
      );
      rowButton?.focus();
      returnTo.current = null;
    }
  }, [editing]);
  function select(row: LevelTestEntry | null) {
    const apply = () => {
      if (row) returnTo.current = row.inquiryId;
      edit(row);
    };
    if (requestDraftLeave(apply)) apply();
  }
  return (
    <section ref={rosterElement}>
      <h2>{session.name}</h2>
      <p>
        {session.day} {session.time} · 정원 {session.capacity}명 · 잔여{' '}
        {session.capacity - session.booked}석
      </p>
      {editing && selected ? (
        <>
          <button type="button" className="text-button" onClick={() => select(null)}>
            명부로 돌아가기
          </button>
          {editing.version !== selected.version && (
            <p role="alert">
              응시 기록이 변경됐습니다.{' '}
              <button className="button" onClick={() => select(selected)}>
                최신 기록 열기
              </button>
            </p>
          )}
          <GradeForm
            key={editing.inquiryId + '-' + editing.version}
            base={base}
            version={version}
            session={session}
            row={editing}
            outdated={editing.version !== selected.version}
            done={() => {
              edit(null);
              announce(editing.inquiryName + ' 응시 결과를 저장했습니다.');
            }}
          />
        </>
      ) : (
        <>
          <h3>응시 명부</h3>
          {editing && !selected && (
            <p role="alert">
              예약 상태가 바뀌어 응시 기록을 저장할 수 없습니다. 명부에서 현재 상태를 확인하세요.
            </p>
          )}
          {rows.length ? (
            <ul className="exam-entries">
              {rows.map((row) => (
                <li key={row.inquiryId}>
                  {openInquiry ? (
                    <button
                      className="text-button"
                      type="button"
                      data-focus={'exam-contact-' + row.inquiryId}
                      onClick={() => openInquiry(row.inquiryId)}
                    >
                      {row.inquiryName}
                    </button>
                  ) : (
                    <strong>{row.inquiryName}</strong>
                  )}
                  <span>
                    <strong>{levelTestStates[row.status]}</strong>
                    {row.status === 'graded' ? ' · ' + scoreText(row.scores) : ''}
                  </span>
                  {row.status !== 'cancelled' && (
                    <button
                      className="button"
                      data-exam-inquiry={row.inquiryId}
                      type="button"
                      aria-expanded={editing?.inquiryId === row.inquiryId}
                      onClick={() => select(row)}
                    >
                      채점 · {row.inquiryName}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p>예약된 학생이 없습니다.</p>
          )}
        </>
      )}
      <span role="status">{notice}</span>
    </section>
  );
}

export function LevelTestsWork({ prefix, version, route, go, restore, assigned = false, navigation }: Props) {
  const base = prefix + '/level-tests';
  const list = useResource<LevelTestSession[]>(assigned ? base + '/assigned' : base, version);
  const sessionId = route.record === 'new' ? '' : route.record;
  const roster = useResource<LevelTestRoster>(
    sessionId ? base + '/sessions/' + sessionId : null,
    version,
  );
  useLayoutEffect(() => {
    restore(
      (!route.record && !list.data && !list.error) ||
        (!!sessionId && !roster.data && !roster.error && !list.error),
    );
  }, [restore, route, sessionId, list.data, list.error, roster.data, roster.error]);
  function open(id: string) {
    go(
      { ...route, record: id, full: false },
      { from: id === 'new' ? 'work-create' : 'inquiry-' + id, target: 'work-detail' },
    );
  }
  return (
    <RecordWorkspace route={route} open={!!route.record}>
      <div className="desk-list" data-split-pane="list">
        <div className="school-page work-page sheet-page">
          <PageHeading
            title={assigned ? '담당 입학 시험' : '시험 회차'}
            status={<ListLoadStatus fetching={list.loading} ready={!!list.data} />}
            tools={
              !assigned && (
                <button
                  className="primary"
                  data-focus="work-create"
                  disabled={route.record === 'new'}
                  onClick={() => open('new')}
                >
                  회차 추가
                </button>
              )
            }
          />
          {assigned ? (
            <div className="phase-toolbar">
              <button
                className="button"
                onClick={() =>
                  go(
                    { ...route, area: 'attendance', selected: '', section: '', record: '', full: false },
                    { target: 'work-heading' },
                  )
                }
              >
                수업별 출결
              </button>
            </div>
          ) : (
            navigation
          )}
          {list.error ? (
            <button className="button" onClick={() => void list.refetch()}>
              시험 회차 다시 조회
            </button>
          ) : !list.data ? (
            <ListSkeleton />
          ) : (
            <div className="sheet-scroll table-scroll inquiry-list" aria-busy={list.loading}>
              <div className="inquiry-columns" aria-hidden="true">
                <span>회차명</span>
                <span>시험일</span>
                <span>시작 시각</span>
                <span>잔여석</span>
              </div>
              {list.data.map((s) => (
                <button
                  type="button"
                  className="inquiry-card"
                  key={s.id}
                  data-focus={'inquiry-' + s.id}
                  aria-current={route.record === s.id ? 'true' : undefined}
                  onClick={() => open(s.id)}
                >
                  <strong>{s.name}</strong>
                  <span>{s.day}</span>
                  <span>{s.time}</span>
                  <span>
                    {s.capacity - s.booked} / {s.capacity}석
                  </span>
                </button>
              ))}
              {!list.data.length && <p>등록된 시험 회차가 없습니다.</p>}
            </div>
          )}
        </div>
      </div>
      {route.record && (
        <div className="desk-panel inquiry-panel" data-split-pane="detail">
          <WorkFrame
            title={route.record === 'new' ? '회차 추가' : '시험 회차 상세'}
            full={route.full}
            expand={() => go({ ...route, full: !route.full }, { edit: true })}
            close={() => closeWork(route, go)}
            back={canReturnCrossArea(route) ? () => history.back() : undefined}
          >
            {list.error ? (
              <button className="button" onClick={() => void list.refetch()}>
                회차 목록 다시 조회
              </button>
            ) : route.record === 'new' && !assigned ? (
              <NewLevelTest
                base={base}
                version={version}
                saved={(s) => go({ ...route, record: s.id }, { replace: true, target: 'work-detail' })}
              />
            ) : roster.error ? (
              <button className="button" onClick={() => void roster.refetch()}>
                응시 명부 다시 조회
              </button>
            ) : !roster.data ? (
              <RecordSkeleton />
            ) : (
              <>
                <ListLoadStatus fetching={roster.loading} ready />
                <Roster
                  base={base}
                  version={version}
                  key={sessionId}
                  roster={roster.data}
                  openInquiry={
                    assigned
                      ? undefined
                      : (id) =>
                          go(
                            { ...route, section: 'list', record: id, full: false },
                            { from: 'exam-contact-' + id, target: 'work-detail' },
                          )
                  }
                />
                {!assigned && (
                  <ExamAccess key={sessionId} base={base} version={version} roster={roster.data} />
                )}
              </>
            )}
          </WorkFrame>
        </div>
      )}
    </RecordWorkspace>
  );
}
