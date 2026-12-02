import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const path = '/api/school/A/lesson-schedule';
const create = path + '/commands/' + randomUUID();
const move = path + '/commands/' + randomUUID();
const input = {
  expected: 0,
  lessonId: null,
  classId: 'C1',
  day: '2026-12-14',
  startsAt: '09:00',
  endsAt: '09:50',
  teacherId: 'T1',
  room: '복원 1실',
  reason: '가명 겨울 수업',
};

export async function lessonScheduleRestore({ desk, teacher, student, prepare }) {
  // On the restored database both writes replay their original command IDs.
  const created = await desk('PUT', create, input);
  assert.equal(created.version, 1);
  const revised = {
    ...input,
    lessonId: created.id,
    expected: 1,
    day: '2026-12-15',
    room: '복원 2실',
    reason: '강의실 변경',
  };
  const moved = await desk('PUT', move, revised);
  assert.deepEqual(moved, { id: created.id, version: 2 });
  const lessons = '/api/school/A/lessons/' + created.id;
  if (prepare) {
    await teacher('PUT', lessons + '/attendance/S2', {
      status: 'present',
      expectedVersion: 0,
      commandId: randomUUID(),
    });
  }
  const oldDay = await desk('GET', path + '?day=' + input.day);
  assert.ok(!oldDay.lessons.some((row) => row.id === created.id));
  const newDay = await desk('GET', path + '?day=' + revised.day);
  const matches = newDay.lessons.filter((row) => row.id === created.id);
  assert.equal(matches.length, 1);
  const [lesson] = matches;
  assert.deepEqual(
    [lesson.version, lesson.teacherId, lesson.room, lesson.locked],
    [2, 'T1', revised.room, true],
  );
  const roster = await teacher('GET', lessons);
  assert.equal(roster.rows.find((row) => row.id === 'S2')?.status, 'present');
  assert.ok(roster.rows.some((row) => row.id === student));
  const other = await desk('GET', '/api/school/B/lesson-schedule?day=' + revised.day);
  assert.ok(!other.lessons.some((row) => row.id === created.id));
  const history = await desk('GET', path + '/' + created.id + '/history');
  assert.deepEqual(
    history.map((entry) => entry.version),
    [2, 1],
  );
  assert.equal(history[1].before, null);
  assert.deepEqual(history[0].before, history[1].after);
  assert.deepEqual(
    [history[0].after.day, history[0].after.room, history[0].reason],
    [revised.day, revised.room, revised.reason],
  );
  return { lesson, roster, history };
}
