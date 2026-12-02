import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import type {
  LessonScheduleBoard,
  LessonScheduleInput,
  ScheduleSeriesInput,
  ScheduleSeriesResult,
  ScheduleSeriesPreview,
} from '../shared/lesson-schedule.ts';
import { buildServer } from './api.ts';
import { authPool, staffAuth } from './identity.ts';

test('학기·특강 편성, 휴강·대체와 원 회차 보존', async (t) => {
  const app = await buildServer();
  await app.init();
  const owner = authPool(process.env.STAFF_TEST_OWNER_URL!);
  t.after(async () => {
    await app.close();
    await owner.end();
  });
  const web: FastifyInstance = app.getHttpAdapter().getInstance(),
    origin = process.env.STAFF_ORIGIN!;
  async function login(email: string, password: string) {
    const res = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(res.statusCode, 200);
    return res.cookies.map((c) => c.name + '=' + c.value).join('; ');
  }
  const desk = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  const email = randomUUID() + '@academy.example', password = randomUUID();
  const { user } = await staffAuth(owner, true).api.signUpEmail({
    body: { email, password, name: '가명 편성 조교' },
  });
  await owner.query("INSERT INTO school.employees VALUES('series-assistant',$1,'가명 편성 조교')", [user.id]);
  await owner.query("INSERT INTO school.memberships VALUES('A','series-assistant','assistant',true)");
  const assistant = await login(email, password);
  async function call(
    method: HTTPMethods,
    path: string,
    payload?: object,
    code: number | number[] = 200,
    cookie = desk,
  ) {
    const res = await web.inject({
      method,
      url: '/api/school/' + path,
      headers: { origin, cookie },
      payload,
    });
    assert.ok(
      (Array.isArray(code) ? code : [code]).includes(res.statusCode),
      method + ' ' + path + ' ' + res.statusCode + ' ' + res.body,
    );
    return res;
  }
  const base = 'A/lesson-schedule';
  const first = '2099-02-02',
    middle = '2099-02-09',
    last = '2099-02-16';
  const single: LessonScheduleInput = {
    lessonId: null,
    expected: 0,
    classId: 'C1',
    teacherId: 'T1',
    room: '가명 시간표실',
    day: first,
    startsAt: '09:00',
    endsAt: '09:50',
    reason: '가명 검수',
  };
  const input: ScheduleSeriesInput = {
    kind: 'special',
    name: '가명 방학특강',
    from: first,
    to: last,
    weekdays: [new Date(first + 'T00:00:00Z').getUTCDay()],
    excluded: [],
    classId: single.classId,
    teacherId: single.teacherId,
    room: single.room,
    startsAt: single.startsAt,
    endsAt: single.endsAt,
    reason: single.reason,
  };
  const one = (changes: Partial<LessonScheduleInput> = {}) =>
    call('PUT', base + '/commands/' + randomUUID(), { ...single, ...changes });
  const board = async (day: string): Promise<LessonScheduleBoard> =>
    (await call('GET', base + '?day=' + day)).json();
  const cancel = { expected: 1, action: 'cancel', reason: '가명 휴강' };
  const dispose = (id: string, key: string, body: object, code: number | number[] = 200) =>
    call('PUT', base + '/' + id + '/dispositions/' + key, body, code);
  let result: ScheduleSeriesResult;
  await t.test('요일·수동 제외일·충돌 미리보기, 묶음의 원자성·같은 명령 동시 재시도', async () => {
    await one({ day: middle });
    const preview: ScheduleSeriesPreview = (
      await call('POST', base + '/series/preview', input)
    ).json();
    assert.deepEqual(
      preview.days.map((d) => d.day),
      [first, middle, last],
    );
    assert.match(preview.days[1].conflicts[0], /반.*강사.*강의실/);
    const path = base + '/series/commands/' + randomUUID();
    await call('PUT', path, input, 409);
    assert.equal((await board(first)).lessons.length, 0);
    const accepted = { ...input, excluded: [middle] };
    const prior = await Promise.all([first, middle, last].map(board));
    await call('POST', base + '/series/preview', input, 403, assistant);
    await call('PUT', path, accepted, 403, assistant);
    assert.deepEqual(await Promise.all([first, middle, last].map(board)), prior);
    const pair = await Promise.all([call('PUT', path, accepted), call('PUT', path, accepted)]);
    result = pair[0].json();
    assert.deepEqual(result, pair[1].json());
    assert.deepEqual(
      result.lessons.map((l) => l.day),
      [first, last],
    );
    assert.equal((await board(first)).lessons[0].seriesName, input.name);
    await call('PUT', path, { ...accepted, name: '다른 기수' }, 409);
    await call(
      'POST',
      base + '/series/preview',
      { ...input, excluded: [first, middle, last] },
      400,
    );
    await call('POST', base + '/series/preview', { ...input, weekdays: [7] }, 400);
    await call('POST', base + '/series/preview', { ...input, to: '2101-01-01' }, 400);
    await call('POST', base + '/series/preview', input, 403, teacher);
    await call('PUT', 'B/lesson-schedule/series/commands/' + randomUUID(), input, 404);
  });
  await t.test('대체 실패 롤백, 원·대체 연결, 취소된 시간 재사용과 수업별 권한', async () => {
    const old = result.lessons[0].id;
    const replace = {
      ...cancel,
      action: 'replace',
      slot: {
        day: middle,
        startsAt: single.startsAt,
        endsAt: single.endsAt,
        teacherId: single.teacherId,
        room: single.room,
      },
    };
    const key = randomUUID();
    await dispose(old, key, replace, 409);
    assert.equal((await board(first)).lessons[0].cancelledAt, null);
    const accepted = { ...replace, slot: { ...replace.slot, day: '2099-02-17' } };
    const days = [first, accepted.slot.day];
    const beforeDisposition = await Promise.all(days.map(board));
    const history = base + '/' + old + '/history';
    const originalHistory = (await call('GET', history)).json();
    const disposition = base + '/' + old + '/dispositions/' + key;
    await call('PUT', disposition, cancel, 403, assistant);
    await call('PUT', disposition, accepted, 403, assistant);
    assert.deepEqual(await Promise.all(days.map(board)), beforeDisposition);
    assert.deepEqual((await call('GET', history)).json(), originalHistory);
    const res = (await dispose(old, key, accepted)).json();
    assert.deepEqual((await dispose(old, key, accepted)).json(), res);
    const original = (await board(first)).lessons[0];
    assert.equal(original.replacement?.id, res.replacement.id);
    assert.equal(original.dispositionReason, cancel.reason);
    assert.ok(original.cancelledAt);
    assert.equal((await board(accepted.slot.day)).lessons[0].replaces?.id, old);
    await one();
    await call('GET', 'A/lessons/' + old, undefined, 404, teacher);
    const candidates = (
      await call('GET', 'A/academic-requests/students/S2/lessons?day=' + first)
    ).json();
    assert.ok(!candidates.some((l: { id: string }) => l.id === old));
    await call(
      'PUT',
      'A/learning/lessons/' + old + '/items/' + randomUUID(),
      { kind: 'assessment', title: '가명', maximum: 10 },
      404,
      teacher,
    );
    await call('PUT', 'B/lesson-schedule/' + old + '/dispositions/' + randomUUID(), cancel, 404);
    await call(
      'PUT',
      base + '/' + res.replacement.id + '/dispositions/' + randomUUID(),
      cancel,
      403,
      teacher,
    );
    await dispose(old, randomUUID(), cancel, 409);
    const races = await Promise.all([
      dispose(res.replacement.id, randomUUID(), cancel, [200, 409]),
      dispose(res.replacement.id, randomUUID(), cancel, [200, 409]),
    ]);
    assert.deepEqual(races.map((r) => r.statusCode).sort(), [200, 409]);
  });
  await t.test('신청 접수·정정 이력과 배정된 개인 보강은 회차 원본 보호', async () => {
    const lesson = result.lessons[1].id;
    const ap = 'A/academic-requests/students/S2/requests/' + randomUUID();
    const req = {
      action: 'submit',
      channel: 'phone',
      kind: 'absence',
      day: last,
      lesson,
      expected: 0,
      reason: '가명 결석 접수',
      command: randomUUID(),
    };
    await call('PUT', ap, req);
    await dispose(lesson, randomUUID(), cancel, 409);
    await call('PUT', ap, {
      ...req,
      action: 'amend',
      expected: 1,
      lesson: null,
      command: randomUUID(),
    });
    await dispose(lesson, randomUUID(), cancel, 409);
    await call(
      'PUT',
      base + '/commands/' + randomUUID(),
      { ...single, lessonId: lesson, expected: 1 },
      409,
    );
    const target = (await one({ day: '2099-02-18', makeupCapacity: 1 })).json().id;
    const source = 'C1-20261125';
    await call('PUT', 'A/lessons/' + source + '/attendance/S2', {
      commandId: randomUUID(),
      status: 'absent',
      expectedVersion: 0,
    });
    await call('PUT', 'A/makeups/' + source + '/students/S2/commands/' + randomUUID(), {
      mode: 'session',
      status: 'planned',
      targetLesson: target,
      expected: 0,
      note: '',
    });
    await dispose(target, randomUUID(), cancel, 409);
    const candidate = await one({ day: '2099-02-19', makeupCapacity: 1 });
    await dispose(candidate.json().id, randomUUID(), cancel);
    const makeup = (await call('GET', 'A/makeups/' + source)).json();
    assert.ok(!makeup.targets.some((l: { id: string }) => l.id === candidate.json().id));
  });
});
