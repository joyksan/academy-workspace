import { GraduationCap } from 'lucide-react';
import type { StudentDetail } from '../shared/school';
import { SkeletonLine } from './ListLoading';

export function StudentIdentity({ student }: { student?: StudentDetail }) {
  return (
    <header className="student-identity" aria-hidden={!student || undefined}>
      <div className="student-title">
        <span className="student-avatar big"><GraduationCap size={18} aria-hidden /></span>
        <div>
          <small>{student ? student.id + ' · ' + student.campus : <SkeletonLine />}</small>
          <h2 tabIndex={student ? -1 : undefined} data-focus={student ? 'student-heading' : undefined}>
            {student?.name ?? <SkeletonLine />}
          </h2>
        </div>
      </div>
      <section>
        <h3>수강 반</h3>
        <div className="course-tags">
          {!student ? <span><SkeletonLine /></span> : student.classes.length ? (
            student.classes.map((course) => <span key={course}>{course}</span>)
          ) : <small>현재 수강 중인 반이 없습니다.</small>}
        </div>
      </section>
    </header>
  );
}
