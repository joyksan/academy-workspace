import { useRef, useState, type RefObject } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  billingDateLabels,
  billingRange,
  isBillingMonth,
  type BillingDate,
} from '../shared/billing-period';
import { calendarMonthRange, seoulDay } from '../shared/school';
import { addMonths } from './calendarDays';
import { StaffCalendar } from './StaffCalendar';
import { PeriodChoices } from './PeriodChoices';
import { DialogLayer, Modal } from './ui';
import { monthLabel } from './WorkListControls';

export function periodLabel(period: string) {
  if (period === 'all') return '전체 기간';
  if (isBillingMonth(period)) return monthLabel(period);
  return period.split('..').join(' ~ ');
}

type Props = { period: string; dateBy: BillingDate; apply: (period: string, dateBy: BillingDate) => void };

export function FinancePeriod(props: Props) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const monthly = isBillingMonth(props.period);
  function step(amount: number) {
    const month = addMonths(props.period + '-01', amount).slice(0, 7);
    if (month) props.apply(month, props.dateBy);
  }
  return (
    <div className="finance-period" role="group" aria-label="청구 조회 기간">
      {monthly && (
        <button
          className="icon-button"
          aria-label="이전 달"
          disabled={props.period === '0001-01'}
          onClick={() => step(-1)}
        >
          <ChevronLeft size={16} />
        </button>
      )}
      <button
        ref={anchor}
        className="text-button"
        aria-label={'조회 기간 선택 · ' + periodLabel(props.period)}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          anchor.current?.focus();
          setOpen(true);
        }}
      >
        {periodLabel(props.period)} <ChevronDown size={14} aria-hidden />
      </button>
      {monthly && (
        <button
          className="icon-button"
          aria-label="다음 달"
          disabled={props.period === '9999-12'}
          onClick={() => step(1)}
        >
          <ChevronRight size={16} />
        </button>
      )}
      <small>목록 · {billingDateLabels[props.dateBy]}</small>
      <DialogLayer value={open ? props.period : null}>
        {(period) => (
          <PeriodOptions {...props} period={period} anchor={anchor} close={() => setOpen(false)} />
        )}
      </DialogLayer>
    </div>
  );
}

function PeriodOptions({
  period,
  dateBy,
  apply,
  close,
  anchor,
}: Props & {
  close: () => void;
  anchor: RefObject<HTMLButtonElement | null>;
}) {
  const current = seoulDay().slice(0, 7);
  const previous = addMonths(current + '-01', -1).slice(0, 7);
  const monthly = isBillingMonth(period);
  const [preset, setPreset] = useState(monthly || period === 'all' ? period : 'custom');
  const [basis, setBasis] = useState(dateBy);
  const bounds = billingRange(period);
  const [dates, setDates] = useState(() =>
    bounds?.from && bounds.to ? { from: bounds.from, to: bounds.to } : calendarMonthRange(current),
  );
  const options = [
    { value: current, label: '이번 달' },
    { value: previous, label: '지난달' },
    { value: 'all', label: '전체 기간' },
    { value: 'custom', label: '직접 지정' },
  ];
  if (monthly && period !== current && period !== previous)
    options.push({ value: period, label: monthLabel(period) });
  const selected = preset === 'custom' ? dates.from + '..' + dates.to : preset;
  const valid = !!billingRange(selected);
  return (
    <Modal
      title="청구 조회 기간"
      anchor={anchor}
      align="start"
      className="period-popover"
      onClose={close}
      dismissOnBackdrop
    >
      <h2>청구 조회 기간</h2>
      <fieldset className="export-range">
        <legend>기간</legend>
        <PeriodChoices
          value={preset}
          options={options}
          focusSelected
          onChange={(value) => {
            if (value === 'custom' && isBillingMonth(preset)) setDates(calendarMonthRange(preset));
            setPreset(value);
          }}
        />
        {preset === 'custom' &&
          (
            [
              ['from', '시작일'],
              ['to', '종료일'],
            ] as const
          ).map(([key, label]) => (
            <div key={key} className="filter-field">
              <span>{label}</span>
              <StaffCalendar
                label={label}
                value={dates[key]}
                onChange={(day) => setDates({ ...dates, [key]: day })}
              />
            </div>
          ))}
      </fieldset>
      <fieldset className="export-range">
        <legend>목록 날짜 기준</legend>
        <PeriodChoices
          value={basis}
          options={(Object.keys(billingDateLabels) as BillingDate[]).map((value) => ({
            value,
            label: billingDateLabels[value],
          }))}
          onChange={setBasis}
        />
      </fieldset>
      <p className="export-help" data-error={!valid} aria-live="polite">
        {valid
          ? '청구액·순수납·환불액은 거래일 기준입니다. 현재 미수납 잔액에는 이전 기간의 미납도 포함됩니다.'
          : '종료일을 시작일과 같거나 늦게 선택해 주세요.'}
      </p>
      <div className="desk-actions">
        <button className="button" onClick={close}>
          취소
        </button>
        <button
          className="primary"
          disabled={!valid}
          onClick={() => {
            apply(selected, basis);
            close();
          }}
        >
          적용
        </button>
      </div>
    </Modal>
  );
}
