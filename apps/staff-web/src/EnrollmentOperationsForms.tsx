import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  enrollmentActions,
  reviewBases,
  reviewStatuses,
  type EnrollmentAction,
  type EnrollmentDetail,
  type EnrollmentInput,
  type EnrollmentPeriod,
  type FamilyInput,
  type Review,
  type ReviewInput,
} from '../shared/enrollment-operations';
import { ApiError, isAccessDenied, send, useResource } from './api';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';
import { useAdmissionsDraft } from './useAdmissionsDraft';
import { requestDraftLeave } from './useDraftLeave';

type Props = {
  base: string;
  prefix: string;
  version: string;
  data: EnrollmentDetail;
  day: string;
  initialPeriod: string;
  refresh: number;
  saved: () => void;
  reload: () => void;
};
const periodKey = (p: EnrollmentPeriod) => p.classId + '/' + p.startsOn;
const options = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));
const guarded = (fn: () => void) => {
  if (requestDraftLeave(fn)) fn();
};
function useCommand<T extends object>(
  path: string,
  initial: T,
  saved: () => void,
  reload: () => void,
) {
  const [busy, busySet] = useState(false),
    [error, errorSet] = useState(''),
    [uncertain, uncertainSet] = useState(false);
  const lock = useRef(false),
    command = useRef({ key: '', payload: '' }),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const form = useAdmissionsDraft(initial, busy);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || form.confirmation) return;
    const payload = JSON.stringify(form.draft);
    if (command.current.payload !== payload)
      command.current = { key: crypto.randomUUID(), payload };
    lock.current = true;
    busySet(true);
    errorSet('');
    try {
      await send(path + '/' + command.current.key, form.draft, 'PUT');
      if (mounted.current) {
        form.leaving.current = true;
        saved();
      }
    } catch (e) {
      if (!mounted.current) return;
      uncertainSet(!(e instanceof ApiError) || e.status >= 500);
      errorSet(e instanceof Error ? e.message : '저장 결과를 확인하세요.');
      if (isAccessDenied(e) || (e instanceof ApiError && e.status === 409)) reload();
    } finally {
      lock.current = false;
      if (mounted.current) busySet(false);
    }
  }
  const set = <K extends keyof T>(k: K, v: T[K]) => {
    errorSet('');
    form.set({ ...form.draft, [k]: v });
  };
  return {
    draft: form.draft,
    set,
    patch: (values: Partial<T>) => {
      errorSet('');
      form.set({ ...form.draft, ...values });
    },
    submit,
    locked: busy || uncertain,
    error,
    confirmation: form.confirmation,
    label: busy ? '저장 중' : uncertain ? '저장 결과 확인' : '저장',
    busy,
    uncertain,
  };
}
function ChangeForm({ p, ...props }: Props & { p: EnrollmentPeriod }) {
  const { base, data, day, saved, reload } = props;
  const actions: EnrollmentAction[] = p.successor
    ? []
    : p.endsOn
      ? ['pause', 'plan-return'].includes(p.action ?? '')
        ? ['resume', 'plan-return']
        : ['readmit']
      : ['renew', 'transfer', 'unanswered', 'pause', 'end', 'withdraw'];
  const initial: EnrollmentInput = {
    classId: p.classId,
    startsOn: p.startsOn,
    action: actions[0] ?? 'renew',
    expected: p.version,
    effective: day,
    plannedReturn: null,
    targetClass: null,
    reason: '',
  };
  const f = useCommand(base + '/changes', initial, saved, reload),
    d = f.draft;
  const proposed = useResource<EnrollmentDetail>(
    d.effective !== day ? base + '?day=' + d.effective : null,
    props.version,
  );
  const classes = d.effective === day ? data.classes : proposed.data?.classes;
  const target = classes?.find(
    (c) => c.id === (d.action === 'transfer' ? d.targetClass : p.classId),
  );
  if (!actions.length)
    return <p>다음 수강이 연결됐습니다. 변경하려면 이어지는 수강을 선택하세요.</p>;
  return (
    <form className="phase-form" onSubmit={f.submit}>
      <fieldset disabled={f.locked}>
        <label>
          수강 처리
          <StaffSelect
            label="수강 처리"
            name="courseAction"
            value={d.action}
            options={actions.map((a) => ({ value: a, label: enrollmentActions[a] }))}
            onChange={(v) => {
              f.patch({
                action: v as EnrollmentAction,
                targetClass: null,
                plannedReturn: v === 'plan-return' ? p.plannedReturn : null,
                effective: v === 'plan-return' ? (p.endsOn ?? day) : day,
              });
            }}
          />
        </label>
        <label>
          효력일
          <StaffCalendar
            label="효력일"
            value={d.effective}
            onChange={(value) => f.set('effective', value)}
          />
        </label>
        {d.action === 'transfer' && (
          <label>
            다음 반
            <StaffSelect
              label="다음 반"
              name="nextCourse"
              value={d.targetClass ?? ''}
              options={[
                { value: '', label: '반 선택' },
                ...(classes ?? [])
                  .filter((c) => c.id !== p.classId)
                  .map((c) => ({ value: c.id, label: c.name + ' · ' + c.campus })),
              ]}
              onChange={(v) => f.set('targetClass', v || null)}
            />
          </label>
        )}
        {['renew', 'transfer', 'resume', 'readmit'].includes(d.action) && target && (
          <p>
            {target.name} ·{' '}
            {target.available === null ? '정원 미지정' : '기간 중 잔여 ' + target.available + '석'}{' '}
            · 청구 후보 시작 {d.effective}
          </p>
        )}
        {['pause', 'plan-return'].includes(d.action) && (
          <label>
            복귀 예정일
            <StaffCalendar
              label="복귀 예정일"
              value={d.plannedReturn ?? ''}
              onChange={(value) => f.set('plannedReturn', value || null)}
              optional
            />
          </label>
        )}
        {d.action === 'unanswered' && <p>미응답을 기록하면 현재 수강과 좌석을 유지합니다.</p>}
        <label>
          처리 사유
          <textarea
            aria-label="처리 사유"
            required
            maxLength={500}
            value={d.reason}
            onChange={(e) => f.set('reason', e.target.value)}
          />
        </label>
      </fieldset>
      {f.error && <p role="alert">{f.error}</p>}
      {f.confirmation}
      <button
        className="primary"
        disabled={f.busy || !!f.confirmation || (!f.uncertain && p.version !== d.expected)}
      >
        {f.label === '저장' ? '수강 변경 저장' : f.label}
      </button>
    </form>
  );
}
function ReviewForm({ p, entry, ...props }: Props & { p: EnrollmentPeriod; entry?: Review }) {
  const { data, base, saved, reload, day } = props;
  const [id] = useState(() => crypto.randomUUID());
  const initial: ReviewInput = entry
    ? {
        task: entry.task,
        classId: entry.classId,
        startsOn: entry.startsOn,
        basis: entry.basis,
        due: entry.due,
        owner: entry.owner,
        status: entry.status,
        reason: '',
        expected: entry.version,
        consultation: entry.consultation,
      }
    : {
        task: id,
        classId: p.originClass,
        startsOn: p.originStart,
        basis: 'manual',
        due: day,
        owner: data.owners[0]?.id ?? '',
        status: 'assigned',
        reason: '',
        expected: 0,
        consultation: null,
      };
  const f = useCommand(base + '/reviews', initial, saved, reload),
    d = f.draft;
  const returnEvent = data.history.find(
    (h) => h.action === 'resume' && h.classId === p.classId && h.effective === p.startsOn,
  );
  const choices = options(reviewBases).filter(
    (o) =>
      o.value === 'manual' ||
      (o.value === 'two-lessons' && p.secondLesson) ||
      (o.value === 'return' && returnEvent),
  );
  return (
    <form className="phase-form" onSubmit={f.submit}>
      <fieldset disabled={f.locked}>
        {entry ? (
          <p>
            {reviewBases[d.basis]} · {d.due}
          </p>
        ) : (
          <>
            <label>
              상담 근거
              <StaffSelect
                label="상담 근거"
                name="reviewBasis"
                value={d.basis}
                options={choices}
                onChange={(v) =>
                  f.patch({
                    basis: v as ReviewInput['basis'],
                    due:
                      v === 'two-lessons'
                        ? (p.secondLesson ?? day)
                        : v === 'return'
                          ? p.startsOn
                          : day,
                  })
                }
              />
            </label>
            {d.basis === 'two-lessons' && <p>실제 두 번째 정규 수업일 {p.secondLesson}</p>}
            {d.basis === 'return' && <p>복귀한 수강의 시작일 {returnEvent?.effective}</p>}
            <label>
              상담 기준일
              <StaffCalendar
                label="상담 기준일"
                value={d.due}
                onChange={(value) => f.set('due', value)}
              />
            </label>
          </>
        )}
        <label>
          인계 담당
          <StaffSelect
            label="인계 담당"
            name="reviewOwner"
            value={d.owner}
            options={data.owners.map((o) => ({ value: o.id, label: o.name }))}
            onChange={(v) => f.set('owner', v)}
          />
        </label>
        {entry && (
          <label>
            상담 업무 상태
            <StaffSelect
              label="상담 업무 상태"
              name="reviewStatus"
              value={d.status}
              options={options(reviewStatuses)}
              onChange={(v) => f.set('status', v as ReviewInput['status'])}
            />
          </label>
        )}
        <label>
          연결할 상담
          <StaffSelect
            label="연결할 상담"
            name="consultRecord"
            value={d.consultation ?? ''}
            options={[
              { value: '', label: '선택 안 함' },
              ...data.consultations.map((c) => ({ value: c.id, label: c.day + ' · ' + c.title })),
            ]}
            onChange={(v) => f.set('consultation', v || null)}
          />
        </label>
        <label>
          인계 기록
          <textarea
            aria-label="인계 기록"
            required
            maxLength={500}
            value={d.reason}
            onChange={(e) => f.set('reason', e.target.value)}
          />
        </label>
      </fieldset>
      {f.error && <p role="alert">{f.error}</p>}
      {f.confirmation}
      <button className="primary" disabled={f.busy || !!f.confirmation}>
        {f.label === '저장' ? '상담 업무 저장' : f.label}
      </button>
    </form>
  );
}
function FamilyForm(props: Props) {
  const { data, base, prefix, version, day, saved, reload } = props;
  const initial: FamilyInput = {
    kind: 'sibling',
    target: '',
    linked: true,
    expected: 0,
    since: day,
    learning: false,
    billing: false,
    reason: '',
  };
  const f = useCommand(base + '/family', initial, saved, reload),
    d = f.draft,
    [q, search] = useState('');
  const students = useResource<{ id: string; name: string; campus: string }[]>(
    q && d.kind === 'sibling' ? prefix + '/students?q=' + encodeURIComponent(q) : null,
    version,
  );
  const guardians = useResource<{ rows: { id: string; name: string }[] }>(
    q && d.kind === 'guardian'
      ? prefix + '/registrations/guardians?q=' + encodeURIComponent(q)
      : null,
    version,
  );
  const candidates =
    d.kind === 'guardian'
      ? guardians.data?.rows
      : students.data?.filter((s) => s.id !== data.student);
  const existing = data.family.find((s) => s.id === d.target);
  return (
    <>
      <ul className="exam-entries">
        {data.family
          .filter((s) => s.linked)
          .map((s) => (
            <li key={s.id}>
              형제 · {s.name} ({s.id})
            </li>
          ))}
        {data.guardians.map((g) => (
          <li key={g.id + g.since}>
            {g.name} · {g.since} ~ {g.until ?? '계속'} · 학습 {g.learning ? '허용' : '제한'} · 청구{' '}
            {g.billing ? '허용' : '제한'}
          </li>
        ))}
      </ul>
      <form className="phase-form" onSubmit={f.submit}>
        <fieldset disabled={f.locked}>
          <label>
            관계 종류
            <StaffSelect
              label="관계 종류"
              name="familyKind"
              value={d.kind}
              options={[
                { value: 'sibling', label: '형제 학생' },
                { value: 'guardian', label: '공동 보호자' },
              ]}
              onChange={(v) => {
                f.patch({ kind: v as FamilyInput['kind'], target: '', expected: 0, linked: true });
                search('');
              }}
            />
          </label>
          <label>
            이름 또는 번호 검색
            <input
              type="search"
              value={q}
              onChange={(e) => {
                search(e.target.value);
                f.patch({ target: '', expected: 0 });
              }}
            />
          </label>
          <label>
            관계 대상
            <StaffSelect
              label="관계 대상"
              name="familyTarget"
              value={d.target}
              options={[
                { value: '', label: '대상 선택' },
                ...(candidates ?? []).map((s) => ({ value: s.id, label: s.name + ' · ' + s.id })),
              ]}
              onChange={(v) => {
                const prior = data.family.find((s) => s.id === v);
                f.patch({
                  target: v,
                  expected: d.kind === 'sibling' ? (prior?.version ?? 0) : 0,
                  linked: d.kind === 'sibling' ? !prior?.linked : true,
                });
              }}
            />
          </label>
          {d.kind === 'sibling' && d.target && (
            <p>
              {existing?.linked
                ? '확인된 형제 관계를 해제합니다.'
                : '확인한 두 학생의 형제 관계를 연결합니다.'}
            </p>
          )}
          {d.kind === 'guardian' && (
            <>
              <label>
                관계 시작일
                <StaffCalendar
                  label="관계 시작일"
                  value={d.since}
                  onChange={(value) => f.set('since', value)}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={d.learning}
                  onChange={(e) => f.set('learning', e.target.checked)}
                />
                이 학생의 학습 열람
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={d.billing}
                  onChange={(e) => f.set('billing', e.target.checked)}
                />
                이 학생의 청구 수신
              </label>
            </>
          )}
          <label>
            관계 확인 사유
            <input
              required
              maxLength={500}
              value={d.reason}
              onChange={(e) => f.set('reason', e.target.value)}
            />
          </label>
        </fieldset>
        {f.error && <p role="alert">{f.error}</p>}
        {f.confirmation}
        <button className="primary" disabled={!d.target || f.busy || !!f.confirmation}>
          {f.label === '저장' ? '관계 저장' : f.label}
        </button>
      </form>
    </>
  );
}
export function EnrollmentPanel(props: Props) {
  const { data, day, initialPeriod } = props;
  const [selected, select] = useState(initialPeriod),
    [mode, setMode] = useState('course'),
    [taskId, selectTask] = useState('');
  const [revision, restart] = useState(0);
  const p =
    data.periods.find((row) => periodKey(row) === selected) ??
    data.periods.find((row) => row.startsOn <= day && (!row.endsOn || day < row.endsOn)) ??
    data.periods[0];
  const reviews = data.reviews.filter(
    (r) => p && r.classId === p.originClass && r.startsOn === p.originStart,
  );
  const latest = reviews.filter(
    (r, i) => reviews.findIndex((other) => other.task === r.task) === i,
  );
  function changeTab(next: string) {
    if (next !== mode)
      guarded(() => {
        setMode(next);
        selectTask('');
      });
  }
  return (
    <>
      <h2>
        {data.name} · {data.student}
      </h2>
      <div className="consult-actions">
        {Object.entries({
          course: '수강 변경',
          review: '상담 인계',
          family: '가족 관계',
          history: '처리 이력',
        }).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className="button"
            aria-pressed={mode === key}
            onClick={() => changeTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === 'family' ? (
        <FamilyForm key={props.refresh} {...props} />
      ) : mode === 'history' ? (
        <>
          <h3>수강 변경 이력</h3>
          {data.history.length ? (
            <ol className="exam-entries">
              {data.history.map((h) => (
                <li key={h.classId + h.startsOn + h.version}>
                  <strong>
                    {h.effective} · {enrollmentActions[h.action]}
                  </strong>
                  <span>
                    {h.classId}
                    {h.targetClass ? ' → ' + h.targetClass : ''} · {h.actorName} · {h.reason}
                  </span>
                  {h.plannedReturn && <span>복귀 예정 {h.plannedReturn}</span>}
                </li>
              ))}
            </ol>
          ) : (
            <p>수강 변경 이력이 없습니다.</p>
          )}
          <h3>기준일 청구 후보</h3>
          {data.billingCandidates.length ? (
            <ul>
              {data.billingCandidates.map((c) => (
                <li key={c.classId + c.startsOn}>
                  {c.classId} · {c.startsOn} ~ {c.endsOn ?? '계속'} · 원 수강 {c.sourceClass} (
                  {c.sourceStart})
                </li>
              ))}
            </ul>
          ) : (
            <p>변경한 수강의 청구 후보가 없습니다.</p>
          )}
          <h3>상담 인계 이력</h3>
          {data.reviews.length ? (
            <ol className="exam-entries">
              {data.reviews.map((r) => (
                <li key={r.task + r.version}>
                  <strong>
                    {reviewBases[r.basis]} · {r.due}
                  </strong>
                  <span>
                    {reviewStatuses[r.status]} · {r.ownerName} · {r.reason}
                  </span>
                  {r.consultation && (
                    <span>
                      연결 상담 · {data.consultations.find((c) => c.id === r.consultation)?.title}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p>상담 인계 이력이 없습니다.</p>
          )}
        </>
      ) : !p ? (
        <p>등록된 수강이 없습니다.</p>
      ) : (
        <>
          <label>
            처리할 수강
            <StaffSelect
              label="처리할 수강"
              name="sourcePeriod"
              value={periodKey(p)}
              options={data.periods.map((row) => ({
                value: periodKey(row),
                label: row.name + ' · ' + row.startsOn + ' ~ ' + (row.endsOn ?? '계속'),
              }))}
              onChange={(v) =>
                guarded(() => {
                  select(v);
                  selectTask('');
                })
              }
            />
          </label>
          <p>
            과정 시작 {p.originStart} · {p.action ? enrollmentActions[p.action] : '등록'}
            {p.plannedReturn ? ' · 복귀 예정 ' + p.plannedReturn : ''}
          </p>
          {mode === 'review' ? (
            <>
              <label>
                상담 업무
                <StaffSelect
                  label="상담 업무"
                  name="taskId"
                  value={taskId}
                  options={[
                    { value: '', label: '새 상담 업무' },
                    ...latest.map((t) => ({
                      value: t.task,
                      label:
                        t.due + ' · ' + reviewBases[t.basis] + ' · ' + reviewStatuses[t.status],
                    })),
                  ]}
                  onChange={(v) => guarded(() => selectTask(v))}
                />
              </label>
              <ReviewForm
                key={[periodKey(p), taskId, revision, props.refresh].join('/')}
                p={p}
                entry={latest.find((t) => t.task === taskId)}
                {...props}
              />
            </>
          ) : (
            <ChangeForm key={[periodKey(p), revision, props.refresh].join('/')} p={p} {...props} />
          )}
          <button
            type="button"
            className="text-button"
            onClick={() =>
              guarded(() => {
                props.reload();
                restart((r) => r + 1);
              })
            }
          >
            최신 수강 열기
          </button>
        </>
      )}
    </>
  );
}
