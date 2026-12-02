import { ArrowLeftRight, BookOpen, BookOpenCheck, CalendarClock, ClipboardList, ReceiptText, Truck } from 'lucide-react';
import { areas, type Area } from '../shared/contracts';

const billing = [
  { section: '', name: '청구·수납', Icon: ReceiptText },
  { section: 'rates', name: '정기 청구·미수', Icon: CalendarClock },
  { section: 'bank', name: '입금·환불 대사', Icon: ArrowLeftRight },
  { section: 'ledger', name: '수입·지출 원장', Icon: BookOpen },
  { section: 'suppliers', name: '거래처 미지급 대장', Icon: Truck },
  { section: 'registers', name: '운영 장부', Icon: ClipboardList },
] as const;
const attendance = [
  { section: '', name: areas.attendance.name, Icon: BookOpenCheck },
  { section: 'schedule', name: '시간표', Icon: CalendarClock },
] as const;

/** Only expand an area that the server already included in the viewer's Space. */
export function workspaceDestinations(area: Area, school: boolean, operator: boolean) {
  if (!school) return undefined;
  if (area === 'billing') return billing;
  if (area === 'attendance' && operator) return attendance;
  return undefined;
}
export function workspaceAreaName(area: Area, assignedExamsOnly: boolean) {
  return area === 'learning' && assignedExamsOnly ? '담당 입학 시험' : areas[area].name;
}
