import { useRef, useState } from 'react';
import { useDraftLeave } from './useDraftLeave';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';
import type { FormEvent } from 'react';
import {
  consultationBodyLimit,
  emptyDetails,
  consultationTypes,
  followupKinds,
} from '../shared/consultations';
import type {
  Consultation,
  ConsultationCommand,
  ConsultationFields,
  ConsultationDetails,
  ConsultationList,
} from '../shared/consultations';
import { seoulDay } from '../shared/school';
import { api, ApiError, isAccessDenied, send } from './api';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';
import { schoolDayLabel, Modal } from './ui';
import { WorkFrame, type FrameActions } from './WorkFrame';
import { DraftStudentHeading } from './WorkList';
import { FollowupFields, mergeFollowups, sameTask, typeOptions } from './ConsultationFields';

interface EditorProps {
  path: string;
  id: string;
  initial: Consultation | null;
  list: ConsultationList;
  subject: string;
  frame?: FrameActions;
  modal?: boolean;
  changeStudent?: () => void;
  onCancel: () => void;
  onClose?: () => void;
  onSaved: () => Promise<void>;
  onDenied: () => void;
}
type Draft = ConsultationFields & ConsultationDetails;
function sameFields(a: Draft, b: Draft) {
  return (
    a.day === b.day &&
    a.counselor === b.counselor &&
    a.body.trim() === b.body.trim() &&
    a.title.trim() === b.title.trim() &&
    a.category === b.category &&
    a.followups.length === b.followups.length &&
    a.followups.every((f) =>
      sameTask(
        f,
        b.followups.find((o) => o.kind === f.kind),
      ),
    )
  );
}
export function ConsultationEditor({
  path,
  id,
  initial,
  list,
  subject,
  frame,
  modal,
  changeStudent,
  onCancel,
  onClose,
  onSaved,
  onDenied,
}: EditorProps) {
  const [base, setBase] = useState<Draft>(
    initial ?? { ...emptyDetails, day: seoulDay(), counselor: list.currentActor, body: '' },
  );
  const [version, setVersion] = useState(initial?.version ?? 0);
  const [fields, setFields] = useState<Draft>(base);
  const [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState(''),
    [discard, setDiscard] = useState(false);
  const [latest, setLatest] = useState<Consultation | null>(null);
  const command = useRef<ConsultationCommand | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const lastField = useRef<HTMLElement | null>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const dirty = !sameFields(base, fields);
  const afterDiscard = useRef<null | (() => void)>(null);
  function confirmLeave(resume: () => void) {
    if (afterDiscard.current) return;
    afterDiscard.current = resume;
    setDiscard(true);
  }
  const leaving = useDraftLeave(dirty || uncertain, busy, confirmLeave);
  function continueWriting() {
    afterDiscard.current = null;
    setDiscard(false);
    requestAnimationFrame(() => {
      const focus = uncertain ? retry.current : lastField.current;
      (focus?.isConnected ? focus : input.current)?.focus({ preventScroll: true });
    });
  }
  function exitEditor() {
    const resume = afterDiscard.current;
    if (!resume) return;
    afterDiscard.current = null;
    leaving.current = true;
    setDiscard(false);
    resume();
  }
  const counselors =
    initial && !list.counselors.some((c) => c.value === initial.counselor)
      ? [...list.counselors, { value: initial.counselor, label: initial.counselorName }]
      : list.counselors;
  function leave(destination: () => void) {
    if (busy) return;
    if (dirty || uncertain) confirmLeave(destination);
    else destination();
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || latest || discard || !fields.body.trim()) return;
    setBusy(true);
    setError('');
    const request = command.current ?? {
      day: fields.day,
      counselor: fields.counselor,
      body: fields.body.trim(),
      title: fields.title.trim(),
      category: fields.category,
      followups: fields.followups,
      expectedVersion: version,
      commandId: crypto.randomUUID(),
    };
    command.current = request;
    try {
      await send(path + '/' + id, request, 'PUT');
      leaving.current = true;
      await onSaved();
    } catch (err) {
      if (isAccessDenied(err)) {
        onDenied();
        return;
      }
      if (err instanceof ApiError && err.status === 409) {
        command.current = null;
        setUncertain(false);
        try {
          const current = (await api<ConsultationList>(path)).records.find((r) => r.id === id);
          if (!current) {
            onDenied();
            return;
          }
          setLatest(current);
        } catch (readError) {
          if (isAccessDenied(readError)) onDenied();
          else setError('최신 기록 조회에 실패했습니다. 입력한 내용을 유지했습니다. 다시 시도해 주세요.');
        }
      } else if (err instanceof ApiError && err.status === 400) {
        command.current = null;
        setUncertain(false);
        setError(err.message);
      } else {
        setUncertain(true);
        setError('저장 결과를 확인하지 못했습니다. 같은 내용으로 다시 저장하세요.');
      }
    } finally {
      setBusy(false);
    }
  }
  const title = initial ? '상담 정정' : '상담 작성';
  const content = (
    <>
      {changeStudent ? (
        <DraftStudentHeading
          label="상담 대상"
          subject={subject}
          change={changeStudent}
          disabled={busy || uncertain || discard}
        />
      ) : (
        <p className="consult-subject">{subject}</p>
      )}
      <form onSubmit={submit} className="consult-form">
        <fieldset
          disabled={busy || uncertain || discard}
          onFocusCapture={({ target, currentTarget }) => {
            if (target instanceof HTMLElement && currentTarget.contains(target)) lastField.current = target;
          }}
        >
          <label className="consult-label">
            상담 제목
            <input
              className="consult-title-input"
              data-focus="consult-title"
              maxLength={120}
              value={fields.title}
              onChange={(e) => setFields({ ...fields, title: e.target.value })}
            />
          </label>
          <div className="consult-fields">
            <div className="consult-label">
              상담일
              <StaffCalendar
                label="상담일"
                value={fields.day}
                onChange={(day) => setFields({ ...fields, day })}
              />
            </div>
            <div className="consult-label">
              상담자
              <StaffSelect
                label="상담자"
                name="counselor"
                options={counselors}
                disabled={busy || uncertain || discard}
                value={fields.counselor}
                onChange={(counselor) => setFields({ ...fields, counselor })}
              />
            </div>
            <div className="consult-label">
              상담 유형
              <StaffSelect
                label="상담 유형"
                name="category"
                value={fields.category}
                disabled={busy || uncertain || discard}
                options={typeOptions}
                onChange={(category) => setFields({ ...fields, category: category as Draft['category'] })}
              />
            </div>
          </div>
          <label className="consult-label">
            상담 내용
            <textarea
              ref={input}
              data-initial
              rows={6}
              required
              maxLength={consultationBodyLimit}
              value={fields.body}
              onChange={(e) => setFields({ ...fields, body: e.currentTarget.value })}
            />
          </label>
          <FollowupFields
            items={fields.followups}
            list={list}
            disabled={busy || uncertain || discard}
            change={(followups) => setFields({ ...fields, followups })}
          />
        </fieldset>
        {latest && (
          <div className="consult-issue" role="alert">
            <strong>다른 직원이 먼저 저장했습니다.</strong>
            <p>
              최신 기록 · {schoolDayLabel(latest.day)} · 상담자 {latest.counselorName} · 정정자{' '}
              {latest.editor}
            </p>
            <p className="consult-body">{latest.body}</p>
            <p>
              {latest.title} · {consultationTypes[latest.category]}
            </p>
            {latest.followups.map((f) => (
              <p key={f.kind}>
                {followupKinds[f.kind]} · {list.counselors.find((c) => c.value === f.owner)?.label ?? f.owner}{' '}
                · {f.done ? '완료' : '대기'}
                {f.due ? ' · ' + schoolDayLabel(f.due) : ''}
              </p>
            ))}
            <button
              type="button"
              className="button compact"
              onClick={() => {
                setFields({
                  day: fields.day === base.day ? latest.day : fields.day,
                  counselor: fields.counselor === base.counselor ? latest.counselor : fields.counselor,
                  body: fields.body.trim() === base.body.trim() ? latest.body : fields.body,
                  title: fields.title.trim() === base.title.trim() ? latest.title : fields.title,
                  category: fields.category === base.category ? latest.category : fields.category,
                  followups: mergeFollowups(base.followups, fields.followups, latest.followups),
                });
                setBase(latest);
                setVersion(latest.version);
                setLatest(null);
                input.current?.focus();
              }}
            >
              최신 기록 확인 · 내 입력 유지
            </button>
          </div>
        )}
        {error && (
          <p className="school-error" role="alert">
            {error}
          </p>
        )}
        <div className="consult-actions">
          <button type="button" className="button" disabled={busy || discard} onClick={() => leave(onCancel)}>
            취소
          </button>
          <button
            ref={retry}
            type="submit"
            className="primary"
            disabled={busy || discard || !!latest || !fields.body.trim() || !dirty}
          >
            {busy ? '저장 중' : uncertain ? '다시 저장' : '저장'}
          </button>
        </div>
      </form>
      <UnsavedChangesDialog
        subject={initial ? '상담 정정' : '상담'}
        open={discard}
        saveUnconfirmed={uncertain}
        onContinue={continueWriting}
        onDiscard={exitEditor}
      />
    </>
  );
  if (modal || !frame) {
    return (
      <Modal
        title={title}
        closePlacement="header"
        className="consult-modal"
        onClose={() => leave(onClose ?? onCancel)}
      >
        {content}
      </Modal>
    );
  }
  return (
    <WorkFrame title={title} {...frame} close={() => leave(frame.close)}>
      {content}
    </WorkFrame>
  );
}
