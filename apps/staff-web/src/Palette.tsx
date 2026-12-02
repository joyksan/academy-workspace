import { useEffect, useRef, useState } from 'react';
import {
  CornerDownLeft,
  FileSearch,
  LayoutGrid,
  MessageSquareText,
  ReceiptText,
  Search,
  SunMoon,
  UserRound,
} from 'lucide-react';
import { folderName } from '../shared/contracts';
import type { Area, FileItem, Space, UnifiedSearchResult } from '../shared/contracts';
import { useResource } from './api';
import { FileIcon, Modal, State } from './ui';
import { workspaceAreaName, workspaceDestinations } from './workspaceDestinations';

interface Result {
  key: string;
  group: string;
  name: string;
  detail?: string;
  icon: React.ReactNode;
  run: () => void;
}
export function Palette({
  scope,
  space,
  version,
  close,
  openArea,
  openFile,
  profile,
  school,
  operator,
  openStudent,
  openConsultation,
  openInvoice,
}: {
  scope: 'all' | 'work';
  space: Space;
  version: string;
  close: () => void;
  openArea: (area: Area, section?: string) => void;
  openFile: (id: string) => void;
  profile: () => void;
  school: boolean;
  operator: boolean;
  openStudent: (id: string) => void;
  openConsultation?: (student: string, id: string) => void;
  openInvoice?: (student: string, id: string) => void;
}) {
  const [q, setQ] = useState('');
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const composing = useRef(false);
  const query = q.trim().toLocaleLowerCase();
  const { data: files, error } = useResource<FileItem[]>(
    scope === 'all' && !school ? '/w/' + space.org + '/search?q=' + encodeURIComponent(query) : null,
    version + '-' + attempt,
  );
  const unified = useResource<UnifiedSearchResult>(
    scope === 'all' && school && query
      ? '/school/' + space.org + '/search?q=' + encodeURIComponent(query)
      : null,
    version + '-' + attempt,
  );
  const result: Result[] = [];
  const matches = (name: string) => name.toLocaleLowerCase().replace(/[\s·]+/g, '').includes(query.replace(/[\s·]+/g, ''));
  for (const id of space.areas) {
    const destinations = workspaceDestinations(id, school, operator);
    if (destinations) {
      for (const { section, name, Icon } of destinations) {
        if (matches(name)) result.push({
          key: id + '/' + section, group: '업무', name, icon: <Icon size={17} aria-hidden />,
          run: () => openArea(id, section),
        });
      }
      continue;
    }
    const name = workspaceAreaName(id, !!space.assignedExams && !space.areas.includes('consultations'));
    if (matches(name)) result.push({
      key: id, group: '업무', name, icon: <LayoutGrid size={17} aria-hidden />,
      run: () => openArea(id),
    });
  }
  if (scope === 'all') {
    for (const student of unified.data?.students ?? [])
      result.push({
        key: 'student-' + student.id,
        group: '학생',
        name: student.name,
        detail: [student.id, student.campus, ...student.classes].join(' · '),
        icon: <UserRound size={17} />,
        run: () => openStudent(student.id),
      });
    for (const consultation of unified.data?.consultations ?? [])
      result.push({
        key: 'consultation-' + consultation.id,
        group: '상담',
        name: consultation.title,
        detail: [consultation.studentName, consultation.day, consultation.category].filter(Boolean).join(' · '),
        icon: <MessageSquareText size={16} />,
        run: () => openConsultation?.(consultation.student, consultation.id),
      });
    for (const invoice of unified.data?.invoices ?? [])
      result.push({
        key: 'invoice-' + invoice.id,
        group: '청구',
        name: invoice.title,
        detail: [invoice.studentName, invoice.amount.toLocaleString('ko-KR') + '원', invoice.day]
          .filter(Boolean)
          .join(' · '),
        icon: <ReceiptText size={16} />,
        run: () => openInvoice?.(invoice.student, invoice.id),
      });
    for (const file of files ?? [])
      result.push({
        key: file.id,
        group: '자료',
        name: file.name,
        detail: folderName(space.folders, file.parent),
        icon: <FileIcon kind={file.kind} small />,
        run: () => openFile(file.id),
      });
    if ('테마 설정 열기'.includes(query))
      result.push({
        key: 'theme',
        group: '명령',
        name: '테마 설정 열기',
        icon: <SunMoon size={16} />,
        run: profile,
      });
  }
  const active = Math.min(index, Math.max(result.length - 1, 0));
  useEffect(() => {
    document.getElementById('choice-' + active)?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  return (
    <Modal dismissOnBackdrop closePlacement="header" title={scope === 'work' ? '업무 찾기' : '전체 검색'} onClose={close} className="palette-dialog">
      <label className="staff-search palette-search">
        <Search className="search-glyph" size={19} aria-hidden />
        <input
          name="global-search"
          data-initial
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls="choices"
          aria-activedescendant={result[active] ? 'choice-' + active : undefined}
          aria-label={scope === 'work' ? '업무명' : '검색어'}
          placeholder={
            scope === 'work'
              ? '업무 이름 검색'
              : school
                ? '학생, 상담, 청구, 업무 검색'
                : '업무, 파일명, 명령 검색'
          }
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setIndex(0);
          }}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
          onKeyDown={(e) => {
            if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setIndex(Math.max(0, Math.min(result.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1))));
            }
            if (e.key === 'Enter' && result[active]) {
              e.preventDefault();
              result[active].run();
            }
          }}
        />
      </label>
      <div role="listbox" aria-label="검색 결과" id="choices" className="palette-list">
        {['업무', '학생', '상담', '청구', '자료', '명령'].map((group) => {
          const options = result.filter((row) => row.group === group);
          return (
            options.length > 0 && (
              <div key={group} role="group" aria-label={group}>
                <div className="group-name" aria-hidden>
                  {group}
                </div>
                {options.map((row) => {
                  const i = result.indexOf(row);
                  return (
                    <button
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={i === active}
                      id={'choice-' + i}
                      key={row.key}
                      onClick={row.run}
                      onMouseMove={() => setIndex(i)}
                    >
                      {row.icon}
                      <span>
                        {row.name}
                        {row.detail && <small>{row.detail}</small>}
                      </span>
                      {i === active && <CornerDownLeft size={15} />}
                    </button>
                  );
                })}
              </div>
            )
          );
        })}
      </div>
      {scope === 'all' && ((!school && !files && !error) || unified.loading) && (
        <State title="검색 중" loading />
      )}
      {(error || unified.error) && (
        <State
          title="검색을 마치지 못했습니다"
          action="다시 시도"
          onAction={() => setAttempt((a) => a + 1)}
        />
      )}
      {!result.length && (scope === 'work' || files || (school && unified.data)) && (
        <div className="palette-empty" role="status">
          <FileSearch />
          검색 결과가 없습니다
        </div>
      )}
    </Modal>
  );
}
