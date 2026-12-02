import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const exam = randomUUID(),
  task = randomUUID();
export async function learningRestore({ desk, teacher, student, prepare }) {
  const work = '/api/school/A/learning',
    reports = work + '/students/' + student + '/reports';
  const examMark = work + '/items/' + exam + '/marks/' + student;
  if (prepare) {
    await teacher('PUT', work + '/lessons/L1/items/' + exam, {
      kind: 'assessment',
      title: '복원 독해 평가',
      maximum: 100,
    });
    await teacher('PUT', work + '/lessons/L2/items/' + task, {
      kind: 'assignment',
      title: '복원 문장 과제',
      maximum: null,
    });
    await teacher('PUT', examMark, {
      status: 'scored',
      score: 0,
      comment: '다음 주 해석 재확인',
      attempt: 1,
      evidence: {
        questions: [{ question: '첫 문항', unit: '독해', answer: 'incorrect', revisit: true }],
        submission: 'unknown',
        check: 'pending',
        privateNote: '가명 비공개',
        share: true,
      },
      expectedVersion: 0,
      commandId: randomUUID(),
    });
    await teacher('PUT', work + '/items/' + task + '/marks/' + student, {
      status: 'partial',
      score: null,
      comment: '절반 수행',
      evidence: {
        questions: [],
        submission: 'submitted',
        check: 'requested',
        privateNote: '가명 내부 검사',
        share: true,
      },
      expectedVersion: 0,
      commandId: randomUUID(),
    });
    async function publish(period = 'week') {
      const draft = await desk('GET', reports + '/preview?period=' + period + '&day=2026-11-12');
      return desk(
        'POST',
        reports,
        {
          period,
          day: '2026-11-12',
          expectedVersion: draft.latestVersion,
          digest: draft.digest,
          commandId: randomUUID(),
        },
        201,
      );
    }
    const first = await publish();
    await teacher('PUT', examMark, {
      status: 'scored',
      score: 73,
      comment: '다시 확인',
      attempt: 2,
      evidence: {
        questions: [{ question: '첫 문항', unit: '독해', answer: 'correct', revisit: false }],
        submission: 'unknown',
        check: 'pending',
        privateNote: '가명 비공개',
        share: true,
      },
      expectedVersion: 1,
      commandId: randomUUID(),
    });
    await publish();
    await publish('month');
    await desk('POST', reports + '/' + first.id + '/withdraw', {}, 201);
  }
  const history = await teacher('GET', examMark + '/history');
  const releases = await desk('GET', reports);
  const details = await Promise.all(releases.map((r) => desk('GET', reports + '/' + r.id)));
  assert.deepEqual(
    history.map((v) => [v.version, v.score]),
    [
      [2, 73],
      [1, 0],
    ],
  );
  assert.deepEqual(
    details
      .filter((r) => r.period === 'week')
      .map((r) => [r.version, !!r.withdrawnAt, r.snapshot.items.find((i) => i.id === exam).score]),
    [
      [2, false, 73],
      [1, true, 0],
    ],
  );
  const monthly = details.find((r) => r.period === 'month');
  assert.equal(monthly.version, 1);
  assert.equal(monthly.snapshot.items.find((i) => i.id === exam).score, 73);
  assert.equal(details[0].snapshot.items.find((i) => i.id === task).status, 'partial');
  assert.deepEqual(
    history.map((v) => [v.attempt, v.evidence.questions[0].answer, v.evidence.privateNote]),
    [
      [2, 'correct', '가명 비공개'],
      [1, 'incorrect', '가명 비공개'],
    ],
  );
  assert.deepEqual(
    details
      .filter((r) => r.period === 'week')
      .map((r) => r.snapshot.items.find((i) => i.id === exam).evidence.questions[0].answer),
    ['correct', 'incorrect'],
  );
  assert.equal(monthly.snapshot.items.find((i) => i.id === task).evidence.check, 'requested');
  assert.ok(!JSON.stringify(details).includes('가명 비공개'));
  return { details, history };
}
