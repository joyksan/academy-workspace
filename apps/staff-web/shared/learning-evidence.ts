export const answerLabels = {
  correct: '정답',
  incorrect: '오답',
  partial: '부분 정답',
  blank: '무응답',
} as const;
export const submissionLabels = {
  unknown: '확인 전',
  missing: '미제출',
  submitted: '제출 확인',
} as const;
export const checkLabels = {
  pending: '검사 전',
  checked: '검사 완료',
  requested: '재확인 예정',
  verified: '재확인 완료',
} as const;
export interface QuestionResult {
  question: string;
  unit: string;
  answer: keyof typeof answerLabels;
  revisit: boolean;
}
export interface EvidenceValues {
  questions: QuestionResult[];
  submission: keyof typeof submissionLabels;
  check: keyof typeof checkLabels;
}
export interface LearningEvidence extends EvidenceValues {
  share: boolean;
  privateNote: string;
}
export interface MarkComparison {
  roster: number;
  scored: number;
  absent: number;
  unrecorded: number;
  mean: number | null;
  rows: { student: string; attempt: number; score: number | null; percentile: number | null }[];
  questions: {
    question: string;
    unit: string;
    answered: number;
    incorrect: number;
    blank: number;
  }[];
}
export function publishedEvidenceLines(
  kind: 'assessment' | 'assignment',
  evidence: EvidenceValues,
  attempt: number,
) {
  if (kind === 'assignment')
    return [
      '제출 · ' +
        submissionLabels[evidence.submission] +
        ' / 검사 · ' +
        checkLabels[evidence.check],
    ];
  return [
    attempt + '차 응시',
    ...evidence.questions.map((q) =>
      [q.question, q.unit, answerLabels[q.answer], q.revisit ? '재학습 단원' : '']
        .filter(Boolean)
        .join(' · '),
    ),
  ];
}
