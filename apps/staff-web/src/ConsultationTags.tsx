import { useLayoutEffect, useRef, useState } from 'react';
import { Pencil, Plus, X } from 'lucide-react';
import { applyConsultationTag, type ConsultationRow, type TagChange } from '../shared/consultations';
import { ApiError, isAccessDenied, send } from './api';
import { Spinner } from './FormControls';
import { StaffSelect } from './StaffSelect';

type Target = Pick<ConsultationRow, 'id' | 'version' | 'tags'>;
export interface TagScope {
  records: Target[];
  subject?: string;
  tag?: string;
}
export type ManageTags = (scope: TagScope, trigger: HTMLButtonElement) => void;
export function ConsultationTagChips({
  record,
  subject,
  manage,
}: {
  record: Target;
  subject: string;
  manage: ManageTags;
}) {
  if (!record.tags.length) return null;
  return (
    <div className="desk-tags">
      {record.tags.map((tag) => (
        <button
          type="button"
          key={tag}
          title={tag}
          aria-label={tag + ' 태그 관리'}
          onClick={(e) => manage({ records: [record], subject, tag }, e.currentTarget)}
        >
          {tag}
        </button>
      ))}
    </div>
  );
}

const modes = [
  { id: 'add', label: '추가', icon: Plus },
  { id: 'rename', label: '이름 변경', icon: Pencil },
  { id: 'remove', label: '제거', icon: X },
] as const;

export function ConsultationTagForm({
  base,
  scope,
  autoFocus = false,
  close,
  finish,
  onBusyChange,
}: {
  base: string;
  scope: TagScope;
  autoFocus?: boolean;
  close: () => void;
  finish: (message: string) => Promise<void>;
  onBusyChange?: (busy: boolean) => void;
}) {
  const counts = new Map<string, number>();
  for (const record of scope.records)
    for (const tag of record.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  const options = [...counts]
    .sort(([a], [b]) => a.localeCompare(b, 'ko'))
    .map(([value, n]) => ({ value, label: scope.subject ? value : value + ' · ' + n + '건' }));
  const [mode, setMode] = useState<TagChange['operation']>(scope.tag ? 'rename' : 'add');
  const [source, setSource] = useState(scope.tag ?? options[0]?.value ?? '');
  const [draft, setDraft] = useState(scope.tag ?? '');
  const [busy, setBusy] = useState(false),
    [retry, setRetry] = useState(false),
    [error, setError] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  const request = useRef<
    (TagChange & { commandId: string; items: { id: string; version: number }[] }) | null
  >(null);
  useLayoutEffect(() => {
    if (autoFocus) formRef.current?.querySelector<HTMLElement>('[data-initial]')?.focus({ preventScroll: true });
  }, [autoFocus]);
  const name = draft.trim().normalize('NFC');
  const change: TagChange =
    mode === 'rename'
      ? { operation: mode, tag: source, newTag: name }
      : { operation: mode, tag: mode === 'add' ? name : source };
  const valid = mode === 'remove' ? !!source : !!name && name.length <= 32;
  const affected = valid
    ? scope.records.filter((r) => applyConsultationTag(r.tags, change) !== r.tags).length
    : 0;
  const actions = { add: '건에 추가', rename: '건에서 이름 변경', remove: '건에서 제거' };
  const labels = { add: '태그 추가', rename: '태그 이름 변경', remove: '태그 제거' };
  const merged =
    mode === 'rename' && source !== name
      ? scope.records.filter((r) => r.tags.includes(source) && r.tags.includes(name)).length
      : 0;
  const locked = busy || retry;
  function choose(next: TagChange['operation']) {
    if (next === mode) return;
    setMode(next);
    setDraft(next === 'rename' ? source : '');
    setError('');
  }
  async function save() {
    if (busy || !affected) return;
    setBusy(true);
    onBusyChange?.(true);
    setError('');
    request.current ??= {
      ...change,
      items: scope.records.map(({ id, version }) => ({ id, version })),
      commandId: crypto.randomUUID(),
    };
    try {
      await send(base + '/tags', request.current);
      const results = {
        add: '태그를 추가했습니다.',
        rename: '태그 이름을 변경했습니다.',
        remove: '태그를 제거했습니다.',
      };
      onBusyChange?.(false);
      await finish('상담 ' + affected + '건의 ' + results[mode]);
    } catch (err) {
      if (isAccessDenied(err)) {
        onBusyChange?.(false);
        await finish('선택한 상담을 변경할 권한이 없습니다.');
      } else if (err instanceof ApiError && err.status === 409) {
        onBusyChange?.(false);
        await finish('다른 직원이 먼저 변경했습니다. 최신 태그를 확인하세요.');
      } else if (err instanceof ApiError && err.status === 400) {
        request.current = null;
        setRetry(false);
        setError(err.message);
      } else {
        setRetry(true);
        setError('저장 결과를 확인하지 못했습니다. 같은 작업으로 다시 시도하세요.');
      }
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }
  return (
    <form
      ref={formRef}
      className="desk-tag-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className="desk-tag-scope">{scope.subject ?? '선택한 상담 ' + scope.records.length + '건'}</p>
      <div role="group" aria-label="태그 작업" className="desk-tag-modes">
        {modes.map(({ id, label, icon: Icon }) => (
          <button
            type="button"
            key={id}
            aria-pressed={mode === id}
            disabled={locked || (id !== 'add' && !options.length)}
            onClick={() => choose(id)}
          >
            <Icon size={15} aria-hidden />
            {label}
          </button>
        ))}
      </div>
      <div className="desk-tag-fields">
        {mode !== 'add' && (
          <div className="consult-label">
            <span>기존 태그</span>
            <StaffSelect
              label="기존 태그"
              name="source-tag"
              options={options}
              value={source}
              disabled={locked}
              onChange={(tag) => {
                setSource(tag);
                if (mode === 'rename') setDraft(tag);
                setError('');
              }}
            />
          </div>
        )}
        {mode !== 'remove' && (
          <label className="consult-label">
            {mode === 'rename' ? '새 태그 이름' : '태그 이름'}
            <input
              className="consult-title-input"
              data-initial
              maxLength={32}
              value={draft}
              disabled={locked}
              onChange={(e) => {
                setDraft(e.target.value);
                setError('');
              }}
            />
          </label>
        )}
      </div>
      {valid && mode === 'add' && !affected && (
        <p className="consult-meta">선택한 상담에 이미 있는 태그입니다.</p>
      )}
      {merged > 0 && (
        <p className="consult-meta">
          상담 {merged}건에서 기존 ‘{name}’ 태그와 합쳐집니다.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="desk-actions">
        <button type="button" className="button" disabled={busy} onClick={close}>
          취소
        </button>
        <button
          className={'primary' + (mode === 'remove' ? ' desk-tag-remove' : '')}
          aria-busy={busy || undefined}
          disabled={busy || !affected}
        >
          {busy && <Spinner />}
          {retry ? '다시 시도' : affected ? affected + actions[mode] : labels[mode]}
        </button>
      </div>
    </form>
  );
}
