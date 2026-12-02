import { useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Pencil, RefreshCw } from 'lucide-react';
import {
  learningKinds,
  learningStates,
  markText,
  type LearningDetail,
  type LearningItem,
  type LearningKind,
  type LearningRow,
  type LearningState,
  type MarkRevision,
  type ReportItem,
  type ReportSummary,
  type PublishedReport,
} from '../shared/learning';
import { seoulDay, type LessonRow, type Roster } from '../shared/school';
import styles from './LearningWork.module.css';
import { ApiError, isAccessDenied, send, useResource } from './api';
import { DataSheet, SheetFillerCell } from './DataSheet';
import { ListLoadStatus, ListSkeleton } from './ListLoading';
import { LearningComparison, LearningEvidenceFields } from './LearningEvidence';
import {
  checkLabels,
  submissionLabels,
  publishedEvidenceLines,
  type LearningEvidence,
} from '../shared/learning-evidence';
import { LearningReportBody } from './LearningReportBody';
import { PageHeading } from './PageHeading';
import { StaffPopover } from './StaffPopover';
import { useProtectedDraft } from './useProtectedDraft';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';
import { requestDraftLeave, useDraftLeave } from './useDraftLeave';
import { StaffSelect } from './StaffSelect';
import { ToastContext } from './Toast';
import { State } from './ui';
import '../app/learning.css';

