import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { seoulDay } from '../shared/school';
import { addDays, addMonths, calendarDate, calendarWeeks, typedDay } from './calendarDays';
import { DialogLayer, Modal } from './ui';

const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
const fullDate = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'full', timeZone: 'UTC' });
const monthTitle = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', timeZone: 'UTC' });
const lessonDate = new Intl.DateTimeFormat('ko-KR', {
  month: 'long',
  day: 'numeric',
  weekday: 'short',
  timeZone: 'UTC',
});
const numericDate = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'UTC',
});

interface CalendarProps {
  id?: string;
  label: string;
  value: string;
  onChange: (day: string) => void;
  lessonCounts?: ReadonlyMap<string, number>;
  optional?: boolean;
  disabled?: boolean;
  emptyLabel?: string;
  focusKey?: string;
}

export function StaffCalendar({
  id,
  label,
  value,
  onChange,
  lessonCounts,
  optional,
  disabled,
  emptyLabel = '기한 없음',
  focusKey,
}: CalendarProps) {
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(value || seoulDay());
  const [input, setInput] = useState(value);
  const [invalid, setInvalid] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLTableElement>(null);
  const moveFocus = useRef(false);
  const titleId = useId();
  const today = seoulDay();
  const month = cursor.slice(0, 7);
  const lessonDays = useMemo(() => lessonCounts && Array.from(lessonCounts.keys()).sort(), [lessonCounts]);
  const previous = lessonDays ? lessonDays.findLast((day) => day.slice(0, 7) < month) : addMonths(cursor, -1);
  const next = lessonDays ? lessonDays.find((day) => day.slice(0, 7) > month) : addMonths(cursor, 1);
  const canSelect = (day: string) => !!day && (!lessonCounts || lessonCounts.has(day));

  function show() {
    trigger.current?.focus({ preventScroll: true });
    setCursor(value || today);
    setInput(value);
    setInvalid(false);
    setOpen(true);
  }
  function choose(day: string) {
    if (!canSelect(day)) return;
    setOpen(false);
    onChange(day);
  }
  useLayoutEffect(() => {
    if (moveFocus.current) {
      grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });
      moveFocus.current = false;
    }
  }, [cursor]);
  function move(day?: string) {
    if (!day || day === cursor) return;
    moveFocus.current = true;
    setCursor(day);
  }
  function navigate(event: KeyboardEvent<HTMLTableElement>) {
    const weekday = calendarDate(cursor).getUTCDay();
    let destination: string | undefined;
    switch (event.key) {
      case 'ArrowLeft':
        destination = addDays(cursor, -1);
        break;
      case 'ArrowRight':
        destination = addDays(cursor, 1);
        break;
      case 'ArrowUp':
        destination = addDays(cursor, -7);
        break;
      case 'ArrowDown':
        destination = addDays(cursor, 7);
        break;
      case 'Home':
        destination = addDays(cursor, -weekday);
        break;
      case 'End':
        destination = addDays(cursor, 6 - weekday);
        break;
      case 'PageUp':
        destination = !lessonDays && event.shiftKey ? addMonths(cursor, -12) : previous;
        break;
      case 'PageDown':
        destination = !lessonDays && event.shiftKey ? addMonths(cursor, 12) : next;
        break;
      default:
        return;
    }
    event.preventDefault();
    if (lessonDays && destination) {
      const targetMonth = destination.slice(0, 7);
      if ((targetMonth < month && !previous) || (targetMonth > month && !next)) return;
    }
    move(destination);
  }
  const selectedDate = calendarDate(value || today);
  return (
    <>
      <button
        ref={trigger}
        id={id}
        data-focus={focusKey}
        type="button"
        disabled={disabled}
        className="calendar-trigger"
        aria-haspopup="dialog"
        aria-label={label + ', ' + (value ? fullDate.format(selectedDate) : emptyLabel)}
        aria-expanded={open}
        onClick={show}
      >
        <CalendarDays size={16} aria-hidden="true" />
        <span>{value ? (lessonCounts ? lessonDate : numericDate).format(selectedDate) : emptyLabel}</span>
        <ChevronDown className="calendar-chevron" size={16} aria-hidden="true" />
      </button>
      <DialogLayer value={open ? 'calendar' : null}>
        {() => (
          <Modal
            dismissOnBackdrop
            title={label + ' 달력'}
            className="calendar-popover"
            anchor={trigger}
            align="end"
            onClose={() => setOpen(false)}
          >
            <div className="calendar-head">
              <h2 id={titleId} aria-live="polite" aria-atomic="true">
                {monthTitle.format(calendarDate(cursor))}
              </h2>
              <button
                type="button"
                aria-label={lessonDays ? '이전 수업 월' : '이전 달'}
                disabled={!previous}
                onClick={() => move(previous)}
              >
                <ChevronLeft size={17} />
              </button>
              <button
                type="button"
                aria-label={lessonDays ? '다음 수업 월' : '다음 달'}
                disabled={!next}
                onClick={() => move(next)}
              >
                <ChevronRight size={17} />
              </button>
              <button
                type="button"
                className="calendar-close"
                aria-label={label + ' 달력 닫기'}
                onClick={() => setOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <table
              ref={grid}
              role="grid"
              aria-labelledby={titleId}
              className="calendar-grid"
              onKeyDown={navigate}
            >
              <thead>
                <tr>
                  {weekdays.map((day) => (
                    <th key={day} scope="col" abbr={day + '요일'}>
                      {day}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {calendarWeeks(month).map((week, row) => (
                  <tr key={row}>
                    {week.map((day, column) => {
                      const number = Number(day.slice(-2));
                      if (!day || !day.startsWith(month))
                        return (
                          <td key={column}>
                            <span aria-hidden="true" className="calendar-neighbor">
                              {day && number}
                            </span>
                          </td>
                        );
                      const selected = day === value;
                      const count = lessonCounts?.get(day) ?? 0;
                      const description = lessonCounts
                        ? count
                          ? ', 수업 ' + count + '회'
                          : ', 조회할 수업 없음'
                        : '';
                      return (
                        <td key={column} aria-selected={selected || undefined}>
                          <button
                            type="button"
                            data-day={day}
                            data-initial={day === cursor ? '' : undefined}
                            tabIndex={day === cursor ? 0 : -1}
                            aria-current={day === today ? 'date' : undefined}
                            aria-disabled={!canSelect(day) || undefined}
                            aria-label={fullDate.format(calendarDate(day)) + description}
                            onFocus={() => setCursor(day)}
                            onClick={() => choose(day)}
                          >
                            {number}
                            {count > 0 && <i className="lesson-dot" aria-hidden="true" />}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="calendar-foot">
              {optional && value && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onChange('');
                  }}
                >
                  기한 지우기
                </button>
              )}
              {lessonCounts ? (
                <span className="calendar-legend">
                  {lessonDays?.some((day) => day.startsWith(month)) ? (
                    <>
                      <i className="lesson-dot" aria-hidden="true" />
                      수업 있음
                    </>
                  ) : (
                    '이달에 조회할 수업이 없습니다'
                  )}
                </span>
              ) : (
                <form
                  className="calendar-entry"
                  onSubmit={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const day = typedDay(input);
                    setInvalid(!day);
                    if (day) choose(day);
                  }}
                >
                  <input
                    aria-label={label + ' 직접 입력'}
                    aria-invalid={invalid || undefined}
                    aria-describedby={invalid ? titleId + '-error' : undefined}
                    inputMode="numeric"
                    placeholder="YYYY-MM-DD"
                    value={input}
                    onChange={(event) => {
                      setInvalid(false);
                      setInput(event.target.value);
                    }}
                  />
                  <button type="submit">적용</button>
                </form>
              )}
              <button
                type="button"
                className="calendar-today"
                disabled={!canSelect(today)}
                onClick={() => choose(today)}
              >
                오늘
              </button>
            </div>
            {invalid && (
              <p className="calendar-error" role="alert" id={titleId + '-error'}>
                날짜를 확인해 주세요. 20260228처럼 입력할 수 있습니다.
              </p>
            )}
          </Modal>
        )}
      </DialogLayer>
    </>
  );
}
