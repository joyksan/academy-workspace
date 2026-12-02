import { useLayoutEffect } from 'react';
import { ArrowLeft, ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { won, type BillingReport } from '../shared/billing';
import { billingReportTitle, isBillingMonth } from '../shared/billing-period';
import { seoulDay } from '../shared/school';
import { useResource } from './api';
import { addMonths } from './calendarDays';
import { PageHeading } from './PageHeading';
import { RecordLink, type WorkProps } from './WorkList';
import { FinancePeriod, periodLabel } from './FinancePeriod';
import { schoolDayLabel, State } from './ui';

export function FinancePeriodTools({ prefix, route, go }: WorkProps) {
  const month = seoulDay().slice(0, 7);
  const period = route.billingPeriod || month;
  return (
    <div className="finance-period-tools">
      <FinancePeriod
        period={period}
        dateBy={route.billingDate}
        apply={(value, basis) =>
          go({ ...route, billingPeriod: value, billingDate: basis, page: 1 }, { edit: true })
        }
      />
      <RecordLink
        to={{ ...route, report: period, record: '', selected: '', full: false }}
        go={go}
        from="billing-report"
        target="heading"
        className="report-shortcut"
      >
        {billingReportTitle(period)} <ArrowUpRight size={13} aria-hidden />
      </RecordLink>
    </div>
  );
}

export function FinanceMetrics({ prefix, route, version }: WorkProps) {
  const month = seoulDay().slice(0, 7);
  const period = route.billingPeriod || month;
  const report = useResource<BillingReport>(prefix + '/billing/report?period=' + period, version);
  const label = period === month ? '이번 달' : period === 'all' ? '전체 기간' : '기간';
  const data = report.data;
  const metrics = [
    [label + ' 청구액', data?.totals.charged],
    [label + ' 순수납', data?.totals.net],
    ['현재 미수납 잔액', data?.outstanding],
    [label + ' 환불액', data?.totals.refunded],
  ] as const;
  return (
    <section className="finance-summary-bar" aria-label="재무 요약">
      {route.billingStudent && <small className="summary-scope">학원 전체</small>}
      <dl className="finance-metrics">
        {metrics.map(([name, amount]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{amount === undefined ? '—' : won(amount)}</dd>
          </div>
        ))}
      </dl>
      {report.error && (
        <button className="text-button" onClick={() => void report.refetch()}>
          금액 다시 조회
        </button>
      )}
    </section>
  );
}

export function FinanceReport({ prefix, route, go, version, restore }: WorkProps) {
  const report = useResource<BillingReport>(prefix + '/billing/report?period=' + route.report, version);
  const { data } = report;
  const period = route.report;
  const monthly = isBillingMonth(period);
  useLayoutEffect(() => {
    if (data || report.error) restore();
  }, [data, report.error, restore]);
  function change(delta: number) {
    const next = addMonths(period + '-01', delta).slice(0, 7);
    if (next) go({ ...route, report: next }, { edit: true });
  }
  const amountCells = (row: BillingReport['totals']) =>
    [row.charged, row.received, row.refunded, row.net].map((value, index) => (
      <td key={index}>{won(value)}</td>
    ));
  return (
    <div className="school-page finance-report overview-page">
      <PageHeading title={billingReportTitle(period)}>
        <RecordLink
          go={go}
          to={{ ...route, report: '' }}
          from="report-back"
          target="billing-report"
          className="text-button"
        >
          <ArrowLeft size={16} />
          청구·수납 목록
        </RecordLink>
      </PageHeading>
      <section className="card" aria-label="기간별 거래 내역">
        <header className="report-period">
          <h2 aria-live="polite">{periodLabel(period)}</h2>
          {monthly && (
            <div>
              <button
                className="icon-button"
                aria-label="이전 달"
                disabled={period === '0001-01'}
                onClick={() => change(-1)}
              >
                <ChevronLeft />
              </button>
              <button
                className="icon-button"
                aria-label="다음 달"
                disabled={period === '9999-12'}
                onClick={() => change(1)}
              >
                <ChevronRight />
              </button>
            </div>
          )}
        </header>
        {report.error ? (
          <State kind="error" title="리포트를 열 수 없습니다" action="다시 시도" onAction={() => void report.refetch()} />
        ) : !data ? (
          <State title="리포트를 불러오는 중" loading />
        ) : (
          <div className="work-table-scroll" tabIndex={0} role="region" aria-label="일별 원화 금액">
            <table className="work-table finance-report-table">
              <caption>거래일 기준 · 한국 시간</caption>
              <thead>
                <tr>
                  {['거래일', '청구액', '수납액', '환불액', '순수납'].map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.days.length ? (
                  data.days.map((d) => (
                    <tr key={d.day}>
                      <th scope="row">{schoolDayLabel(d.day)}</th>
                      {amountCells(d)}
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="finance-empty">
                      {monthly ? '이 달에 기록된 거래가 없습니다.' : '이 기간에 기록된 거래가 없습니다.'}
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">{monthly ? '월 합계' : '기간 합계'}</th>
                  {amountCells(data.totals)}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
