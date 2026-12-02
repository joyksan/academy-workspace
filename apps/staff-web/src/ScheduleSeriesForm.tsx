import { Check } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import type {
  LessonScheduleBoard,
  ScheduledLesson,
  ScheduleSeriesInput,
  ScheduleSeriesPreview,
  ScheduleSeriesResult,
  ScheduleDispositionInput,
  ScheduleDispositionResult,
} from '../shared/lesson-schedule';
import { useStaffCommand } from './useStaffCommand';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';
import { useProtectedDraft } from './useProtectedDraft';

interface Props {
  base: string;
  board: LessonScheduleBoard;
  day: string;
  saved: (id: string, day: string) => void;
  refresh: () => void;
}
type Slot = NonNullable<ScheduleDispositionInput['slot']>;
const weekdays = ['일', '월', '화', '수', '목', '금', '토'];

function TeacherTime({
  slot,
  teachers,
  change,
}: {
  slot: Slot;
  teachers: { id: string; name: string }[];
  change: (v: Partial<Slot>) => void;
}) {
  return (
    <>
      <label>
        담당 강사
        <StaffSelect
          name="seriesTeacher"
          label="담당 강사"
          value={slot.teacherId || 'unselected'}
          options={[
            { value: 'unselected', label: '강사 선택' },
            ...teachers.map((t) => ({ value: t.id, label: t.name })),
          ]}
          disabled={!teachers.length}
          onChange={(id) => change({ teacherId: id === 'unselected' ? '' : id })}
        />
      </label>
      <label>
        시작 시각
        <input
          type="time"
          required
          value={slot.startsAt}
          onChange={(e) => change({ startsAt: e.target.value })}
        />
      </label>
      <label>
        종료 시각
        <input
          type="time"
          required
          value={slot.endsAt}
          onChange={(e) => change({ endsAt: e.target.value })}
        />
      </label>
      <label>
        강의실
        <input
          required
          maxLength={80}
          value={slot.room}
          onChange={(e) => change({ room: e.target.value })}
        />
      </label>
    </>
  );
}

