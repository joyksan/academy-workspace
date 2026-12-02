export interface ScheduleClass {
  id: string;
  name: string;
  campus: string;
  teachers: { id: string; name: string }[];
}

export interface ScheduledLesson {
  id: string;
  classId: string;
  className: string;
  campus: string;
  kind: '정규' | '보강';
  makeupCapacity: number | null;
  day: string;
  startsAt: string;
  endsAt: string | null;
  teacherId: string | null;
  teacherName: string | null;
  room: string | null;
  version: number;
  locked: boolean;
  seriesName: string | null;
  cancelledAt: string | null;
  dispositionReason: string | null;
  dispositionActor: string | null;
  replacement: { id: string; day: string } | null;
  replaces: { id: string; day: string } | null;
}

export type ScheduleRoom = {
  id: string; campus: string; name: string; kind: 'classroom' | 'study' | 'shared'; capacity: number;
  displayName:string|null; labelVersion:number; labelNote:string|null;
};
export interface LessonScheduleBoard {
  day: string;
  classes: ScheduleClass[];
  lessons: ScheduledLesson[];
  roomRegistry?: { rooms: ScheduleRoom[]; more: boolean };
  roomBlocks?: ScheduleRoomBlock[];
}

export interface LessonScheduleInput {
  makeupCapacity?: number;
  lessonId: string | null;
  classId: string;
  day: string;
  startsAt: string;
  endsAt: string;
  teacherId: string;
  room: string;
  reason: string;
  expected: number;
}

export interface LessonScheduleResult {
  id: string;
  version: number;
}

export type LessonScheduleSlot = Pick<
  ScheduledLesson,
  'day' | 'startsAt' | 'endsAt' | 'teacherId' | 'teacherName' | 'room'
>;

export interface LessonScheduleChange {
  version: number;
  at: string;
  actorName: string;
  reason: string;
  before: LessonScheduleSlot | null;
  after: LessonScheduleSlot;
}

export interface ScheduleSeriesInput {
  name: string;
  kind: 'term' | 'special';
  classId: string;
  teacherId: string;
  room: string;
  startsAt: string;
  endsAt: string;
  from: string;
  to: string;
  weekdays: number[];
  excluded: string[];
  reason: string;
}
export interface ScheduleSeriesPreview {
  days: { day: string; conflicts: string[]; excluded: boolean }[];
}
export interface ScheduleSeriesResult {
  id: string;
  lessons: { id: string; day: string }[];
}
export interface ScheduleDispositionInput {
  action: 'cancel' | 'replace';
  expected: number;
  reason: string;
  slot?: Pick<LessonScheduleInput, 'day' | 'startsAt' | 'endsAt' | 'room' | 'teacherId'>;
}
export interface ScheduleDispositionResult {
  lesson: string;
  replacement: { id: string; day: string } | null;
}

export type StudySeatBooking = {
  period: { id: string; startsOn: string; endsOn: string } | null;
  id: string; student: string; name: string; seat: number | null; startsAt: string; endsAt: string;
  note: string; cancelled: boolean; cancelNote: string | null;
};
export type StudySeatBoard = { room: ScheduleRoom; day: string; rows: StudySeatBooking[]; more: boolean };

export type ScheduleRoomBlock = { id:string; room:string; day:string; startsAt:string; endsAt:string;
  note:string; released:boolean; releaseNote:string|null };

export type RoomCapacityChange = { id: string; effectiveOn: string; capacity: number; note: string; revision:number; withdrawn:boolean };

export type PortalSeatResults = {
  rows: { room: string; campus: string; seat: number | null; startsAt: string; endsAt: string }[];
  more: boolean;
};
