import { useNativeFormDraft } from './useNativeFormDraft';
import { useRef, useState, type FormEvent } from 'react';
import {
  personnelKinds,
  personnelStates,
  type PersonnelBoard,
  type PersonnelKind,
  type PersonnelRow,
} from '../shared/personnel';
import { won } from '../shared/billing';
import { StaffSelect } from './StaffSelect';
import { send } from './api';
import styles from './Personnel.module.css';

type Props = { base: string; board: PersonnelBoard; done: () => void; refresh: () => void };
function useCommand({ base, done, refresh }: Props) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const command = useRef({ signature: '', id: '' });
  async function write(path: string, body: Record<string, unknown>, finish:()=>void=done) {
    if (busy) return;
    const signature = JSON.stringify([path, body]);
    if (command.current.signature !== signature)
      command.current = { signature, id: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      await send(base + path + '/' + command.current.id, body, 'PUT');
      finish();
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장하지 못했습니다.');
      refresh();
    } finally {
      setBusy(false);
    }
  }
  return { error, busy, write, setError };
}
function Field({
  label,
  name,
  type = 'text',
  value,
  min,
  max,
  required = true,
}: {
  label: string;
  name: string;
  type?: string;
  value?: string | number;
  min?: number;
  max?: number;
  required?: boolean;
}) {
  return (
    <label className="settlement-field">
      {label}
      <input
        name={name}
        type={type}
        defaultValue={value}
        required={required}
        min={min}
        max={max}
        maxLength={240}
      />
    </label>
  );
}
function Members({
  board,
  all = false,
  name = 'reviewer',
}: {
  board: PersonnelBoard;
  all?: boolean;
  name?: string;
}) {
  const [selected, setSelected] = useState('');
  const staff = board.staff.filter((s) => all || (s.role === 'operator' && s.id !== board.actor));
  const label = all ? '직원' : '결재 담당';
  return (
    <div className="settlement-field">
      <span>{label}</span>
      <StaffSelect name={name} label={label} required placeholder="선택"
        value={staff.some((s) => s.id === selected) ? selected : ''}
        options={staff.map((s) => ({ value: s.id, label: s.name }))}
        onChange={setSelected} />
    </div>
  );
}

