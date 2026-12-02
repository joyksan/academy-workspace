export type WaitStatus = 'waiting' | 'withdrawn' | 'promoted';
export interface ClassWaitEntry {
  id: string;
  inquiry: string;
  name: string;
  status: WaitStatus;
  joinedAt: string;
  joinedBy: string;
  closedAt: string | null;
  closedBy: string | null;
  student: string | null;
  startsOn: string | null;
}
export interface ClassWaitlistDetail {
  capacity: number | null;
  capacityVersion: number;
  enrolled: number;
  peak: number;
  waiting: ClassWaitEntry[];
  history: ClassWaitEntry[];
}
