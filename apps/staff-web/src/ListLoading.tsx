export function ListLoadStatus({ fetching, ready }: { fetching: boolean; ready: boolean }) {
  return (
    <span className="list-load-status" role="status" aria-atomic="true">
      {fetching ? (ready ? '업데이트 중' : '불러오는 중') : ''}
    </span>
  );
}

export function ListSkeleton() {
  return (
    <div className="list-skeleton" aria-hidden="true">
      {[0, 1, 2].map((row) => (
        <div className="list-skeleton-row" key={row}>
          <i />
          <i />
          <i />
        </div>
      ))}
    </div>
  );
}

export function SkeletonLine() {
  return <span className="record-skeleton-line" aria-hidden="true">{'\u00a0'}</span>;
}

export function RecordSkeleton() {
  return (
    <div className="record-skeleton" aria-hidden="true">
      <SkeletonLine />
      <h3><SkeletonLine /></h3>
      <div className="record-skeleton-section"><SkeletonLine /><p><SkeletonLine /></p></div>
    </div>
  );
}
