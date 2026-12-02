import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const source = 'C1-20261125',
  create = randomUUID(),
  assign = randomUUID(),
  finish = randomUUID(),
  materials = randomUUID();
const api = '/api/school/A';
export async function makeupRestore({ desk, teacher, prepare }) {
  const schedule = {
    lessonId: null,
    classId: 'C1',
    day: '2027-01-30',
    startsAt: '10:00',
    endsAt: '10:50',
    room: '복원 보강실',
    teacherId: 'T1',
    reason: '복원 개인 보강',
    expected: 0,
    makeupCapacity: 1,
  };
  const { id } = await desk('PUT', api + '/lesson-schedule/commands/' + create, schedule);
  const base = api + '/makeups/' + source;
  const session = {
    mode: 'session',
    status: 'planned',
    targetLesson: id,
    note: '대면 신청',
    expected: 0,
  };
  if (prepare) {
    for (const student of ['S2', 'S5'])
      await teacher('PUT', api + '/lessons/' + source + '/attendance/' + student, {
        status: 'absent',
        commandId: randomUUID(),
        expectedVersion: 0,
      });
  }
  await desk('PUT', base + '/students/S2/commands/' + assign, session);
  const target = api + '/lessons/' + id;
  if (prepare)
    await teacher('PUT', target + '/attendance/S2', {
      status: 'present',
      expectedVersion: 0,
      commandId: randomUUID(),
    });
  await desk('PUT', base + '/students/S2/commands/' + finish, {
    ...session,
    status: 'completed',
    expected: 1,
    note: '출석 확인',
  });
  await desk('PUT', base + '/students/S5/commands/' + materials, {
    mode: 'materials',
    status: 'completed',
    targetLesson: null,
    expected: 0,
    note: '자료 수령',
  });
  const board = await desk('GET', base);
  const roster = await teacher('GET', target);
  const revisions = await desk('GET', base + '/students/S2/history');
  assert.deepEqual(
    roster.rows.map((r) => [r.id, r.status]),
    [['S2', 'present']],
  );
  assert.deepEqual(
    revisions.map((r) => r.version),
    [2, 1],
  );
  assert.ok(
    board.rows.some(
      (r) =>
        r.student === 'S5' &&
        r.absenceStatus === 'absent' &&
        r.mode === 'materials' &&
        r.status === 'completed',
    ),
  );
  await desk('GET', '/api/school/B/makeups/' + source, undefined, 404);
  return { board, roster, revisions };
}
