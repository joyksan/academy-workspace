import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const seriesKey = randomUUID(),
  replaceKey = randomUUID(),
  cancelKey = randomUUID();
const base = '/api/school/A/lesson-schedule';
export async function restoreScheduleSeries({ desk, teacher }) {
  const day = '2027-02-04',
    end = '2027-02-11';
  const input = {
    kind: 'term',
    name: '복원 학기 시간표',
    classId: 'C1',
    teacherId: 'T1',
    room: '가명 학기실',
    startsAt: '08:00',
    endsAt: '08:45',
    from: day,
    to: end,
    weekdays: [4],
    excluded: [],
    reason: '학기 복원 검수',
  };
  const series = await desk('PUT', base + '/series/commands/' + seriesKey, input);
  assert.deepEqual(
    series.lessons.map((l) => l.day),
    [day, end],
  );
  const [old, other] = series.lessons;
  const replacement = await desk('PUT', base + '/' + old.id + '/dispositions/' + replaceKey, {
    action: 'replace',
    expected: 1,
    reason: '강의실 조정',
    slot: {
      day,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      teacherId: input.teacherId,
      room: '대체 학기실',
    },
  });
  await desk('PUT', base + '/' + other.id + '/dispositions/' + cancelKey, {
    action: 'cancel',
    expected: 1,
    reason: '학원 휴강',
  });
  const rows = (await desk('GET', base + '?day=' + day)).lessons;
  const origin = rows.find((l) => l.id === old.id),
    current = rows.find((l) => l.id === replacement.replacement.id);
  assert.deepEqual(origin.replacement, replacement.replacement);
  assert.equal(current.replaces.id, old.id);
  await teacher('GET', '/api/school/A/lessons/' + old.id, undefined, 404);
  const roster = await teacher('GET', '/api/school/A/lessons/' + current.id);
  await desk('GET', '/api/school/B/lesson-schedule/' + current.id + '/history', undefined, 404);
  return {
    series,
    origin,
    current,
    roster,
    closed: (await desk('GET', base + '?day=' + end)).lessons.find((l) => l.id === other.id),
  };
}
