import { useId, useRef, useState } from 'react';
import { Check, ListFilter, RotateCcw, UserRound, X } from 'lucide-react';
import { clearDeskFilters, type DeskFilters, type DeskOverview } from '../shared/consultations';
import { seoulDay } from '../shared/school';
import { typeOptions } from './ConsultationFields';
import { StaffPopover } from './StaffPopover';
import { StaffSelect, type StaffSelectProps } from './StaffSelect';
import { monthLabel } from './WorkListControls';

type Change = (patch: Partial<DeskFilters>, reset?: boolean) => void;
export function DeskMetrics({
  data,
  filters,
  focus,
  retry,
}: {
  data?: DeskOverview;
  filters: DeskFilters;
  focus: Change;
  retry?: () => void;
}) {
  const cards = [
    { key: 'monthly', name: '이번 달 총 상담', unit: '건', filter: { period: 'month' } },
    { key: 'pending', name: '후속 조치 대기', unit: '건', filter: { follow: 'pending' } },
    { key: 'missing', name: '이번 달 미상담 학생', unit: '명', filter: { view: 'missing' } },
  ] as const;
  const matches = cards.filter(({ filter }) =>
    Object.entries(filter).every(([k, v]) => filters[k as keyof DeskFilters] === v),
  );
  const active = matches.length === 1 ? matches[0].key : null;
  return (
    <div className="desk-view-strip" aria-label="상담 요약">
      <div className="desk-metrics" role="group" aria-label="상담 지표">
        {cards.map(({ key, name, unit, filter }) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === active}
            title={key === active ? '전체 상담으로 돌아가기' : undefined}
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true });
              focus(key === active ? clearDeskFilters : filter, true);
            }}
          >
            <span>{name}</span>
            <strong>
              {data ? data[key].toLocaleString('ko-KR') : '–'}
              <small>{unit}</small>
            </strong>
          </button>
        ))}
      </div>
      <div className="desk-strip-meta">
        <span>{monthLabel(data?.month ?? seoulDay().slice(0, 7))}</span>
        <small>후속 대기는 전체 기간 기준</small>
        {retry && (
          <button className="text-button" onClick={retry}>
            지표 다시 불러오기
          </button>
        )}
      </div>
    </div>
  );
}
// The Radix fallback reserves an empty value for its placeholder. Keep filter URLs empty for “all”.
function FilterSelect({ options, value, onChange, ...props }: StaffSelectProps) {
  let all = '*';
  while (options.some((option) => option.value === all)) all += '*';
  return (
    <StaffSelect
      {...props}
      options={options.map((option) => (option.value ? option : { ...option, value: all }))}
      value={value || all}
      onChange={(item) => onChange(item === all ? '' : item)}
    />
  );
}
const periods = [
  { value: 'month', label: '이번 달' },
  { value: 'last', label: '지난달' },
];
const follows = [
  { value: 'pending', label: '후속 대기' },
  { value: 'contact', label: '추가 연락 필요' },
  { value: 'share', label: '원장 공유 필요' },
  { value: 'done', label: '조치 완료' },
  { value: 'none', label: '후속 기록 없음' },
];
const all = (label: string) => ({ value: '', label });

