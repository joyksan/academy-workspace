import { useState, type FormEvent } from 'react';
import {
  feeConditions,
  feeUnits,
  type FeePolicy,
  type FeeRule,
  type FeeSettings,
  type FeeSnapshot,
} from '../shared/rate-policy';
import { won } from '../shared/billing';
import { send } from './api';
import { StaffSelect } from './StaffSelect';
import { StaffCalendar } from './StaffCalendar';
import { Switch } from './FormControls';
import styles from './FeeBankLayout.module.css';
import { RecordMetaGrid } from './RecordPanel';

export function useFeeAction() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : '요청 결과를 다시 확인하세요.');
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}
export function FeeFormula({ row }: { row: FeeSnapshot }) {
  return (
    <section aria-label="청구 산정 근거">
      <RecordMetaGrid
        items={[
          { label: '수강 항목', value: row.className + ' · ' + row.title },
          { label: '수강 시작', value: row.startsOn },
          { label: '정책', value: row.version + '판 · ' + feeUnits[row.settings.unit] },
          { label: '산정 기준일', value: row.day },
          { label: '납부기한', value: row.due },
          {
            label: '원금',
            value: won(row.settings.amount) + ' × ' + row.units + ' = ' + won(row.gross),
          },
          { label: '할인', value: won(row.discount) },
          { label: '이월금', value: won(row.credit) },
          { label: '납부액', value: won(row.net) },
        ]}
      />
      {row.discounts.map((r) => (
        <p key={r.kind + r.policy}>
          {feeConditions[r.kind]} {r.policy} · {won(r.applied)} · 우선순위 {r.priority} ·{' '}
          {r.stack ? '중복 허용' : '단독 적용'} · {r.from} ~ {r.until || '종료일 없음'}
          <br />
          근거 {r.sources.join(', ')}
        </p>
      ))}
      {row.credits.map((c) => (
        <p key={c.id}>
          이월금 {won(c.applied)} · {c.source} · {c.reason}
        </p>
      ))}
      {row.lessons.length > 0 && (
        <details>
          <summary>산정 회차 {row.lessons.length}건</summary>
          <p>{row.lessons.join(', ')}</p>
        </details>
      )}
    </section>
  );
}
export function RatePolicyForm({
  base,
  classes,
  policy,
  day,
  done,
}: {
  base: string;
  classes: { id: string; name: string }[];
  policy?: FeePolicy;
  day: string;
  done: () => void;
}) {
  const [id] = useState(() => policy?.id ?? crypto.randomUUID()),
    [command] = useState(() => crypto.randomUUID());
  const [classId, setClassId] = useState(policy?.classId ?? classes[0]?.id ?? ''),
    [title, setTitle] = useState(policy?.item ?? '');
  const [s, setS] = useState<FeeSettings>(
    () =>
      policy?.settings ?? {
        from: day.slice(0, 8) + '01',
        until: null,
        unit: 'month',
        amount: 0,
        basisDay: 1,
        dueDay: 10,
        credit: false,
        scheduled: false,
        retroactive: false,
        rules: [],
      },
  );
  const action = useFeeAction();
  function change<K extends keyof FeeSettings>(k: K, v: FeeSettings[K]) {
    setS({ ...s, [k]: v });
  }
  function editRule(index: number, patch: Partial<FeeRule>) {
    change(
      'rules',
      s.rules.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    );
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    await action.run(async () => {
      await send(
        base + '/policies/' + id + '/' + command,
        { expected: policy?.version ?? 0, classId, item: title, settings: s },
        'PUT',
      );
      done();
    });
  }
  return (
    <form className={styles.form} onSubmit={save}>
      <fieldset className={styles.group}>
        <legend>청구 기준</legend>
        <div className={styles.grid}>
          <label>
            수강 반
            <StaffSelect
              name="feeClass"
              label="수강 반"
              value={classId}
              disabled={!!policy}
              onChange={setClassId}
              options={classes.map((c) => ({ value: c.id, label: c.name }))}
            />
          </label>
          <label>
            청구 항목
            <input
              required
              maxLength={60}
              value={title}
              disabled={!!policy}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label>
            산정 단위
            <StaffSelect
              name="feeUnit"
              label="산정 단위"
              value={s.unit}
              options={Object.entries(feeUnits).map(([value, label]) => ({ value, label }))}
              onChange={(v) => change('unit', v as FeeSettings['unit'])}
            />
          </label>
          <label>
            단가(원)
            <input
              type="number"
              min={1}
              max={999999999}
              required
              value={s.amount || ''}
              onChange={(e) => change('amount', Number(e.target.value))}
            />
          </label>
        </div>
      </fieldset>
      <fieldset className={styles.group}>
        <legend>적용 기간과 납기</legend>
        <div className={styles.grid}>
          <label>
            정책 시작일
            <StaffCalendar label="정책 시작일" value={s.from} onChange={(v) => change('from', v)} />
          </label>
          <label>
            정책 종료일
            <StaffCalendar
              label="정책 종료일"
              optional
              value={s.until ?? ''}
              onChange={(v) => change('until', v || null)}
            />
          </label>
          <label>
            매월 산정 기준일
            <input
              type="number"
              min={1}
              max={31}
              required
              value={s.basisDay || ''}
              onChange={(e) => change('basisDay', Number(e.target.value))}
            />
          </label>
          <label>
            매월 납부기한
            <input
              type="number"
              min={1}
              max={31}
              required
              value={s.dueDay || ''}
              onChange={(e) => change('dueDay', Number(e.target.value))}
            />
          </label>
        </div>
      </fieldset>
      <fieldset className={styles.group}>
        <legend>적용·발행 옵션</legend>
        <div className={styles.options}>
          <Switch
            checked={!!s.material}
            onChange={(v) => change('material', v)}
            label="장학 교재 인계 기록"
          />
          <Switch
            checked={s.credit}
            onChange={(v) => change('credit', v)}
            label="사용 가능한 이월금 적용"
          />
          <Switch
            checked={s.retroactive}
            onChange={(v) => change('retroactive', v)}
            label="발행 후 장학 변경 시 담당자가 소급 조정"
          />
          <Switch
            checked={s.scheduled}
            onChange={(v) => change('scheduled', v)}
            label="납부 보호자가 한 명이면 기준일에 자동 발행"
          />
        </div>
      </fieldset>
      {s.rules.map((r, i) => (
        <fieldset className={styles.group} key={i}>
          <legend>할인 규칙 {i + 1}</legend>
          <div className={styles.grid}>
            <label>
              대상
              <StaffSelect
                name={'feeRule' + i}
                label={'할인 대상 ' + (i + 1)}
                value={r.kind}
                options={Object.entries(feeConditions).map(([value, label]) => ({ value, label }))}
                onChange={(v) => editRule(i, { kind: v as FeeRule['kind'], policy: '' })}
              />
            </label>
            {r.kind === 'scholarship' && (
              <label>
                장학 판정 정책명
                <input
                  required
                  maxLength={120}
                  value={r.policy}
                  onChange={(e) => editRule(i, { policy: e.target.value })}
                />
              </label>
            )}
            <label>
              할인액(원)
              <input
                required
                type="number"
                min={1}
                max={999999999}
                value={r.amount || ''}
                onChange={(e) => editRule(i, { amount: Number(e.target.value) })}
              />
            </label>
            <label>
              우선순위(1부터 적용)
              <input
                type="number"
                required
                min={1}
                max={1000}
                value={r.priority || ''}
                onChange={(e) => editRule(i, { priority: Number(e.target.value) })}
              />
            </label>
            <label>
              할인 시작일
              <StaffCalendar
                label={'할인 시작일 ' + (i + 1)}
                value={r.from}
                onChange={(v) => editRule(i, { from: v })}
              />
            </label>
            <label>
              할인 종료일
              <StaffCalendar
                label={'할인 종료일 ' + (i + 1)}
                optional
                value={r.until ?? ''}
                onChange={(v) => editRule(i, { until: v || null })}
              />
            </label>
          </div>
          <div className={styles.ruleActions}>
            <Switch
              checked={r.stack}
              onChange={(v) => editRule(i, { stack: v })}
              label="다른 규칙과 중복 허용"
            />
            <button
              type="button"
              className="text-button"
              onClick={() =>
                change(
                  'rules',
                  s.rules.filter((_, j) => j !== i),
                )
              }
            >
              규칙 삭제
            </button>
          </div>
        </fieldset>
      ))}
      <button
        type="button"
        className="button"
        disabled={s.rules.length >= 16}
        onClick={() =>
          change('rules', [
            ...s.rules,
            {
              kind: 'sibling',
              amount: 0,
              priority: Math.max(0, ...s.rules.map((r) => r.priority)) + 1,
              stack: false,
              from: s.from,
              until: s.until,
              policy: '',
            },
          ])
        }
      >
        할인 규칙 추가
      </button>
      {action.error && <p role="alert">{action.error}</p>}
      <button className="primary" disabled={action.busy}>
        요금 정책 저장
      </button>
    </form>
  );
}
export function FeeCreditForm({
  base,
  students,
  done,
}: {
  base: string;
  students: { id: string; name: string }[];
  done: () => void;
}) {
  const [id] = useState(() => crypto.randomUUID()),
    [student, setStudent] = useState(students[0]?.id || '');
  const action = useFeeAction();
  return (
    <form
      className={styles.form}
      onSubmit={(e) => {
        e.preventDefault();
        const d = new FormData(e.currentTarget);
        void action.run(async () => {
          await send(
            base + '/credits/' + id,
            {
              student,
              amount: Number(d.get('amount')),
              source: d.get('source'),
              reason: d.get('reason'),
            },
            'PUT',
          );
          done();
        });
      }}
    >
      <div className={styles.grid}>
        <label>
          학생
          <StaffSelect
            name="creditStudent"
            label="이월금 학생"
            value={student}
            onChange={setStudent}
            options={students.map((s) => ({ value: s.id, label: s.name + ' · ' + s.id }))}
          />
        </label>
        <label>
          이월금(원)
          <input name="amount" required type="number" min={1} max={999999999} />
        </label>
        <label>
          적립 원거래 번호
          <input name="source" required maxLength={150} />
        </label>
        <label>
          확인 사유
          <input name="reason" required maxLength={120} />
        </label>
      </div>
      {action.error && <p role="alert">{action.error}</p>}
      <button className="primary" disabled={!student || action.busy}>
        이월금 등록
      </button>
    </form>
  );
}
