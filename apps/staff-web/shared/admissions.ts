export const inquiryStages = {
  inquiry: '문의',
  scheduled: '시험 예정',
  tested: '시험 완료',
  consult: '상담',
  pending: '등록 대기',
  hold: '보류',
  registered: '등록',
} as const;
export type InquiryStage = keyof typeof inquiryStages;
export interface InquiryCard {
  id: string;
  name: string;
  course: string;
  owner: string;
  ownerName: string;
  stage: InquiryStage;
  nextOn: string | null;
  version: number;
  student: string | null;
}
export interface InquiryDetail extends InquiryCard {
  source: string;
  contact: string;
  examOn: string | null;
  examResult: string;
  events: {
    version: number;
    actor: string;
    at: string;
    note: string;
    kind: string;
    changes: { before?: Record<string, string | null>; after?: Record<string, string | null> };
  }[];
  conversion: { input: import('./school.ts').StudentRegistration; existing: string | null } | null;
}
