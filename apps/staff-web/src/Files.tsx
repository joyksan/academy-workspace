import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useReactTable, getCoreRowModel, getSortedRowModel } from '@tanstack/react-table';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowDown, ArrowLeft, ArrowUp, ChevronRight, ExternalLink, Filter, X } from 'lucide-react';
import { useSheetHorizontalAnchor } from './useSheetHorizontalAnchor';
import { StaffSearchField } from './StaffSearchField';
import type { FileItem, Kind, Original, Space } from '../shared/contracts';
import { folderName, parents } from '../shared/contracts';
import type { Navigate, Route, Sort } from './navigation';
import { canReturnCrossArea, urlFor } from './navigation';
import { useResource } from './api';
import { DataSheet, SheetFillerCell, type DataSheetColumn } from './DataSheet';
import { PageHeading } from './PageHeading';
import { ListSkeleton, RecordSkeleton } from './ListLoading';
import { StaffSelect } from './StaffSelect';
import { StaffPopover } from './StaffPopover';
import { dateLabel, FileIcon, State } from './ui';

type Entry = { id: string; name: string; parent: string; kind: Kind | 'folder'; modified: string };
const kinds: Kind[] = ['PDF', 'CSV', 'TXT'];
const names = new Intl.Collator('ko', { numeric: true });
const columns: ColumnDef<Entry>[] = [
  { accessorKey: 'name', sortingFn: (a, b) => names.compare(a.original.name, b.original.name) },
  { accessorKey: 'modified', sortingFn: (a, b) => a.original.modified.localeCompare(b.original.modified) },
];
function FileWorkspace({ open, identity = '', children }: { open: boolean; identity?: string; children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  useSheetHorizontalAnchor(host, identity);
  return (
    <div className="school-page sheet-page">
      <PageHeading title="공유폴더" status={<span className="access-label">읽기 전용</span>} />
      <div ref={host} className={'files-page' + (open ? ' with-reader' : '')} data-master-detail="files" data-detail-open={open}>
        {children}
      </div>
    </div>
  );
}

export function PendingFiles({ open, label }: { open: boolean; label: string }) {
  return (
    <FileWorkspace open={open}>
      <div className="files-list sheet-surface" data-split-pane="list" aria-busy="true"><ListSkeleton /></div>
      {open && <div className="reader" data-split-pane="detail" aria-busy="true"><RecordSkeleton /></div>}
      <span className="sr-only" role="status">{label}</span>
    </FileWorkspace>
  );
}

export function Files({
  space,
  route,
  go,
  close,
  restore,
  version,
  refresh,
}: {
  space: Space;
  route: Route;
  go: Navigate;
  close: (removed?: boolean) => void;
  restore: () => void;
  version: string;
  refresh: () => void;
}) {
  const [filters, setFilters] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  function closeFilters(restoreFocus: boolean) {
    setFilters(false);
    if (restoreFocus) filterButton.current?.focus({ preventScroll: true });
  }
  const [draftTypes, setTypes] = useState<Kind[]>([]);
  const [draftParents, setParents] = useState<string[]>([]);
  const searchMode = !!(route.q.trim() || route.types.length || route.parents.length);
  const currentFolder = space.folders.find((f) => f.id === route.folder);
  const currentPath = parents(space.folders, route.folder);
  const update = (patch: Partial<Route>) => go({ ...route, ...patch, file: '' }, { edit: true });
  const folder = (id: string, from = 'heading') =>
    go({ ...route, folder: id, q: '', parents: [], types: [], file: '' }, { from });
  const showFilters = () => {
    setTypes(route.types);
    setParents(route.parents);
    setFilters(true);
  };
  const filtered = useMemo<Entry[]>(() => {
    if (route.folder && !currentFolder) return [];
    const q = route.q.trim().normalize('NFC').toLocaleLowerCase();
    const files = space.files.filter(
      (f) =>
        (searchMode || f.parent === route.folder) &&
        f.name.normalize('NFC').toLocaleLowerCase().includes(q) &&
        (!route.types.length || route.types.includes(f.kind)) &&
        (!route.parents.length || route.parents.includes(f.parent)),
    );
    const dirs: Entry[] = searchMode
      ? []
      : space.folders
          .filter((f) => f.parent === route.folder)
          .map((f) => ({ ...f, kind: 'folder' as const, modified: '' }));
    return [...dirs, ...files];
  }, [space, route, currentFolder, searchMode]);
  const byName = route.sort === 'name' || route.sort === 'name-desc';
  const sorting = useMemo(
    () => [{ id: byName ? 'name' : 'modified', desc: route.sort === 'name-desc' || route.sort === 'newest' }],
    [byName, route.sort],
  );
  const table = useReactTable({
    data: filtered,
    columns,
    getRowId: (r) => r.id,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    autoResetPageIndex: false,
    state: { sorting },
  });
  const currentTimeSort = route.sort === 'newest' ? 'oldest' : 'newest';
  const selectFile = (e: React.MouseEvent, file: Entry) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (file.kind === 'folder') folder(file.id, 'row-' + file.id);
    else go({ ...route, file: file.id }, { from: 'row-' + file.id, replace: !!route.file });
  };
  const displayFile = space.files.find((f) => f.id === route.file);
  useLayoutEffect(() => {
    if (!route.file) restore();
  }, [route, space, restore]);
  const fileColumns: DataSheetColumn[] = [
    {
      key: 'name',
      label: '이름',
      width: 360,
      sticky: 'primary',
      ariaSort: byName ? (route.sort === 'name' ? 'ascending' : 'descending') : 'none',
      headerContent: (
        <button onClick={() => update({ sort: route.sort === 'name' ? 'name-desc' : 'name' })}>
          이름 {byName && (route.sort === 'name' ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}
        </button>
      ),
    },
    { key: 'type', label: '유형', width: 88, className: 'type-col' },
    {
      key: 'modified',
      label: '수정일',
      width: 136,
      align: 'end',
      className: 'date-col',
      ariaSort: !byName ? (route.sort === 'newest' ? 'descending' : 'ascending') : 'none',
      headerContent: (
        <button onClick={() => update({ sort: currentTimeSort })}>수정일</button>
      ),
    },
  ];
  const emptyMessage = filtered.length === 0 ? (
    <State
      kind={route.folder && !currentFolder ? 'denied' : 'empty'}
      title={
        route.folder && !currentFolder
          ? '폴더를 볼 수 없습니다'
          : searchMode
            ? '검색 결과가 없습니다'
            : '비어 있는 폴더입니다'
      }
      action={searchMode ? '검색 조건 수정' : '상위 폴더로'}
      onAction={() => {
        if (searchMode) {
          update({ q: '', types: [], parents: [] });
          document.querySelector<HTMLElement>('[data-focus="file-search"]')?.focus();
        } else folder(currentFolder?.parent || '');
      }}
    />
  ) : null;
  return (
    <FileWorkspace open={!!route.file} identity={route.org + '/' + route.folder}>
      <div className="files-list" data-split-pane="list">
        <div className="files-surface sheet-surface">
          <nav className="breadcrumbs" aria-label="폴더 경로">
            <button onClick={() => folder('')}>공유폴더</button>
            {currentPath.map((f) => (
              <span key={f.id}>
                <ChevronRight size={13} />
                <button onClick={() => folder(f.id)}>{f.name}</button>
              </span>
            ))}
          </nav>
          <div className="tools" data-toolbar-controls>
            <StaffSearchField
              variant="files"
              name="filename"
              focusKey="file-search"
              label="파일명 검색"
              placeholder="전체 폴더에서 파일명 검색"
              value={route.q}
              onChange={(q) => update({ q })}
            />
            <button
              type="button"
              ref={filterButton}
              className="button"
              data-focus="filters"
              aria-haspopup="dialog"
              aria-expanded={filters}
              aria-controls={filters ? 'files-filter-panel' : undefined}
              onClick={() => (filters ? closeFilters(true) : showFilters())}
            >
              <Filter size={16} aria-hidden />
              필터
            </button>
            {filters && (
              <StaffPopover
                id="files-filter-panel"
                label="파일 필터"
                anchor={filterButton}
                dismiss={closeFilters}
              >
                <form
                  className="desk-filter-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    closeFilters(true);
                    update({ types: draftTypes, parents: draftParents });
                  }}
                >
                  <h2>파일 필터</h2>
                  <div className="file-filter-options">
                    <div className="filter-field" role="group" aria-labelledby="file-filter-types">
                      <span id="file-filter-types">파일 유형</span>
                      <div className="file-type-options">
                        {kinds.map((k) => (
                          <label className="check" key={k}>
                            <input
                              name="file-type"
                              type="checkbox"
                              checked={draftTypes.includes(k)}
                              onChange={(e) =>
                                setTypes(
                                  e.target.checked ? [...draftTypes, k] : draftTypes.filter((i) => i !== k),
                                )
                              }
                            />
                            {k}
                          </label>
                        ))}
                      </div>
                    </div>
                    <div className="filter-field" role="group" aria-labelledby="file-filter-folders">
                      <span id="file-filter-folders">상위 폴더</span>
                      <div>
                        {space.folders.map((f) => (
                          <label className="check" key={f.id}>
                            <input
                              name="parent-folder"
                              type="checkbox"
                              checked={draftParents.includes(f.id)}
                              onChange={(e) =>
                                setParents(
                                  e.target.checked
                                    ? [...draftParents, f.id]
                                    : draftParents.filter((i) => i !== f.id),
                                )
                              }
                            />
                            {folderName(space.folders, f.id)}
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="desk-actions">
                    <button type="button" className="button" onClick={() => closeFilters(true)}>
                      취소
                    </button>
                    <button type="submit" className="primary">
                      필터 적용
                    </button>
                  </div>
                </form>
              </StaffPopover>
            )}
          </div>
          <div className="list-summary">
            <span aria-live="polite">
              <span className="file-count-label">{searchMode ? '검색 결과' : '폴더 항목'} </span>
              <b>{filtered.length}</b>개
            </span>
            {route.types.length + route.parents.length > 0 && (
              <div className="chips filter-chips" role="group" aria-label="적용한 파일 필터">
                {[...route.types, ...route.parents].map((id) => {
                  const label = space.folders.find((f) => f.id === id)?.name || id;
                  return (
                    <button
                      key={id}
                      title={label}
                      aria-label={label + ' 조건 제거'}
                      onClick={() => {
                        update({
                          types: route.types.filter((t) => t !== id),
                          parents: route.parents.filter((p) => p !== id),
                        });
                        document.querySelector<HTMLElement>('[data-focus="filters"]')?.focus();
                      }}
                    >
                      <span>{label}</span>
                      <X size={12} />
                    </button>
                  );
                })}
                <button
                  onClick={() => {
                    update({ types: [], parents: [] });
                    document.querySelector<HTMLElement>('[data-focus="filters"]')?.focus();
                  }}
                >
                  조건 모두 해제
                </button>
              </div>
            )}
            <div className="select-label" data-toolbar-controls>
              정렬
              <StaffSelect
                name="sort"
                label="자료 정렬"
                value={route.sort}
                onChange={(value) => update({ sort: value as Sort })}
                options={[
                  { value: 'name', label: '이름 오름차순' },
                  { value: 'name-desc', label: '이름 내림차순' },
                  { value: 'newest', label: '최근 수정순' },
                  { value: 'oldest', label: '오래된 수정순' },
                ]}
              />
            </div>
          </div>
          <DataSheet
            columns={fileColumns}
            tableClassName="files-table"
            tableLabel="공유폴더 자료 목록"
            afterTable={emptyMessage}
          >
            {table.getRowModel().rows.map(({ original: item }) => (
              <tr key={item.id} className={route.file === item.id ? 'selected' : ''}>
                <td className="sheet-sticky-primary">
                  <a
                    className="file-link"
                    data-focus={'row-' + item.id}
                    aria-current={route.file === item.id ? 'true' : undefined}
                    href={urlFor(
                      item.kind === 'folder'
                        ? { ...route, folder: item.id, file: '', q: '', types: [], parents: [] }
                        : { ...route, file: item.id },
                    )}
                    onClick={(e) => selectFile(e, item)}
                  >
                    <FileIcon kind={item.kind} small />
                    <span>
                      <strong>{item.name}</strong>{' '}
                      <small>{folderName(space.folders, item.parent)}</small>
                    </span>
                  </a>
                </td>
                <td className="type-col">
                  <span className={'kind-tag ' + item.kind.toLowerCase()}>
                    {item.kind === 'folder' ? '폴더' : item.kind}
                  </span>
                </td>
                <td className="date-col sheet-align-end">{item.modified ? dateLabel(item.modified) : '—'}</td>
                <SheetFillerCell />
              </tr>
            ))}
          </DataSheet>
        </div>
      </div>
      {route.file && (
        <Reader
          key={route.org + route.file}
          org={route.org}
          id={route.file}
          file={displayFile}
          space={space}
          version={version}
          close={close}
          canBack={canReturnCrossArea(route)}
          back={() => history.back()}
          folder={folder}
          restore={restore}
          refresh={refresh}
        />
      )}
    </FileWorkspace>
  );
}

function Reader({
  org,
  id,
  file,
  space,
  version,
  close,
  canBack,
  back,
  folder,
  restore,
  refresh,
}: {
  org: string;
  id: string;
  file?: FileItem;
  space: Space;
  version: string;
  close: (removed?: boolean) => void;
  canBack: boolean;
  back: () => void;
  folder: (id: string) => void;
  restore: () => void;
  refresh: () => void;
}) {
  const [attempt, retry] = useState(0);
  const path = '/w/' + org + '/files/' + encodeURIComponent(id);
  const { data, error } = useResource<Original>(file ? path + '/reader' : null, version + '-' + attempt);
  useLayoutEffect(() => {
    restore();
  }, [restore, file, id, data, error]);
  return (
    <section className="reader card" aria-label="원문" data-split-pane="detail">
      <div className="reader-top">
        <h2 tabIndex={-1} data-focus="reader">
          {file && error?.status !== 404 ? file.name : '자료 열람'}
        </h2>
        <button
          className="icon-button"
          title="원문 닫기"
          aria-label="원문 닫기"
          onClick={() => close(!file || error?.status === 404)}
        >
          <X size={18} />
        </button>
      </div>
      {!file || error?.status === 404 ? (
        <State
          title="자료를 볼 수 없습니다"
          action="목록으로"
          onAction={() => {
            close(true);
            refresh();
          }}
        />
      ) : error ? (
        <State kind="error" title="원문을 불러오지 못했습니다" action="다시 시도" onAction={() => retry((a) => a + 1)} />
      ) : !data ? (
        <>
          <span role="status" className="list-load-status">원문을 읽는 중</span>
          <div aria-busy="true"><RecordSkeleton /></div>
        </>
      ) : (
        <>
          <button className="reader-path" onClick={() => folder(file.parent)}>
            <FileIcon kind="folder" small />
            {folderName(space.folders, file.parent)}
            <ChevronRight size={14} />
          </button>
          <div className="doc-meta">
            <span>{file.kind}</span>
            <time dateTime={file.modified}>수정 {dateLabel(file.modified, true)}</time>
          </div>
          <div className="paper" lang={file.kind === 'PDF' ? 'en' : 'ko'}>
            <h3>{data.title}</h3>
            {file.kind === 'CSV' ? (
              <pre>{data.paragraphs.join('\n')}</pre>
            ) : (
              data.paragraphs.map((p, i) => <p key={i}>{p}</p>)
            )}
          </div>
          <div className="reader-actions">
            {canBack && (
              <button className="text-button" onClick={back}>
                <ArrowLeft size={15} />
                돌아가기
              </button>
            )}
            <a className="button" target="_blank" rel="noreferrer" href={'/api' + path + '/original'}>
              원본 파일 열기 <ExternalLink size={14} />
            </a>
          </div>
        </>
      )}
    </section>
  );
}
