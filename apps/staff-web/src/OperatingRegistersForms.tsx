import { useNativeFormDraft } from './useNativeFormDraft';
import { useRef, useState, type FormEvent } from 'react';
import {
  locationLabels,
  campusLabel,
  unassignedCampus,
  staffFields,
  receiptFields,
  operatingBooks,
  type OperatingKind,
  type OperatingOptions,
  type OperatingRow,
  type OperatingPreview,
  type IssuedKind,
} from '../shared/operating-registers';
import { StaffSelect, type SelectOption } from './StaffSelect';
import { seoulDay } from '../shared/school';
import { send } from './api';
import styles from './OperatingRegisters.module.css';
import { useStaffCommand } from './useStaffCommand';

type Common = { campus: string; base: string; done: () => void; refresh: () => void };
function useRegisterCommand(refresh:()=>void,done:()=>void,subject:string){
  const cmd=useStaffCommand(refresh),guard=useNativeFormDraft(cmd.busy,cmd.uncertain,subject);
  const pending=useRef<{path:string;body:object}|null>(null);
  function run(path:string,body:object){
    const action=cmd.uncertain?pending.current:{path,body};
    if(!action)return;
    pending.current=action;
    void cmd.run(action.path,action.body,true,()=>guard.complete(done));
  }
  return {cmd,guard,run};
}
function RegisterFieldSelect({ label, name, initial, options }: {
  label: string; name: string; initial: string; options: SelectOption[];
}) {
  const [value, setValue] = useState(initial);
  return <div className="staff-field"><span>{label}</span>
    <StaffSelect label={label} name={name} value={value} options={options} onChange={setValue} />
  </div>;
}
export function OperatingSourceForm({
  base,
  campus,
  done,
  refresh,
  kind,
  row,
  options,
  cancel,
}: Common & {
  kind: 'staff' | 'receipts';
  row?: OperatingRow;
  options: OperatingOptions;
  cancel?: () => void;
}) {
  const source = useRef(row?.source ?? crypto.randomUUID());
  const {cmd,guard,run}=useRegisterCommand(refresh,done,'운영장부 원본');
  const defs = kind === 'staff' ? staffFields : receiptFields;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget)),
      { reason, ...data } = values;
    if (data.employee === '~no-account') data.employee = '';
    if (data.substitute === '~statutory') data.substitute = '';
    run(base+'/sources/'+kind+'/',{campus,source:source.current,expected:row?.version??0,data,reason});
  }
  return (
    <form className={styles.form} ref={guard.form} onChange={guard.changed} onFocus={guard.capture} onSubmit={submit}>
      <fieldset disabled={cmd.busy || cmd.uncertain}>
        {row?.amount !== undefined && (
          <p>
            {row.name} · 원 수납 {row.amount.toLocaleString('ko-KR')}원
          </p>
        )}
        {kind === 'staff' && (row?.source.startsWith('member/') ? (
          <div className="staff-field">
            <span>직원 계정</span>
            <span>{options.staff.find((s) => s.id === row.data.employee)?.name ?? row.data.employee}</span>
            <input type="hidden" name="employee" value={row.data.employee} />
          </div>
        ) : <RegisterFieldSelect label="직원 계정" name="employee" initial={row?.data.employee || '~no-account'}
          options={[{ value: '~no-account', label: '계정 없음' }, ...options.staff.map((s) =>
            ({ value: s.id, label: s.name + (s.active ? '' : ' · 종료') }))]} />)}
        {kind === 'staff' && (
          <>
            <label>
              소속 지점
              <input
                name="campus"
                list="book-campuses"
                maxLength={100}
                defaultValue={row?.data.campus ?? (campus === unassignedCampus ? '' : campus)}
              />
            </label>
            <datalist id="book-campuses">
              {options.campuses
                .filter((c) => c !== unassignedCampus)
                .map((c) => (
                  <option key={c} value={c} />
                ))}
            </datalist>
            <label>
              지점 적용일
              <input
                name="campusEffective"
                type="date"
                defaultValue={row?.data.campusEffective || row?.data.hired || ''}
              />
            </label>
          </>
        )}
        {Object.entries(defs).map(([k, label]) => k === 'substitute' ? (
          <RegisterFieldSelect key={k} label={label} name={k} initial={row?.data[k] || '~statutory'}
            options={[
              { value: '~statutory', label: '별지 제24호' },
              { value: 'card', label: '신용카드 전표' },
              { value: 'cash', label: '현금영수증' },
            ]} />
        ) : (
          <label key={k}>
            {label}
              <input
                name={k}
                type={
                  ['start', 'end', 'birth', 'hired', 'left', 'voucherStart', 'voucherEnd'].includes(k)
                    ? 'date'
                    : ['tuition', 'other', 'external'].includes(k)
                      ? 'number'
                      : 'text'
                }
                min={['tuition', 'other', 'external'].includes(k) ? 0 : undefined}
                maxLength={k === 'address' ? 240 : 100}
                defaultValue={row?.data[k] ?? ''}
              />
          </label>
        ))}
        <label>
          원본 확인 근거
          <input name="reason" required maxLength={240} />
        </label>
      </fieldset>
      {cmd.error && <p role="alert">{cmd.error}</p>}
      <div className={styles.actions}>
        <button className="button primary" disabled={cmd.busy}>
          {cmd.uncertain ? '같은 요청 확인' : '원본 저장'}
        </button>
        {cancel && (
          <button type="button" className="button" onClick={()=>guard.move(cancel)}>
            취소
          </button>
        )}
      </div>
      {guard.confirmation}
    </form>
  );
}
export function OperatingIssueForm({
  base,
  done,
  refresh,
  preview,
}: Common & { preview: OperatingPreview }) {
  const {cmd,guard,run}=useRegisterCommand(refresh,done,'운영장부 발급');
  const [reviewed]=useState(preview);
  const { kind, from, to, rows, campus } = reviewed.snapshot;
  return (
    <form
      className={styles.form} ref={guard.form} onChange={guard.changed} onFocus={guard.capture}
      onSubmit={(e) => {
        e.preventDefault();
        run(
          base + '/' + kind + '/issues/',
          {
            from,
            to,
            campus,
            expected: reviewed.issues[0]?.version ?? 0,
            digest: reviewed.digest,
            reason: new FormData(e.currentTarget).get('reason'),
          },
        );
      }}
    >
      <p>
        {operatingBooks[kind]} · {campusLabel(campus)} · {from} ~ {to}
      </p>
      <p>{reviewed.snapshot.summary}</p>
      <label>
        발급·정정 사유
        <input name="reason" required maxLength={240} disabled={cmd.busy||cmd.uncertain} />
      </label>
      {cmd.error && <p role="alert">{cmd.error}</p>}
      <button className="button primary" disabled={cmd.busy || rows.some((r) => r.missing.length)}>
        {cmd.uncertain?'같은 요청 확인':'장부 발급'}
      </button>
      {guard.confirmation}
    </form>
  );
}
export function LocationForm({
  base,
  done,
  refresh,
  options,
  campus,
}: Common & { options: OperatingOptions }) {
  const [source, setSource] = useState<keyof typeof locationLabels>('rules');
  const {cmd,guard,run}=useRegisterCommand(refresh,done,'비치 서류 확인');
  const old = options.locations.find((d) => d.source === source);
  return (
    <form
      className={styles.form} ref={guard.form} onChange={guard.changed} onFocus={guard.capture}
      onSubmit={(e) => {
        e.preventDefault();
        const values = Object.fromEntries(new FormData(e.currentTarget));
        run(
          base + '/sources/location/',
          {
            source,
            campus,
            expected: old?.version ?? 0,
            data: { location: values.location, day: values.day },
            reason: values.reason,
          },
        );
      }}
    >
      <div className="staff-field">
        <span>비치 서류</span>
        <StaffSelect label="비치 서류" name="location-source" value={source} disabled={cmd.busy || cmd.uncertain}
          options={Object.entries(locationLabels).map(([value,label]) => ({value,label}))}
          onChange={value=>guard.move(()=>setSource(value as keyof typeof locationLabels))} />
      </div>
      <fieldset key={source} disabled={cmd.busy || cmd.uncertain}>
        <label>
          비치 위치
          <input name="location" defaultValue={old?.data.location ?? ''} required />
        </label>
        <label>
          확인일
          <input name="day" type="date" defaultValue={old?.data.day ?? seoulDay()} required />
        </label>
        <label>
          확인 근거
          <input name="reason" required />
        </label>
      </fieldset>
      {cmd.error && <p role="alert">{cmd.error}</p>}
      <button className="button primary" disabled={cmd.busy}>
        {cmd.uncertain?'같은 요청 확인':'비치 확인 저장'}
      </button>
      {guard.confirmation}
    </form>
  );
}
export function OperatingPermissionForm({
  base,
  campus,
  done,
  refresh,
  kind,
  options,
}: Common & { kind: OperatingKind; options: OperatingOptions }) {
  const candidates = options.colleagues.filter((v) => v.kind === kind),
    [who, setWho] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const guard=useNativeFormDraft(busy,false,'운영장부 권한');
  const employee = candidates.find((c) => c.id === who);
  return (
    <form
      className={styles.form} ref={guard.form} onChange={guard.changed} onFocus={guard.capture}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!employee || busy) return;
        const form = new FormData(e.currentTarget),
          access = form.get('access');
        if (access !== 'none' && access !== 'read' && access !== 'print') return;
        setBusy(true);
        try {
          await send(
            base + '/permissions/' + kind + '/' + encodeURIComponent(who),
            {
              campus,
              expected: employee.rights.version,
              reason: form.get('reason'),
              readable: access !== 'none',
              printable: access === 'print',
            },
            'PUT',
          );
          guard.complete(done);
        } catch (e) {
          setError(e instanceof Error ? e.message : '저장하지 못했습니다.');
          refresh();
        } finally {
          setBusy(false);
        }
      }}
    >
      <p>
        {operatingBooks[kind]} · {campusLabel(campus)}
      </p>
      <div className="staff-field">
        <span>운영 담당</span>
        <StaffSelect label="운영 담당" name="operating-employee" value={who} placeholder="선택"
          required disabled={busy} options={candidates.map((c) => ({ value: c.id, label: c.name }))}
          onChange={value=>guard.move(()=>setWho(value))} />
      </div>
      {employee && (
        <fieldset key={employee.id + '-' + employee.rights.version} disabled={busy}>
          <RegisterFieldSelect label="허용 범위" name="access"
            initial={employee.rights.printable ? 'print' : employee.rights.readable ? 'read' : 'none'}
            options={[
              { value: 'none', label: '접근 제한' }, { value: 'read', label: '열람' }, { value: 'print', label: '열람·출력' },
            ]} />
          <label>
            변경 근거
            <input name="reason" required />
          </label>
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="button primary" disabled={!employee || busy}>
        권한 저장
      </button>
      {guard.confirmation}
    </form>
  );
}
