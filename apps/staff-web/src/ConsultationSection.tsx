import { useContext, useLayoutEffect, useState } from 'react';
import { History, MessageSquareText, Pencil, Plus } from 'lucide-react';
import { consultationTitle, followupKinds, followupStatus, type ConsultationList, type ConsultationVersion } from '../shared/consultations';
import type { Org } from '../shared/contracts';
import { isAccessDenied, useResource } from './api';
import { ConsultationEditor } from './ConsultationEditor';
import { TypeBadge } from './ConsultationFields';
import { ConsultationFollowups } from './ConsultationFollowups';
import type { Navigate } from './navigation';
import { ToastContext } from './Toast';
import { dateLabel, DialogLayer, Modal, schoolDayLabel, State } from './ui';

interface ActiveConsultation {
  id: string;
  newId: string;
  mode: 'view' | 'edit';
  opener: string;
}

export function ConsultationSection({
  path,
  scope,
  subject,
  restore,
}: {
  path: string;
  scope: string;
  subject: string;
  org?: Org;
  student?: string;
  go?: Navigate;
  restore: (deferMissing?: boolean) => void;
}) {
  const { data, error, refetch } = useResource<ConsultationList>(path, scope);
  const [history, setHistory] = useState<string | null>(null);
  const [active, setActive] = useState<ActiveConsultation | null>(null);
  const toast = useContext(ToastContext);

  useLayoutEffect(() => {
    if (data || error) restore(true);
  }, [data, error, restore]);

  function openModal(id: string) {
    setActive({
      id,
      newId: id === 'new' ? crypto.randomUUID() : id,
      mode: id === 'new' ? 'edit' : 'view',
      opener: id === 'new' ? 'student-consultation' : 'consult-' + id,
    });
  }

  function closeModal() {
    const opener = active?.opener;
    setActive(null);
    if (opener) {
      requestAnimationFrame(() => {
        if (document.querySelector('dialog[open]')) return;
        document.querySelector<HTMLElement>('[data-focus="' + CSS.escape(opener) + '"]')?.focus({ preventScroll: true });
      });
    }
  }

  return (
    <section className="consult-section" aria-label="상담 기록">
      <div className="section-heading">
        <h3>
          <MessageSquareText size={16} />
          상담 기록
        </h3>
        {data && (
          <button
            type="button"
            className="button"
            data-focus="student-consultation"
            onClick={() => openModal('new')}
          >
            <Plus size={14} aria-hidden />
            상담 작성
          </button>
        )}
      </div>
      {error ? (
        <p role="status">
          상담 기록을 열 수 없습니다.{' '}
          <button className="text-button" onClick={() => void refetch()}>
            다시 시도
          </button>
        </p>
      ) : !data ? (
        <p className="empty-line">상담 기록을 불러오는 중입니다.</p>
      ) : !data.records.length ? (
        <p className="empty-line">등록된 상담 기록이 없습니다.</p>
      ) : (
        <ol className="consult-list">
          {data.records.map((r) => (
            <li key={r.id}>
              <div className="consult-entry-heading">
                <strong>{schoolDayLabel(r.day)}</strong>
                <button
                  type="button"
                  className="text-button"
                  data-focus={'consult-' + r.id}
                  aria-label={schoolDayLabel(r.day) + ' 상담 열기'}
                  onClick={() => openModal(r.id)}
                >
                  상담 열기
                </button>
              </div>
              <span className="consult-meta">
                상담자 {r.counselorName} · 입력자 {r.enteredBy}
              </span>
              {r.title && <strong className="consult-student-title">{r.title}</strong>}
              <p className="consult-body">{r.body}</p>
              {r.version > 1 && (
                <div className="consult-entry-footer">
                  <small>
                    마지막 정정 {r.editor} · {dateLabel(r.at, true)}
                  </small>
                  {data.canReadHistory && (
                    <button className="text-button" onClick={() => setHistory(r.id)}>
                      <History size={14} />
                      정정 이력
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      <DialogLayer value={data && active ? active : null}>
        {(current) => {
          if (!data) return null;
          const record = current.id === 'new' ? null : data.records.find((r) => r.id === current.id) ?? null;
          if (current.mode === 'edit' && (current.id === 'new' || record)) {
            return (
              <ConsultationEditor
                key={current.newId + '-edit'}
                modal
                path={path}
                id={record?.id ?? current.newId}
                initial={record}
                list={data}
                subject={subject}
                onClose={closeModal}
                onCancel={() => {
                  if (record) setActive((prev) => (prev ? { ...prev, mode: 'view' } : null));
                  else closeModal();
                }}
                onDenied={() => {
                  setActive(null);
                  void refetch();
                }}
                onSaved={async () => {
                  await refetch();
                  toast({ message: subject + ' · 상담 기록을 저장했습니다.' });
                  if (record) setActive((prev) => (prev ? { ...prev, mode: 'view' } : null));
                  else closeModal();
                }}
              />
            );
          }
          return (
            <Modal
              key={current.id + '-view'}
              dismissOnBackdrop
              closePlacement="header"
              title="상담 상세"
              className="consult-modal"
              onClose={closeModal}
            >
              {!record ? (
                <State title="이 상담을 열 수 없습니다" />
              ) : (
                <>
                  <div className="desk-record-intro">
                    <TypeBadge category={record.category} />
                    <h3>{consultationTitle(record.title, record.body).slice(0, 120)}</h3>
                    <p>
                      {subject} <span>·</span> {schoolDayLabel(record.day)} <span>·</span> {record.counselorName}
                    </p>
                    <small className="consult-meta">
                      입력자 {record.enteredBy}
                      {record.version > 1 && ' · 마지막 정정 ' + record.editor}
                    </small>
                  </div>
                  <section className="desk-record-section">
                    <h4>상담 내용</h4>
                    <p className="consult-body">{record.body}</p>
                  </section>
                  <section className="desk-record-section">
                    <h4>후속 조치</h4>
                    <ConsultationFollowups
                      path={path}
                      scope={scope}
                      record={record}
                      counselors={data.counselors}
                      subject={subject}
                    />
                  </section>
                  <div className="consult-actions">
                    {record.version > 1 && data.canReadHistory && (
                      <button type="button" className="text-button" onClick={() => setHistory(record.id)}>
                        <History size={15} />
                        정정 이력
                      </button>
                    )}
                    <button
                      type="button"
                      className="button"
                      onClick={() => setActive((prev) => (prev ? { ...prev, mode: 'edit' } : null))}
                    >
                      <Pencil size={14} aria-hidden />
                      편집
                    </button>
                  </div>
                </>
              )}
            </Modal>
          );
        }}
      </DialogLayer>
      <DialogLayer value={data?.canReadHistory ? history : null}>
        {(id) => (
          <ConsultationHistory
            path={path + '/' + id + '/history'}
            scope={scope}
            subject={subject}
            close={() => setHistory(null)}
          />
        )}
      </DialogLayer>
    </section>
  );
}

export function ConsultationHistory({
  path,
  scope,
  subject,
  close,
}: {
  path: string;
  scope: string;
  subject: string;
  close: () => void;
}) {
  const { data, error, refetch } = useResource<ConsultationVersion[]>(path, scope);
  return (
    <Modal dismissOnBackdrop closePlacement="header" title="상담 정정 이력" className="consult-modal" onClose={close}>
      <p className="consult-subject">{subject}</p>
      {!data ? (
        <p role="status">
          {isAccessDenied(error)
            ? '정정 이력을 열 수 없습니다.'
            : error
              ? '정정 이력 조회에 실패했습니다.'
              : '정정 이력을 불러오는 중입니다.'}
          {error && (
            <button className="text-button" onClick={() => void refetch()}>
              다시 시도
            </button>
          )}
        </p>
      ) : (
        <ol className="consult-versions">
          {data.map((v, index) => (
            <li key={v.version}>
              <div className="consult-version-title">
                <strong>{v.version === 1 ? '최초 작성' : '정정 ' + (v.version - 1) + '회'}</strong>
                {index === 0 && <span className="consult-current">현재 기록</span>}
              </div>
              <span className="consult-meta">
                {v.editor} · {dateLabel(v.at, true)}
              </span>
              <p className="consult-meta">
                상담일 {schoolDayLabel(v.day)} · 상담자 {v.counselorName}
              </p>
              <p className="consult-body">{v.body}</p>
              {v.title && <strong>{v.title}</strong>} <TypeBadge category={v.category} />
              {v.followups.map((f) => (
                <p key={f.kind} className="consult-meta">
                  {followupKinds[f.kind]} · {f.owner} · {followupStatus([f])}
                  {f.due && ' · ' + f.due}
                </p>
              ))}
              {!!v.tags.length && <p className="consult-meta">{v.tags.join(' · ')}</p>}
            </li>
          ))}
        </ol>
      )}
    </Modal>
  );
}
