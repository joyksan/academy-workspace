import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Pool } from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './api.ts';

test('시험 회차의 마지막 좌석·재예약·영점/결시/정정 및 학원별 권한', async (t) => {
  const app = await buildServer();
  await app.init();
  t.after(() => app.close());
  const web: FastifyInstance = app.getHttpAdapter().getInstance();
  const origin = process.env.STAFF_ORIGIN!;
  async function login(email: string, password: string) {
    const response = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(response.statusCode, 200);
    return response.cookies.map((cookie) => cookie.name + '=' + cookie.value).join('; ');
  }
  const desk = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  function request(method: 'GET' | 'PUT', path: string, payload?: object, cookie = desk) {
    return web.inject({ method, url: '/api/school/' + path, headers: { origin, cookie }, payload });
  }
  async function accepted(method: 'GET' | 'PUT', path: string, payload?: object, cookie = desk) {
    const response = await request(method, path, payload, cookie);
    assert.equal(response.statusCode, 200, response.body);
    return response.json();
  }

  const examId = randomUUID();
  const base = 'A/level-tests/sessions/' + examId;
  const exam = {
    name: '중등 1차',
    day: '2027-01-09',
    time: '09:30',
    capacity: 1,
    sections: [{ name: '독해', max: 30 }],
  };
  assert.equal((await accepted('PUT', base, exam)).booked, 0);
  assert.equal((await accepted('PUT', base, exam)).id, examId);
  assert.equal((await request('PUT', base, { ...exam, capacity: 2 })).statusCode, 409);
  assert.equal(
    (
      await request('PUT', 'A/level-tests/sessions/' + randomUUID(), {
        ...exam,
        sections: [...exam.sections, ...exam.sections],
      })
    ).statusCode,
    400,
  );
  assert.equal((await request('GET', base, undefined, teacher)).statusCode, 403);
  assert.equal((await request('GET', 'B/level-tests/sessions/' + examId)).statusCode, 404);
  await accepted('PUT', 'B/level-tests/sessions/' + examId, exam);

  const enquiries = await Promise.all(
    ['강가람', '강나래'].map((name) =>
      accepted('PUT', 'A/admissions/intake/' + randomUUID(), {
        name,
        course: '독해',
        contact: '010-0000-0011',
        source: '방문',
        owner: 'M1',
      }),
    ),
  );
  const ids = enquiries.map((inquiry) => inquiry.id as string);
  const keys = ids.map(() => randomUUID());
  const path = (index: number, key: string) => base + '/inquiries/' + ids[index] + '/' + key;
  const reserve = { action: 'reserve', expected: 0 };
  // Grant the second independently signed-in employee operator rights in this disposable DB.
  const owner = new Pool({ connectionString: process.env.STAFF_TEST_OWNER_URL });
  t.after(async () => {
    try {
      await owner.query("UPDATE school.memberships SET role='teacher' WHERE org='A' AND actor='T1'");
    } finally {
      await owner.end();
    }
  });
  await owner.query("UPDATE school.memberships SET role='operator' WHERE org='A' AND actor='T1'");
  assert.equal(
    (await request('PUT', path(0, randomUUID()), { ...reserve, expected: Number.MAX_SAFE_INTEGER }))
      .statusCode,
    400,
  );
  const actors = [desk, teacher];
  const competing = await Promise.all(
    keys.map((key, index) => request('PUT', path(index, key), reserve, actors[index])),
  );
  assert.deepEqual(competing.map((result) => result.statusCode).sort(), [200, 409]);
  const first = competing.findIndex((result) => result.statusCode === 200);
  const next = first === 0 ? 1 : 0;
  const cancel = { action: 'cancel', expected: 1, note: '다른 회차 희망' };
  assert.equal((await accepted('PUT', path(first, randomUUID()), cancel)).version, 2);
  assert.equal((await accepted('PUT', path(first, keys[first]), reserve, actors[first])).version, 1);
  assert.equal((await accepted('GET', base)).session.booked, 0);
  assert.equal((await request('PUT', path(next, keys[first]), reserve, actors[first])).statusCode, 409);
  assert.equal(
    (await accepted('PUT', path(first, randomUUID()), { action: 'reserve', expected: 2 })).version,
    3,
  );
  assert.equal((await accepted('PUT', path(first, randomUUID()), { ...cancel, expected: 3 })).version, 4);
  assert.equal((await accepted('PUT', path(next, keys[next]), reserve)).version, 1);
  assert.equal((await accepted('GET', 'B/level-tests/sessions/' + examId)).session.booked, 0);
  assert.equal(
    (
      await request(
        'PUT',
        'B/level-tests/sessions/' + examId + '/inquiries/' + ids[next] + '/' + randomUUID(),
        reserve,
      )
    ).statusCode,
    404,
  );

  const record = (expected: number, status: string, scores = {}) => ({
    action: 'record',
    expected,
    status,
    scores,
  });
  assert.equal((await accepted('PUT', path(next, randomUUID()), record(1, 'attended'))).version, 2);
  assert.equal(
    (await request('PUT', path(next, randomUUID()), record(1, 'graded', { 독해: 5 }))).statusCode,
    409,
  );
  assert.equal(
    (await request('PUT', path(next, randomUUID()), record(2, 'graded', { 독해: 31 }))).statusCode,
    400,
  );
  assert.equal((await request('PUT', path(next, randomUUID()), record(2, 'graded', {}))).statusCode, 400);
  assert.equal(
    (await accepted('PUT', path(next, randomUUID()), record(2, 'graded', { 독해: 0 }))).scores.독해,
    0,
  );
  assert.equal((await accepted('PUT', path(next, randomUUID()), record(3, 'absent'))).version, 4);
  const inquiryRead = 'A/level-tests/inquiries/' + ids[next];
  const scopedReads = ['A/level-tests', 'A/level-tests/assigned', base, inquiryRead, path(next, 'history')];
  const checkHead = async (route: string, cookie: string, status: number) => {
    assert.equal((await request('GET', route, undefined, cookie)).statusCode, status, route);
    const head = await web.inject({ method: 'HEAD', url: '/api/school/' + route, headers: { origin, cookie } });
    assert.equal(head.statusCode, status, route);
    assert.equal(head.rawPayload.length, 0, route);
    assert.match(String(head.headers['cache-control']), /no-store/);
  };
  for (const route of scopedReads) {
    await checkHead(route, desk, 200);
    await checkHead(route, teacher, 200); // Independently signed in; currently an operator.
    await checkHead(route, '', 401);
  }
  const history = await accepted('GET', path(next, 'history'));
  assert.deepEqual(
    history.map((event: { status: string }) => event.status),
    ['absent', 'graded', 'attended', 'reserved'],
  );
  assert.equal(history[1].scores.독해, 0);
  assert.ok(history[1].author && history[1].at);
  const inquiryRecords = await accepted('GET', 'A/level-tests/inquiries/' + ids[next]);
  assert.deepEqual(inquiryRecords[0].scores, {});
  assert.equal(inquiryRecords[0].status, 'absent');
  const unchanged = await accepted('GET', 'A/admissions/' + ids[next]);
  assert.equal(unchanged.stage, 'inquiry');
  assert.equal(unchanged.examOn, null);
  assert.equal(unchanged.examResult, '');
  assert.equal((await accepted('GET', base)).rows.length, 2);

  // Preserve the earlier inquiry's free-form exam summary, including after conversion.
  const oldSummary = {
    expected: 1,
    stage: 'consult',
    owner: 'M1',
    examOn: '2026-11-23',
    examResult: '이전 시험 결과 메모',
  };
  const inquiryBase = 'A/admissions/' + ids[next];
  const legacy = await accepted('PUT', inquiryBase + '/handoff/' + randomUUID(), oldSummary);
  const retest = 'A/level-tests/sessions/' + randomUUID();
  await accepted('PUT', retest, { ...exam, name: '추가 응시' });
  const entry = retest + '/inquiries/' + ids[next] + '/';
  const retestKey = randomUUID();
  await accepted('PUT', entry + retestKey, reserve, teacher);
  const registered = await accepted('PUT', inquiryBase + '/registration/' + randomUUID(), {
    expected: legacy.version,
    input: {
      name: enquiries[next].name,
      campus: '동관',
      guardian: { id: 'G1' },
      learning: true,
      billing: true,
      guardianSince: '2026-11-12',
      classIds: ['C1'],
      startsOn: '2026-11-12',
    },
  });
  assert.ok(registered.student);
  assert.equal((await accepted('PUT', entry + randomUUID(), record(1, 'graded', { 독해: 12 }))).version, 2);
  const another = 'A/level-tests/sessions/' + randomUUID();
  await accepted('PUT', another, exam);
  assert.equal(
    (await request('PUT', another + '/inquiries/' + ids[next] + '/' + randomUUID(), reserve)).statusCode,
    409,
  );
  const linked = await accepted('GET', inquiryBase);
  assert.equal(linked.examOn, oldSummary.examOn);
  assert.equal(linked.examResult, oldSummary.examResult);
  assert.equal(linked.student, registered.student);
  await owner.query("UPDATE school.memberships SET role='teacher' WHERE org='A' AND actor='T1'");
  assert.equal((await request('PUT', entry + retestKey, reserve, teacher)).statusCode, 403);
  await checkHead(entry + 'history', teacher, 403);
  await checkHead('A/level-tests', teacher, 403);
  await checkHead(inquiryRead, teacher, 403);
  await checkHead('A/level-tests/assigned', teacher, 200);
  assert.deepEqual(await accepted('GET', 'A/level-tests/assigned', undefined, teacher), []);
});
