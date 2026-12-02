export type NoticeProvider = 'local' | 'nhn-test';
export const noticeStates = {
  requested: '발송 요청 기록',
  accepted: '공급자 접수',
  delivered: '발송 완료',
  failed: '발송 실패',
  withdrawn: '발송 중단',
} as const;
export type NoticeState = keyof typeof noticeStates;
export interface BillingNoticeView {
  provider: NoticeProvider | null;
  state: NoticeState | null;
  unavailable: string | null;
  history: { state: NoticeState; at: string; actor: string }[];
}
