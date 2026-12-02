import { useState } from 'react';
import { StaffMonthPicker } from './StaffMonthPicker';
import { seoulDay } from '../shared/school';
import { won } from '../shared/billing';
import { useResource } from './api';
import { useStaffCommand } from './useStaffCommand';
import { downloadStaffFile } from './SelectionExport';
import styles from './PortalCertificates.module.css';

export function PortalCertificates({ base, revision }: { base: string; revision: string }) {
  const [month, setMonth] = useState(seoulDay().slice(0, 7));
  return (
    <section className={`card portal-card ${styles.certificate}`}>
      <h2>납입증명서</h2>
      <div className={styles.month}>
        <span aria-hidden="true">납입 월</span>
        <StaffMonthPicker label="납입 월" value={month} onChange={setMonth} />
      </div>
      <CertificatePeriod key={base + month + revision} {...{ base, month, revision }} />
    </section>
  );
}
function CertificatePeriod({
  base,
  month,
  revision,
}: {
  base: string;
  month: string;
  revision: string;
}) {
  const path = base + '/certificates';
  const list = useResource<{ id: string; version: number; total: string; at: string }[]>(
    path + '?month=' + month,
    revision,
  );
  const req = useStaffCommand(() => void list.refetch());
  const [problem, setProblem] = useState('');
  return (
    <>
      <button
        className={`button ${styles.issue}`}
        aria-label={req.uncertain ? '발급 결과 확인' : '이 달 납입증명서 발급'}
        disabled={!list.data || req.busy}
        onClick={() =>
          void req.run(path + '/commands/', { month }, true, () => {
            void list.refetch();
          })
        }
      >
        {req.uncertain ? '발급 결과 확인' : '증명서 발급'}
      </button>
      <div className={styles.history}>
        {list.error ? (
          <p role="alert">
            증명서를 조회할 수 없습니다. <button onClick={() => void list.refetch()}>다시 조회</button>
          </p>
        ) : !list.data ? (
          <p role="status">발급 내역을 확인하는 중</p>
        ) : list.data.length ? (
          <ul className="portal-list">
            {list.data.map((i) => (
              <li key={i.id}>
                <div>
                  <strong>
                    {month} 납입증명서 · {i.version}판
                  </strong>
                  <span>순납입액 {won(Number(i.total))}</span>
                </div>
                <button
                  className="button"
                  onClick={() => {
                    setProblem('');
                    void downloadStaffFile(
                      path + '/' + i.id + '/pdf',
                      '납입증명서-' + month + '-' + i.version + '.pdf',
                      {},
                    ).catch(() => {
                      setProblem(
                        '증명서를 내려받을 수 없습니다. 자녀 연결과 발급 내역을 다시 확인하세요.',
                      );
                      void list.refetch();
                    });
                  }}
                >
                  PDF 받기
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p>이 달에 발급한 납입증명서가 없습니다.</p>
        )}
        {(problem || req.error) && <p role="alert">{problem || req.error}</p>}
      </div>
    </>
  );
}