export function DeskFiltersBar({
  filters: f,
  data,
  change,
}: {
  filters: DeskFilters;
  data?: DeskOverview;
  change: Change;
}) {
  const trigger = useRef<HTMLButtonElement>(null),
    id = useId();
  const [draft, setDraft] = useState<Pick<DeskFilters, 'period' | 'counselor' | 'owner'> | null>(null);
  const mine = !!data && f.follow === 'pending' && f.owner === data.actor;
  const missing = f.view === 'missing';
  function close(restore: boolean) {
    setDraft(null);
    if (restore) trigger.current?.focus({ preventScroll: true });
  }
  return (
    <div className="desk-facets" data-toolbar-controls>
      <FilterSelect
        label="상담 유형 필터"
        name="type-filter"
        disabled={missing}
        value={f.category}
        onChange={(category) => change({ category })}
        options={[all('모든 유형'), ...typeOptions]}
      />
      <FilterSelect
        label="후속 조치 필터"
        name="follow-filter"
        disabled={missing}
        value={f.follow}
        onChange={(follow) => change({ follow })}
        options={[all('모든 후속 상태'), ...follows]}
      />
      <button
        type="button"
        ref={trigger}
        className="button desk-filter-toggle"
        aria-haspopup="dialog"
        aria-expanded={!!draft}
        aria-controls={draft ? id : undefined}
        disabled={missing}
        onClick={() =>
          draft ? close(true) : setDraft({ period: f.period, counselor: f.counselor, owner: f.owner })
        }
      >
        <ListFilter size={16} aria-hidden />
        상세 필터
      </button>
      {draft && (
        <StaffPopover id={id} label="상세 필터" anchor={trigger} dismiss={close}>
          <form
            className="desk-filter-form"
            onSubmit={(e) => {
              e.preventDefault();
              change(draft);
              close(true);
            }}
          >
            <h2>상세 필터</h2>
            {(
              [
                ['period', '기간'],
                ['counselor', '상담자'],
                ['owner', '후속 담당자'],
              ] as const
            ).map(([key, label]) => (
              <div className="filter-field" key={key}>
                <span>{label}</span>
                <FilterSelect
                  name={key}
                  label={key === 'period' ? '상담 기간' : label + ' 필터'}
                  value={draft[key]}
                  options={[
                    all(key === 'period' ? '모든 기간' : '전체'),
                    ...(key === 'period' ? periods : (data?.staff ?? [])),
                  ]}
                  onChange={(v) => setDraft({ ...draft, [key]: v })}
                />
              </div>
            ))}
            <div className="desk-actions">
              <button type="button" className="button" onClick={() => close(true)}>
                취소
              </button>
              <button className="primary">필터 적용</button>
            </div>
          </form>
        </StaffPopover>
      )}
      <button
        type="button"
        className="button desk-mine"
        aria-pressed={mine}
        disabled={!data || missing}
        onClick={() => change({ owner: mine ? '' : data!.actor, follow: mine ? '' : 'pending' })}
      >
        {mine ? <Check size={14} aria-hidden /> : <UserRound size={14} aria-hidden />}
        내 후속 조치
      </button>
    </div>
  );
}

export function deskFilterLabels(f: DeskFilters, data?: DeskOverview) {
  const staff = data?.staff ?? [];
  const chips: { key: keyof DeskFilters; label: string }[] = [];
  const choices = [
    ['view', '보기', [{ value: 'missing', label: '이번 달 미상담 학생' }]],
    ['period', '기간', periods],
    ['category', '유형', typeOptions],
    ['follow', '후속', follows],
    ['counselor', '상담자', staff],
    ['owner', '후속 담당자', staff],
  ] as const;
  for (const [key, label, opts] of choices) {
    if (!f[key] || (f.view === 'missing' && key !== 'view')) continue;
    const valueLabel = opts.find((option) => option.value === f[key])?.label;
    chips.push({
      key,
      label: key === 'follow' && valueLabel ? valueLabel : label + ' ' + (valueLabel ?? '지정됨'),
    });
  }
  return chips;
}

export function DeskFilterSummary({
  filters: f,
  data,
  query,
  count,
  change,
}: {
  filters: DeskFilters;
  data?: DeskOverview;
  query: string;
  count: number | undefined;
  change: Change;
}) {
  const chips = deskFilterLabels(f, data);
  function remove(button: HTMLButtonElement, action: () => void) {
    const next = button.nextElementSibling ?? button.previousElementSibling;
    const fallback = button.closest('.work-list')?.querySelector<HTMLButtonElement>('.desk-filter-toggle');
    const search = button.closest('.work-list')?.querySelector<HTMLElement>('input[type="search"]');
    action();
    requestAnimationFrame(() => {
      const destination =
        next instanceof HTMLButtonElement && next.isConnected
          ? next
          : fallback && !fallback.disabled
            ? fallback
            : search;
      destination?.focus({ preventScroll: true });
    });
  }
  return (
    <div className="desk-context-bar" aria-label="상담 목록 조건">
      <span className="desk-count" aria-live="polite" title="현재 페이지">
        <span className="desk-count-label">현재 페이지 </span>
        <strong>{count ?? '–'}</strong>
        {f.view === 'missing' ? '명' : '건'}
      </span>
      {chips.length > 0 && (
        <div className="filter-chips" role="group" aria-label="적용한 필터">
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              title={c.label}
              aria-label={c.label + ' 해제'}
              onClick={(e) => remove(e.currentTarget, () => change({ [c.key]: '' }))}
            >
              <span>{c.label}</span>
              <X size={13} aria-hidden />
            </button>
          ))}
        </div>
      )}
      {(chips.length > 0 || query) && (
        <button
          type="button"
          className="text-button desk-clear"
          aria-label="초기화"
          title="초기화"
          onClick={(e) => remove(e.currentTarget, () => change(clearDeskFilters, true))}
        >
          <RotateCcw size={14} aria-hidden />
          <span>초기화</span>
        </button>
      )}
    </div>
  );
}
