import { useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { isBillingMonth } from '../shared/billing-period';
import { addMonths } from './calendarDays';
import { StaffSelect } from './StaffSelect';
import { DialogLayer, Modal } from './ui';
import styles from './StaffMonthPicker.module.css';

const months = Array.from({ length: 12 }, (_, index) => ({
  value: String(index + 1).padStart(2, '0'),
  label: index + 1 + '월',
}));

export function StaffMonthPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState('');
  const [month, setMonth] = useState('');
  const caption = value.slice(0, 4) + '년 ' + Number(value.slice(5)) + '월';
  const previous = addMonths(value + '-01', -1).slice(0, 7);
  const next = addMonths(value + '-01', 1).slice(0, 7);
  const draft = year + '-' + month;
  const valid = isBillingMonth(draft);
  const close = () => setOpen(false);
  return (
    <div className={styles.bar} role="group" aria-label={label}>
      <button type="button" className="icon-button" aria-label="이전 달" disabled={!previous} onClick={() => onChange(previous)}>
        <ChevronLeft size={16} aria-hidden />
      </button>
      <button
        type="button"
        ref={anchor}
        className="button"
        aria-label={label + ' · ' + caption}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          anchor.current?.focus({ preventScroll: true });
          setYear(value.slice(0, 4));
          setMonth(value.slice(5));
          setOpen(true);
        }}
      >
        {caption} <ChevronDown size={14} aria-hidden />
      </button>
      <button type="button" className="icon-button" aria-label="다음 달" disabled={!next} onClick={() => onChange(next)}>
        <ChevronRight size={16} aria-hidden />
      </button>
      <DialogLayer value={open ? 'month' : null}>
        {() => (
          <Modal title={label + ' 선택'} anchor={anchor} align="start" className="period-popover" onClose={close} dismissOnBackdrop>
            <h2>{label} 선택</h2>
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault();
                if (!valid) return;
                close();
                if (draft !== value) onChange(draft);
              }}
            >
              <label className={styles.field}>
                연도
                <input name="year" className={styles.year} value={year} inputMode="numeric"
                  maxLength={4} data-initial onChange={(e) => setYear(e.target.value)} />
              </label>
              <div className={styles.field}>
                <span>월</span>
                <StaffSelect label="월" name="month" value={month} options={months} onChange={setMonth} />
              </div>
              {!valid && <p role="status" className={styles.warning}>연도를 네 자리로 입력하세요.</p>}
              <div className={styles.actions + ' desk-actions'}>
                <button className="button" type="button" onClick={close}>취소</button>
                <button className="button primary" type="submit" disabled={!valid}>적용</button>
              </div>
            </form>
          </Modal>
        )}
      </DialogLayer>
    </div>
  );
}