export interface LearningProps {
  prefix: string;
  version: string | number;
}
export function LearningError({ error, retry, illustrated }: { error: Error; retry: () => void; illustrated?: boolean }) {
  return (
    <State
      kind={error instanceof ApiError && error.status === 403 ? 'denied' : 'error'}
      illustrated={illustrated}
      title={error.message}
      action="다시 조회"
      onAction={retry}
    />
  );
}
interface Draft {
  status: LearningState;
  score: string;
  comment: string;
  version: number;
  command: string;
  evidence: LearningEvidence | null;
  attempt: number;
}
function GradeCell({
  row,
  item,
  path,
  scope,
  refresh,
  focusView,
}: {
  row: LearningRow;
  item: LearningItem;
  path: string;
  scope: string | number;
  refresh: () => Promise<void>;
  focusView: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null),
    id = useId(),
    toast = useContext(ToastContext);
  const [draft, setDraft] = useState<Draft | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [viewHistory, setViewHistory] = useState(false);
  const history = useResource<MarkRevision[]>(draft && viewHistory ? path + '/history' : null, scope);
  const initial=useRef<Draft|null>(null);
  const field=useRef<HTMLElement|null>(null),retry=useRef<HTMLButtonElement>(null);
  const [uncertain,setUncertain]=useState(false);
  const [resume,setResume]=useState<(()=>void)|null>(null);
  const baseline=initial.current;
  const dirty=!!draft&&!!baseline&&(draft.status!==baseline.status || draft.attempt!==baseline.attempt ||
    JSON.stringify(draft.evidence)!==JSON.stringify(baseline.evidence) ||
    draft.comment!==baseline.comment || draft.score!==baseline.score);
  const leaving=useDraftLeave(dirty||uncertain,busy,(next)=>setResume(()=>next));
  function start() {
    const next=()=>{
      const value={status:row.status,attempt:row.attempt??1,evidence:row.evidence??null,
        score:row.score?.toString()??'',comment:row.comment,version:row.version,command:crypto.randomUUID()};
      initial.current=value;leaving.current=false;
      setDraft(value);setError('');setUncertain(false);setViewHistory(false);
    };
    if(requestDraftLeave(next))next();
  }
  function finish(restore:boolean){
    leaving.current=true;
    setDraft(null);setUncertain(false);
    if(restore)requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}));
  }
  function close(restore: boolean) {
    if (busy || resume) return;
    if (dirty || uncertain){
      if(restore)setResume(()=>()=>finish(true));
      return;
    }
    finish(restore);
  }
  function change(value: Partial<Draft>) {
    if (draft && !busy && !uncertain) setDraft({ ...draft, ...value, command: crypto.randomUUID() });
  }
  async function save() {
    if (!draft || busy || (!uncertain && row.version!==draft.version)) return;
    setBusy(true);
    setError('');
    try {
      await send(
        path,
        {
          status: draft.status,
          attempt: draft.attempt,
          evidence: draft.evidence,
          score: draft.status === 'scored' ? Number(draft.score) : null,
          comment: draft.comment,
          expectedVersion: draft.version,
          commandId: draft.command,
        },
        'PUT',
      );
      await refresh();
      finish(false);
      requestAnimationFrame(() => {
        if (trigger.current) trigger.current.focus({ preventScroll: true });
        else focusView();
      });
      toast({ message: row.name + ' · ' + item.title + ' 기록을 저장했습니다.' });
    } catch (e) {
      const unknown=!(e instanceof ApiError)||e.status>=500;
      setUncertain(unknown);
      setError(unknown?'저장 결과를 확인할 수 없습니다. 같은 내용으로 다시 확인하세요.':(e as Error).message);
      if (e instanceof ApiError && (e.status === 409 || isAccessDenied(e))) await refresh();
    } finally {
      setBusy(false);
    }
  }
  const states: LearningState[] =
    item.kind === 'assessment'
      ? ['unrecorded', 'scored', 'absent']
      : ['unrecorded', 'complete', 'partial', 'incomplete'];
  return (
    <>
      <button
        className="text-button learning-grade"
        ref={trigger}
        type="button"
        aria-label={row.name + ' ' + item.title + ' 입력'}
        aria-haspopup="dialog"
        aria-expanded={!!draft}
        onClick={() => (draft ? close(true) : start())}
      >
        {markText({ ...row, maximum: item.maximum })} <Pencil size={13} />
      </button>
      {draft && (
        <StaffPopover
          id={id}
          label={row.name + ' 학습 기록'}
          anchor={trigger}
          dismiss={close}
          className="learning-editor"
        >
          <form
            onFocus={e=>{if(e.target instanceof HTMLElement && e.target.matches('input,textarea,[role=combobox],select'))field.current=e.target;}}
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <h3>
              {row.name} · {item.title}
            </h3>
            <fieldset className="learning-mark-fields" disabled={busy||uncertain}>
            <div className="staff-field">
              <span>상태</span>
              <StaffSelect label="기록 상태" name="learning-mark-state" value={draft.status}
                disabled={busy} options={states.map((value) => ({ value, label: learningStates[value] }))}
                onChange={(status) => change({ status: status as LearningState })} />
            </div>
            {draft.status === 'scored' && (
              <label className="staff-field">
                점수 / {item.maximum}
                <input
                  type="number"
                  min={0}
                  max={item.maximum!}
                  step="any"
                  required
                  value={draft.score}
                  onChange={(e) => change({ score: e.target.value })}
                />
              </label>
            )}
            <label className="staff-field">
              강사 코멘트
              <textarea
                maxLength={4000}
                rows={3}
                value={draft.comment}
                onChange={(e) => change({ comment: e.target.value })}
              />
            </label>
            <LearningEvidenceFields
              item={item}
              row={row}
              evidence={draft.evidence}
              attempt={draft.attempt}
              change={(evidence) => change({ evidence })}
              setAttempt={(attempt) =>
                change({
                  attempt,
                  evidence: attempt === (row.attempt ?? 1) ? (row.evidence ?? null) : null,
                  score: attempt === (row.attempt ?? 1) ? (row.score?.toString() ?? '') : '',
                  status: 'scored',
                })
              }
            />
            </fieldset>
            {!uncertain && row.version !== draft.version && (
              <div role="alert">
                최신 기록 · {markText({ ...row, maximum: item.maximum })} ·{' '}
                {row.comment || '코멘트 없음'}
                <button
                  type="button"
                  className="text-button"
                  onClick={() => change({ version: row.version })}
                >
                  최신 버전을 확인했습니다
                </button>
              </div>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="learning-actions">
              <button type="button" className="text-button" onClick={() => setViewHistory(!viewHistory)}>
                수정 이력
              </button>
              <button type="button" className="text-button" disabled={busy} onClick={() => close(true)}>
                닫기
              </button>
              <button className="primary" ref={retry} disabled={busy || (!uncertain && row.version !== draft.version)}>
                {uncertain?'같은 요청으로 재확인':'저장'}
              </button>
            </div>
          </form>
          {viewHistory &&
            (history.error ? (
              <LearningError error={history.error} retry={() => void history.refetch()} />
            ) : history.data ? (
              <ol className="learning-history">
                {history.data.length ? (
                  history.data.map((v) => (
                    <li key={v.version}>
                      v{v.version} · {v.author} · {new Date(v.at).toLocaleString('ko-KR')} ·{' '}
                      {markText({ ...v, maximum: item.maximum })}
                      <p>{v.comment}</p>
                      {v.evidence && (
                        <>
                          <p>
                            {publishedEvidenceLines(item.kind, v.evidence, v.attempt ?? 1).join(' / ')}
                          </p>
                          <p>
                            {v.evidence.share ? '상세 공개 선택' : '직원 전용'} ·{' '}
                            {v.evidence.privateNote}
                          </p>
                        </>
                      )}
                    </li>
                  ))
                ) : (
                  <li>수정 이력이 없습니다.</li>
                )}
              </ol>
            ) : (
              <ListSkeleton />
            ))}
        </StaffPopover>
      )}
      <UnsavedChangesDialog subject="학습 기록" open={!!resume} saveUnconfirmed={uncertain}
        onContinue={()=>{
          setResume(null);
          requestAnimationFrame(()=>(uncertain?retry.current:field.current)?.focus({preventScroll:true}));
        }} onDiscard={()=>{
          const next=resume;
          setResume(null);finish(false);next?.();
        }}/>

    </>
  );
}
const emptyLearningItem = { kind: 'assessment' as LearningKind, title: '', maximum: '100' };

function CreateItem({
  path,
  onCreated,
  denied,
}: {
  path: string;
  onCreated: (id: string) => Promise<void>;
  denied: () => Promise<void>;
}) {
  const trigger = useRef<HTMLButtonElement>(null),
    id = useId();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const { draft, set, confirming, confirmation, captureField, requestLeave } =
    useProtectedDraft(emptyLearningItem, busy, false, '평가·과제 추가');
  const { kind, title, maximum } = draft;
  const dirty = title !== '' || maximum !== emptyLearningItem.maximum || kind !== emptyLearningItem.kind;
  function close(restore: boolean) {
    setOpen(false);
    set(emptyLearningItem);
    if (restore) requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  function dismiss(restore: boolean) {
    if (busy || (!restore && dirty)) return;
    requestLeave(() => close(restore));
  }
  async function create() {
    if (busy || confirming) return;
    setBusy(true);
    setError('');
    try {
      await send(
        path + '/' + key,
        { kind, title, maximum: kind === 'assessment' ? Number(maximum) : null },
        'PUT',
      );
      await onCreated(key);
      close(true);
    } catch (e) {
      setError((e as Error).message);
      if (isAccessDenied(e)) await denied();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="primary"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (open) { dismiss(true); return; }
          setKey(crypto.randomUUID());
          set(emptyLearningItem);
          setError('');
          setOpen(true);
        }}
      >
        평가·과제 추가
      </button>
      {open && (
        <StaffPopover
          id={id}
          label="평가·과제 추가"
          anchor={trigger}
          dismiss={dismiss}
          className="learning-editor"
        >
          <form
            onFocusCapture={captureField}
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <h3>평가·과제 추가</h3>
            <div className="staff-field">
              <span>구분</span>
              <StaffSelect label="평가·과제 구분" name="learning-item-kind" value={kind}
                disabled={busy} options={[{ value: 'assessment', label: '평가' }, { value: 'assignment', label: '과제' }]}
                onChange={(value) => set({ ...draft, kind: value as LearningKind })} />
            </div>
            <label className="staff-field">
              이름
              <input maxLength={120} required value={title} onChange={(e) => set({ ...draft, title: e.target.value })} />
            </label>
            {kind === 'assessment' && (
              <label className="staff-field">
                만점
                <input
                  type="number"
                  min={0}
                  step="any"
                  required
                  value={maximum}
                  onChange={(e) => set({ ...draft, maximum: e.target.value })}
                />
              </label>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="learning-actions">
              <button type="button" className="text-button" onClick={() => dismiss(true)}>
                닫기
              </button>
              <button className="primary" disabled={busy}>
                추가
              </button>
            </div>
          </form>
        </StaffPopover>
      )}
      {confirmation}
    </>
  );
}
const teacherViews = {
  all: '전체',
  unrecorded: '미입력',
  retake: '재응시 기록',
  revisit: '재학습',
  unchecked: '검사 전',
  requested: '재확인 예정',
} as const;
type TeacherView = keyof typeof teacherViews;
function inView(row: LearningRow, view: TeacherView) {
  switch (view) {
    case 'all':
      return true;
    case 'unrecorded':
      return row.status === 'unrecorded';
    case 'retake':
      return (row.attempt ?? 1) > 1;
    case 'revisit':
      return !!row.evidence?.questions.some((q) => q.revisit);
    case 'unchecked':
      return !row.evidence || row.evidence.check === 'pending';
    case 'requested':
      return row.evidence?.check === 'requested';
  }
}
function evidenceSummary(row: LearningRow, kind: LearningKind) {
  if (kind === 'assignment')
    return (
      submissionLabels[row.evidence?.submission ?? 'unknown'] +
      ' · ' +
      checkLabels[row.evidence?.check ?? 'pending']
    );
  if (row.status === 'unrecorded') return '—';
  const revisit =
    row.evidence?.questions.filter((q) => q.revisit).map((q) => q.unit || q.question) ?? [];
  const attempt =
    (row.attempt ?? 1) > 1 ? row.attempt + '차 재응시' : row.status === 'absent' ? '결시' : '1차 응시';
  return revisit.length ? attempt + ' · 재학습 ' + [...new Set(revisit)].join(', ') : attempt;
}

function LessonItems({
  prefix,
  version,
  lesson,
  initialItem,
}: { lesson: LessonRow; initialItem?: string } & LearningProps) {
  const cache = useQueryClient(),
    path = prefix + '/learning',
    base = path + '/lessons/' + encodeURIComponent(lesson.id) + '/items';
  const list = useResource<LearningItem[]>(base, version),
    [picked, setPicked] = useState(initialItem ?? '');
  const item = list.data?.find((i) => i.id === picked) ?? list.data?.[0];
  const [view, setView] = useState<TeacherView>('all');
  const activeViewButton = useRef<HTMLButtonElement>(null);
  const focusAll = useRef(false);
  const views: TeacherView[] =
    item?.kind === 'assessment'
      ? ['all', 'unrecorded', 'retake', 'revisit']
      : ['all', 'unrecorded', 'unchecked', 'requested'];
  const activeView = views.includes(view) ? view : 'all';
  useLayoutEffect(() => {
    if (!focusAll.current || activeView !== 'all') return;
    focusAll.current = false;
    activeViewButton.current?.focus({ preventScroll: true });
  }, [activeView]);
  function selectItem(id: string) {
    if(item?.id===id)return;
    const apply=()=>{setPicked(id);setView('all');};
    if(requestDraftLeave(apply))apply();
  }
  function selectView(value:TeacherView){
    if(activeView===value)return;
    const apply=()=>setView(value);
    if(requestDraftLeave(apply))apply();
  }
  const detailPath = path + '/items/' + item?.id;
  const detail = useResource<LearningDetail>(item ? detailPath : null, version, true);
  const rows = detail.data?.rows.filter((row) => inView(row, activeView));
  async function refresh() {
    await cache.invalidateQueries({
      predicate: (q) =>
        q.queryKey[1] === version &&
        typeof q.queryKey[2] === 'string' &&
        (q.queryKey[2].startsWith(path + '/') || q.queryKey[2] === prefix + '/lessons'),
    });
  }
  const error = list.error ?? detail.error;
  const status = error ? (
    <LearningError error={error} retry={() => void refresh()} illustrated={!rows?.length} />
  ) : list.data && !item ? (
    <State illustrated title="이 수업에 등록한 평가·과제가 없습니다." />
  ) : detail.data && !detail.data.rows.length ? (
    <State illustrated title="평가일에 수강 중인 학생이 없습니다." />
  ) : rows && !rows.length ? (
    <State
      illustrated
      title={teacherViews[activeView] + '에 해당하는 학생이 없습니다.'}
      action="전체 학생 보기"
      onAction={() => {
        focusAll.current = true;
        setView('all');
      }}
    />
  ) : null;
  return (
    <>
      <header className={styles.lessonHeader}>
        <div>
          <h2>{lesson.name}</h2>
          <p>
            {lesson.day} · {lesson.startsAt} · {lesson.kind} · {lesson.campus}
          </p>
        </div>
        {list.data && (
          <CreateItem
            path={base}
            denied={refresh}
            onCreated={async (id) => {
              await list.refetch();
              selectItem(id);
            }}
          />
        )}
      </header>
      <div className={styles.itemBar}>
        <StaffSelect
          name="learning-item"
          label="평가·과제 선택"
          disabled={!list.data?.length}
          value={item?.id ?? 'none'}
          options={
            list.data?.length
              ? list.data.map((i) => ({
                  value: i.id,
                  label: learningKinds[i.kind] + ' · ' + i.title,
                }))
              : [{ value: 'none', label: '평가·과제 선택' }]
          }
          onChange={selectItem}
        />
        {item?.kind === 'assessment' && detail.data && (
          <LearningComparison
            key={detailPath}
            base={detailPath}
            scope={version}
            rows={detail.data.rows}
          />
        )}
        <button className="icon-button" aria-label="학습 기록 새로고침" onClick={() => void refresh()}>
          <RefreshCw size={16} />
        </button>
        <ListLoadStatus fetching={list.loading || detail.loading} ready={!!detail.data} />
      </div>
      {item && (
        <div className={styles.queue} role="group" aria-label="학생 처리 목록">
          {views.map((value) => (
            <button
              key={value}
              type="button"
              ref={activeView === value ? activeViewButton : undefined}
              aria-pressed={activeView === value}
              onClick={() => selectView(value)}
            >
              {teacherViews[value]}{' '}
              <span>{detail.data ? detail.data.rows.filter((r) => inView(r, value)).length : '…'}</span>
            </button>
          ))}
        </div>
      )}
      <DataSheet
        tableLabel="수업별 학습 기록"
        tableBusy={list.loading || detail.loading}
        pending={(!list.data && list.loading) || (!!item && !detail.data && detail.loading)}
        columns={[
          { key: 'student', label: '학생', width: 118, sticky: 'primary' },
          { key: 'mark', label: item?.kind === 'assignment' ? '수행 결과' : '평가 결과', width: 122 },
          {
            key: 'evidence',
            label: item?.kind === 'assignment' ? '제출·검사' : '응시·재학습',
            width: 210,
          },
          { key: 'comment', label: '강사 코멘트', width: 260 },
        ]}
        bodyState={rows?.length ? null : status}
        afterTable={rows?.length ? status : null}
      >
        {rows?.map((row) => (
          <tr key={detailPath + row.student}>
            <td className="sheet-sticky-primary">
              {row.name}
              <small className="learning-id">{row.student}</small>
            </td>
            <td>
              <GradeCell
                row={row}
                item={detail.data!.item}
                path={detailPath + '/marks/' + encodeURIComponent(row.student)}
                scope={version}
                refresh={refresh}
                focusView={() => activeViewButton.current?.focus({ preventScroll: true })}
              />
            </td>
            <td className="learning-comment" title={evidenceSummary(row, item!.kind)}>
              {evidenceSummary(row, item!.kind)}
            </td>
            <td className="learning-comment" title={row.comment}>
              {row.comment || '—'}
            </td>
            <SheetFillerCell />
          </tr>
        ))}
      </DataSheet>
    </>
  );
}
function nearestLesson(lessons: LessonRow[], today: string) {
  const days = [...new Set(lessons.map((l) => l.day))].sort();
  const day = days.includes(today) ? today : (days.findLast((d) => d < today) ?? days[0]);
  return lessons.find((l) => l.day === day);
}

export function LearningWork({
  prefix,
  version,
  lesson,
  onLesson,
  initialItem,
  openExams,
}: LearningProps & {
  openExams?: () => void;
  lesson?: string;
  initialItem?: string;
  onLesson?: (id: string) => void;
}) {
  const [local, setLocal] = useState('');
  const today = seoulDay(),
    requested = onLesson ? lesson : lesson || local;
  const list = useResource<LessonRow[]>(prefix + '/lessons', version);
  const current = useResource<LessonRow[]>(prefix + '/lessons?day=' + today, version);
  const lessons = new Map((list.data ?? []).map((l) => [l.id, l]));
  for (const l of current.data ?? []) lessons.set(l.id, l);
  const historical = useResource<Roster>(
    requested && list.data && current.data && !lessons.has(requested)
      ? prefix + '/lessons/' + encodeURIComponent(requested)
      : null,
    version,
  );
  if (historical.data) lessons.set(historical.data.lesson.id, historical.data.lesson);
  const sessions = [...lessons.values()].sort(
    (a, b) => b.day.localeCompare(a.day) || a.startsAt.localeCompare(b.startsAt),
  );
  const classes = new Map(sessions.map((l) => [l.classId, l]));
  const selected = requested ? lessons.get(requested) : nearestLesson(sessions, today);
  const inClass = sessions.filter((l) => l.classId === selected?.classId);
  function choose(id: string) {
    if (onLesson) onLesson(id);
    else if (requestDraftLeave(() => setLocal(id))) setLocal(id);
  }
  const error = list.error || current.error || historical.error;
  const ready = !!list.data && !!current.data;
  return (
    <div className="school-page sheet-page learning-page">
      <PageHeading
        title="평가·과제"
        status={
          <ListLoadStatus
            fetching={list.loading || current.loading || historical.loading}
            ready={ready}
          />
        }
      >
        {openExams && (
          <button type="button" className="button" data-focus="assigned-exams" onClick={openExams}>
            담당 입학 시험
          </button>
        )}
      </PageHeading>
      {error ? (
        <LearningError
          error={error}
          retry={() => {
            if (list.error) void list.refetch();
            if (current.error) void current.refetch();
            if (historical.error) void historical.refetch();
          }}
        />
      ) : !ready || (requested && !selected) ? (
        <ListSkeleton />
      ) : selected ? (
        <div className={styles.workspace}>
          <nav className={styles.navigation} aria-label="반·수업 회차">
            <div className={styles.classField}>
              <h2>반</h2>
              <StaffSelect
                name="learning-class"
                label="평가 반"
                value={selected.classId}
                options={[...classes.values()]
                  .sort(
                    (a, b) =>
                      a.name.localeCompare(b.name, 'ko') ||
                      a.campus.localeCompare(b.campus, 'ko') ||
                      a.classId.localeCompare(b.classId),
                  )
                  .map((l) => ({ value: l.classId, label: l.name + ' · ' + l.campus }))}
                onChange={(classId) => {
                  const first = nearestLesson(
                    sessions.filter((l) => l.classId === classId),
                    today,
                  );
                  if (first) choose(first.id);
                }}
              />
            </div>
            <div className={styles.sessionField}>
              <h2>수업 회차</h2>
              <div className={styles.compactSessions}>
                <StaffSelect
                  name="learning-session"
                  label="평가 수업"
                  value={selected.id}
                  options={inClass.map((l) => ({
                    value: l.id,
                    label: l.day.slice(5).replace('-', '.') + ' ' + l.startsAt + ' · ' + l.kind,
                  }))}
                  onChange={choose}
                />
              </div>
              <div className={styles.sessions}>
                {inClass.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    aria-current={selected.id === l.id ? 'true' : undefined}
                    onClick={() => choose(l.id)}
                  >
                    <span>{l.day}</span>
                    <small>
                      {l.startsAt} · {l.kind}
                    </small>
                  </button>
                ))}
              </div>
            </div>
          </nav>
          <section className={styles.content} aria-label="회차별 평가·과제">
            <LessonItems
              key={prefix + selected.id + (initialItem ?? '')}
              {...{ prefix, version, initialItem }}
              lesson={selected}
            />
          </section>
        </div>
      ) : (
        <State title="담당 수업이 없습니다." />
      )}
    </div>
  );
}

function StaffPublishedCopies({ base, version }: { base: string; version: string | number }) {
  const [id, setId] = useState('');
  const results = useResource<ReportSummary[]>(base, version);
  const selected = results.data?.find((r) => r.id === id) ?? results.data?.[0];
  const detail = useResource<PublishedReport>(selected ? base + '/' + selected.id : null, version);
  return (
    <section>
      <h3>발행된 학습 리포트</h3>
      {results.error ? (
        <LearningError error={results.error} retry={() => void results.refetch()} />
      ) : !results.data ? (
        <ListSkeleton />
      ) : !selected ? (
        <State title="열람할 발행본이 없습니다." />
      ) : (
        <>
          <StaffSelect
            label="학생 발행본"
            name="student-reports"
            value={selected.id}
            onChange={setId}
            options={results.data.map((r) => ({
              value: r.id,
              label: r.start + ' · ' + (r.period === 'week' ? '주간' : '월간') + ' ' + r.version + '판',
            }))}
          />
          {detail.error ? (
            <LearningError
              error={detail.error}
              retry={() => void results.refetch().then(() => detail.refetch())}
            />
          ) : detail.data ? (
            <>
              <a
                className="text-button"
                target="_blank"
                rel="noreferrer"
                href={'/api' + base + '/' + selected.id + '/pdf'}
              >
                A4 PDF 열기
              </a>
              <LearningReportBody snapshot={detail.data.snapshot} version={detail.data.version} />
            </>
          ) : (
            <ListSkeleton />
          )}
        </>
      )}
    </section>
  );
}
export function LearningStudentWork({ prefix, version, student }: LearningProps & { student: string }) {
  const studentPath = prefix + '/learning/students/' + encodeURIComponent(student);
  const grant = useResource<{ readOnly: boolean }>(studentPath + '/report-access', version);
  const result = useResource<ReportItem[]>(
    prefix + '/learning/students/' + encodeURIComponent(student) + '/items',
    version,
  );
  return (
    <section>
      <h3>평가·과제 이력</h3>
      {result.error ? (
        <LearningError error={result.error} retry={() => void result.refetch()} />
      ) : !result.data ? (
        <ListSkeleton />
      ) : result.data.length ? (
        <ol className="learning-lines">
          {result.data.map((i) => (
            <li key={i.id}>
              <div>
                {i.title}
                <small>
                  {i.day} · {i.className}
                </small>
              </div>
              <strong>{markText(i)}</strong>
              {i.comment && (
                <p>
                  {i.author} · {i.comment}
                </p>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <State title="기록된 평가·과제가 없습니다." />
      )}
      {grant.data?.readOnly && (
        <StaffPublishedCopies key={studentPath} base={studentPath + '/reports'} version={version} />
      )}
    </section>
  );
}
