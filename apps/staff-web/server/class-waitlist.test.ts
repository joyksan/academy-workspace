import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './api.ts';
import { authPool, staffAuth } from './identity.ts';
import type { ClassWaitlistDetail } from '../shared/class-waitlist.ts';

test('반 정원·대기·수동 승급과 일반 등록이 효력일과 마지막 한 자리를 공유한다', async (t) => {
  const app = await buildServer();
  await app.init();
  const web: FastifyInstance = app.getHttpAdapter().getInstance();
  const owner = authPool(process.env.STAFF_TEST_OWNER_URL!);
  t.after(async () => {
    await app.close();
    await owner.end();
  });
  const origin = process.env.STAFF_ORIGIN!;
  async function login(email: string, password: string) {
    const response = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(response.statusCode, 200);
    return response.cookies.map((entry) => entry.name + '=' + entry.value).join('; ');
  }
  const desk = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  const assistantEmail = randomUUID() + '@academy.example', assistantPassword = randomUUID();
  const { user: assistantUser } = await staffAuth(owner, true).api.signUpEmail({
    body: { email: assistantEmail, password: assistantPassword, name: '가명 검증 조교' },
  });
  await owner.query("INSERT INTO school.employees(actor,auth_id,name) VALUES('audit-assistant',$1,'가명 검증 조교')", [assistantUser.id]);
  await owner.query("INSERT INTO school.memberships(org,actor,role) VALUES ('A','audit-assistant','assistant')");
  const assistant = await login(assistantEmail, assistantPassword);
  async function request(method: 'GET' | 'HEAD' | 'PUT', path: string, payload?: object, cookie = desk) {
    return web.inject({ method, url: '/api/school/' + path, headers: { origin, cookie }, payload });
  }
  async function call(method: 'GET' | 'PUT', path: string, payload?: object, expected = 200, cookie = desk) {
    const response = await request(method, path, payload, cookie);
    assert.equal(response.statusCode, expected, path + ' ' + response.body);
    return response.json();
  }
  const intake = (name: string, org = 'A') =>
    call('PUT', org + '/admissions/intake/' + randomUUID(), {
      name,
      contact: '가명-' + name,
      course: '연습',
      owner: 'M1',
      source: '방문',
      note: '',
    });
  const first = await intake('대기 첫 학생'),
    second = await intake('대기 둘째 학생'),
    b = await intake('다른 학원', 'B');
  const prefix = (id: string, org = 'A') => org + '/admissions/waitlist/classes/' + id;
  const detail = (
    id: string,
    inquiry = first.id,
    org = 'A',
    on = '2098-06-01',
  ): Promise<ClassWaitlistDetail> => call('GET', prefix(id, org) + '?on=' + on + '&inquiry=' + inquiry);
  async function rejectWaitlistWrite(path: string, payload: object, snapshot: () => Promise<unknown>) {
    const before = await snapshot();
    for (const [who, status] of [[teacher, 403], [assistant, 403], ['', 401]] as const) {
      await call('PUT', path, payload, status, who);
      assert.deepEqual(await snapshot(), before, path);
    }
  }
  const cap = (id: string, capacity: number | null, expected: number, status = 200) =>
    call('PUT', prefix(id) + '/capacity/' + randomUUID(), { capacity, expected }, status);
  const join = (id: string, inquiry: string, key = randomUUID(), expected: string | null = null) =>
    call('PUT', prefix(id) + '/inquiries/' + inquiry + '/' + key, { action: 'join', expected });
  const registration = (name: string, classIds: string[]) => ({
    name,
    campus: '동관',
    guardian: { id: 'G1' },
    learning: true,
    billing: false,
    guardianSince: '2098-06-01',
    startsOn: '2098-06-01',
    classIds,
  });
  await owner.query(`INSERT INTO school.classes(org,id,name,campus) VALUES
     ('A','WX','문법','동관'),('A','WY','독해','동관'),('A','WZ','듣기','동관'),('B','WX','문법','동관')`);
  await owner.query(`INSERT INTO school.enrollments(org,student,class_id,starts_on,ends_on) VALUES
    ('A','S1','WX','2099-01-01','2099-02-01'),('A','S2','WX','2099-02-01','2099-03-01')`);
  assert.equal((await detail('WX')).peak, 1);
  assert.equal((await detail('WX')).enrolled, 0);
  assert.equal((await detail('WX', first.id, 'A', '2099-02-01')).enrolled, 1);
  assert.equal((await detail('WX', first.id, 'A', '2099-03-01')).peak, 0);
  assert.deepEqual((await call('GET', prefix('WX') + '?on=2098-06-01')).history, []);
  await cap('WX', 0, 0, 409);
  const capacityPath = prefix('WX') + '/capacity/' + randomUUID();
  const capacity = { capacity: 1, expected: 0 };
  await rejectWaitlistWrite(capacityPath, capacity, () => detail('WX'));
  await call('PUT', capacityPath, capacity);
  await cap('WX', 2, 0, 409);
  const blocked = registration('기간 충돌', ['WX']);
  await call('PUT', 'A/registrations/' + randomUUID(), blocked, 409);
  assert.equal((await owner.query('SELECT FROM school.students WHERE name=$1', [blocked.name])).rowCount, 0);

  const joinKey = randomUUID();
  await rejectWaitlistWrite(prefix('WX') + '/inquiries/' + first.id + '/' + joinKey,
    { action: 'join', expected: null }, () => detail('WX'));
  await join('WX', first.id, joinKey);
  await join('WX', first.id, joinKey);
  await join('WY', first.id);
  await join('WX', second.id);
  const board: ClassWaitlistDetail = await call('GET', prefix('WX') + '?on=2098-06-01');
  assert.deepEqual(board.history, []);
  assert.deepEqual(
    board.waiting.map((e) => e.inquiry),
    [first.id, second.id],
  );
  const list = await detail('WX');
  assert.deepEqual(
    list.waiting.map((e) => e.inquiry),
    [first.id, second.id],
  );
  assert.equal(list.capacity, 1);
  assert.equal(list.history[0].joinedBy.length > 0, true);
  assert.deepEqual((await detail('WX', b.id, 'B')).waiting, []);
  assert.equal((await detail('WX', b.id, 'B')).capacity, null);
  await call('GET', prefix('WX', 'B') + '?on=2098-06-01&inquiry=' + first.id, undefined, 404);
  await call('GET', prefix('WX') + '?on=2098-06-01&inquiry=' + first.id, undefined, 403, teacher);

  const readPath = prefix('WX') + '?on=2098-06-01&inquiry=' + first.id;
  for (const [url, cookie, status] of [
    [readPath, desk, 200], [readPath, teacher, 403], [readPath, '', 401],
    [readPath.replace(/^A/, 'B'), desk, 404],
  ] as const) {
    const response = await request('HEAD', url, undefined, cookie);
    assert.equal(response.statusCode, status);
    assert.equal(response.rawPayload.length, 0);
    assert.match(String(response.headers['cache-control']), /no-store/);
  }
  const secondEntry = list.waiting[1];
  const cancelPath = prefix('WX') + '/inquiries/' + second.id + '/' + randomUUID();
  const cancellation = { action: 'cancel', expected: secondEntry.id };
  await rejectWaitlistWrite(cancelPath, cancellation, () => detail('WX', second.id));
  await call('PUT', cancelPath, cancellation);
  await call('PUT', cancelPath, cancellation);
  await join('WX', second.id, randomUUID(), secondEntry.id);
  await call(
    'PUT',
    prefix('WX') + '/inquiries/' + second.id + '/' + randomUUID(),
    { action: 'cancel', expected: secondEntry.id },
    409,
  );
  assert.deepEqual(
    (await detail('WX')).waiting.map((e) => e.inquiry),
    [first.id, second.id],
  );

  const input = registration(first.name, ['WX']);
  const target = 'A/admissions/' + first.id + '/registration/' + randomUUID();
  await call('PUT', target, { input, expected: first.version }, 409);
  assert.equal((await detail('WX')).history[0].status, 'waiting');
  await cap('WX', 2, 1);
  const registered = await call('PUT', target, { input, expected: first.version });
  assert.equal((await call('PUT', target, { input, expected: first.version })).student, registered.student);
  assert.equal((await detail('WX')).history[0].student, registered.student);
  assert.equal((await detail('WX')).history[0].startsOn, input.startsOn);
  assert.equal((await detail('WY')).history[0].status, 'waiting');
  const extraEntry = (await detail('WY')).history[0];
  const addPath = prefix('WY') + '/inquiries/' + first.id + '/' + randomUUID();
  const add = { action: 'promote', expected: extraEntry.id, startsOn: '2098-09-01' };
  await rejectWaitlistWrite(addPath, add, async () => [
    await detail('WY'),
    (await owner.query('SELECT class_id FROM school.enrollments WHERE org=$1 AND student=$2 ORDER BY class_id',
      ['A', registered.student])).rows,
  ]);
  await call('PUT', addPath, add);
  await call('PUT', addPath, add);
  assert.equal((await detail('WY')).history[0].status, 'promoted');
  assert.deepEqual(
    (
      await owner.query('SELECT class_id FROM school.enrollments WHERE student=$1 ORDER BY class_id', [
        registered.student,
      ])
    ).rows,
    [{ class_id: 'WX' }, { class_id: 'WY' }],
  );

  await cap('WZ', 1, 0);
  const third = await intake('마지막 자리');
  const winner = await Promise.all([
    request('PUT', 'A/registrations/' + randomUUID(), registration('직접 접수', ['WZ'])),
    request('PUT', 'A/admissions/' + third.id + '/registration/' + randomUUID(), {
      input: registration(third.name, ['WZ']),
      expected: third.version,
    }),
  ]);
  assert.deepEqual(winner.map((r) => r.statusCode).sort(), [200, 409], winner.map((r) => r.body).join('\n'));
  assert.equal((await detail('WZ')).peak, 1);
  assert.equal((await detail('WZ')).waiting.length, 0);
  await cap('WZ', null, 1);
  assert.equal((await detail('WZ')).capacity, null);
});