async function upload(file: File) {
  if (!file.size || file.size > 512 * 1024) throw Error('512KB 이하 영수증을 선택하세요.');
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error('파일을 읽지 못했습니다.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(file);
  });
  return { name: file.name, data: base64 };
}
export function PersonnelForm(props: Props & { mode: string }) {
  const { board, mode } = props,
    { busy, error, write, setError } = useCommand(props);
  const [kind, setKind] = useState<PersonnelKind>('attendance'),
    [items, setItems] = useState(1),
    [direction, setDirection] = useState('in');
  const [uploading,setUploading]=useState(false);
  const guard=useNativeFormDraft(busy||uploading,false,'인사 신청');
  const finish=()=>guard.complete(props.done);
  const form = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if(busy||uploading)return;
    const data = new FormData(e.currentTarget),
      values = Object.fromEntries(data);
    try {
      if (mode === 'device') await write('/device-clocks', { ...values, at: values.at + ':00+09:00' },finish);
      else if (mode === 'grant') await write('/grants', { ...values, days: Number(values.days) },finish);
      else if (mode === 'delegate')
        await write('/delegations', {
          ...values,
          active: true,
          version: board.delegation?.revision ?? 0,
        },finish);
      else {
        const body: Record<string, unknown> = { ...values, kind };
        delete body.file;
        delete body['personnel-kind'];
        if (kind === 'expense') {
          setUploading(true);
          body.file = await upload(data.get('file') as File);
          body.items = data
            .getAll('item')
            .map((label, i) => ({ label, amount: Number(data.getAll('amount')[i]) }));
          delete body.item;
          delete body.amount;
        }
        await write('/requests', body,finish);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '입력값을 확인하세요.');
    }finally{setUploading(false);}
  };
  return (
    <form className={styles.form} ref={guard.form} onFocus={guard.capture} onChange={guard.changed} onSubmit={form}>
      {mode === 'new' ? (
        <>
          <div className="settlement-field">
            <span>신청 종류</span>
            <StaffSelect name="personnel-kind" label="신청 종류" value={kind} disabled={busy}
              options={Object.entries(personnelKinds).map(([value, label]) => ({ value, label }))}
              onChange={value=>guard.move(()=>{setItems(1);setKind(value as PersonnelKind);})} />
          </div>
          <Members board={board} />
          <label className="settlement-field">
            {kind === 'leave' ? '휴가 시작일' : '대상일'}
            <input name="day" type="date" readOnly value={board.day} />
          </label>
          {kind === 'leave' && (
            <>
              <Field label="휴가 종료일" name="ends" type="date" value={board.day} />
              <p>
                선택일의 휴가 잔여 {board.grants.reduce((v, g) => v + g.days - g.used, 0)}일 · 시작일과
                종료일을 포함합니다.
              </p>
            </>
          )}
          {kind === 'attendance' && (
            <>
              <p>
                선택일 원기록 ·{' '}
                {board.clocks
                  .map((c) => (c.direction === 'in' ? '출근 ' : '퇴근 ') + c.time)
                  .join(' / ') || '기록 없음'}
              </p>
              <Field label="정정 출근" name="start" type="time" />
              <Field label="정정 퇴근" name="end" type="time" />
            </>
          )}
          {kind === 'expense' && (
            <>
              <Field label="비용 귀속" name="category" />
              {Array.from({ length: items }, (_, i) => (
                <fieldset key={i}>
                  <legend>지출 항목 {i + 1}</legend>
                  <Field label="항목명" name="item" />
                  <Field label="청구액(원)" name="amount" type="number" min={1} max={999999999} />
                </fieldset>
              ))}
              <button
                type="button"
                className="text-button"
                disabled={items >= 30}
                onClick={() => setItems(items + 1)}
              >
                항목 추가
              </button>
              <label className="settlement-field">
                영수증 (PDF·PNG·JPEG, 512KB 이하)
                <input type="file" name="file" required accept=".pdf,.png,.jpg,.jpeg" />
              </label>
            </>
          )}
        </>
      ) : mode === 'device' ? (
        <>
          <Members board={board} all name="employee" />
          <Field label="기기 이름" name="source" />
          <Field label="기기 원 기록 번호" name="externalId" />
          <Field label="기기 시각 (한국)" name="at" type="datetime-local" />
          <div className="settlement-field">
            <span>기록 방향</span>
            <StaffSelect name="direction" label="기록 방향" value={direction} disabled={busy}
              options={[{ value: 'in', label: '출근' }, { value: 'out', label: '퇴근' }]}
              onChange={setDirection} />
          </div>
        </>
      ) : (
        <>
          <Members
            board={board}
            all={mode === 'grant'}
            name={mode === 'grant' ? 'employee' : 'delegate'}
          />
          {mode === 'delegate' && board.delegation?.active && (
            <p>
              현재 대리 담당 {board.staff.find((s) => s.id === board.delegation?.delegate)?.name} ·{' '}
              {board.delegation.starts} ~ {board.delegation.ends}
            </p>
          )}
          <Field label="효력 시작일" name="starts" type="date" value={board.day} />
          <Field label="효력 종료일" name="ends" type="date" value={board.day} />
          {mode === 'grant' && <Field label="부여 일수" name="days" type="number" min={1} max={366} />}
        </>
      )}
      {mode !== 'device' && <Field label={mode === 'new' ? '신청 사유' : '설정 근거'} name="reason" />}
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy||uploading}>
        {mode === 'new' ? '신청 접수' : '저장'}
      </button>
      {mode === 'delegate' && board.delegation?.active && (
        <button
          className="text-button"
          type="button"
          disabled={busy}
          onClick={() => guard.move(()=>{
            const d = board.delegation!;
            void write('/delegations', {
              delegate: d.delegate,
              starts: d.starts,
              ends: d.ends,
              version: d.revision,
              active: false,
              reason: '본인 위임 회수',
            },finish);
          })}
        >
          위임 회수
        </button>
      )}
      {guard.confirmation}
    </form>
  );
}
export function PersonnelDetail(props: Props & { row: PersonnelRow }) {
  const { row: r, board, base } = props,
    { error, busy, write } = useCommand(props);
  const guard=useNativeFormDraft(busy,false,'인사 신청 처리');
  const [status, setStatus] = useState(r.canReview ? 'approved' : 'withdrawn');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    const body: Record<string, unknown> = { status, version: r.version, reason: values.get('reason') };
    if (status === 'approved' && r.kind === 'expense')
      body.accepted = values.getAll('accepted').map(Number);
    if (status === 'approved' && r.kind === 'attendance') {
      body.adjustment = Number(values.get('adjustment'));
      body.month = values.get('month');
    }
    await write('/requests/' + r.id + '/decisions', body,()=>guard.complete(props.done));
  }
  return (
    <>
      <dl className="record-meta-grid">
        <div>
          <dt>신청자</dt>
          <dd>{r.name}</dd>
        </div>
        <div>
          <dt>결재 담당</dt>
          <dd>{r.reviewerName}</dd>
        </div>
        <div>
          <dt>기간</dt>
          <dd>
            {r.day}
            {r.day !== r.ends && ' ~ ' + r.ends}
          </dd>
        </div>
        <div>
          <dt>상태</dt>
          <dd>{personnelStates[r.status]}</dd>
        </div>
        <div>
          <dt>신청 사유</dt>
          <dd>{r.reason}</dd>
        </div>
      </dl>
      {r.kind === 'attendance' && (
        <>
          <p>
            원기록 ·{' '}
            {r.detail.original
              ?.map((c) => (c.direction === 'in' ? '출근 ' : '퇴근 ') + c.time + ' ' + c.source)
              .join(' / ') || '기록 없음'}
          </p>
          {r.detail.previous && (
            <p>
              직전 확정 시각 · {r.detail.previous.start} ~ {r.detail.previous.end}
            </p>
          )}
          <p>
            정정 시각 · {r.detail.start} ~ {r.detail.end}
          </p>
        </>
      )}
      {r.evidence && (
        <>
          <p>비용 귀속 · {r.detail.category}</p>
          <a href={'/api' + base + '/requests/' + r.id + '/evidence'} download>
            {r.evidence}
          </a>
          {r.detail.items?.map((i, index) => (
            <p key={index}>
              {i.label} · 청구 {won(i.amount)}{' '}
              {r.decision?.accepted && ' · 인정 ' + won(r.decision.accepted[index])}
            </p>
          ))}
        </>
      )}
      {r.decision && (
        <p>
          {r.decidedAt && new Date(r.decidedAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} ·{' '}
          {r.decidedBy} · {r.decision.reason}
          {!!r.decision.adjustment && (
            <>
              {' '}
              · {r.decision.month} 정산 {won(r.decision.adjustment)}
            </>
          )}
        </p>
      )}
      {r.status === 'pending' && (r.canReview || r.employee === board.actor) && (
        <form className={styles.form} ref={guard.form} onFocus={guard.capture} onChange={guard.changed} onSubmit={submit}>
          <div className="settlement-field">
            <span>처리 결과</span>
            <StaffSelect name="personnel-decision" label="처리 결과" value={status} disabled={busy}
              options={r.canReview ? [{ value: 'approved', label: '승인' }, { value: 'rejected', label: '반려' }]
                : [{ value: 'withdrawn', label: '철회' }]}
              onChange={v=>guard.move(()=>setStatus(v))} />
          </div>
          {status === 'approved' &&
            r.kind === 'expense' &&
            r.detail.items?.map((item, i) => (
              <Field
                key={i}
                label={item.label + ' 인정액(원)'}
                name="accepted"
                type="number"
                min={0}
                max={item.amount}
                value={item.amount}
              />
            ))}
          {status === 'approved' && r.kind === 'attendance' && (
            <>
              <Field
                label="정산 조정액(원)"
                name="adjustment"
                type="number"
                min={-999999999}
                max={999999999}
                value={0}
              />
              <Field label="정산 반영 월" name="month" type="month" value={r.day.slice(0, 7)} />
            </>
          )}
          <Field label="처리 사유" name="reason" />
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy}>
            처리 저장
          </button>
          {guard.confirmation}
        </form>
      )}
    </>
  );
}
