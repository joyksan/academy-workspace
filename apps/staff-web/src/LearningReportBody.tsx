import { publishedEvidenceLines } from '../shared/learning-evidence';
import { attendanceLabels } from '../shared/school';
import {
  attendanceSummary,
  markText,
  type ReportSnapshot,
  type ReportItem,
} from '../shared/learning';
import '../app/learning.css';

export function LearningReportBody({
  snapshot,
  version,
  sourceLink,
}: {
  snapshot: ReportSnapshot;
  version?: number;
  sourceLink?: (lesson: string, kind: 'attendance' | 'learning', item?: string) => string;
}) {
  function source(lesson: string, kind: 'attendance' | 'learning', label: string, item?: string) {
    return sourceLink ? <a href={sourceLink(lesson, kind, item)}>{label}</a> : label;
  }
  function marks(kind: ReportItem['kind']) {
    const rows = snapshot.items.filter((row) => row.kind === kind);
    return rows.length ? (
      <ol className="learning-lines">
        {rows.map((row) => (
          <li key={row.id}>
            <div>
              {source(row.lesson, 'learning', row.title, row.id)}{' '}
              <small>
                {row.day} · {row.className} · v{row.version}
              </small>
            </div>
            <strong>{markText(row)}</strong>
            {row.evidence ? (
              publishedEvidenceLines(kind, row.evidence, row.attempt ?? 1).map((line, index) => (
                <p key={index}>{line}</p>
              ))
            ) : (row.attempt ?? 1) > 1 ? (
              <p>{row.attempt}차 응시</p>
            ) : null}
            {row.comment && (
              <p>
                {row.author} · {row.comment}
              </p>
            )}
          </li>
        ))}
      </ol>
    ) : (
      <p className="empty-line">미기록</p>
    );
  }
  return (
    <article className="learning-report" aria-label="학습 리포트 본문">
      <header>
        <h2>
          {snapshot.name} · {snapshot.period === 'week' ? '주간' : '월간'} 학습 리포트
        </h2>
        <p>
          {snapshot.student} · {snapshot.start} ~ {snapshot.end} ·{' '}
          {version ? version + '판' : '초안'}
        </p>
      </header>
      <section>
        <h3>출결 · {snapshot.lessons.length}회</h3>
        <p>{attendanceSummary(snapshot.lessons)}</p>
        <ol className="learning-lines">
          {snapshot.lessons.map((row) => (
            <li key={row.lesson}>
              <div>
                {source(row.lesson, 'attendance', row.className)}
                <small>
                  {row.day} · {row.startsAt} · v{row.version}
                </small>
              </div>
              <strong>{row.status ? attendanceLabels[row.status] : '미기록'}</strong>
            </li>
          ))}
        </ol>
      </section>
      <section>
        <h3>평가 기록</h3>
        {marks('assessment')}
      </section>
      <section>
        <h3>과제 수행</h3>
        {marks('assignment')}
      </section>
    </article>
  );
}
