import type { AttendanceStatus } from './school.ts';

export type MakeupMode = 'session' | 'materials';
export type MakeupStatus = 'planned' | 'completed' | 'cancelled';

export interface MakeupInput {
  mode: MakeupMode;
  status: MakeupStatus;
  targetLesson: string | null;
  note: string;
  expected: number;
}

export interface MakeupRow {
  student: string;
  name: string;
  absenceStatus: AttendanceStatus;
  mode: MakeupMode | null;
  status: MakeupStatus | null;
  targetLesson: string | null;
  note: string;
  version: number;
}

export interface MakeupTarget {
  id: string;
  className: string;
  day: string;
  startsAt: string;
  room: string;
  capacity: number;
  booked: number;
}

export interface MakeupBoard {
  lessonId: string;
  lessonName: string;
  day: string;
  startsAt: string;
  rows: MakeupRow[];
  targets: MakeupTarget[];
}

export interface MakeupRevision {
  version: number;
  mode: MakeupMode;
  status: MakeupStatus;
  targetLesson: string | null;
  note: string;
  actorName: string;
  at: string;
}
