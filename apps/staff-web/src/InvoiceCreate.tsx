import { RecordSkeleton } from './ListLoading';
import { useLayoutEffect, useState } from 'react';
import type { BillingView } from '../shared/billing';
import { isAccessDenied, useResource } from './api';
import { BillingEditor } from './BillingEditor';
import { closeWork, StudentChoiceStep, type WorkProps } from './WorkList';
import { State } from './ui';

export function InvoiceCreate({ prefix, version, route, go, restore, notify }: WorkProps) {
  const { selected } = route;
  const path = prefix + '/students/' + encodeURIComponent(selected) + '/billing';
  const { data, error, refetch } = useResource<BillingView>(selected ? path : null, version);
  const [id] = useState(() => crypto.randomUUID());
  const leave = () => closeWork(route, go);
  function select(student: string) {
    go({ ...route, selected: student }, { replace: true, target: student ? 'issue-title' : 'create-student' });
  }
  useLayoutEffect(() => {
    if (!selected || data || error) restore();
  }, [selected, data, error, restore]);
  return (
    <div className="invoice-create-body">
      {!selected ? (
        <StudentChoiceStep prefix={prefix} version={version} select={select} cancel={leave} />
      ) : !data && !error ? (
        <><span role="status" className="sr-only">청구를 불러오는 중</span><RecordSkeleton /></>
      ) : !data ? (
        <State
          title={
            isAccessDenied(error)
              ? '이 학생의 청구를 열 수 없습니다'
              : '청구 조회에 실패했습니다'
          }
          action={error ? '다시 시도' : undefined}
          onAction={() => void refetch()}
        />
      ) : (
        <BillingEditor
          path={path}
          subject={data.studentName + ' (' + selected + ')'}
          org={route.org}
          student={selected}
          action="issue"
          id={id}
          invoice={null}
          data={data}
          changeStudent={() => select('')}
          close={leave}
          refresh={() => void refetch()}
          denied={leave}
          saved={async (message) => {
            go({ ...route, record: id, full: false }, { replace: true, target: 'work-detail' });
            await notify(message);
          }}
        />
      )}
      {selected && !data && (
        <div className="consult-actions">
          {selected && error && (
            <button className="button" data-focus="issue-title" onClick={() => select('')}>
              학생 변경
            </button>
          )}
          <button className="button" onClick={leave}>
            취소
          </button>
        </div>
      )}
    </div>
  );
}
