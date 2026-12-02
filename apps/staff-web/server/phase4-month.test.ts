import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { buildServer } from './api.ts';
test('같은 달의 정기 청구·입금 대사·환불·실지출·근태·강사 명세를 원거래로 추적한다', async (t) => {
  const app = await buildServer();
  await app.init();
  t.after(() => app.close());
  const web: FastifyInstance = app.getHttpAdapter().getInstance(),
    origin = process.env.STAFF_ORIGIN!;
  async function session(email: string, password: string) {
    const login = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(login.statusCode, 200);
    const cookie = login.cookies.map((c) => c.name + '=' + c.value).join('; ');
    return async (method: HTTPMethods, url: string, payload?: object, expected = 200) => {
      const r = await web.inject({ method, url, headers: { origin, cookie }, payload });
      assert.equal(r.statusCode, expected, method + ' ' + url + ' ' + r.body);
      return r.json();
    };
  }
  const desk = await session('desk@academy.example', process.env.STAFF_DESK_PASSWORD!),
    teacher = await session('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  const { restorePhase4Month } = await import(
    new URL('../../tests/phase4-month-restore.mjs', import.meta.url).href
  );
  const scope = { desk, teacher, ownerUrl: process.env.STAFF_TEST_OWNER_URL };
  assert.deepEqual(
    await restorePhase4Month({ ...scope, prepare: true }),
    await restorePhase4Month({ ...scope, prepare: false }),
  );
});
