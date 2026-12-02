import { useContext, useEffect, useRef, useState, type RefObject } from 'react';
import { Download } from 'lucide-react';
import {
  consultationExportName,
  consultationMonthRange,
  deskParams,
  type ConsultationDateRange,
  type DeskFilters,
  type DeskOverview,
} from '../shared/consultations';
import { seoulDay } from '../shared/school';
import { isAccessDenied } from './api';
import { downloadWorkbook } from './SelectionExport';
import { deskFilterLabels } from './ConsultationToolbar';
import { StaffCalendar } from './StaffCalendar';
import { PeriodChoices } from './PeriodChoices';
import { ToastContext } from './Toast';
import { DialogLayer, Modal } from './ui';

type Props = {
  base: string;
  filters: DeskFilters;
  query: string;
  overview?: DeskOverview;
  denied: () => void;
};
const periods = { all: '전체 기간', month: '이번 달', last: '지난달', custom: '직접 지정' } as const;
type Period = keyof typeof periods;

export function ConsultationExport({ disabled, ...props }: Props & { disabled: boolean }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [session, setSession] = useState<{ id: number; month: string } | null>(null);
  const sequence = useRef(0);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="button"
        aria-haspopup="dialog"
        aria-expanded={!!session}
        disabled={disabled}
        onClick={() => {
          trigger.current?.focus({ preventScroll: true });
          setSession({ id: ++sequence.current, month: props.overview?.month ?? seoulDay().slice(0, 7) });
        }}
      >
        <Download size={16} aria-hidden />
        엑셀 다운로드
      </button>
      <DialogLayer value={session}>
        {({ id, month }) => (
          <ExportOptions key={id} {...props} month={month} anchor={trigger} close={() => setSession(null)} />
        )}
      </DialogLayer>
    </>
  );
}

function ExportOptions({
  base,
  filters,
  query,
  overview,
  denied,
  month,
  anchor,
  close,
}: Props & {
  month: string;
  anchor: RefObject<HTMLButtonElement | null>;
  close: () => void;
}) {
  const missing = filters.view === 'missing';
  const initial = missing
    ? 'month'
    : filters.period === 'last' || filters.period === 'month'
      ? filters.period
      : 'all';
  const [period, setPeriod] = useState<Period>(initial);
  const [custom, setCustom] = useState(() =>
    consultationMonthRange(month, initial === 'last' ? 'last' : 'month'),
  );
  const range =
    period === 'all' ? null : period === 'custom' ? custom : consultationMonthRange(month, period);
  const invalid = !!range && range.from > range.to;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const toast = useContext(ToastContext);
  const conditions = deskFilterLabels(filters, overview)
    .filter(({ key }) => key !== 'period' && key !== 'view')
    .map(({ label }) => label);
  if (query) conditions.unshift('검색 ‘' + query + '’');
  let hint = '목록에서 선택한 행과 관계없이 모든 페이지를 포함합니다.';
  if (range) hint = '선택한 기간의 첫날과 마지막 날을 모두 포함합니다.';
  if (missing) hint = '현재 재원생 중 이 기간에 상담 기록이 없는 학생을 포함합니다.';
  if (invalid) hint = '종료일을 시작일과 같거나 늦게 선택해 주세요.';
  useEffect(() => () => request.current?.abort(), []);

  function cancel() {
    request.current?.abort();
    close();
  }
  function editDate(key: keyof ConsultationDateRange, value: string) {
    setCustom({ ...(range ?? { from: value, to: value }), [key]: value });
    setPeriod('custom');
    setError('');
  }
  async function download() {
    if (invalid || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const params = deskParams({ ...filters, period: '' }, query);
      if (range) {
        params.set('from', range.from);
        params.set('to', range.to);
      }
      await downloadWorkbook(base + '/export?' + params, consultationExportName(missing, range), {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      close();
      toast({ message: '엑셀 파일을 다운로드했습니다.' });
    } catch (err) {
      if (controller.signal.aborted) return;
      if (isAccessDenied(err)) {
        close();
        denied();
        toast({ message: '이 상담 목록을 내려받을 권한이 없습니다.' });
      } else {
        setError('파일을 만들지 못했습니다. 다시 시도해 주세요.');
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <Modal
      title="상담 엑셀 다운로드"
      anchor={anchor}
      align="end"
      className="period-popover"
      onClose={cancel}
    >
      <h2>상담 엑셀 다운로드</h2>
      <p className="export-target">{missing ? '미상담 학생 명단' : '상담 기록'} · 검색 결과 전체</p>
      {conditions.length > 0 && <p className="export-conditions">{conditions.join(' · ')}</p>}
      <fieldset className="export-range" disabled={busy}>
        <legend>상담일 기준</legend>
        <PeriodChoices
          value={period}
          focusSelected
          options={(Object.keys(periods) as Period[])
            .filter((p) => !missing || p !== 'all')
            .map((p) => ({ value: p, label: periods[p] }))}
          onChange={(p) => {
            if (p === 'custom' && range) setCustom(range);
            setPeriod(p);
            setError('');
          }}
        />
        {(
          [
            ['from', '시작일'],
            ['to', '종료일'],
          ] as const
        ).map(([key, label]) => (
          <div className="filter-field" key={key}>
            <span>{label}</span>
            <StaffCalendar
              label={label}
              emptyLabel="제한 없음"
              value={range?.[key] ?? ''}
              onChange={(day) => editDate(key, day)}
            />
          </div>
        ))}
      </fieldset>
      <p className="export-help" data-error={!!error || invalid} aria-live="polite">
        {error || hint}
      </p>
      <div className="desk-actions">
        <button type="button" className="button" onClick={cancel}>
          취소
        </button>
        <button type="button" className="primary" disabled={invalid || busy} onClick={() => void download()}>
          <Download size={16} aria-hidden />
          {busy ? '다운로드 중' : '다운로드'}
        </button>
      </div>
    </Modal>
  );
}
