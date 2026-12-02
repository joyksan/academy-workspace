import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import type { MakeupBoard, MakeupInput } from '../shared/makeup.ts';
import type { LessonScheduleInput } from '../shared/lesson-schedule.ts';
import { buildServer } from './api.ts';
import { authPool, staffAuth } from './identity.ts';

test('결석자 개별 보강 명부·자료 수령과 교차 업무 원본', async (t) => {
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
  const { user } = await staffAuth(owner, true).api.signUpEmail({
    body: { email: 'makeup-teacher@academy.example', password: randomUUID(), name: '가명 강사' },
  });
  await owner.query("INSERT INTO school.employees VALUES('MT2',$1,'가명 강사')", [user.id]);
  await owner.query("INSERT INTO school.memberships VALUES('A','MT2','teacher',true)");
  await owner.query(
    "INSERT INTO school.assignments(org,class_id,actor) VALUES('A','C1','MT2'),('A','C4','MT2'),('A','C2','MT2')",
  );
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
  const source = 'C1-20261125',
    base = 'A/makeups/' + source,
    day = '2099-04-07';
  const mark = (lesson: string, student: string, status: string, expectedVersion = 0, code = 200) =>
    call(
      'PUT',
      'A/lessons/' + lesson + '/attendance/' + student,
      { status, expectedVersion, commandId: randomUUID() },
      code,
      teacher,
    );
  const roster = async (lesson: string) =>
    (await call('GET', 'A/lessons/' + lesson, undefined, 200, teacher)).json();
  const board = async (): Promise<MakeupBoard> => (await call('GET', base)).json();
  const schedule = (opts: Partial<LessonScheduleInput>, code: number | number[] = 200) =>
    call(
      'PUT',
      'A/lesson-schedule/commands/' + randomUUID(),
      {
        lessonId: null,
        expected: 0,
        classId: 'C4',
        day,
        startsAt: '10:00',
        endsAt: '11:00',
        teacherId: 'T1',
        room: '가명 101',
        reason: '보강 일정',
        ...opts,
      },
      code,
    );
  const save = (
    student: string,
    input: MakeupInput,
    status: number | number[] = 200,
    key = randomUUID(),
  ) => call('PUT', base + '/students/' + student + '/commands/' + key, input, status);
  const materials: MakeupInput = {
    mode: 'materials',
    status: 'planned',
    targetLesson: null,
    note: '자료 준비',
    expected: 0,
  };
  const bills = async () =>
    (
      await owner.query(
        'SELECT (SELECT count(*) FROM billing.invoices) AS invoices,(SELECT count(*) FROM billing.entries) AS entries',
      )
    ).rows[0];
  const before = await bills();
  await mark(source, 'S2', 'absent');
  await mark(source, 'S5', 'absent');
  const target = (await schedule({ makeupCapacity: 1 })).json().id;
  const plan: MakeupInput = {
    ...materials,
    mode: 'session',
    targetLesson: target,
    note: '가명 대면 보강',
  };
  const studyRoom = randomUUID();
  await call('PUT','A/lesson-schedule/rooms/commands/'+studyRoom,
    { campus:'동관',name:'가명 자습실',kind:'study',capacity:10 });
  const studyBooking = randomUUID(), studyPath = 'A/lesson-schedule/rooms/'+studyRoom+'/seats/'+studyBooking;
  await call('PUT',studyPath,{ student:'S2',day,startsAt:'10:00',endsAt:'11:00',seat:1,note:'가명 자습 예약' });
  const studyConflict = await save('S2',plan,409);
  assert.match(studyConflict.json().message,/자습 좌석/);
  await call('PUT',studyPath+'/cancel/'+randomUUID(),{ note:'가명 자습 취소' });
  let assigned = '',
    other = '';

  await t.test('기존 반 전체 보강과 개인 명부, 마지막 자리 경합·재시도·학원 격리', async () => {
    assert.deepEqual((await roster('L2')).rows.map((r: { id: string }) => r.id).sort(), [
      'S1',
      'S2',
    ]);
    assert.deepEqual((await roster(target)).rows, []);
    assert.deepEqual((await board()).rows.map((r) => r.student).sort(), ['S2', 'S5']);
    const keys = [randomUUID(), randomUUID()];
    const results = await Promise.all(
      ['S2', 'S5'].map((student, i) => save(student, plan, [200, 409], keys[i])),
    );
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
    const won = results.findIndex((r) => r.statusCode === 200);
    assigned = ['S2', 'S5'][won];
    other = ['S2', 'S5'][1 - won];
    assert.deepEqual((await save(assigned, plan, 200, keys[won])).json(), { version: 1 });
    await save(assigned, { ...plan, note: '다른 요청' }, 409, keys[won]);
    assert.equal((await board()).targets.find((s) => s.id === target)?.booked, 1);
    assert.deepEqual(
      (await roster(target)).rows.map((r: { id: string }) => r.id),
      [assigned],
    );
    await save(other, { ...materials, targetLesson: target }, 400);
    await save(other, { ...plan, targetLesson: 'L2' }, 409);
    await save(other, { ...plan, targetLesson: 'L4' }, 409);
    await call('GET', 'B/makeups/' + source, undefined, 404);
    assert.deepEqual((await call('GET', 'B/makeups/L4')).json().rows, []);
    await call('GET', base, undefined, 403, teacher);
    await call(
      'PUT',
      base + '/students/' + other + '/commands/' + randomUUID(),
      materials,
      403,
      teacher,
    );
    for (const url of [base, base + '/students/' + assigned + '/history']) {
      for (const [cookie, status] of [[desk, 200], [teacher, 403], ['', 401]] as const) {
        const head = await call('HEAD', url, undefined, status, cookie);
        assert.equal(head.rawPayload.length, 0, url);
        assert.match(String(head.headers['cache-control']), /no-store/, url);
      }
    }
    await call('GET', base + '/students/' + assigned + '/history', undefined, 403, teacher);
  });

  await t.test('자료 예약·수령·정정, 결석 정정 뒤 이력과 별도 직원 취소', async () => {
    await save(other, materials);
    await save(other, { ...materials, status: 'completed', note: '자료 직접 수령', expected: 1 });
    await save(other, { ...materials, note: '오래된 창', expected: 1 }, 409);
    await mark(source, other, 'late', 1);
    assert.equal((await board()).rows.find((r) => r.student === other)?.absenceStatus, 'late');
    await save(other, { ...materials, expected: 2 }, 409);
    await save(other, {
      ...materials,
      status: 'cancelled',
      note: '원 출결 정정 확인',
      expected: 2,
    });
    const history = (await call('GET', base + '/students/' + other + '/history')).json();
    assert.deepEqual(
      history.map((h: { version: number; status: string }) => [h.version, h.status]),
      [
        [3, 'cancelled'],
        [2, 'completed'],
        [1, 'planned'],
      ],
    );
    assert.equal(history[1].note, '자료 직접 수령');
    await mark(source, other, 'absent', 2);
  });

  await t.test('학생의 다른 수업 충돌과 인접 시간, 학습·리포트·출결의 동일 명부', async () => {
    // Both source pupils attend C1. Teacher and room differ from their explicit C4 makeup.
    await schedule({ classId: 'C1', teacherId: 'MT2', room: '가명 202' }, 409);
    await schedule({
      classId: 'C1',
      teacherId: 'MT2',
      room: '가명 202',
      startsAt: '11:00',
      endsAt: '12:00',
    });
    await schedule({ lessonId: target, expected: 1, day: '2099-04-08' }, 409);
    await save(assigned, { ...plan, status: 'completed', expected: 1 }, 409);
    const item = randomUUID();
    await call(
      'PUT',
      'A/learning/lessons/' + target + '/items/' + item,
      { kind: 'assessment', title: '가명 확인', maximum: 10 },
      200,
      teacher,
    );
    const learning = 'A/learning/items/' + item;
    assert.deepEqual(
      (await call('GET', learning, undefined, 200, teacher))
        .json()
        .rows.map((r: { student: string }) => r.student),
      [assigned],
    );
    await mark(target, other, 'present', 0, 404);
    await call(
      'PUT',
      learning + '/marks/' + other,
      { status: 'scored', score: 0, expectedVersion: 0, commandId: randomUUID(), comment: '' },
      404,
      teacher,
    );
    const reports = (student: string) => 'A/learning/students/' + student + '/reports';
    const preview = async (student: string) =>
      (await call('GET', reports(student) + '/preview?period=week&day=' + day)).json();
    const allowed = await preview(assigned);
    assert.ok(allowed.snapshot.lessons.some((l: { lesson: string }) => l.lesson === target));
    assert.ok(
      !(await preview(other)).snapshot.lessons.some((l: { lesson: string }) => l.lesson === target),
    );
    await call(
      'POST',
      reports(assigned),
      { period: 'week', day, digest: allowed.digest, expectedVersion: 0, commandId: randomUUID() },
      201,
    );
    await save(assigned, { ...plan, status: 'cancelled', expected: 1 }, 409);
    await mark(target, assigned, 'present');
    await save(assigned, { ...plan, status: 'completed', expected: 1, note: '보강 참석 확인' });
    assert.equal(
      (await roster(source)).rows.find((r: { id: string }) => r.id === assigned).status,
      'absent',
    );
    assert.equal((await roster(target)).rows[0].status, 'present');
    const teacherDay = (await call('GET', 'A/lessons?day=' + day, undefined, 200, teacher)).json();
    assert.ok(
      teacherDay.some(
        (l: { id: string; total: number; marked: number }) =>
          l.id === target && l.total === 1 && l.marked === 1,
      ),
    );
    assert.deepEqual(await bills(), before);
  });

  await t.test('미처리 대면 보강 변경·취소는 원 결석 및 기존 등록을 보존한다', async () => {
    const spaced = '2099-04-15';
    const first = (await schedule({ day: spaced, makeupCapacity: 2 })).json().id;
    const next = (
      await schedule({ day: spaced, makeupCapacity: 2, startsAt: '11:00', endsAt: '12:00' })
    ).json().id;
    await save(other, { ...plan, targetLesson: first, expected: 3 });
    await save(other, { ...plan, targetLesson: next, expected: 4 });
    assert.equal((await roster(first)).rows.length, 0);
    assert.deepEqual(
      (await roster(next)).rows.map((r: { id: string }) => r.id),
      [other],
    );
    await save(other, { ...plan, expected: 5, targetLesson: next, status: 'cancelled' });
    assert.equal((await roster(next)).rows.length, 0);
    assert.equal(
      (await roster(source)).rows.find((r: { id: string }) => r.id === other).status,
      'absent',
    );
  });

  await t.test('개인 보강 배정과 다른 반 편성의 동시 충돌, 두 반 신규 등록의 원자성', async () => {
    const raceDay = '2099-08-01';
    const personal = (await schedule({ day: raceDay, makeupCapacity: 2 })).json().id;
    const results = await Promise.all([
      save(other, { ...plan, targetLesson: personal, expected: 6 }, [200, 409]),
      schedule({ day: raceDay, classId: 'C1', teacherId: 'MT2', room: '가명 경합실' }, [200, 409]),
    ]);
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
    assert.equal((await roster(personal)).rows.length, results[0].statusCode === 200 ? 1 : 0);

    const startsOn = '2099-09-08';
    await schedule({ day: startsOn, classId: 'C1' });
    await schedule({ day: startsOn, classId: 'C2', teacherId: 'MT2', room: '다른 강의실' });
    const key = randomUUID(),
      name = '가명충돌등록';
    await call(
      'PUT',
      'A/registrations/' + key,
      {
        name,
        campus: '동관',
        guardian: { id: 'G1' },
        learning: true,
        billing: false,
        guardianSince: startsOn,
        startsOn,
        classIds: ['C1', 'C2'],
      },
      409,
    );
    assert.equal(
      (await owner.query('SELECT FROM school.registration_commands WHERE key=$1', [key])).rowCount,
      0,
    );
    assert.equal(
      (await owner.query("SELECT FROM school.students WHERE org='A' AND name=$1", [name])).rowCount,
      0,
    );
  });
});
