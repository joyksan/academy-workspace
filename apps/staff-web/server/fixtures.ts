import type { Actor, FileItem, Folder, Kind, Org, Original, Session } from '../shared/contracts.ts';

export const people: Record<Actor, Omit<Session, 'actor' | 'org'>> = {
  M1: {
    name: '윤서진',
    memberships: [
      { id: 'A', name: '학원 A', role: '운영 담당' },
      { id: 'B', name: '학원 B', role: '자료 담당' },
    ],
  },
  T1: { name: '한도윤', memberships: [{ id: 'A', name: '학원 A', role: '강사' }] },
};

export function folders(org: Org): Folder[] {
  const prefix = org + '-';
  return [
    { id: prefix + 'lessons', name: '수업 자료', parent: '' },
    { id: prefix + 'ga', name: '폴더 가', parent: prefix + 'lessons' },
    { id: prefix + 'na', name: '폴더 나', parent: prefix + 'lessons' },
    { id: prefix + 'office', name: '운영 자료', parent: '' },
    { id: prefix + 'archive', name: '보관함', parent: '' },
  ];
}

interface Source extends Original {
  org: Org;
}
export const sources: Source[] = [];
function add(
  org: Org,
  id: string,
  parent: string,
  name: string,
  kind: Kind,
  modified: string,
  title: string,
  ...paragraphs: string[]
) {
  sources.push({
    org,
    file: { id, parent: org + '-' + parent, name, kind, modified: '2026-11-' + modified + '+09:00' },
    title,
    paragraphs,
  });
}
add(
  'A',
  'F1',
  'ga',
  '독해.pdf',
  'PDF',
  '25T09:40:00',
  'Reading 01 / The Library Garden',
  'A reading group planted herbs in the library garden. At first, the new leaves grew slowly. By the third week, the tallest stems reached the classroom window.',
  'The students recorded each change in a shared notebook. They found that plants near the door grew less because the wall blocked the afternoon light.',
  'Reading task: Which observation supports the conclusion? Underline the sentence and explain your choice.',
);
add(
  'A',
  'A02',
  'na',
  '독해.pdf',
  'PDF',
  '24T16:20:00',
  'Reading 02 / Mapping a River',
  'On the first map, the river runs close to the village. On a newer map, a bend in the river curves away from the houses.',
  'Two students compared photographs from both periods. They used the old bridge as a fixed point and traced the banks on a clear sheet.',
  'Reading task: Find the detail that connects the photographs to the maps. Explain how it helps the comparison.',
);
add(
  'A',
  'A03',
  'office',
  '교재 내역.csv',
  'CSV',
  '25T08:10:00',
  '교재 내역',
  '교재,수량,단가',
  'Reading 01,12,15000',
  'Reading 02,8,18000',
  'Writing 01,6,12000',
);
add(
  'A',
  'A04',
  'lessons',
  '주간 학습안.txt',
  'TXT',
  '24T14:00:00',
  '주간 학습안',
  '월요일 · 두 단락의 핵심 문장을 찾아 표시합니다.',
  '수요일 · 문장에서 찾은 근거를 짝과 비교합니다.',
  '금요일 · 새로운 글을 읽고 자신의 근거를 설명합니다.',
);
add(
  'A',
  'A05',
  'ga',
  'Reading 01 — 문단별 근거 찾기와 어휘 복습을 위한 교사용 자료.txt',
  'TXT',
  '23T15:30:00',
  '문단별 근거 찾기',
  '첫 번째 문단에서 중심 생각을 찾습니다. 두 번째 문단의 근거와 비교해 보세요.',
  '어휘 복습은 각 문장의 문맥을 짧게 설명하는 방식으로 진행합니다.',
);
add(
  'A',
  'A06',
  'office',
  '자료 열람 안내.txt',
  'TXT',
  '22T11:00:00',
  '자료 열람 안내',
  '공유폴더에서 파일을 열면 전체 원문과 위치를 볼 수 있습니다.',
  '원문을 닫으면 열었던 목록으로 돌아갑니다.',
);
add(
  'A',
  'A07',
  'na',
  '어휘 목록.csv',
  'CSV',
  '21T10:10:00',
  '어휘 목록',
  '단어,뜻',
  'current,흐름',
  'evidence,근거',
  'compare,비교하다',
);
add(
  'B',
  'F2',
  'ga',
  '독해.pdf',
  'PDF',
  '25T10:30:00',
  'Reading 03 / After the Rain',
  'A class counted birds before and after the rain. They heard more calls near the open field after the weather changed.',
  'Reading task: Identify one observation and one possible explanation.',
);
add(
  'B',
  'B02',
  'na',
  '독해.pdf',
  'PDF',
  '24T11:20:00',
  'Reading 04 / The Night Train',
  'Two passengers described the same station from different windows. One saw the clock tower. The other noticed a long row of bicycles.',
  'Reading task: Compare the details in the two accounts.',
);
add(
  'B',
  'B03',
  'office',
  '교실 자료표.csv',
  'CSV',
  '23T09:00:00',
  '교실 자료표',
  '자료,수량',
  '독해 카드,8',
  '어휘 카드,12',
);

export function forActor(actor: Actor, org: Org): Session {
  return { actor, org, ...people[actor] };
}

export function notices(org: Org, files: FileItem[], read: Set<string>) {
  const entries =
    org === 'A'
      ? [
          ['n1', 'F1'],
          ['n2', 'A02'],
          ['n3', 'withdrawn'],
        ]
      : [['n4', 'F2']];
  return entries.map(([id, target], index) => {
    const file = files.find((f) => f.id === target);
    return {
      id,
      title: file ? file.name + ' 공유' : '공유가 종료된 자료',
      file: file?.id ?? null,
      date: '2026-11-' + ['25T09:45', '24T16:25', '23T10:00'][index] + ':00+09:00',
      read: read.has(id),
    };
  });
}
