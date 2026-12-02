import { RecordSkeleton } from './ListLoading';
import { useLayoutEffect, useRef, useState } from 'react';
import { History, Pencil, Tags } from 'lucide-react';
import { consultationTitle, type ConsultationList } from '../shared/consultations';
import { useResource } from './api';
import { ConsultationEditor } from './ConsultationEditor';
import { TypeBadge } from './ConsultationFields';
import { ConsultationFollowups } from './ConsultationFollowups';
import { WorkFrame } from './WorkFrame';
import { ConsultationTagChips, type ManageTags } from './ConsultationTags';
import { ConsultationHistory } from './ConsultationSection';
import { DialogLayer, State, schoolDayLabel } from './ui';
import { canReturnCrossArea, start } from './navigation';
import { closeWork, RecordLink, StudentChoiceStep, type WorkProps } from './WorkList';
import { requestDraftLeave } from './useDraftLeave';

export function ConsultationPanel({
  route,
  go,
  version,
  prefix,
  restore,
  notify,
  manage,
  canOpenBilling,
}: WorkProps & { manage: ManageTags; canOpenBilling: boolean }) {
  const student = route.selected,
    id = route.record;
  const path = prefix + '/students/' + encodeURIComponent(student) + '/consultations';
  const list = useResource<ConsultationList>(student ? path : null, version);
  const [newId] = useState(() => crypto.randomUUID());
  const [editing, setEditing] = useState(id === 'new'),
    [history, setHistory] = useState(false);
  const record = list.data?.records.find((r) => r.id === id) ?? null;
  const close = () => closeWork(route, go);
  const editButton = useRef<HTMLButtonElement>(null);
  const returnToEditButton = useRef(false);
  function finishEdit() {
    returnToEditButton.current = true;
    setEditing(false);
  }
  useLayoutEffect(() => {
    if (!editing && editButton.current && returnToEditButton.current) {
      returnToEditButton.current = false;
      editButton.current.focus({ preventScroll: true });
    }
  }, [editing, record]);
  function select(student: string) {
    go(
      { ...route, selected: student },
      { replace: true, target: student ? 'consult-title' : 'create-student' },
    );
  }
  useLayoutEffect(() => {
    if (!student || list.data || list.error) restore();
  }, [id, student, list.data, list.error, restore]);
  const listTop = useRef(0);
  const frame = {
    full: route.full,
    expand: () => {
      const scroller = document.querySelector<HTMLElement>('.sheet-scroll');
      if (!route.full) listTop.current = scroller ? scroller.scrollTop : window.scrollY;
      go({ ...route, full: !route.full }, { edit: true });
      if (route.full) {
        requestAnimationFrame(() => {
          const nextScroller = document.querySelector<HTMLElement>('.sheet-scroll');
          if (nextScroller) nextScroller.scrollTop = listTop.current;
          else window.scrollTo(0, listTop.current);
        });
      }
    },
    close,
    back: canReturnCrossArea(route)
      ? () => {
          if (requestDraftLeave(() => window.history.back())) window.history.back();
        }
      : undefined,
  };
  if (id === 'new' && !student)
    return (
      <WorkFrame title="상담 작성" {...frame}>
        <StudentChoiceStep prefix={prefix} version={version} select={select} cancel={close} />
      </WorkFrame>
    );
  if (!student || !list.data || (id !== 'new' && !record))
    return (
      <WorkFrame title={id === 'new' ? '상담 작성' : '상담 상세'} {...frame}>
        {student && !list.data && !list.error ? (
          <><span role="status" className="sr-only">상담을 불러오는 중</span><RecordSkeleton /></>
        ) : <State
          title="이 상담을 열 수 없습니다"
          action={list.error ? '다시 시도' : undefined}
          onAction={() => void list.refetch()}
        />}
        {id === 'new' && list.error && (
          <button type="button" className="button" data-focus="consult-title" onClick={() => select('')}>
            학생 변경
          </button>
        )}
      </WorkFrame>
    );
  const subject = list.data.studentName + ' (' + student + ')';
  if (editing || !record)
    return (
      <ConsultationEditor
        path={path}
        id={record?.id ?? newId}
        initial={record}
        list={list.data}
        subject={subject}
        frame={frame}
        changeStudent={id === 'new' ? () => select('') : undefined}
        onCancel={record ? finishEdit : close}
        onDenied={() => void list.refetch()}
        onSaved={async () => {
          if (!record) close();
          await notify(subject + ' · 상담 기록을 저장했습니다.');
          if (record) finishEdit();
        }}
      />
    );
  const owners = list.data.counselors;
  const tagSubject = subject + ' · ' + consultationTitle(record.title, record.body).slice(0, 120);
  return (
    <WorkFrame
      title="상담 상세"
      {...frame}
      action={
        <button ref={editButton} className="button" onClick={() => setEditing(true)}>
          <Pencil size={15} />
          편집
        </button>
      }
    >
      <div className="desk-record-intro">
        <TypeBadge category={record.category} />
        <h3>{consultationTitle(record.title, record.body).slice(0, 120)}</h3>
        <p>
          {subject} <span>·</span> {schoolDayLabel(record.day)} <span>·</span> {record.counselorName}
        </p>
        {canOpenBilling && (
          <RecordLink
            to={{ ...start(route.org, 'billing', true), billingStudent: student, billingPeriod: 'all' }}
            go={go}
            from="consult-billing"
            target="heading"
            className="text-button"
            label={subject + ' 청구 내역 보기'}
          >
            학생 청구 내역 보기
          </RecordLink>
        )}
      </div>
      <section className="desk-record-section">
        <h4>상담 내용</h4>
        <p className="consult-body">{record.body}</p>
      </section>
      <section className="desk-record-section">
        <h4>후속 조치</h4>
        <ConsultationFollowups
          path={path}
          scope={version}
          record={record}
          counselors={owners}
          subject={subject}
        />
      </section>
      <section className="desk-record-section" aria-label="상담 태그">
        <div className="desk-tag-heading">
          <h4>태그</h4>
          <button
            type="button"
            className="button"
            data-focus="detail-tags"
            onClick={(e) => manage({ records: [record], subject: tagSubject }, e.currentTarget)}
          >
            <Tags size={15} aria-hidden />
            태그 관리
          </button>
        </div>
        {record.tags.length ? (
          <ConsultationTagChips record={record} subject={tagSubject} manage={manage} />
        ) : (
          <p className="consult-meta">등록된 태그 없음</p>
        )}
      </section>
      {record.version > 1 && list.data.canReadHistory && (
        <button className="text-button" onClick={() => setHistory(true)}>
          <History size={15} />
          정정 이력
        </button>
      )}
      <DialogLayer value={history ? 'history' : null}>
        {() => (
          <ConsultationHistory
            path={path + '/' + id + '/history'}
            scope={version}
            subject={subject}
            close={() => setHistory(false)}
          />
        )}
      </DialogLayer>
    </WorkFrame>
  );
}
