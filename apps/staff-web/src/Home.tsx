import { ArrowRight, ArrowUpRight, Bell, ChevronRight, FolderOpen, Search } from 'lucide-react';
import { folderName } from '../shared/contracts';
import type { FileItem, Notice, Space } from '../shared/contracts';
import { dateLabel, FileIcon } from './ui';
import { SidebarExpand } from './SidebarControls';

export function Home({
  space,
  openFiles,
  openFile,
  findWork,
  showNotices,
  openNotice,
}: {
  space: Space;
  openFiles: () => void;
  openFile: (file: FileItem, from: string) => void;
  findWork: () => void;
  showNotices: () => void;
  openNotice: (notice: Notice, from: string) => void;
}) {
  const recent = [...space.files].sort((a, b) => b.modified.localeCompare(a.modified));
  const unread = space.notices.filter((n) => !n.read).length;
  return (
    <div className="home">
      <div className="page-heading">
        <div className="list-heading-line">
          <SidebarExpand />
          <div>
            <div className="crumb">
              학원 {space.org} <ChevronRight /> 직원 워크스페이스
            </div>
            <h1 data-focus="heading" tabIndex={-1}>
              업무 목록
            </h1>
          </div>
        </div>
        <button className="button" onClick={findWork} data-focus="work-search">
          <Search size={16} />
          업무 찾기
        </button>
      </div>
      <section className="folder-gateway" aria-labelledby="gateway-title">
        <div className="gateway-body">
          <span className="gateway-icon">
            <FolderOpen size={23} />
          </span>
          <h2 id="gateway-title">공유폴더</h2>
          <p>
            폴더 {space.folders.length}개 <span>·</span> 열람 가능한 파일 {space.files.length}개
          </p>
          <button className="primary" onClick={openFiles}>
            공유폴더 열기 <ArrowRight size={16} />
          </button>
        </div>
        <div className="folder-art" aria-hidden>
          <div className="sheet-back" />
          <div className="sheet-middle" />
          <div className="sheet-front">
            <div className="sheet-corner" />
            <div className="sheet-top">
              <span className="paper-mark" />
              <span>수업 자료</span>
            </div>
            <b>{recent[0]?.name || '공유폴더'}</b>
            <div className="paper-rule" />
            <div className="paper-rule short" />
          </div>
          <div className="folder-lip" />
        </div>
      </section>
      <div className="home-columns">
        <section className="card recent">
          <div className="card-head">
            <h2>최근 수정 자료</h2>
            <button className="text-button" onClick={openFiles}>
              전체 보기 <ArrowUpRight size={15} />
            </button>
          </div>
          <table>
            <thead>
              <tr>
                <th scope="col">파일명</th>
                <th scope="col" className="home-date">
                  수정일
                </th>
              </tr>
            </thead>
            <tbody>
              {recent.slice(0, 5).map((file) => (
                <tr key={file.id}>
                  <td>
                    <button
                      className="file-link"
                      data-focus={'home-' + file.id}
                      onClick={() => openFile(file, 'home-' + file.id)}
                    >
                      <FileIcon kind={file.kind} />
                      <span>
                        <strong>{file.name}</strong>
                        <small>{folderName(space.folders, file.parent)}</small>
                      </span>
                    </button>
                  </td>
                  <td className="home-date">
                    <time dateTime={file.modified}>{dateLabel(file.modified)}</time>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>
              <Bell size={17} />
              알림
            </h2>
            <button className="text-button" data-focus="home-notices" onClick={showNotices}>
              전체 보기 <ArrowUpRight size={15} />
            </button>
          </div>
          <p className="notice-count">
            읽지 않음 <strong>{unread}</strong>
          </p>
          {space.notices.map((n) => (
            <button
              key={n.id}
              className="home-notice"
              data-focus={'home-notice-' + n.id}
              onClick={() => openNotice(n, 'home-notice-' + n.id)}
            >
              <i className={!n.read ? 'unread' : ''} />
              <span>
                <strong>{n.title}</strong>
                <small>{dateLabel(n.date)}</small>
              </span>
              <ChevronRight size={14} />
            </button>
          ))}
        </section>
      </div>
    </div>
  );
}
