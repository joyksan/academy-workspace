import { useContext, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  seoulDay,
  type RegistrationOptions,
  type StudentRegistration as Registration,
} from '../shared/school';
import { ApiError, isAccessDenied, send, useResource } from './api';
import { Field, Spinner } from './FormControls';
import { StaffSelect } from './StaffSelect';
import { StaffCalendar } from './StaffCalendar';
import { StaffSearchField } from './StaffSearchField';
import { RecordSkeleton, ListLoadStatus, ListSkeleton } from './ListLoading';
import { ToastContext } from './Toast';
import { WorkFrame } from './WorkFrame';
import { closeWork, type WorkProps } from './WorkList';
import { useDraftLeave } from './useDraftLeave';
import { State } from './ui';

type Props = Omit<WorkProps, 'notify'>;
type Guardian = { id: string; name: string };

function firstMissingField(draft: Registration) {
  if (!draft.name.trim()) return { selector: '[name="studentName"]', message: '학생 이름을 입력하세요.' };
  if (!draft.campus) return { selector: '[data-campus] .select-trigger', message: '소속 캠퍼스를 선택하세요.' };
  if ('id' in draft.guardian && !draft.guardian.id)
    return { selector: '[name="guardianSearch"]', message: '연결할 보호자를 선택하세요.' };
  if ('name' in draft.guardian && !draft.guardian.name.trim())
    return { selector: '[name="guardianName"]', message: '보호자 이름을 입력하세요.' };
  if (!draft.classIds.length)
    return { selector: '[name="classIds"]', message: '수강할 반을 1개 이상 선택하세요.' };
  return null;
}

function GuardianPicker({
  prefix,
  version,
  value,
  select,
}: Pick<Props, 'prefix' | 'version'> & {
  value: Guardian | null;
  select: (g: Guardian | null) => void;
}) {
  const [q, search] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const restoreChoice = useRef(false);
  const choose = (guardian: Guardian | null) => {
    restoreChoice.current = true;
    select(guardian);
  };
  useLayoutEffect(() => {
    if (!restoreChoice.current) return;
    restoreChoice.current = false;
    (value ? change.current : input.current)?.focus();
  }, [value]);
  const list = useResource<{ rows: Guardian[]; more: boolean }>(
    value ? null : prefix + '/registrations/guardians?q=' + encodeURIComponent(q),
    version,
  );
  if (value)
    return (
      <div className="guardian-choice">
        <span>
          {value.name} · {value.id}
        </span>
        <button type="button" className="text-button" ref={change} onClick={() => choose(null)}>
          보호자 변경
        </button>
      </div>
    );
  return (
    <div className="guardian-options">
      <StaffSearchField
        label="보호자 이름 또는 번호"
        name="guardianSearch"
        inputRef={input}
        placeholder="보호자 이름 또는 번호 검색"
        value={q}
        onChange={search}
      />
      <ListLoadStatus fetching={list.loading} ready={!!list.data} />
      <div className="guardian-results" aria-label="보호자 검색 결과" aria-busy={list.loading}>
        {list.error ? (
          <State
            kind={isAccessDenied(list.error) ? 'denied' : 'error'}
            title="보호자를 조회할 수 없습니다"
            action="다시 시도"
            onAction={() => void list.refetch()}
          />
        ) : !list.data ? (
          <ListSkeleton />
        ) : list.data.rows.length ? (
          list.data.rows.map((g) => (
            <button key={g.id} type="button" className="guardian-choice" onClick={() => choose(g)}>
              <strong>{g.name}</strong>
              <small>{g.id}</small>
            </button>
          ))
        ) : (
          <State
            title="찾은 보호자가 없습니다"
            action={q ? '검색어 지우기' : undefined}
            onAction={() => {
              search('');
              input.current?.focus();
            }}
          />
        )}
        {list.data?.more && <small>이름이나 번호로 범위를 좁혀 주세요.</small>}
      </div>
    </div>
  );
}

export function StudentRegistration(props: Props) {
  const { route, go, prefix, version, restore } = props;
  const options = useResource<RegistrationOptions>(prefix + '/registrations/options', version);
  useLayoutEffect(() => {
    if (options.data || options.error) restore();
  }, [options.data, options.error, restore]);
  return (
    <div className="registration-panel" data-split-pane="detail">
      <WorkFrame
        title="학생 등록"
        full={route.full}
        close={() => closeWork(route, go)}
        expand={() => go({ ...route, full: !route.full }, { edit: true })}
      >
        <ListLoadStatus fetching={options.loading} ready={!!options.data} />
        {options.data ? (
          options.data.classes.length ? (
            <RegistrationForm {...props} options={options.data} />
          ) : (
            <State title="배정할 수 있는 반이 없습니다" />
          )
        ) : options.error ? (
          <State
            title="등록 정보를 조회할 수 없습니다"
            action="다시 시도"
            onAction={() => void options.refetch()}
          />
        ) : (
          <RecordSkeleton />
        )}
      </WorkFrame>
    </div>
  );
}

