import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './api.ts';
import { authPool, staffAuth } from './identity.ts';

test('가명 학원 입학 문의에서 후보·인계·동시 확정·회차 명부까지', async (t) => {
  const app = await buildServer();
  await app.init();
  const web: FastifyInstance = app.getHttpAdapter().getInstance();
  const owner = new Pool({ connectionString: process.env.STAFF_TEST_OWNER_URL });
  t.after(async () => {
    await app.close();
    await owner.end();
  });
  const origin = process.env.STAFF_ORIGIN!;
  async function login(email: string, password: string) {
    const r = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(r.statusCode, 200);
    return r.cookies.map((c) => c.name + '=' + c.value).join('; ');
  }
  const desk = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  async function call(
    cookie: string,
    method: 'GET' | 'PUT' | 'POST',
    path: string,
    payload?: object,
    expected = 200,
  ) {
    const r = await web.inject({ method, url: '/api/school/' + path, headers: { cookie, origin }, payload });
    assert.equal(r.statusCode, expected, path + ' ' + r.body);
    return r.json();
  }
  const email = randomUUID() + '@academy.example', password = randomUUID();
  const identity = authPool(process.env.STAFF_TEST_OWNER_URL!);
  const { user } = await staffAuth(identity, true).api.signUpEmail({ body: { name: '가명 입학 조교', email, password } })
    .finally(() => identity.end());
  await owner.query("INSERT INTO school.employees VALUES('admissions-assistant',$1,'가명 입학 조교')", [user.id]);
  await owner.query("INSERT INTO school.memberships VALUES('A','admissions-assistant','assistant',true)");
  const assistant = await login(email, password);
  const base = 'A/admissions/',
    intake = {
      name: '문의가람',
      contact: '010-0000-3344',
      course: '독해',
      source: '전화',
      owner: 'M1',
      note: '첫 문의',
      nextOn: '2026-11-21',
    };
  const key = randomUUID();
  const row = await call(desk, 'PUT', base + 'intake/' + key, intake);
  assert.equal((await call(desk, 'PUT', base + 'intake/' + key, intake)).id, row.id);
  await call(desk, 'PUT', base + 'intake/' + key, { ...intake, course: '문법' }, 409);
  const search = { name: '형제별', contact: '010 0000 3344' };
  assert.equal((await call(desk, 'POST', base + 'candidates', search))[0].id, row.id);
  assert.deepEqual(await call(desk, 'POST', 'B/admissions/candidates', search), []);
  await call(teacher, 'POST', base + 'candidates', search, 403);
  await call(desk, 'GET', 'B/admissions/' + row.id, undefined, 404);
  const repeat = await call(desk, 'PUT', base + 'intake/' + randomUUID(), {
    ...intake,
    target: row.id,
    expected: 1,
    source: '방문',
    note: '과정 문의',
  });
  const sibling = await call(desk, 'PUT', base + 'intake/' + randomUUID(), { ...intake, name: '형제별' });
  assert.equal(repeat.events.length, 2);
  assert.notEqual(row.id, sibling.id);
  assert.equal((await call(desk, 'GET', 'A/admissions')).rows.length, 2);
  const handoff = {
    ...intake,
    stage: 'hold',
    expected: 2,
    examOn: '2026-11-23',
    examResult: '',
    note: '일정 조정',
  };
  await call(desk, 'PUT', base + row.id + '/handoff/' + randomUUID(), handoff);
  await call(desk, 'PUT', base + row.id + '/handoff/' + randomUUID(), { ...handoff, stage: 'pending' }, 409);
  const pending = await call(desk, 'PUT', base + row.id + '/handoff/' + randomUUID(), {
    ...handoff,
    expected: 3,
    stage: 'pending',
  });
  assert.equal(pending.events[0].changes.before.stage, 'hold');
  const input = {
    name: '문의가람',
    campus: '동관',
    guardian: { id: 'G1' },
    learning: true,
    billing: true,
    guardianSince: '2026-11-12',
    classIds: ['C1'],
    startsOn: '2026-11-12',
  };
  const target = base + row.id + '/registration/';
  await call(desk, 'PUT', target + randomUUID(), { expected: 4, input: { ...input, classIds: ['C3'] } }, 400);
  assert.equal((await call(desk, 'GET', base + row.id)).stage, 'pending');
  assert.equal((await owner.query("SELECT FROM school.students WHERE name='문의가람'")).rowCount, 0);
  const inquiry = base + row.id;
  const before = await call(desk, 'GET', inquiry);
  for (const [path, cookie, expected] of [
    ...['A/admissions', inquiry].flatMap((path) =>
      ([[desk, 200], [teacher, 403], [assistant, 403], ['', 401]] as const)
        .map(([cookie, status]) => [path, cookie, status] as const),
    ),
    ['B/admissions/' + row.id, desk, 404],
  ] as const) {
    const url = '/api/school/' + path;
    assert.equal((await web.inject({ method: 'GET', url, headers: { cookie, origin } })).statusCode, expected, path);
    const head = await web.inject({ method: 'HEAD', url, headers: { cookie, origin } });
    assert.equal(head.statusCode, expected, path);
    assert.equal(head.rawPayload.length, 0, path);
    assert.match(String(head.headers['cache-control']), /no-store/);
  }
  for (const cookie of [teacher, assistant]) {
    await call(cookie, 'PUT', inquiry + '/handoff/' + randomUUID(), { ...handoff, expected: 4 }, 403);
    await call(cookie, 'PUT', target + randomUUID(), { expected: 4, input }, 403);
    assert.deepEqual(await call(desk, 'GET', inquiry), before);
    assert.equal((await owner.query("SELECT FROM school.students WHERE org='A' AND name='문의가람'")).rowCount, 0);
  }
  // Use two independently authenticated employees on the disposable database.
  await owner.query("UPDATE school.memberships SET role='operator' WHERE org='A' AND actor='T1'");
  let a, b;
  try {
    [a, b] = await Promise.all(
      [desk, teacher].map((cookie) => call(cookie, 'PUT', target + randomUUID(), { expected: 4, input })),
    );
    assert.equal(a.student, b.student);
    await call(
      teacher,
      'PUT',
      target + randomUUID(),
      { expected: 4, input: { ...input, billing: false } },
      409,
    );
  } finally {
    await owner.query("UPDATE school.memberships SET role='teacher' WHERE org='A' AND actor='T1'");
  }
  assert.equal(a.events.filter((e: { kind: string }) => e.kind === 'registration').length, 1);
  assert.equal(
    (await owner.query('SELECT FROM school.registration_audit WHERE subject=$1', [a.student])).rowCount,
    3,
  );
  assert.equal((await call(desk, 'GET', 'A/students/' + a.student)).inquiries[0].id, row.id);
  assert.ok(
    !(await call(teacher, 'GET', 'A/lessons/L1')).rows.some((s: { id: string }) => s.id === a.student),
  );
  assert.ok(
    (await call(teacher, 'GET', 'A/lessons/L2')).rows.some((s: { id: string }) => s.id === a.student),
  );
  await call(desk, 'PUT', base + sibling.id + '/registration/' + randomUUID(), {
    existing: 'S5',
    expected: 1,
    input: { ...input, name: '서가람', classIds: ['C4'], guardian: { id: 'G2' } },
  });
  assert.equal((await call(desk, 'GET', base + sibling.id)).student, 'S5');
  const other = await call(desk, 'PUT', 'B/admissions/intake/' + key, { ...intake, name: '학원비가람' });
  const converted = await call(desk, 'PUT', 'B/admissions/' + other.id + '/registration/' + randomUUID(), {
    input: { ...input, name: '학원비가람', guardian: { id: 'G4' }, classIds: ['C3'] },
    expected: 1,
  });
  assert.ok(converted.student);
});
