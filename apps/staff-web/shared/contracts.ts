export type Org = string;
export const isOrgId = (value: string): boolean => /^[A-Za-z0-9_-]{1,24}$/.test(value);
export type Actor = 'M1' | 'T1';
export type Kind = 'PDF' | 'CSV' | 'TXT';
export const schoolAreas = [
  'work',
  'chat',
  'students',
  'attendance',
  'consultations',
  'admissions',
  'learning',
  'reports',
  'settlements',
  'statements',
  'personnel',
  'billing',
  'settings',
  'inventory',
  'shuttle',
] as const;
export type Area = (typeof schoolAreas)[number] | 'files';
export type DemoCase = 'move' | 'revoke' | 'fail-list' | 'reset';

export interface Session {
  actor: Actor;
  name: string;
  org: Org;
  memberships: { id: Org; name: string; role: string }[];
}
export interface SchoolSessionResponse {
  session: Session | null;
  showFilePreview: boolean;
}
export interface Folder {
  id: string;
  name: string;
  parent: string;
}
export interface FileItem {
  id: string;
  name: string;
  parent: string;
  kind: Kind;
  modified: string;
}
export interface Original {
  file: FileItem;
  title: string;
  paragraphs: string[];
}
export interface Notice {
  id: string;
  title: string;
  file: string | null;
  date: string;
  read: boolean;
  kind?: 'consultation' | 'attendance' | 'billing' | 'system';
  targetArea?: Area;
  targetStudent?: string | null;
  targetId?: string | null;
}
export interface UnifiedSearchResult {
  students: { id: string; name: string; campus: string; classes: string[] }[];
  consultations: { id: string; student: string; studentName: string; day: string; title: string; category: string }[];
  invoices: { id: string; student: string; studentName: string; title: string; amount: number; day: string }[];
}
export interface SavedView {
  id: string;
  org: Org;
  area: 'students' | 'attendance' | 'consultations' | 'billing';
  name: string;
  scope: 'private' | 'org';
  owner: string;
  query: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}
export interface Space {
  org: Org;
  assignedExams?: boolean;
  areas: Area[];
  folders: Folder[];
  files: FileItem[];
  notices: Notice[];
}

export const areas = {
  work: { name: '업무 목록' },
  chat: { name: '새 대화' },
  files: { name: '공유폴더' },
  students: { name: '학생' },
  attendance: { name: '수업별 출결' },
  consultations: { name: '상담' },
  learning: { name: '평가·과제' },
  reports: { name: '학습 리포트' },
  settlements: { name: '강사 정산' },
  statements: { name: '내 정산 명세' },
  personnel: { name: '근태·휴가·지출' },
  admissions: { name: '입학 문의' },
  settings: { name: '학원 설정' },
  billing: { name: '청구·수납' },
  inventory: { name: '교재 재고' },
  shuttle: { name: '셔틀 운행' },
} satisfies Record<Area, { name: string }>;

export function parents(folders: Folder[], id: string): Folder[] {
  const path: Folder[] = [];
  let folder = folders.find((item) => item.id === id);
  while (folder && !path.includes(folder)) {
    path.unshift(folder);
    folder = folders.find((item) => item.id === folder!.parent);
  }
  return path;
}

export function folderName(folders: Folder[], id: string) {
  return (
    parents(folders, id)
      .map((item) => item.name)
      .join(' / ') || '공유폴더'
  );
}

export interface AuditEntry {
  id: string;
  at: string;
  actor: string;
  entity: 'files' | 'grants' | 'reads' | 'originals';
  operation: string;
  target: string;
  before_value: Record<string, unknown> | null;
  after_value: Record<string, unknown> | null;
  request_id: string;
}