interface AdmissionRegistration {
  name: string;
  campus: string;
  existing: string | null;
  save: (key: string, draft: Registration) => Promise<void>;
  close: () => void;
  conflict: () => void;
}
export function RegistrationForm({ prefix, version, route, go, options, admission }: Omit<Props,'restore'> & {
  options: RegistrationOptions; admission?: AdmissionRegistration;
}) {
  const [key] = useState(() => crypto.randomUUID());
  const [initial] = useState<Registration>(() => ({
    name: admission?.name ?? '',
    campus: admission?.campus ?? '',
    guardian: { id: '' },
    learning: false,
    billing: false,
    guardianSince: seoulDay(),
    classIds: [],
    startsOn: seoulDay(),
  }));
  const [draft, setDraft] = useState(initial);
  const [selected, select] = useState<Guardian | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [discard, setDiscard] = useState<(() => void) | null>(null);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const touch = (field: string) => setTouched((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  const keep = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const active = useRef(false);
  const leaving = useDraftLeave(draft !== initial, busy, (resume) => setDiscard(() => resume));
  const cache = useQueryClient();
  const toast = useContext(ToastContext);
  const update = (fields: Partial<Registration>) => setDraft((old) => ({ ...old, ...fields }));
  const close = () => admission ? admission.close() : closeWork(route, go);
  useEffect(() => {
    if (discard) keep.current?.focus();
  }, [discard]);
  const existing = 'id' in draft.guardian;
  const missing = firstMissingField(draft);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || discard) return;
    if (missing) {
      event.currentTarget.querySelector<HTMLElement>(missing.selector)?.focus();
      return;
    }
    active.current = true;
    setBusy(true);
    setError('');
    try {
      if (admission) {
        await admission.save(key,draft);
        leaving.current = true;
        return;
      }
      const { id } = await send<{ id: string }>(prefix + '/registrations/' + key, draft, 'PUT');
      leaving.current = true;
      void cache.invalidateQueries({
        predicate: ({ queryKey: [, scope, path] }) =>
          scope === version && typeof path === 'string' && path.startsWith(prefix + '/'),
      });
      go({ ...route, record: '', selected: id, full: false }, { replace: true, target: 'student-heading' });
      toast({ message: '학생을 등록했습니다.' });
    } catch (err) {
      if (admission && err instanceof ApiError && err.status === 409) admission.conflict();
      if (!admission && isAccessDenied(err)) {
        leaving.current = true;
        go({ ...route, record: '', selected: '', full: false }, { replace: true, target: 'heading' });
        toast({ message: '학생 등록 권한을 확인하세요.' });
        return;
      }
      const unknown = !(err instanceof ApiError) || err.status >= 500;
      setUncertain(unknown);
      setError(
        unknown ? '등록 결과를 확인하지 못했습니다. 같은 내용으로 다시 확인하세요.' : (err as Error).message,
      );
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  const locked = busy || uncertain || !!discard;
  const campuses = [...new Set(options.classes.map((c) => c.campus))];
  return (
    <form className="registration-form" onSubmit={save}>
      <fieldset disabled={locked}>
        <legend>학생 정보</legend>
        <Field
          label="학생 이름"
          error={touched.name && !draft.name.trim() ? '학생 이름을 입력하세요.' : undefined}
          reserveSlot
          className="filter-field"
        >
          {(fp) => (
            <input
              {...fp}
              ref={first}
              name="studentName"
              data-focus="register-name"
              className="consult-title-input"
              maxLength={100}
              autoComplete="off"
              value={draft.name}
              readOnly={!!admission?.existing}
              onBlur={() => touch('name')}
              onChange={(e) => update({ name: e.target.value })}
            />
          )}
        </Field>
        <div className="filter-field" data-campus>
          <span>소속 캠퍼스</span>
          <StaffSelect
            label="소속 캠퍼스"
            name="campus"
            disabled={locked || !!admission?.existing}
            value={draft.campus || '__select'}
            options={[
              { value: '__select', label: '캠퍼스 선택' },
              ...campuses.map((c) => ({ value: c, label: c })),
            ]}
            onChange={(campus) => update({ campus: campus === '__select' ? '' : campus })}
          />
        </div>
      </fieldset>
      <fieldset disabled={locked}>
        <legend>보호자 관계</legend>
        <div className="filter-field">
          <span>연결 방식</span>
          <StaffSelect
            label="보호자 연결 방식"
            name="guardianMode"
            value={existing ? 'existing' : 'new'}
            disabled={locked}
            options={[
              { value: 'existing', label: '기존 보호자 선택' },
              { value: 'new', label: '새 보호자 등록' },
            ]}
            onChange={(mode) => {
              select(null);
              update({ guardian: mode === 'existing' ? { id: '' } : { name: '' } });
            }}
          />
        </div>
        {'name' in draft.guardian ? (() => {
          const newGuardianName = draft.guardian.name;
          return (
            <Field
              label="보호자 이름"
              error={
                touched.guardianName && !newGuardianName.trim() ? '보호자 이름을 입력하세요.' : undefined
              }
              reserveSlot
              className="filter-field"
            >
              {(fp) => (
                <input
                  {...fp}
                  name="guardianName"
                  className="consult-title-input"
                  maxLength={100}
                  autoComplete="off"
                  value={newGuardianName}
                  onBlur={() => touch('guardianName')}
                  onChange={(e) => update({ guardian: { name: e.target.value } })}
                />
              )}
            </Field>
          );
        })() : (
          <div className="filter-field guardian-field">
            <span>보호자</span>
            <GuardianPicker
              prefix={prefix}
              version={version}
              value={selected}
              select={(g) => {
                select(g);
                update({ guardian: { id: g?.id ?? '' } });
              }}
            />
          </div>
        )}
        <div className="filter-field">
          <span>관계 시작일</span>
          <StaffCalendar
            label="보호자 관계 시작일"
            value={draft.guardianSince}
            onChange={(guardianSince) => update({ guardianSince })}
            disabled={locked}
          />
        </div>
        <div className="filter-field">
          <span>허용 범위</span>
          <div className="registration-checks">
            <label className="check-label">
              <input
                type="checkbox"
                checked={draft.learning}
                onChange={(e) => update({ learning: e.target.checked })}
              />
              학습 열람
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                checked={draft.billing}
                onChange={(e) => update({ billing: e.target.checked })}
              />
              청구 수신
            </label>
          </div>
        </div>
      </fieldset>
      <fieldset disabled={locked}>
        <legend>수강 배정</legend>
        <div className="filter-field">
          <span>수강 시작일</span>
          <StaffCalendar
            label="수강 시작일"
            value={draft.startsOn}
            onChange={(startsOn) => update({ startsOn })}
            disabled={locked}
          />
        </div>
        <div className="filter-field">
          <span id="registration-classes-label">수강 반 (1개 이상)</span>
          <div className="registration-classes" role="group" aria-labelledby="registration-classes-label">
            {options.classes.map((c) => (
              <label className="check-label" key={c.id}>
                <input
                  type="checkbox"
                  name="classIds"
                  checked={draft.classIds.includes(c.id)}
                  onChange={(e) =>
                    update({
                      classIds: e.target.checked
                        ? [...draft.classIds, c.id]
                        : draft.classIds.filter((id) => id !== c.id),
                    })
                  }
                />
                {c.name}{' '}
                <small>
                  {c.campus} · {c.id}
                </small>
              </label>
            ))}
          </div>
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {discard ? (
        <div className="consult-discard" role="alert">
          <p>
            {uncertain
              ? '목록에서 등록 결과를 확인할 수 있습니다. 작성을 종료할까요?'
              : '입력한 내용을 버릴까요?'}
          </p>
          <div className="consult-actions">
            <button
              type="button"
              ref={keep}
              className="button"
              onClick={() => {
                setDiscard(null);
                requestAnimationFrame(() => first.current?.focus());
              }}
            >
              계속 작성
            </button>
            <button
              type="button"
              className="button"
              onClick={() => {
                leaving.current = true;
                discard();
              }}
            >
              {uncertain ? '작성 종료' : '입력 버리기'}
            </button>
          </div>
        </div>
      ) : (
        <div className="consult-actions">
          <small id="registration-hint" role="status" className="registration-hint">{missing?.message}</small>
          <button type="button" className="button" disabled={busy} onClick={close}>
            취소
          </button>
          <button type="submit" className="primary" aria-busy={busy || undefined} disabled={busy} aria-describedby={missing ? 'registration-hint' : undefined}>
            {busy && <Spinner />}
            {busy ? '저장 중' : uncertain ? '등록 결과 확인' : '등록'}
          </button>
        </div>
      )}
    </form>
  );
}
