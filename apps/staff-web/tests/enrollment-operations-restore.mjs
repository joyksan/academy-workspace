import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const register = randomUUID(),
  pause = randomUUID(),
  resume = randomUUID(),
  review = randomUUID(),
  task = randomUUID();
const start = '2095-09-01',
  stop = '2096-01-01',
  returned = '2096-02-01';
export async function enrollmentOperationsRestore({ desk, teacher }) {
  const { id } = await desk('PUT', '/api/school/B/registrations/' + register, {
    name: '가명연속복원',
    campus: '동관',
    guardian: { id: 'G4' },
    learning: true,
    billing: false,
    guardianSince: start,
    classIds: ['C3'],
    startsOn: start,
  });
  const path = '/api/school/B/enrollment-operations/' + id;
  const source = {
    classId: 'C3',
    startsOn: start,
    expected: 0,
    reason: '가명 겨울 휴원',
    targetClass: null,
    plannedReturn: returned,
  };
  assert.deepEqual(
    await desk('PUT', path + '/changes/' + pause, { ...source, action: 'pause', effective: stop }),
    { version: 1 },
  );
  assert.deepEqual(
    await desk('PUT', path + '/changes/' + resume, {
      ...source,
      action: 'resume',
      expected: 1,
      effective: returned,
      plannedReturn: null,
      reason: '가명 복귀 확인',
    }),
    { version: 2 },
  );
  const enrollment = await desk('GET', path + '?day=' + returned);
  const basis = await desk('PUT', path + '/reviews/' + review, {
    classId: 'C3',
    startsOn: start,
    expected: 0,
    task,
    basis: 'return',
    owner: enrollment.owners[0].id,
    due: returned,
    status: 'assigned',
    reason: '복귀 확인 후 직접 상담 배정',
    consultation: null,
  });
  assert.deepEqual(basis, { id: task, version: 1 });
  const { periods, history, reviews, billingCandidates, guardians } = await desk(
    'GET',
    path + '?day=' + returned,
  );
  assert.equal(periods.length, 2);
  assert.equal(periods.find((p) => p.startsOn === returned).originStart, start);
  assert.deepEqual(
    history.map((h) => h.version),
    [2, 1],
  );
  assert.equal(reviews.length, 1);
  assert.deepEqual(
    billingCandidates.map((c) => [c.classId, c.sourceStart, c.startsOn]),
    [['C3', start, returned]],
  );
  assert.ok(!guardians[0].billing);
  await desk(
    'GET',
    '/api/school/A/enrollment-operations/' + id + '?day=' + returned,
    undefined,
    404,
  );
  await teacher('GET', path + '?day=' + returned, undefined, 403);
  return { id, periods, history, reviews, billingCandidates, guardians };
}
