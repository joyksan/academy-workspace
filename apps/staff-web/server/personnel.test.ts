import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { PDFDocument } from 'pdf-lib';
import { buildServer } from './api.ts';
import { authPool, staffAuth } from './identity.ts';
import { seoulDay } from '../shared/school.ts';
import type { SettlementPreview } from '../shared/settlements.ts';

test('직원 본인 근태·휴가·비용 결재, 위임 회수와 마감 후 정산', async (t) => {
  const app = await buildServer();
  await app.init();
  const db = authPool(process.env.STAFF_TEST_OWNER_URL!),
    web: FastifyInstance = app.getHttpAdapter().getInstance(),
    origin = process.env.STAFF_ORIGIN!;
  t.after(async () => {
    await app.close();
    await db.end();
  });
  const login = async (email: string, password: string) => {
    const res = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(res.statusCode, 200);
    return res.cookies.map((c) => c.name + '=' + c.value).join('; ');
  };
  const peer = async (actor: string, role: string) => {
    const password = randomUUID(),
      email = actor + '@academy.example';
    const { user } = await staffAuth(db, true).api.signUpEmail({ body: { name: actor, email, password } });
    await db.query('INSERT INTO school.employees(actor,auth_id,name) VALUES($1,$2,$1)', [actor, user.id]);
    await db.query("INSERT INTO school.memberships(org,actor,role) VALUES('A',$1,$2)", [actor, role]);
    return login(email, password);
  };
  const [desk, teacher] = await Promise.all([
    login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!),
    login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!),
  ]);
  const delegate = await peer('hr-proxy', 'operator'),
    colleague = await peer('hr-peer', 'teacher'),
    assistant = await peer('hr-assistant', 'assistant');
  const base = '/api/school/A/personnel',
    settle = '/api/school/A/settlements',
    past = '2032-04',
    next = '2032-05',
    day = past + '-08',
    today = seoulDay();
  async function call(url: string, cookie: string, body?: object, expected = 200) {
    const res = await web.inject({
      method: body ? 'PUT' : 'GET',
      url,
      headers: { origin, cookie },
      payload: body,
    });
    assert.equal(res.statusCode, expected, url + ' ' + res.body.slice(0, 400));
    return res;
  }
  const post = (path: string, cookie: string, b: object, expected = 200) =>
    call(base + path, cookie, b, expected);
  const get = async (path: string, cookie: string) => (await call(base + path, cookie)).json();
  const req = async (b: object, cookie = teacher) => {
    const k = randomUUID();
    await post('/requests/' + k, cookie, { reviewer: 'M1', day, reason: '가명 신청', ...b });
    return k;
  };
  const decide = (k: string, cookie: string, b: object, status = 200, cmd: string = randomUUID()) =>
    post(
      '/requests/' + k + '/decisions/' + cmd,
      cookie,
      { version: 1, reason: '원본 대조', status: 'approved', ...b },
      status,
    );
  const key = randomUUID();
  await post('/clocks/' + key, teacher, { direction: 'in' });
  await post('/clocks/' + key, teacher, { direction: 'in' });
  assert.equal((await get('?day=' + today, teacher)).clocks.length, 1);
  const device = {
    employee: 'T1',
    direction: 'in',
    at: day + 'T09:00:00+09:00',
    source: '검수 기기',
    externalId: '원기록1',
  };
  await post('/device-clocks/' + randomUUID(), desk, device);
  await post('/device-clocks/' + randomUUID(), desk, device);
  assert.deepEqual((await get('?day=' + day, teacher)).clocks, [
    { direction: 'in', time: '09:00:00', source: '검수 기기' },
  ]);
  await post('/device-clocks/' + randomUUID(), desk, { ...device, direction: 'out' }, 409);
  await post('/grants/' + randomUUID(), desk, {
    employee: 'T1',
    starts: past + '-01',
    ends: past + '-30',
    days: 2,
    reason: '개별 부여',
  });
  const first = await req({ kind: 'leave', ends: day }),
    overlap = await req({ kind: 'leave', ends: day });
  const delegation = { delegate: 'hr-proxy', starts: today, ends: today, reason: '당일 대리' };
  await post('/delegations/' + randomUUID(), desk, { ...delegation, active: true, version: 0 });
  assert.equal((await get('/requests/' + first, delegate)).canReview, true);
  await post('/delegations/' + randomUUID(), desk, { ...delegation, active: false, version: 1 });
  await decide(first, delegate, {}, 404);
  const leaveCmd = randomUUID();
  await decide(first, desk, {}, 200, leaveCmd);
  await decide(first, desk, {}, 200, leaveCmd);
  await decide(overlap, desk, {}, 409);
  await decide(overlap, teacher, { status: 'withdrawn' });
  const second = await req({ kind: 'leave', day: past + '-11', ends: past + '-12' });
  await decide(second, desk, {}, 409);
  await decide(second, desk, { status: 'rejected' });
  assert.equal((await get('?day=' + day, teacher)).grants[0].used, 1);
  const pdf = await PDFDocument.create();
  pdf.addPage([100, 100]);
  const bytes = Buffer.from(await pdf.save());
  const claim = {
    kind: 'expense',
    category: '교재',
    file: { name: '가명.pdf', data: bytes.toString('base64') },
    items: [
      { label: '용지', amount: 12000 },
      { label: '제본', amount: 5000 },
    ],
  };
  const expense = await req(claim);
  const evidencePath = base + '/requests/' + expense + '/evidence';
  async function checkHead(url: string, cookie: string, expected: number, attachment = false) {
    const result = await web.inject({ method: 'HEAD', url, headers: { origin, cookie } });
    assert.equal(result.statusCode, expected, result.body);
    assert.equal(result.rawPayload.length, 0);
    assert.match(String(result.headers['cache-control']), /no-store/);
    if (attachment) assert.match(String(result.headers['content-disposition']), /^attachment/);
    else assert.equal(result.headers['content-disposition'], undefined);
  }
  const requestPath = base + '/requests/' + expense;
  for (const [url, actor, status] of [
    [base + '?day=' + day, desk, 200], [base + '?day=' + day, assistant, 200],
    [base + '?day=' + day, '', 401], [base.replace('/A/', '/B/'), assistant, 403],
    [requestPath, desk, 200], [requestPath, teacher, 200], [requestPath, colleague, 404],
    [requestPath, assistant, 404], [requestPath, '', 401],
  ] as const) {
    await call(url, actor, undefined, status);
    await checkHead(url, actor, status);
  }
  const assistantBoard = await get('?day=' + day, assistant);
  assert.ok(!assistantBoard.requests.some((row: { id: string }) => row.id === expense));
  await checkHead(evidencePath, teacher, 200, true);
  await checkHead(evidencePath, desk, 200, true);
  await checkHead(evidencePath, colleague, 404);
  await checkHead(evidencePath, assistant, 404);
  await call(evidencePath, assistant, undefined, 404);
  const expenseBefore = await get('/requests/' + expense, desk);
  await decide(expense, assistant, { accepted: [11000, 3000], reason: '부분 인정' }, 404);
  assert.deepEqual(await get('/requests/' + expense, desk), expenseBefore);
  assert.equal(
    (await db.query("SELECT amount FROM school.personnel_approved_expenses WHERE org='A' AND id=$1", [
      expense,
    ])).rowCount,
    0,
  );
  await checkHead(evidencePath, '', 401);
  await checkHead(evidencePath.replace('/A/', '/B/'), desk, 404);
  await call(base + '/requests/' + expense + '/evidence', colleague, undefined, 404);
  assert.deepEqual((await call(base + '/requests/' + expense + '/evidence', desk)).rawPayload, bytes);
  await post(
    '/requests/' + randomUUID(),
    teacher,
    { ...claim, day, reason: '중복 증빙', reviewer: 'M1' },
    409,
  );
  await post('/delegations/' + randomUUID(), desk, { ...delegation, active: true, version: 2 });
  const attempts = await Promise.all(
    [desk, delegate].map((cookie) =>
      web.inject({
        method: 'PUT',
        url: base + '/requests/' + expense + '/decisions/' + randomUUID(),
        headers: { origin, cookie },
        payload: { version: 1, status: 'approved', accepted: [11000, 3000], reason: '부분 인정' },
      }),
    ),
  );
  assert.deepEqual(attempts.map((r) => r.statusCode).sort(), [200, 409]);
  assert.equal(
    (
      await db.query("SELECT amount FROM school.personnel_approved_expenses WHERE org='A' AND id=$1", [
        expense,
      ])
    ).rows[0].amount,
    14000,
  );
  await call('/api/school/B/personnel/requests/' + expense, desk, undefined, 404);

  await call(settle + '/contracts/' + randomUUID(), desk, {
    teacher: 'T1',
    startsOn: past + '-01',
    endsOn: past + '-30',
    base: 1000,
    baseDay: 30,
    rate: 0,
    perStudent: 2000,
    perMakeup: 3000,
    perRenewal: 4000,
    classIds: ['C1'],
    reason: '가명 계약',
  });
  await call('/api/school/A/enrollment-operations/S2/changes/' + randomUUID(), desk, {
    classId: 'C1',
    startsOn: '2026-09-01',
    action: 'renew',
    expected: 0,
    effective: past + '-10',
    targetClass: null,
    plannedReturn: null,
    reason: '수강 재등록',
  });
  const lesson = async (date: string, makeup = false) =>
    (
      await call('/api/school/A/lesson-schedule/commands/' + randomUUID(), desk, {
        lessonId: null,
        expected: 0,
        classId: 'C1',
        day: date,
        startsAt: '13:00',
        endsAt: '14:00',
        teacherId: 'T1',
        room: '보강 101',
        reason: '급여 근거',
        ...(makeup ? { makeupCapacity: 2 } : {}),
      })
    ).json().id;
  const source = await lesson(past + '-12'),
    target = await lesson(past + '-14', true);
  const mark = (l: string, status: string) =>
    call('/api/school/A/lessons/' + l + '/attendance/S2', desk, {
      status,
      expectedVersion: 0,
      commandId: randomUUID(),
    });
  await mark(source, 'absent');
  const makeup = '/api/school/A/makeups/' + source + '/students/S2/commands/';
  const makeupBody = { mode: 'session', targetLesson: target, note: '보강 수업' };
  await call(makeup + randomUUID(), desk, { ...makeupBody, status: 'planned', expected: 0 });
  await mark(target, 'present');
  await call(makeup + randomUUID(), desk, { ...makeupBody, status: 'completed', expected: 1 });
  const draft: SettlementPreview = (await call(settle + '/periods/' + past, desk)).json();
  assert.deepEqual(draft.report.units?.map((u) => u.kind).sort(), [
    'makeup',
    'renewal',
    'student',
    'student',
  ]);
  assert.equal(draft.report.statements[0].total, 12000);
  await call(settle + '/periods/' + past + '/estimate', desk, { digest: draft.digest });
  const mine = (await call(settle + '/mine/' + past, teacher)).json();
  assert.equal(mine.estimate.statement.total, 12000);
  assert.equal(mine.statement, null);
  assert.ok(!JSON.stringify(mine).includes(source));
  assert.ok(!JSON.stringify(mine).includes('S2'));
  await call(settle + '/mine/' + past + '?teacher=T1', colleague, undefined, 404);
  await call(settle + '/periods/' + past, colleague, undefined, 403);
  const attendance = await req({ kind: 'attendance', start: '09:00', end: '17:00' });
  await decide(attendance, desk, { adjustment: 2000, month: past });
  assert.deepEqual((await get('?day=' + day, teacher)).effective, {
    id: attendance,
    start: '09:00',
    end: '17:00',
  });
  await call(settle + '/periods/' + past + '/close', desk, { digest: draft.digest }, 409);
  const latest = (await call(settle + '/periods/' + past, desk)).json(),
    close = { digest: latest.digest };
  const periodPath = settle + '/periods/' + past;
  await checkHead(settle + '/mine/' + past, teacher, 200);
  await checkHead(periodPath, colleague, 403);
  await call(periodPath + '/close', colleague, close, 403);
  await call(periodPath, assistant, undefined, 403);
  await checkHead(periodPath, assistant, 403);
  await call(settle + '/mine/' + past, assistant, undefined, 403);
  await checkHead(settle + '/mine/' + past, assistant, 403);
  await call(periodPath + '/close', assistant, close, 403);
  assert.deepEqual((await call(periodPath, desk)).json(), latest);
  await call(settle + '/periods/' + past + '/close', desk, close);
  await call(settle + '/periods/' + past + '/close', desk, close);
  const correction = await req({ kind: 'attendance', start: '09:00', end: '16:00' });
  await decide(correction, desk, { adjustment: -500, month: past }, 409);
  await decide(correction, desk, { adjustment: -500, month: next });
  assert.equal((await call(settle + '/mine/' + past, teacher)).json().statement.total, 14000);
  assert.equal((await call(settle + '/periods/' + next, desk)).json().report.statements[0].total, -500);
  await call('/api/school/B/personnel', teacher, undefined, 403);
});
