import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { buildServer } from './api.ts';
import { authPool, staffAuth } from './identity.ts';
import type {
  EnrollmentDetail,
  EnrollmentInput,
  ReviewInput,
} from '../shared/enrollment-operations.ts';

test('과목별 휴원·복귀·재등록, 명부·상담·청구 인계를 두 가명 학원에서 대조한다', async (t) => {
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
    const res = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(res.statusCode, 200);
    return res.cookies.map((x) => x.name + '=' + x.value).join('; ');
  }
  const desk = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  const pass = randomUUID(),
    auth = staffAuth(owner, true);
  const { user } = await auth.api.signUpEmail({
    body: { email: 'continuity-desk@academy.example', password: pass, name: '가명 인계 담당' },
  });
  await owner.query("INSERT INTO school.employees VALUES('CM2',$1,'가명 인계 담당')", [user.id]);
  await owner.query("INSERT INTO school.memberships VALUES('A','CM2','operator',true)");
  const desk2 = await login('continuity-desk@academy.example', pass);
  async function withAssistant<T>(check: () => Promise<T>) {
    await owner.query("UPDATE school.memberships SET role='assistant' WHERE org='A' AND actor='T1'");
    try {
      return await check();
    } finally {
      await owner.query("UPDATE school.memberships SET role='teacher' WHERE org='A' AND actor='T1'");
    }
  }
  async function call(
    method: HTTPMethods,
    path: string,
    body?: object,
    status: number | number[] = 200,
    cookie = desk,
  ) {
    const r = await web.inject({
      method,
      url: '/api/school/' + path,
      headers: { origin, cookie },
      payload: body,
    });
    assert.ok(
      (Array.isArray(status) ? status : [status]).includes(r.statusCode),
      method + ' ' + path + ' ' + r.statusCode + ' ' + r.body,
    );
    return r;
  }
  const resource = (student: string, org = 'A') => org + '/enrollment-operations/' + student;
  const detail = async (student: string, day: string, org = 'A'): Promise<EnrollmentDetail> =>
    (await call('GET', resource(student, org) + '?day=' + day)).json();
  const base: EnrollmentInput = {
    classId: 'C1',
    startsOn: '2026-09-01',
    action: 'pause',
    expected: 0,
    effective: '2027-01-01',
    targetClass: null,
    plannedReturn: null,
    reason: '가명 과정 처리',
  };
  const change = (
    student: string,
    body: Partial<EnrollmentInput>,
    status: number | number[] = 200,
    k = randomUUID(),
    org = 'A',
    cookie = desk,
  ) => call('PUT', resource(student, org) + '/changes/' + k, { ...base, ...body }, status, cookie);
  const roster = async (lesson: string) =>
    ((await call('GET', 'A/lessons/' + lesson)).json().rows as { id: string }[]).map((r) => r.id);
  const reg = (name: string, classes: string[], since: string) =>
    call('PUT', 'A/registrations/' + randomUUID(), {
      name,
      campus: '동관',
      guardian: { id: 'G1' },
      learning: true,
      billing: true,
      guardianSince: since,
      classIds: classes,
      startsOn: since,
    });
  const sid = (await reg('가명연속수강', ['C1', 'C4'], '2026-09-01')).json().id as string;
  await owner.query(`INSERT INTO school.lessons(org,id,class_id,day,starts_at,kind)
    SELECT 'A','continue-'||k||d,k,d::date,CASE k WHEN 'C1' THEN time '12:00' WHEN 'C2' THEN time '13:00' ELSE time '14:00' END,'정규' FROM unnest(ARRAY['C1','C2','C4']) k,
    unnest(ARRAY['2026-12-31','2027-01-01','2027-01-08','2027-02-01','2027-03-01','2027-03-02']) d`);
  const date = '2026-11-25';
  await t.test('수강 변경 목록·상세의 GET과 HEAD는 운영 소속을 따른다', async () => {
    const query = '?day=' + date;
    const board = 'A/enrollment-operations' + query;
    const student = resource(sid) + query;
    for (const [url, actor, status] of [
      ...[board, student].flatMap((url) =>
        ([[desk, 200], [desk2, 200], [teacher, 403], ['', 401]] as const)
          .map(([actor, status]) => [url, actor, status] as const),
      ),
      [resource(sid, 'B') + query, desk, 404],
      [resource(sid, 'B') + query, desk2, 403],
    ] as const) {
      await call('GET', url, undefined, status, actor);
      const head = await call('HEAD', url, undefined, status, actor);
      assert.equal(head.rawPayload.length, 0, url);
      assert.match(String(head.headers['cache-control']), /no-store/);
    }
  });
  for (const [lesson, status] of [
    ['L1', 'present'],
    ['L2', 'present'],
    ['C1-20261125', 'late'],
  ])
    await call(
      'PUT',
      'A/lessons/' + lesson + '/attendance/' + sid,
      { expectedVersion: 0, commandId: randomUUID(), status },
      200,
      teacher,
    );
  const item = randomUUID();
  await call('PUT', 'A/learning/lessons/L1/items/' + item, {
    title: '가명 종전 성적',
    kind: 'assessment',
    maximum: 10,
  });
  await call('PUT', 'A/learning/items/' + item + '/marks/' + sid, {
    expectedVersion: 0,
    commandId: randomUUID(),
    status: 'scored',
    score: 5,
    comment: '',
  });
  const invoice = randomUUID();
  await call('PUT', 'A/students/' + sid + '/billing/' + invoice, {
    guardian: 'G1',
    title: '종전 수강료',
    amount: 30000,
  });
  const finance = (await call('GET', 'A/students/' + sid + '/billing')).json();
  const saveKey = randomUUID();
  await change(sid, { action: 'pause', effective: '2026-11-09' }, 409);
  const transition = { action: 'unanswered' as const, effective: '2027-01-01' };
  const beforeDenied = await detail(sid, transition.effective);
  const rosterBefore = await roster('continue-C12027-01-01');
  await change(sid, transition, 403, saveKey, 'A', teacher);
  await change(sid, transition, 401, saveKey, 'A', '');
  await withAssistant(async () => {
    await change(sid, transition, 403, saveKey, 'A', teacher);
    assert.deepEqual(await detail(sid, transition.effective), beforeDenied);
    assert.deepEqual(await roster('continue-C12027-01-01'), rosterBefore);
  });
  await change(sid, transition);
  assert.ok((await roster('continue-C12027-01-01')).includes(sid));
  const pause = { action: 'pause' as const, expected: 1, plannedReturn: '2027-01-07' };
  await Promise.all([change(sid, pause, 200, saveKey), change(sid, pause, 200, saveKey)]);
  await change(sid, { ...pause, reason: '다른 사유' }, 409, saveKey);
  assert.ok((await roster('continue-C12026-12-31')).includes(sid));
  assert.ok(!(await roster('continue-C12027-01-01')).includes(sid));
  assert.ok((await roster('continue-C42027-01-01')).includes(sid));
  await change(sid, { action: 'plan-return', expected: 2, plannedReturn: '2027-01-08' });
  await change(sid, { action: 'resume', expected: 3, effective: '2027-01-08' });
  const after = await detail(sid, '2027-01-08');
  const returned = after.periods.find((p) => p.classId === 'C1' && p.startsOn === '2027-01-08')!;
  assert.equal(returned.originStart, base.startsOn);
  assert.equal(returned.secondLesson, date); // The individually completed makeup did not advance the regular count.
  assert.ok((await roster('continue-C12027-01-08')).includes(sid));
  const duringPause = (await call('GET', 'A/enrollment-operations?day=2027-01-05&q=' + sid))
    .json()
    .find((r: { classId: string }) => r.classId === 'C1');
  assert.deepEqual(
    [duringPause.active, duringPause.action, duringPause.plannedReturn],
    [false, 'plan-return', '2027-01-08'],
  );
  const duringReturn = (await call('GET', 'A/enrollment-operations?day=2027-01-08&q=' + sid))
    .json()
    .find((r: { classId: string }) => r.classId === 'C1');
  assert.deepEqual([duringReturn.active, duringReturn.action], [true, 'resume']);
  assert.equal(after.history.length, 4);
  await change(sid, { action: 'resume', expected: 4, effective: '2027-01-10' }, 409);
  const task = randomUUID(),
    review: ReviewInput = {
      task,
      classId: 'C1',
      startsOn: base.startsOn,
      expected: 0,
      basis: 'two-lessons',
      due: date,
      owner: 'M1',
      status: 'assigned',
      reason: '실제 정규 두 회 확인',
      consultation: null,
    };
  const reviews = resource(sid) + '/reviews/';
  await call('PUT', reviews + randomUUID(), { ...review, due: '2026-11-12' }, 409);
  const cmd = randomUUID();
  const beforeReview = await detail(sid, date);
  await call('PUT', reviews + cmd, review, 403, teacher);
  await withAssistant(() => call('PUT', reviews + cmd, review, 403, teacher));
  assert.deepEqual(await detail(sid, date), beforeReview);
  await call('PUT', reviews + cmd, review);
  await call('PUT', reviews + cmd, review);
  await call(
    'PUT',
    reviews + randomUUID(),
    { ...review, task: randomUUID(), owner: 'CM2' },
    409,
    desk2,
  );
  await call(
    'PUT',
    reviews + randomUUID(),
    { ...review, expected: 1, status: 'contacted', owner: 'CM2', reason: '담당 인계 후 통화 확인' },
    200,
    desk2,
  );
  await call('PUT', reviews + randomUUID(), { ...review, expected: 1, status: 'done' }, 409);
  await call('PUT', reviews + randomUUID(), {
    ...review,
    expected: 2,
    status: 'done',
    owner: 'CM2',
  });
  assert.equal((await detail(sid, '2027-01-08')).reviews.length, 3);
  await change(sid, {
    action: 'transfer',
    classId: 'C1',
    startsOn: '2027-01-08',
    effective: '2027-02-01',
    targetClass: 'C2',
  });
  await change(sid, { action: 'end', classId: 'C4', effective: '2027-02-01' });
  assert.ok(!(await roster('continue-C12027-02-01')).includes(sid));
  assert.ok(!(await roster('continue-C42027-02-01')).includes(sid));
  assert.ok((await roster('continue-C22027-02-01')).includes(sid));
  const feb = await detail(sid, '2027-02-01');
  assert.deepEqual(
    feb.billingCandidates.map((c) => [c.classId, c.startsOn, c.sourceClass, c.sourceStart]),
    [['C2', '2027-02-01', 'C1', '2027-01-08']],
  );
  assert.equal(feb.periods.find((p) => p.classId === 'C2')?.secondLesson, date);
  assert.deepEqual((await call('GET', 'A/students/' + sid + '/billing')).json(), finance);
  const history = (
    await call('GET', 'A/learning/items/' + item + '/marks/' + sid + '/history')
  ).json();
  assert.equal(history[0].score, 5);
  await change(sid, {
    action: 'withdraw',
    classId: 'C2',
    startsOn: '2027-02-01',
    effective: '2027-03-01',
  });
  await change(sid, {
    action: 'readmit',
    classId: 'C2',
    startsOn: '2027-02-01',
    effective: '2027-03-02',
    expected: 1,
  });
  const fresh = (await detail(sid, '2027-03-02')).periods.find((p) => p.startsOn === '2027-03-02')!;
  assert.equal(fresh.originStart, '2027-03-02');
  assert.equal(fresh.secondLesson, null);
  await change(sid, {
    classId: 'C2',
    startsOn: '2027-03-02',
    action: 'renew',
    effective: '2027-04-01',
  });
  const renewed = (await detail(sid, '2027-04-01')).periods.find(
    (p) => p.startsOn === '2027-04-01',
  )!;
  assert.equal(renewed.originStart, '2027-03-02');

  await owner.query(
    "INSERT INTO school.classes(org,id,name,campus,capacity) VALUES('A','LIMITED','가명 소수반','동관',1)",
  );
  const other = (await reg('가명둘째', ['C1'], '2026-09-01')).json().id;
  const seats = await Promise.all([
    change('S2', { action: 'transfer', targetClass: 'LIMITED' }, [200, 409]),
    change(
      other,
      { action: 'transfer', targetClass: 'LIMITED' },
      [200, 409],
      randomUUID(),
      'A',
      desk2,
    ),
  ]);
  assert.deepEqual(seats.map((r) => r.statusCode).sort(), [200, 409]);
  const sibling = {
    kind: 'sibling',
    target: other,
    linked: true,
    expected: 0,
    since: date,
    learning: false,
    billing: false,
    reason: '두 학적의 형제 관계 확인',
  };
  const familyPath = resource(sid) + '/family/' + randomUUID();
  const beforeFamily = await Promise.all([detail(sid, date), detail(other, date)]);
  await call('PUT', familyPath, sibling, 403, teacher);
  await withAssistant(() => call('PUT', familyPath, sibling, 403, teacher));
  assert.deepEqual(await Promise.all([detail(sid, date), detail(other, date)]), beforeFamily);
  await call('PUT', familyPath, sibling);
  assert.equal((await detail(other, date)).family.find((p) => p.id === sid)?.linked, true);
  assert.ok(!(await detail(other, date)).guardians.some((g) => g.id === 'G3'));
  await call('PUT', resource(sid) + '/family/' + randomUUID(), {
    ...sibling,
    kind: 'guardian',
    target: 'G3',
    learning: true,
    billing: false,
  });
  assert.ok(
    (await detail(sid, date)).guardians.some((g) => g.id === 'G3' && g.learning && !g.billing),
  );
  assert.ok(!(await detail(other, date)).guardians.some((g) => g.id === 'G3'));
  await call('PUT', resource(sid) + '/family/' + randomUUID(), {
    ...sibling,
    linked: false,
    expected: 1,
  });
  assert.equal((await detail(other, date)).family.find((p) => p.id === sid)?.linked, false);
  await call('GET', resource(sid, 'B') + '?day=' + date, undefined, 404);
  await call('GET', resource('S2') + '?day=' + date, undefined, 403, teacher);
  await change(
    'S4',
    { action: 'pause', classId: 'C3', plannedReturn: '2027-01-10' },
    200,
    randomUUID(),
    'B',
  );
  await change(
    'S4',
    { action: 'plan-return', classId: 'C3', plannedReturn: '2027-01-11', expected: 1 },
    200,
    randomUUID(),
    'B',
  );
  assert.equal((await detail('S4', '2027-01-02', 'B')).periods[0].plannedReturn, '2027-01-11');
  await owner.query("UPDATE school.memberships SET active=false WHERE org='A' AND actor='CM2'");
  await change('S2', { action: 'unanswered' }, 403, randomUUID(), 'A', desk2);
});
