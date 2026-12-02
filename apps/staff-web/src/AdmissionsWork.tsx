import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { inquiryStages, type InquiryCard, type InquiryDetail, type InquiryStage } from '../shared/admissions';
import type { RegistrationOptions, StudentRow } from '../shared/school';
import { api, ApiError, isAccessDenied, send, useResource } from './api';
import { ListLoadStatus, ListSkeleton, RecordSkeleton } from './ListLoading';
import { PageHeading } from './PageHeading';
import { RecordWorkspace } from './RecordWorkspace';
import { StaffCalendar } from './StaffCalendar';
import { StaffSearchField } from './StaffSearchField';
import { StaffSelect } from './StaffSelect';
import { RegistrationForm } from './StudentRegistration';
import { WorkFrame } from './WorkFrame';
import { dateLabel, State } from './ui';
import { closeWork } from './WorkList';
import { canReturnCrossArea, classQueueRecord, start, urlFor, type Navigate, type Route } from './navigation';
import { requestDraftLeave } from './useDraftLeave';
import { useAdmissionsDraft } from './useAdmissionsDraft';
import { InquiryLevelTests, LevelTestsWork } from './LevelTestsWork';
import { AdmissionsEvidenceDesk } from './AdmissionsEvidenceDesk';
import { ClassQueueDesk, ClassWaitlist } from './ClassWaitlist';
import styles from './AdmissionsNavigation.module.css';

type Owner = { id: string; name: string };
type Props = { prefix: string; version: string; route: Route; go: Navigate };
const stages = Object.entries(inquiryStages) as [InquiryStage, string][];
type Candidate = InquiryCard & { contact: string };
const message = (error: unknown) =>
  error instanceof Error ? error.message : '결과를 확인하지 못했습니다. 다시 시도하세요.';
function OwnerPicker({
  owners,
  value,
  change,
}: {
  owners: Owner[];
  value: string;
  change: (v: string) => void;
}) {
  return (
    <StaffSelect
      name="inquiryOwner"
      label="담당자"
      value={value}
      options={owners.map((o) => ({ value: o.id, label: o.name }))}
      onChange={change}
    />
  );
}


