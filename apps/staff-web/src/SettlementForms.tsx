import { useRef, useState, type FormEvent } from 'react';
import { calendarMonthRange } from '../shared/school';
import { won } from '../shared/billing';
import type {
  AllocationSource,
  Movement,
  SettlementContract,
  SettlementPreview,
} from '../shared/settlements';
import { ApiError, send, useResource } from './api';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';
import { ListSkeleton } from './ListLoading';
import { Modal } from './ui';
import styles from './SettlementContract.module.css';

export type SettlementAction =
  | { kind: 'contract' | 'extra' | 'close' }
  | { kind: 'allocate'; item: string }
  | { kind: 'carry'; row: Movement };
export type SettlementOptions = {
  contracts: SettlementContract[];
  teachers: { id: string; name: string }[];
  classes: { id: string; name: string; teacher: string }[];
};
function DateField({
  label,
  value,
  change,
}: {
  label: string;
  value: string;
  change: (s: string) => void;
}) {
  return (
    <div className="settlement-field">
      <span>{label}</span>
      <StaffCalendar label={label} value={value} onChange={change} />
    </div>
  );
}
function Input({
  label,
  name,
  type = 'text',
  min,
  max,
  step,
}: {
  label: string;
  name: string;
  type?: string;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <label className="settlement-field">
      {label}
      <input
        required
        name={name}
        type={type}
        min={min}
        max={max}
        step={step}
        maxLength={name === 'label' ? 50 : 160}
      />
    </label>
  );
}
export function SettlementForm({
  action,
  state,
  options,
  path,
  version,
  close,
  done,
  reload,
}: {
  action: SettlementAction;
  state: SettlementPreview;
  options: SettlementOptions;
  path: string;
  version: string | number;
  close: () => void;
  done: () => void;
  reload: () => void;
}) {
  const [saving, setSaving] = useState(false),
    [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [reviewed] = useState(state);
  const item = action.kind === 'allocate' ? action.item : null;
  const record = useResource<AllocationSource>(item ? path + '/sources/' + item : null, version);
  const range = calendarMonthRange(state.report.month);
  const [start, setStart] = useState(range.from),
    [end, setEnd] = useState(range.to);
  const [teacher, setTeacher] = useState(''),
    [enroll, setEnroll] = useState(''),
    [agreement, setAgreement] = useState('');
  const command = useRef({ key: '', body: '' });
  const selected = record.data?.enrollments.find((e) => e.classId + '@' + e.startsOn === enroll);
  const eligible = options.contracts.filter(
    (c) => selected?.teachers.includes(c.teacher) && c.startsOn <= start && c.endsOn >= end,
  );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const monthPath = path + '/periods/' + state.report.month;
    let endpoint: string, body: Record<string, unknown>;
    switch (action.kind) {
      case 'contract':
        endpoint = path + '/contracts';
        body = {
          teacher,
          startsOn: start,
          endsOn: end,
          base: Number(values.base),
          baseDay: Number(values.baseDay),
          rate: Math.round(Number(values.rate) * 100),
          reason: values.reason,
          perStudent: Number(values.perStudent),
          perMakeup: Number(values.perMakeup),
          perRenewal: Number(values.perRenewal),
          classIds: new FormData(event.currentTarget).getAll('classId'),
        };
        break;
      case 'extra':
        endpoint = monthPath + '/extras';
        body = { teacher, label: values.label, amount: Number(values.amount), reason: values.reason };
        break;
      case 'allocate':
        if (!selected || !record.data || !agreement) return;
        endpoint = path + '/sources/' + item + '/allocations';
        body = {
          classId: selected.classId,
          enrollmentStart: selected.startsOn,
          contract: agreement,
          serviceFrom: start,
          serviceTo: end,
          amount: record.data.amount,
          version: record.data.version,
          reason: values.reason,
        };
        break;
      case 'carry':
        endpoint = monthPath + '/carries';
        body = {
          invoice: action.row.invoice,
          reference: action.row.reference,
          item: action.row.item,
          reason: values.reason,
        };
        break;
      case 'close':
        endpoint = monthPath + '/close';
        body = { digest: reviewed.digest };
        break;
    }
    if (action.kind !== 'close') {
      const serialized = JSON.stringify([endpoint, body]);
      if (command.current.body !== serialized)
        command.current = { key: crypto.randomUUID(), body: serialized };
      endpoint += '/' + command.current.key;
    }
    setSaving(true);
    setError('');
    try {
      await send(endpoint, body, 'PUT');
      done();
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장하지 못했습니다.');
      if (
        e instanceof ApiError &&
        e.status === 409 &&
        (action.kind === 'close' || action.kind === 'allocate')
      )
        setStale(true);
    } finally {
      setSaving(false);
    }
  }
  const title = {
    contract: '정산 계약 등록',
    extra: '수당·공제 등록',
    allocate: '원 청구 귀속 확인',
    carry: '과거 거래 조정',
    close: '월 정산 마감',
  }[action.kind];
  const hasTeacher = action.kind === 'contract' || action.kind === 'extra';
  const assignedClasses = options.classes.filter((c) => c.teacher === teacher);
  return (
    <Modal
      title={title}
      className={action.kind === 'contract' ? styles.dialog : undefined}
      closePlacement="header"
      onClose={() => {
        if (!saving) close();
      }}
    >
      <form className="settlement-form" onSubmit={submit}>
        {hasTeacher && (
          <div className="settlement-field">
            <span>강사</span>
            <StaffSelect
              label="강사"
              name="teacher"
              value={teacher}
              options={[
                { value: '', label: '강사 선택' },
                ...options.teachers.map((t) => ({ value: t.id, label: t.name + ' · ' + t.id })),
              ]}
              onChange={setTeacher}
            />
          </div>
        )}
        {(action.kind === 'contract' || action.kind === 'allocate') && (
          <div className={action.kind === 'contract' ? styles.dates : styles.allocationDates}>
            <DateField
              label={action.kind === 'contract' ? '계약 시작일' : '수업 시작일'}
              value={start}
              change={(v) => {
                setStart(v);
                setAgreement('');
              }}
            />
            <DateField
              label={action.kind === 'contract' ? '계약 종료일' : '수업 종료일'}
              value={end}
              change={(v) => {
                setEnd(v);
                setAgreement('');
              }}
            />
          </div>
        )}
        {action.kind === 'contract' && (
          <>
            <div className={styles.terms}>
              <Input label="월 기본액(원)" name="base" type="number" min={0} max={999999999} />
              <Input
                label="기본액 적용일(1~31일, 짧은 달은 말일)"
                name="baseDay"
                type="number"
                min={1}
                max={31}
              />
              <Input label="수납 배분율(%)" name="rate" type="number" min={0} max={100} step={0.01} />
            </div>
            <fieldset className={styles.allowances}>
              <legend>계약별 수당</legend>
              <div className={styles.rates}>
                {(
                  [
                    ['perStudent', '재원생 1명당'],
                    ['perMakeup', '완료 보강 1회당'],
                    ['perRenewal', '재등록 1건당'],
                  ] as const
                ).map(([name, label]) => (
                  <label key={name} className="settlement-field">
                    {label} (원)
                    <input name={name} type="number" min="0" max="999999999" defaultValue="0" />
                  </label>
                ))}
              </div>
              {teacher && (
                <fieldset className={styles.classes}>
                  <legend>재원생·재등록 단가를 적용할 담당 반</legend>
                  {assignedClasses.length ? (
                    assignedClasses.map((c) => (
                      <label key={c.id}>
                        <input type="checkbox" name="classId" value={c.id} />
                        {c.name}
                      </label>
                    ))
                  ) : (
                    <p>담당 반이 없습니다.</p>
                  )}
                </fieldset>
              )}
            </fieldset>
          </>
        )}
        {action.kind === 'extra' && (
          <>
            <Input label="지급·공제 항목" name="label" />
            <Input
              label="금액(원, 공제는 음수)"
              name="amount"
              type="number"
              min={-999999999}
              max={999999999}
            />
          </>
        )}
        {action.kind === 'allocate' &&
          (record.error ? (
            <p role="alert">{record.error.message}</p>
          ) : !record.data ? (
            <ListSkeleton />
          ) : (
            <>
              <p>
                {record.data.title} · 원 청구 {won(record.data.amount)} · 학번 {record.data.student}
              </p>
              <div className="settlement-field">
                <span>해당 수강</span>
                <StaffSelect
                  label="해당 수강"
                  name="enrollment"
                  value={enroll}
                  options={[
                    { value: '', label: '수강 반·기간 선택' },
                    ...record.data.enrollments.map((e) => ({
                      value: e.classId + '@' + e.startsOn,
                      label:
                        e.name + ' · ' + e.startsOn + ' ~ ' + (e.endsOn ? e.endsOn + ' 전' : '계속'),
                    })),
                  ]}
                  onChange={(v) => {
                    setEnroll(v);
                    setAgreement('');
                  }}
                />
              </div>
              <div className="settlement-field">
                <span>당시 강사·계약</span>
                <StaffSelect
                  label="당시 강사·계약"
                  name="contract"
                  value={agreement}
                  options={[
                    { value: '', label: '기간에 맞는 계약 선택' },
                    ...eligible.map((c) => ({
                      value: c.id,
                      label: c.name + ' · ' + c.startsOn + ' ~ ' + c.endsOn,
                    })),
                  ]}
                  onChange={setAgreement}
                />
              </div>
            </>
          ))}
        {action.kind === 'carry' && (
          <p>
            {action.row.sourceMonth} 마감 뒤 확인한 {action.row.title} {won(action.row.net)}을{' '}
            {state.report.month}에 조정합니다.
          </p>
        )}
        {action.kind === 'close' ? (
          <p>
            {reviewed.report.month} 강사 {reviewed.report.statements.length}명의 명세를 발행합니다.
            귀속액 {won(reviewed.report.attributed)}, 미확인액 {won(reviewed.report.unresolved)}입니다.
          </p>
        ) : (
          <Input
            label={action.kind === 'allocate' ? '당시 담당·수강 확인 근거' : '적용 근거'}
            name="reason"
          />
        )}
        {error && <p role="alert">{error}</p>}
        {stale ? (
          <button type="button" className="primary" onClick={reload}>
            근거 다시 조회
          </button>
        ) : (
          <button
            type="submit"
            className="primary"
            disabled={saving || (hasTeacher && !teacher) || (action.kind === 'allocate' && !agreement)}
          >
            {saving ? '저장 중' : action.kind === 'close' ? '마감하고 명세 발행' : '저장'}
          </button>
        )}
      </form>
    </Modal>
  );
}
