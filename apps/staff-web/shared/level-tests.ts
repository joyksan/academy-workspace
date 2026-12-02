export const levelTestStates = {
  reserved: '예약',
  attended: '응시 · 미채점',
  graded: '채점 완료',
  absent: '결시',
  cancelled: '예약 취소',
} as const;
export type LevelTestStatus = keyof typeof levelTestStates;
export interface LevelTestSection {
  name: string;
  max: number;
}
export interface LevelTestSession {
  id: string;
  name: string;
  day: string;
  time: string;
  capacity: number;
  booked: number;
  sections: LevelTestSection[];
}
export interface LevelTestEntry {
  sessionId: string;
  inquiryId: string;
  inquiryName: string;
  status: LevelTestStatus;
  scores: Record<string, number>;
  version: number;
  note: string;
}
export interface LevelTestRoster {
  session: LevelTestSession;
  rows: LevelTestEntry[];
}
export interface LevelTestRevision extends LevelTestEntry {
  at: string;
  author: string;
}
