import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = '/api/school/A/level-tests';
const createKey = randomUUID();
const sessionInput = {
  name: '복원 독해 시험',
  day: '2026-08-31',
  time: '16:00',
  capacity: 1,
  sections: [{ name: '독해', max: 30 }],
};
const waitlist = '/api/school/A/admissions/waitlist/classes/C1';

export async function prepareAdmissionsRestore(desk, inquiry) {
  const session = await desk('PUT', base + '/sessions/' + createKey, sessionInput);
  const path = base + '/sessions/' + session.id + '/inquiries/' + inquiry + '/';
  await desk('PUT', path + randomUUID(), { action: 'reserve', expected: 0 });
  await desk('PUT', path + randomUUID(), {
    action: 'record',
    status: 'graded',
    scores: { 독해: 0 },
    expected: 1,
  });
  await desk('PUT', path + randomUUID(), {
    action: 'record',
    status: 'graded',
    scores: { 독해: 18 },
    expected: 2,
    note: '재채점',
  });
  await desk('PUT', waitlist + '/inquiries/' + inquiry + '/' + randomUUID(), {
    action: 'join',
    expected: null,
  });
}

export async function readAdmissionsRestore(desk, teacher, inquiry) {
  const session = (await desk('GET', base)).find(
    (row) => row.name === sessionInput.name && row.day === sessionInput.day,
  );
  assert.ok(session);
  const path = base + '/sessions/' + session.id;
  const roster = await desk('GET', path);
  const history = await desk('GET', path + '/inquiries/' + inquiry + '/history');
  assert.equal(roster.rows.find((entry) => entry.inquiryId === inquiry)?.scores.독해, 18);
  assert.deepEqual(
    history.map((r) => [r.status, r.scores.독해]),
    [
      ['graded', 18],
      ['graded', 0],
      ['reserved', undefined],
    ],
  );
  const queue = await desk('GET', waitlist + '?on=2026-09-01&inquiry=' + inquiry);
  assert.ok(
    queue.history.some(
      (r) => r.inquiry === inquiry && r.status === 'promoted' && r.startsOn === '2026-09-01',
    ),
  );
  assert.ok(queue.waiting.every((r) => r.inquiry !== inquiry));
  await teacher('GET', path, undefined, 403);
  await desk('GET', '/api/school/B/level-tests/sessions/' + session.id, undefined, 404);
  return { roster, history, queue };
}