export function ScheduleSeriesForm({ base, board, day, saved, refresh }: Props) {
  const request = useStaffCommand(refresh);
  const dateId = useId();
  const { draft, set, confirmation, confirming, leaving, captureField, retry } = useProtectedDraft<ScheduleSeriesInput>(
    {
      kind: 'term',
      name: '',
      from: day,
      to: day,
      weekdays: [new Date(day + 'T00:00:00Z').getUTCDay()],
      excluded: [],
      reason: '',
      classId: '',
      teacherId: '',
      room: '',
      startsAt: '',
      endsAt: '',
    },
    request.busy, request.uncertain, '편성',
  );
  const [preview, setPreview] = useState<ScheduleSeriesPreview | null>(null);
  const teachers = board.classes.find((c) => c.id === draft.classId)?.teachers ?? [];
  const available =
    !!draft.name.trim() &&
    !!draft.room.trim() &&
    !!draft.reason.trim() &&
    !!draft.teacherId &&
    draft.weekdays.length > 0 &&
    !!draft.startsAt &&
    draft.endsAt > draft.startsAt &&
    draft.from <= draft.to;
  function update(patch: Partial<ScheduleSeriesInput>) {
    setPreview(null);
    request.clear();
    set({
      ...draft,
      ...(patch.to || patch.from || patch.weekdays ? { excluded: [] } : {}),
      ...patch,
    });
  }
  const included = preview?.days.filter((d) => !draft.excluded.includes(d.day)) ?? [];
  const canSave = !!included.length && included.every((d) => !d.conflicts.length);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (request.busy || confirming || !available) return;
    if (!preview) {
      void request.run<ScheduleSeriesPreview>(base + '/series/preview', draft, false, setPreview);
    } else if (canSave) {
      void request.run<ScheduleSeriesResult>(base + '/series/commands/', draft, true, (res) => {
        leaving.current = true;
        saved(res.lessons[0].id, res.lessons[0].day);
      });
    }
  }
  return (
    <form className="phase-form" onSubmit={submit}>
      <fieldset
        disabled={request.busy || request.uncertain || confirming}
        onFocusCapture={captureField}
      >
        <label>
          편성 구분
          <StaffSelect
            name="seriesKind"
            label="편성 구분"
            value={draft.kind}
            options={[
              { value: 'term', label: '학기' },
              { value: 'special', label: '특강' },
            ]}
            onChange={(kind) => update({ kind: kind as ScheduleSeriesInput['kind'] })}
          />
        </label>
        <label>
          학기·특강 이름
          <input
            required
            maxLength={120}
            value={draft.name}
            onChange={(e) => update({ name: e.target.value })}
          />
        </label>
        <label>
          수업 반
          <StaffSelect
            name="seriesClass"
            label="수업 반"
            value={draft.classId || 'unselected'}
            options={[
              { value: 'unselected', label: '반 선택' },
              ...board.classes.map((c) => ({ value: c.id, label: c.name + ' · ' + c.campus })),
            ]}
            onChange={(id) => update({ classId: id === 'unselected' ? '' : id, teacherId: '' })}
          />
        </label>
        <TeacherTime slot={{ ...draft, day: draft.from }} teachers={teachers} change={update} />
        <div className="schedule-period">
          <div className="schedule-period-field">
            <label htmlFor={dateId + '-from'}>개강일</label>
            <StaffCalendar id={dateId + '-from'} label="개강일" value={draft.from} onChange={(from) => update({ from })} />
          </div>
          <div className="schedule-period-field">
            <label htmlFor={dateId + '-to'}>종강일</label>
            <StaffCalendar id={dateId + '-to'} label="종강일" value={draft.to} onChange={(to) => update({ to })} />
          </div>
        </div>
        <fieldset className="schedule-weekdays">
          <legend>수업 요일</legend>
          <div className="schedule-weekday-grid">
            {weekdays.map((label, i) => (
              <label className="schedule-weekday" key={i}>
                <input
                  type="checkbox"
                  aria-label={label+'요일'}
                  checked={draft.weekdays.includes(i)}
                  onChange={(e) =>
                    update({
                      weekdays: e.target.checked
                        ? [...draft.weekdays, i]
                        : draft.weekdays.filter((d) => d !== i),
                    })
                  }
                />
                <span className="schedule-weekday-face" aria-hidden="true">
                  <span>{label}</span><Check size={12} strokeWidth={2.6}/>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <label>
          편성 사유
          <input
            required
            maxLength={500}
            value={draft.reason}
            onChange={(e) => update({ reason: e.target.value })}
          />
        </label>
      </fieldset>
      {preview && (
        <section aria-label="날짜별 편성 검토">
          <h3>날짜별 편성 검토 · {included.length}회</h3>
          <ul className="schedule-review">
            {preview.days.map((d) => (
              <li key={d.day}>
                <label>
                  <input
                    type="checkbox"
                    aria-label={d.day + ' 편성'}
                    checked={!draft.excluded.includes(d.day)}
                    disabled={request.busy || request.uncertain || confirming}
                    onChange={(e) => {
                      request.clear();
                      set({
                        ...draft,
                        excluded: e.target.checked
                          ? draft.excluded.filter((date) => date !== d.day)
                          : [...draft.excluded, d.day],
                      });
                    }}
                  />
                  {d.day}
                </label>
                <span>{d.conflicts.length ? d.conflicts.join(' · ') : '시간 충돌 없음'}</span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="text-button"
            disabled={request.busy || request.uncertain}
            onClick={() =>
              void request.run<ScheduleSeriesPreview>(
                base + '/series/preview',
                draft,
                false,
                setPreview,
              )
            }
          >
            다시 검토
          </button>
        </section>
      )}
      {request.error && <p role="alert">{request.error}</p>}
      {confirmation}
      <button
        ref={retry}
        className="primary"
        type="submit"
        disabled={request.busy || confirming || !available || (!!preview && !canSave)}
      >
        {request.busy
          ? '확인 중'
          : request.uncertain
            ? '저장 결과 확인'
            : preview
              ? '일괄 편성 저장'
              : '날짜별 편성 검토'}
      </button>
    </form>
  );
}

export function DispositionForm({
  base,
  board,
  selected,
  saved,
  refresh,
}: { selected: ScheduledLesson } & Omit<Props, 'day'>) {
  const request = useStaffCommand(refresh);
  const { draft, set, confirmation, confirming, leaving, captureField, retry } = useProtectedDraft(
    {
      action: 'cancel' as ScheduleDispositionInput['action'],
      expected: selected.version,
      reason: '',
      slot: {
        day: selected.day,
        startsAt: selected.startsAt,
        endsAt: selected.endsAt ?? '',
        room: selected.room ?? '',
        teacherId: selected.teacherId ?? '',
      },
    },
    request.busy, request.uncertain, '휴강·대체 처리',
  );
  const teachers = board.classes.find((c) => c.id === selected.classId)?.teachers ?? [];
  const replace = draft.action === 'replace';
  const valid =
    !!draft.reason.trim() &&
    (!replace ||
      (draft.slot.endsAt > draft.slot.startsAt &&
        !!draft.slot.room.trim() &&
        !!draft.slot.teacherId));
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid || request.busy || confirming) return;
    const input: ScheduleDispositionInput = {
      action: draft.action,
      expected: draft.expected,
      reason: draft.reason,
      ...(replace ? { slot: draft.slot } : {}),
    };
    void request.run<ScheduleDispositionResult>(
      base + '/' + encodeURIComponent(selected.id) + '/dispositions/',
      input,
      true,
      (res) => {
        leaving.current = true;
        saved(res.replacement?.id ?? res.lesson, res.replacement?.day ?? selected.day);
      },
    );
  }
  return (
    <form className="phase-form" onSubmit={submit}>
      <fieldset disabled={request.busy || request.uncertain || confirming} onFocusCapture={captureField}>
        <label>
          회차 처리
          <StaffSelect
            name="disposition"
            label="회차 처리"
            value={draft.action}
            options={[
              { value: 'cancel', label: '휴강' },
              { value: 'replace', label: '대체 회차 편성' },
            ]}
            onChange={(action) =>
              set({ ...draft, action: action as ScheduleDispositionInput['action'] })
            }
          />
        </label>
        {replace && (
          <>
            <div>
              <span>대체 수업일</span>
              <StaffCalendar
                label="대체 수업일"
                value={draft.slot.day}
                onChange={(day) => set({ ...draft, slot: { ...draft.slot, day } })}
              />
            </div>
            <TeacherTime
              slot={draft.slot}
              teachers={teachers}
              change={(v) => set({ ...draft, slot: { ...draft.slot, ...v } })}
            />
          </>
        )}
        <label>
          처리 사유
          <input
            required
            maxLength={500}
            value={draft.reason}
            onChange={(e) => set({ ...draft, reason: e.target.value })}
          />
        </label>
      </fieldset>
      {request.error && <p role="alert">{request.error}</p>}
      {confirmation}
      <button ref={retry} type="submit" className="primary" disabled={!valid || request.busy || confirming}>
        {request.busy
          ? '저장 중'
          : request.uncertain
            ? '저장 결과 확인'
            : replace
              ? '대체 편성 저장'
              : '휴강 저장'}
      </button>
    </form>
  );
}