function Intake({
  base,
  owners,
  saved,
  recheckAccess,
}: {
  recheckAccess: () => void;
  base: string;
  owners: Owner[];
  saved: (d: InquiryDetail) => void;
}) {
  const [busy, wait] = useState(false);
  const { draft, set, leaving, confirmation } = useAdmissionsDraft(
    {
      name: '',
      contact: '',
      course: '',
      source: '전화',
      owner: owners[0]?.id ?? '',
      nextOn: '',
      note: '',
    },
    busy,
  );
  const [candidates, found] = useState<Candidate[] | null>(null);
  const [target, choose] = useState('');
  const [error, fail] = useState('');
  const command = useRef<{ payload: string; id: string } | null>(null);
  const resumeInput = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (!busy && error) {
      resumeInput.current?.();
      resumeInput.current = null;
    }
  }, [busy, error]);
  function edit(k: keyof typeof draft, v: string) {
    set({ ...draft, [k]: v });
    if (k === 'name' || k === 'contact') {
      found(null);
      choose('');
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || confirmation) return;
    leaving.current = false;
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const selection =
      focused instanceof HTMLInputElement && focused.type === 'text'
        ? ([focused.selectionStart, focused.selectionEnd] as const)
        : null;
    wait(true);
    fail('');
    try {
      if (candidates === null) {
        const rows = await send<Candidate[]>(base + '/candidates', {
          name: draft.name,
          contact: draft.contact,
        });
        found(rows);
        choose(rows.length ? '' : 'new');
        return;
      }
      const selected = candidates.find((c) => c.id === target);
      if (!selected && target !== 'new') return;
      const payload = { ...draft, target: selected?.id ?? null, expected: selected?.version };
      const snapshot = JSON.stringify(payload);
      if (command.current?.payload !== snapshot)
        command.current = { id: crypto.randomUUID(), payload: snapshot };
      const stored = await send<InquiryDetail>(base + '/intake/' + command.current.id, payload, 'PUT');
      leaving.current = true;
      saved(stored);
    } catch (e) {
      fail(message(e));
      if (isAccessDenied(e)) {
        found(null);
        recheckAccess();
      } else {
        resumeInput.current = () => {
          focused?.focus();
          if (selection && focused instanceof HTMLInputElement)
            focused.setSelectionRange(selection[0], selection[1]);
        };
      }
      if (e instanceof ApiError && e.status === 409) {
        found(null);
        choose('');
      }
    } finally {
      wait(false);
    }
  }
  return (
    <form className="phase-form" onSubmit={submit}>
      <fieldset disabled={busy || !!confirmation}>
        {(
          [
            ['name', '학생 이름'],
            ['contact', '연락처'],
            ['course', '희망 과정'],
            ['source', '문의 경로'],
          ] as const
        ).map(([k, label]) => (
          <label key={k}>
            {label}
            <input required maxLength={100} value={draft[k]} onChange={(e) => edit(k, e.target.value)} />
          </label>
        ))}
        <label>
          담당자
          <OwnerPicker owners={owners} value={draft.owner} change={(v) => edit('owner', v)} />
        </label>
        <div className={styles.dateField}>
          <span>다음 연락일</span>
          <StaffCalendar label="다음 연락일" emptyLabel="미정" optional value={draft.nextOn}
            onChange={(day) => edit('nextOn', day)} />
        </div>
        <label>
          연락 메모
          <textarea
            aria-label="연락 메모"
            maxLength={2000}
            value={draft.note}
            onChange={(e) => edit('note', e.target.value)}
          />
        </label>
        {candidates !== null && (
          <fieldset>
            <legend>같은 이름 또는 연락처의 문의</legend>
            {candidates.map((c) => (
              <label key={c.id}>
                <input type="radio" name="inquiry" checked={target === c.id} onChange={() => choose(c.id)} />
                {c.name} · {c.contact} · {c.course} · {inquiryStages[c.stage]}
              </label>
            ))}
            {!candidates.length && <p>일치하는 문의가 없습니다.</p>}
            <label>
              <input type="radio" name="inquiry" checked={target === 'new'} onChange={() => choose('new')} />
              별건으로 접수
            </label>
          </fieldset>
        )}
        <button className="primary" disabled={candidates !== null && !target}>
          {candidates === null ? '기존 문의 확인' : target === 'new' ? '문의 접수' : '기존 문의에 연락 추가'}
        </button>
      </fieldset>
      {confirmation}
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

function Conversion(
  props: Props & {
    row: InquiryDetail;
    close: () => void;
    saved: (r: InquiryDetail) => void;
    reload: () => void;
  },
) {
  const { prefix, version, row, close, saved, reload } = props;
  const [q, search] = useState(row.name);
  const [student, select] = useState<StudentRow | null | undefined>(undefined);
  const matches = useResource<StudentRow[]>(prefix + '/students?q=' + encodeURIComponent(q), version);
  const options = useResource<RegistrationOptions>(prefix + '/registrations/options', version);
  return (
    <section className={styles.conversion} aria-label="학적 전환">
      <h3>학적 전환</h3>
      <div className={styles.conversionLookup}>
        <span aria-hidden="true">기존 학생 검색</span>
        <StaffSearchField
          label="기존 학생 검색"
          value={q}
          onChange={search}
          placeholder="학생 이름 또는 번호"
        />
      </div>
      <fieldset className="inquiry-student-options">
        <legend>등록할 학생</legend>
        <label>
          <input type="radio" name="admitStudent" checked={student === null} onChange={() => select(null)} />
          <span>새 학생 · {row.name}</span>
        </label>
        {matches.data?.map((s) => (
          <label key={s.id}>
            <input
              type="radio"
              name="admitStudent"
              checked={student?.id === s.id}
              onChange={() => select(s)}
            />
            <span>
              <strong>{s.name}</strong>
              <small>{s.campus} · {s.id}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {(matches.error || options.error) && (
        <button
          onClick={() => {
            void matches.refetch();
            void options.refetch();
          }}
        >
          등록 정보 다시 조회
        </button>
      )}
      {student !== undefined && options.data ? (
        <RegistrationForm
          key={student?.id ?? 'new'}
          {...props}
          options={options.data}
          admission={{
            name: student?.name ?? row.name,
            campus: student?.campus ?? '',
            existing: student?.id ?? null,
            close,
            conflict: reload,
            save: async (key, input) =>
              saved(
                await send<InquiryDetail>(
                  prefix + '/admissions/' + row.id + '/registration/' + key,
                  { input, existing: student?.id ?? null, expected: row.version },
                  'PUT',
                ),
              ),
          }}
        />
      ) : (
        <div className={styles.conversionActions}>
          <button className="button" onClick={close}>돌아가기</button>
        </div>
      )}
    </section>
  );
}

function InquiryPanel(
  props: Props & {
    row: InquiryDetail;
    owners: Owner[];
    saved: (d: InquiryDetail) => void;
    reload: () => void;
    convert: boolean;
    toggle: (v: boolean) => void;
  },
) {
  const { row, owners, saved, go, route, convert, toggle, reload } = props;
  const [busy, wait] = useState(false);
  const lastField = useRef<HTMLElement | null>(null);
  const { draft, set, leaving, confirmation, confirming } = useAdmissionsDraft(
    {
      stage: row.stage,
      owner: row.owner,
      nextOn: row.nextOn ?? '',
      examOn: row.examOn ?? '',
      examResult: row.examResult,
      note: '',
    },
    busy,
    {
      subject: '인계',
      returnFocus: () => (lastField.current?.isConnected ? lastField.current : null),
    },
  );
  const [error, fail] = useState('');
  const cmd = useRef({ payload: '', id: '' });
  async function handoff(e: FormEvent) {
    e.preventDefault();
    if (busy || confirming) return;
    leaving.current = false;
    wait(true);
    fail('');
    try {
      const payload = { ...draft, expected: row.version };
      if (cmd.current.payload !== JSON.stringify(payload))
        cmd.current = { payload: JSON.stringify(payload), id: crypto.randomUUID() };
      const stored = await send<InquiryDetail>(
        props.prefix + '/admissions/' + row.id + '/handoff/' + cmd.current.id,
        payload,
        'PUT',
      );
      leaving.current = true;
      saved(stored);
    } catch (e) {
      fail(message(e));
      if (isAccessDenied(e)) reload();
    } finally {
      wait(false);
    }
  }
  const display = (key: string, value: string | null) => {
    if (key === 'owner') return owners.find((o) => o.id === value)?.name ?? value ?? '미지정';
    if (key === 'stage') return inquiryStages[value as InquiryStage];
    return value || '미지정';
  };
  const labels: Record<string, string> = {
    owner: '담당',
    stage: '단계',
    nextOn: '다음 연락',
    examOn: '시험일',
    examResult: '시험 결과',
    student: '학번',
    source: '경로',
    name: '학생',
    contact: '연락처',
    course: '희망 과정',
  };
  return (
    <section className={styles.inquiryDetail}>
      <header className={styles.detailIdentity}>
        <h2>{row.name} · {row.course}</h2>
        <div className={styles.detailMeta}>
          <span>{row.contact}</span>
          <span>{row.source}</span>
          <span className={styles.detailStage}>{inquiryStages[row.stage]}</span>
        </div>
      </header>
      {row.student ? (
        <>
          <button
            className="button"
            onClick={() =>
              go({ ...start(route.org, 'students', true), selected: row.student!, tab: 'history' })
            }
          >
            학생 이력 열기 · {row.student}
          </button>
          {row.conversion && (
            <p>
              보호자{' '}
              {'id' in row.conversion.input.guardian
                ? row.conversion.input.guardian.id
                : row.conversion.input.guardian.name}{' '}
              · {row.conversion.input.classIds.join(', ')} · {row.conversion.input.startsOn} 수강 시작
            </p>
          )}
        </>
      ) : convert ? (
        <Conversion
          {...props}
          close={() => {
            if (requestDraftLeave(() => toggle(false))) toggle(false);
          }}
        />
      ) : (
        <form
          className={'phase-form ' + styles.handoffForm}
          onSubmit={handoff}
          onFocusCapture={(event) => {
            const field = event.target;
            if (field instanceof HTMLElement && field.matches('input, textarea, select, [role="combobox"], .calendar-trigger'))
              lastField.current = field;
          }}
        >
          <fieldset disabled={busy || confirming}>
            <label>
              단계
              <StaffSelect
                name="inquiryStage"
                label="문의 단계"
                value={draft.stage}
                options={stages
                  .filter(([id]) => id !== 'registered')
                  .map(([value, label]) => ({ value, label }))}
                onChange={(stage) => set({ ...draft, stage: stage as InquiryStage })}
              />
            </label>
            <label>
              담당자
              <OwnerPicker owners={owners} value={draft.owner} change={(owner) => set({ ...draft, owner })} />
            </label>
            {(
              [
                ['nextOn', '다음 연락일'],
                ['examOn', '시험일'],
              ] as const
            ).map(([k, label]) => (
              <div className={styles.dateField} key={k}>
                <span>{label}</span>
                <StaffCalendar label={label} emptyLabel="미정" optional value={draft[k]}
                  disabled={busy || confirming} onChange={(day) => set({ ...draft, [k]: day })} />
              </div>
            ))}
            <label className={styles.wideField}>
              시험 결과 요약
              <input
                maxLength={1000}
                value={draft.examResult}
                onChange={(e) => set({ ...draft, examResult: e.target.value })}
              />
            </label>
            <label className={styles.wideField}>
              상담 메모
              <textarea
                aria-label="상담 메모"
                maxLength={2000}
                value={draft.note}
                onChange={(e) => set({ ...draft, note: e.target.value })}
              />
            </label>
            <div className={'consult-actions ' + styles.wideField}>
              <button
                className="button"
                type="button"
                onClick={() => {
                  const open = () => toggle(true);
                  if (requestDraftLeave(open)) open();
                }}
              >
                학적 전환
              </button>
              <button className="primary">인계 저장</button>
            </div>
          </fieldset>
          {error && (
            <p role="alert">
              {error}{' '}
              <button type="button" onClick={reload}>
                최신 문의 확인
              </button>
            </p>
          )}
        </form>
      )}
      {!convert && confirmation}
      {!convert && <>
        <InquiryLevelTests prefix={props.prefix} version={props.version} row={row} />
        <ClassWaitlist
          key={route.org + row.id}
          prefix={props.prefix}
          version={props.version}
          inquiry={row.id}
          registered={!!row.student}
          openInquiry={(id) => go({ ...route, record: id }, { target: 'work-detail' })}
          openRegistration={() => {
            const open = () => toggle(true);
            if (requestDraftLeave(open)) open();
          }}
        />
      </>}
      <section className={styles.inquiryHistory} aria-label="문의 이력">
        <h3>문의 이력</h3>
        <ol>
          {row.events.map((v) => (
            <li key={v.version}>
              <header>
                <strong>
                  {
                    {
                      intake: '문의 접수',
                      contact: '추가 연락',
                      handoff: '업무 인계',
                      registration: '등록 확정',
                    }[v.kind]
                  }
                </strong>
                <span>{v.actor} · <time dateTime={v.at}>{dateLabel(v.at, true)}</time></span>
              </header>
              {v.note && <p>{v.note}</p>}
              <small>
                {Object.entries(v.changes.after ?? {})
                  .filter(([k, a]) => a !== v.changes.before?.[k])
                  .map(
                    ([k, a]) =>
                      (labels[k] ?? k) +
                      ' ' +
                      (v.changes.before && k in v.changes.before
                        ? display(k, v.changes.before[k]) + ' → '
                        : '') +
                      display(k, a),
                  )
                  .join(' · ')}
              </small>
            </li>
          ))}
        </ol>
      </section>
    </section>
  );
}

type WorkProps = Props & { restore: (deferMissing?: boolean) => void };

const admissionSections = [
  ['', '문의 현황'],
  ['tests', '시험 회차'],
  ['waitlist', '반 대기'],
  ['evidence', '입학·장학 증빙'],
] as const;

export function AdmissionsWork(props: WorkProps) {
  const { route, go, version } = props;
  const section =
    route.record === classQueueRecord ? 'waitlist' : route.section === 'list' ? '' : route.section;
  const inquiryView = useRef({ version: '', section: '', q: '' });
  useLayoutEffect(() => {
    if (!section) inquiryView.current = { version, section: route.section, q: route.q };
  }, [section, route.section, route.q, version]);
  const navigation = (
    <nav aria-label="입학 업무" className={styles.nav}>
      {admissionSections.map(([key, label]) => {
        const previous = !key && inquiryView.current.version === version ? inquiryView.current : null;
        const to = {
          ...start(route.org, 'admissions', true),
          section: previous?.section ?? key,
          q: previous?.q ?? '',
        };
        const focus = 'admissions-nav-' + (key || 'inquiries');
        return (
          <a
            key={key}
            href={urlFor(to)}
            aria-current={section === key ? 'page' : undefined}
            data-focus={focus}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              if (section !== key) go(to, { from: focus, target: focus });
            }}
          >
            {label}
          </a>
        );
      })}
    </nav>
  );
  if (section === 'waitlist') {
    return (
      <RecordWorkspace route={route} open={false}>
        <section className="desk-list" data-split-pane="list">
          <div className="school-page work-page sheet-page">
            <PageHeading title="반 대기" />
            {navigation}
            <section className={styles.queue} aria-label="반 대기 명부">
              <ClassQueueDesk
                key={version + props.prefix}
                prefix={props.prefix}
                version={version}
                restore={props.restore}
                selection={{
                  classId: route.selected,
                  on: route.day,
                  change: (selected, day) =>
                    go(
                      { ...route, section: 'waitlist', record: '', full: false, selected, day },
                      { edit: true },
                    ),
                }}
                openInquiry={(id) =>
                  go(
                    { ...start(route.org, 'admissions', true), section: 'list', record: id },
                    { from: 'queue-inquiry-' + id, target: 'work-detail' },
                  )
                }
              />
            </section>
          </div>
        </section>
      </RecordWorkspace>
    );
  }
  if (section === 'evidence') return <AdmissionsEvidenceDesk {...props} navigation={navigation} />;
  if (section === 'tests') return <LevelTestsWork {...props} navigation={navigation} />;
  return <InquiryWork {...props} navigation={navigation} />;
}

function InquiryWork(props: WorkProps & { navigation: ReactNode }) {
  const { prefix, version, route, go, restore } = props,
    base = prefix + '/admissions';
  const cache = useQueryClient();
  const listPath = base + '?q=' + encodeURIComponent(route.q);
  const list = useResource<{ rows: InquiryCard[]; owners: Owner[] }>(listPath, version);
  const record = route.record !== 'new' ? route.record : '';
  const detail = useResource<InquiryDetail>(record ? base + '/' + record : null, version);
  const [convert, toggle] = useState(false),
    [error, fail] = useState('');
  const [status, announce] = useState('');
  const [returnTo, setReturnTo] = useState<{ id: string; stage?: InquiryStage } | null>(null);
  const board = route.section !== 'list';
  // Filtering replaces the card query. Keep the same operator choices in the open form during that request.
  const lastOwners = useRef<{ version: string; owners: Owner[] } | null>(null);
  useLayoutEffect(() => {
    if (list.data) lastOwners.current = { version, owners: list.data.owners };
    else if (isAccessDenied(list.error) || lastOwners.current?.version !== version) lastOwners.current = null;
  }, [list.data, list.error, version]);
  const owners =
    list.data?.owners ?? (lastOwners.current?.version === version ? lastOwners.current.owners : null);
  useLayoutEffect(() => {
    restore(!route.record && !list.data && !list.error);
  }, [restore, route, list.data, list.error]);
  useLayoutEffect(() => {
    if (!returnTo || route.record || list.loading || !list.data) return;
    const button = document.querySelector<HTMLElement>('[data-inquiry="' + CSS.escape(returnTo.id) + '"]');
    if (!button || (returnTo.stage && button.dataset.stage !== returnTo.stage)) return;
    button.focus();
    setReturnTo(null);
  }, [route.record, list.data, list.loading, returnTo]);
  function open(id: string, conversion = false) {
    if (route.record === id) {
      const startConversion = () => toggle(true);
      if (conversion && !convert && requestDraftLeave(startConversion)) startConversion();
      return;
    }
    go(
      { ...route, record: id, full: false },
      {
        from: id === 'new' ? 'work-create' : 'inquiry-' + id,
        target: 'work-detail',
        onCommit: () => {
          toggle(conversion);
          fail('');
        },
      },
    );
  }
  function saved(row: InquiryDetail) {
    const moved = detail.data?.id === row.id && detail.data.stage !== row.stage && row.stage !== 'registered';
    cache.setQueryData(['staff', version, base + '/' + row.id], row);
    cache.setQueryData<{ rows: InquiryCard[]; owners: Owner[] }>(
      ['staff', version, listPath],
      (previous) =>
        previous && {
          ...previous,
          rows: previous.rows.map((card) =>
            card.id === row.id
              ? {
                  ...card,
                  stage: row.stage,
                  version: row.version,
                  student: row.student,
                  owner: row.owner,
                  ownerName: row.ownerName,
                  nextOn: row.nextOn,
                }
              : card,
          ),
        },
    );
    void cache.invalidateQueries({
      predicate: ({ queryKey: [, v, p] }) =>
        v === version &&
        typeof p === 'string' &&
        (p.startsWith(base + '?') || p.startsWith(prefix + '/students') || p.startsWith(prefix + '/lessons')),
    });
    if (moved) {
      setReturnTo({ id: row.id, stage: row.stage });
      closeWork(route, go);
    } else if (route.record !== row.id) {
      go({ ...route, record: row.id }, { replace: true, from: 'inquiry-' + row.id, target: 'work-detail' });
    }
    toggle(false);
    announce('문의를 저장했습니다.');
  }
  async function move(id: string, stage: InquiryStage) {
    const card = list.data?.rows.find((r) => r.id === id);
    if (!card || card.stage === stage || card.student) return;
    if (stage === 'registered') {
      open(id, true);
      return;
    }
    try {
      const row = await api<InquiryDetail>(base + '/' + id);
      const changed = await send<InquiryDetail>(
        base + '/' + id + '/handoff/' + crypto.randomUUID(),
        { ...row, expected: card.version, stage, note: '' },
        'PUT',
      );
      cache.setQueryData(['staff', version, base + '/' + id], changed);
      await list.refetch();
      announce(inquiryStages[stage] + ' 단계로 이동했습니다.');
      setReturnTo({ id, stage });
    } catch (e) {
      fail(message(e));
      const latest = await list.refetch();
      setReturnTo({ id, stage: latest.data?.rows.find((card) => card.id === id)?.stage });
    }
  }
  const rows = list.data?.rows ?? [];
  const query = route.q.trim();
  const clearSearch = () => {
    if (route.record) {
      go({ ...route, q: '' }, {
        edit: true,
        onCommit: () => document.querySelector<HTMLElement>('[data-focus="admission-search"]')?.focus(),
      });
    } else {
      go({ ...route, q: '' }, { replace: true, target: 'admission-search' });
    }
  };
  const card = (c: InquiryCard) => (
    <button
      key={c.id}
      className="inquiry-card"
      data-inquiry={c.id}
      data-focus={'inquiry-' + c.id}
      aria-current={c.id === record ? 'true' : undefined}
      data-stage={c.stage}
      draggable={board && !c.student}
      onDragStart={(e) => e.dataTransfer.setData('text/plain', c.id)}
      onClick={() => open(c.id)}
    >
      <strong>{c.name}</strong>
      <span>{c.course}</span>
      <small>
        {c.ownerName} · {c.nextOn ?? '다음 연락 미정'}
      </small>
      {!board && <small>{inquiryStages[c.stage]}</small>}
    </button>
  );
  return (
    <RecordWorkspace route={route} open={!!route.record}>
      <div className="desk-list" data-split-pane="list">
        <div className="school-page work-page sheet-page">
          <PageHeading
            title="입학 문의"
            status={<ListLoadStatus fetching={list.loading} ready={!!list.data} />}
            tools={
              <button
                className="primary"
                disabled={route.record === 'new'}
                data-inquiry="new"
                data-focus="work-create"
                onClick={() => open('new')}
              >
                문의 접수
              </button>
            }
          />
          {props.navigation}
          <div className={styles.inquiryToolbar}>
            <StaffSearchField
              label="문의 검색"
              focusKey="admission-search"
              value={route.q}
              placeholder="학생·희망 과정 검색"
              onChange={(q) => go({ ...route, q }, { edit: true })}
            />
            <div className={styles.views} role="group" aria-label="문의 보기 방식">
              <button
                className="button"
                aria-pressed={board}
                onClick={() => go({ ...route, section: '' }, { edit: true })}
              >
                보드
              </button>
              <button
                className="button"
                aria-pressed={!board}
                onClick={() => go({ ...route, section: 'list' }, { edit: true })}
              >
                목록
              </button>
            </div>
          </div>
          <div role="status" className="sr-only">
            {status}
          </div>
          {error && <p role="alert">{error}</p>}
          {list.error ? (
            <div className={styles.inquiryFeedback}>
              <State
                kind={isAccessDenied(list.error) ? 'denied' : 'error'}
                title={isAccessDenied(list.error) ? '입학 문의를 열 수 없습니다' : '입학 문의 조회에 실패했습니다'}
                action="다시 시도"
                onAction={() => void list.refetch()}
                loading={list.loading}
              />
            </div>
          ) : !list.data ? (
            <ListSkeleton />
          ) : (
            <div
              className={'sheet-scroll table-scroll ' + (board && rows.length ? 'inquiry-board' : 'inquiry-list')}
              aria-busy={list.loading}
            >
              {!board && (
                <div className="inquiry-columns" aria-hidden="true">
                  <span>학생</span>
                  <span>희망 과정</span>
                  <span>담당 · 다음 연락</span>
                  <span>단계</span>
                </div>
              )}
              {!rows.length ? (
                list.loading ? <ListSkeleton /> : (
                  <div className={styles.inquiryFeedback}>
                    <State
                      illustrated
                      title={query ? '찾은 문의가 없습니다' : '접수된 문의가 없습니다'}
                      message={query ? '학생 이름이나 희망 과정을 확인하거나 검색 조건을 지워 보세요.' : '문의 접수에서 학생과 희망 과정을 기록할 수 있습니다.'}
                      action={query ? '검색 조건 지우기' : undefined}
                      onAction={query ? clearSearch : undefined}
                    />
                  </div>
                )
              ) : board ? (
                stages.map(([stage, label]) => {
                  const stageRows = rows.filter((c) => c.stage === stage);
                  return (
                    <section
                      key={stage}
                      aria-label={label}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        void move(e.dataTransfer.getData('text/plain'), stage);
                      }}
                    >
                      <h2>{label}<span className={styles.stageCount}>{stageRows.length}<span className="sr-only">건</span></span></h2>
                      {stageRows.map(card)}
                    </section>
                  );
                })
              ) : rows.map(card)}
            </div>
          )}
        </div>
      </div>
      {route.record && (
        <div className="desk-panel inquiry-panel" data-split-pane="detail">
          <WorkFrame
            title={route.record === 'new' ? '문의 접수' : '문의 상세'}
            full={route.full}
            expand={() => go({ ...route, full: !route.full }, { edit: true })}
            close={() => closeWork(route, go)}
            back={canReturnCrossArea(route) ? () => history.back() : undefined}
          >
            <ListLoadStatus fetching={(!owners && list.loading) || detail.loading} ready={!!detail.data} />
            {list.error && (!owners || isAccessDenied(list.error)) ? (
              <button onClick={() => void list.refetch()}>문의 목록 다시 조회</button>
            ) : !owners ? (
              <RecordSkeleton />
            ) : route.record === 'new' ? (
              <Intake base={base} owners={owners} saved={saved} recheckAccess={() => void list.refetch()} />
            ) : detail.error ? (
              <button onClick={() => void detail.refetch()}>문의 다시 조회</button>
            ) : !detail.data ? (
              <RecordSkeleton />
            ) : (
              <InquiryPanel
                key={detail.data.id + '-' + detail.data.version}
                {...props}
                row={detail.data}
                owners={owners}
                saved={saved}
                reload={() => {
                  void detail.refetch();
                  void list.refetch();
                }}
                convert={convert}
                toggle={toggle}
              />
            )}
          </WorkFrame>
        </div>
      )}
    </RecordWorkspace>
  );
}
