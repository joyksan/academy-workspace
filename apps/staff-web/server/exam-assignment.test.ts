import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './api.ts';
import { authPool } from './identity.ts';

test('시험 담당의 휴직·직무 변경 중 배정을 회수하고 복직 뒤 명부 접근을 막는다', async (t) => {
  const app = await buildServer();
  await app.init();
  const web: FastifyInstance = app.getHttpAdapter().getInstance();
  const db = authPool(process.env.STAFF_TEST_OWNER_URL!);
  t.after(async () => {
    await app.close();
    await db.end();
  });
  const origin = process.env.STAFF_ORIGIN!;
  async function login(email: string, password: string) {
    const response = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(response.statusCode, 200, response.body);
    return response.cookies.map((c) => c.name + '=' + c.value).join('; ');
  }
  const desk = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  async function call(
    method: 'GET' | 'PUT',
    path: string,
    payload?: object,
    cookie = desk,
    expected = 200,
  ) {
    const res = await web.inject({
      method, url: '/api/school/' + path, headers: { origin, cookie }, payload,
    });
    assert.equal(res.statusCode, expected, method + ' ' + path + ' ' + res.body);
    return res.json();
  }

  const exam = randomUUID();
  const session = '/level-tests/sessions/' + exam;
  const path = '/exam-access/' + exam + '/assignees';
  const assign = (org: string, allowed: boolean, expected: number, status = 200) =>
    call('PUT', org + path + '/T1', { allowed, expected }, desk, status);
  const current = async (org: string) =>
    (await call('GET', org + path)).find((s: { actor: string }) => s.actor === 'T1');
  await db.query("INSERT INTO school.memberships(org,actor,role) VALUES('B','T1','assistant')");
  for (const org of ['A', 'B']) {
    await call('PUT', org + session, {
      name: '가명 입학 시험',
      day: '2027-01-05',
      time: '10:00',
      capacity: 2,
      sections: [{ name: '독해', max: 20 }],
    });
    assert.equal((await assign(org, true, 0)).version, 1);
    await call('GET', org + session, undefined, teacher);
  }
  await db.query("UPDATE school.memberships SET active=false WHERE org='A' AND actor='T1'");
  await call('GET', 'A' + session, undefined, teacher, 403);
  const suspended = await current('A');
  assert.ok(suspended, '휴직 중에도 운영자는 기존 시험 배정을 찾아야 한다.');
  assert.equal(suspended.allowed, true);
  assert.equal(suspended.canAssign, false);
  await assign('A', true, 1, 400);
  await assign('A', false, 0, 409);
  const revoked = await Promise.all([assign('A', false, 1), assign('A', false, 1)]);
  assert.deepEqual(revoked.map((r) => r.version), [2, 2]);
  assert.equal(await current('A'), undefined);
  assert.equal((await current('B')).allowed, true);
  await call('GET', 'B' + session, undefined, teacher);
  await db.query("UPDATE school.memberships SET active=true WHERE org='A' AND actor='T1'");
  assert.equal((await current('A')).allowed, false);
  assert.equal((await current('A')).canAssign, true);
  await call('GET', 'A' + session, undefined, teacher, 403);
  assert.deepEqual(await call('GET', 'A/level-tests/assigned', undefined, teacher), []);

  await db.query("UPDATE school.memberships SET role='operator' WHERE org='B' AND actor='T1'");
  assert.equal((await current('B')).canAssign, false);
  await assign('B', true, 1, 400);
  assert.equal((await assign('B', false, 1)).version, 2);
  await db.query("UPDATE school.memberships SET role='assistant' WHERE org='B' AND actor='T1'");
  await call('GET', 'B' + session, undefined, teacher, 403);
});
