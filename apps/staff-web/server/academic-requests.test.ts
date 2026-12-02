import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { seoulDay } from '../shared/school.ts';
import { buildServer } from './api.ts';
import { authPool, staffAuth } from './identity.ts';

test('학사 신청 · 학생 연결/보호자 목적 권한, 수동 처리와 원장 격리', async (t) => {
  const app = await buildServer();
  await app.init();
  const web: FastifyInstance = app.getHttpAdapter().getInstance(),
    db = authPool(process.env.STAFF_TEST_OWNER_URL!);
  t.after(async () => {
    await app.close();
    await db.end();
  });
  const auth = staffAuth(db, true),
    origin = process.env.STAFF_ORIGIN!;
  async function signup(name: string) {
    const email = 'ar-' + randomUUID() + '@academy.example',
      password = randomBytes(24).toString('hex');
    const user = await auth.api.signUpEmail({ body: { name, email, password } });
    const res = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(res.statusCode, 200, res.body);
    return {
      id: user.user.id,
      email,
      cookie: res.cookies.map((c) => c.name + '=' + c.value).join('; '),
    };
  }
  const [manager, teacher, student, parent, stranger, assistant] = await Promise.all(
    ['운영', '강사', '학생', '보호자', '다른 학생', '조교'].map(signup),
  );
  async function call(
    method: 'GET' | 'HEAD' | 'PUT' | 'POST',
    url: string,
    cookie = manager.cookie,
    payload?: object,
    status = 200,
  ) {
    const res = await web.inject({ method, url, headers: { origin, cookie }, payload });
    assert.equal(res.statusCode, status, method + ' ' + url + ' ' + res.body.slice(0, 240));
    return res;
  }
  async function checkHead(url: string, cookie: string, status = 200) {
    const res = await call('HEAD', url, cookie, undefined, status);
    assert.equal(res.rawPayload.length, 0, url);
    assert.equal(res.headers['cache-control'], 'private, no-store', url);
    return res;
  }
  const org = 'REQUEST_A',
    other = 'REQUEST_B',
    day = seoulDay();
  await db.query("INSERT INTO school.organizations VALUES($1,'학원 A'),($2,'학원 B')", [
    org,
    other,
  ]);
  await db.query(
    "INSERT INTO school.employees VALUES('ar-manager',$1,'가명 운영'),('ar-teacher',$2,'가명 강사'),('ar-assistant',$3,'가명 조교')",
    [manager.id, teacher.id, assistant.id],
  );
  await db.query(
    "INSERT INTO school.memberships VALUES($1,'ar-manager','operator',true),($2,'ar-manager','operator',true),($1,'ar-teacher','teacher',true),($1,'ar-assistant','assistant',true)",
    [org, other],
  );
  for (const tenant of [org, other]) {
    await db.query(
      "INSERT INTO school.students VALUES($1,'one','학생 가','본관'),($1,'two','학생 나','본관')",
      [tenant],
    );
    await db.query("INSERT INTO school.guardians VALUES($1,'parent','보호자 가')", [tenant]);
    await db.query(
      "INSERT INTO school.guardian_links VALUES($1,'one','parent',true,false,'2020-01-01',null),($1,'two','parent',false,true,'2020-01-01',null)",
      [tenant],
    );
    await db.query(
      "INSERT INTO school.classes VALUES($1,'class','정규반','본관'),($1,'other-class','다른 반','동관')",
      [tenant],
    );
    await db.query(
      "INSERT INTO school.enrollments VALUES($1,'one','class','2020-01-01',null),($1,'two','other-class','2020-01-01',null)",
      [tenant],
    );
    await db.query(
      "INSERT INTO school.lessons VALUES($1,'lesson','class',$2,'10:00','정규'),($1,'other-lesson','other-class',$2,'09:00','정규')",
      [tenant, day],
    );
  }
  const staff = '/api/school/' + org,
    desk = staff + '/academic-requests',
    external = '/api/portal/academic';
  const self = external + '/student/' + org + '/one',
    guard = external + '/guardian/' + org + '/one';
  const code = randomUUID(),
    issue = {
      expected: null,
      code,
      email: student.email,
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
    };
  await call('GET', external + '/profiles/student', '', undefined, 401);
  await call('GET', desk, teacher.cookie, undefined, 403);
  await call('GET', desk + '/students?q=one', parent.cookie, undefined, 403);
  assert.deepEqual((await call('GET', external + '/profiles/student', student.cookie)).json(), []);
  const link = (await call('PUT', desk + '/students/one/link', manager.cookie, issue)).json().id;
  assert.equal(
    (await call('PUT', desk + '/students/one/link', manager.cookie, issue)).json().id,
    link,
  );
  await call('POST', external + '/claim', stranger.cookie, { code }, 404);
  await call('POST', external + '/claim', student.cookie, { code: '000000' }, 404);
  const simultaneous = await Promise.all(
    [0, 1].map(() =>
      web.inject({
        method: 'POST',
        url: external + '/claim',
        headers: { origin, cookie: student.cookie },
        payload: { code },
      }),
    ),
  );
  assert.deepEqual(simultaneous.map((r) => r.statusCode).sort(), [200, 404]);
  assert.deepEqual(
    (await call('GET', external + '/profiles/student', student.cookie))
      .json()
      .map((r: { student: string }) => r.student),
    ['one'],
  );
  const conflicting = randomUUID();
  await call('PUT', desk + '/students/two/link', manager.cookie, { ...issue, code: conflicting });
  await call('POST', external + '/claim', student.cookie, { code: conflicting }, 409);
  assert.deepEqual((await call('GET', external + '/profiles/guardian', student.cookie)).json(), []);
  for (const path of [self.replace(org, other), self.replace('/one', '/two'), guard]) {
    await call('GET', path + '/requests', student.cookie, undefined, 404);
  }
  await call('PUT', staff + '/portal-accounts/parent', manager.cookie, {
    email: parent.email,
    expected: null,
  });
  assert.deepEqual((await call('GET', external + '/profiles/guardian', parent.cookie)).json(), []);
  await call('GET', guard + '/requests', parent.cookie, undefined, 404);
  const seatUrl = (role: string, tenant: string, id = 'one') =>
    '/api/portal/study-seats/' + role + '/' + tenant + '/' + id + '?day=' + day;
  for (const [tenant, name, seat] of [[org, '가명 A 자습실', 8], [other, '가명 B 자습실', 9]] as const) {
    const rooms = '/api/school/' + tenant + '/lesson-schedule/rooms', room = randomUUID();
    await call('PUT', rooms + '/commands/' + room, manager.cookie, { campus: '본관', name, kind: 'study', capacity: 9 });
    const booking = { student: 'one', day, seat, startsAt: '19:00', endsAt: '20:00', note: '가명 비공개 메모' };
    await call('PUT', rooms + '/' + room + '/seats/' + randomUUID(), manager.cookie, booking);
    const listed = (await call('GET', rooms + '/' + room + '/seats?day=' + day)).json().rows;
    assert.equal(listed.length, 1);
    assert.equal(listed[0].seat, seat);
  }
  const visibleSeat = { rows: [{ room: '가명 A 자습실', campus: '본관', seat: 8, startsAt: '19:00', endsAt: '20:00' }], more: false };
  for (const [role, cookie] of [['student', student.cookie], ['guardian', parent.cookie]]) {
    assert.deepEqual((await call('GET', seatUrl(role, org), cookie)).json(), visibleSeat);
    await checkHead(seatUrl(role, org), cookie);
    for (const path of [seatUrl(role, other), seatUrl(role, org, 'two')]) {
      await call('GET', path, cookie, undefined, 404);
      await checkHead(path, cookie, 404);
    }
  }
  await call('GET', seatUrl('student', org), '', undefined, 401);
  await checkHead(seatUrl('student', org), '', 401);
  const grant = desk + '/students/one/grants/parent',
    basis = { startsOn: '2020-01-01', expected: 0, allowed: true };
  const settingsPath = desk + '/students/one/settings';
  const beforeGrant = (await call('GET', settingsPath)).json();
  for (const [cookie, status] of [[teacher.cookie, 403], [assistant.cookie, 403], ['', 401]] as const) {
    await call('PUT', grant, cookie, basis, status);
    assert.deepEqual((await call('GET', settingsPath)).json(), beforeGrant);
    await call('GET', guard + '/requests', parent.cookie, undefined, 404);
  }
  assert.equal((await call('PUT', grant, manager.cookie, basis)).json().version, 1);
  await call('GET', guard.replace('/one', '/two') + '/requests', parent.cookie, undefined, 404);
  await call('GET', guard.replace(org, other) + '/requests', parent.cookie, undefined, 404);
  assert.deepEqual(
    (await call('GET', self + '/lessons?day=' + day, student.cookie))
      .json()
      .map((r: { id: string }) => r.id),
    ['lesson'],
  );
  const absence = {
    action: 'submit',
    expected: 0,
    command: randomUUID(),
    day,
    kind: 'absence',
    lesson: 'lesson',
    reason: '가명 결석 사유',
  };
  const request = randomUUID(),
    path = self + '/requests/' + request;
  await call('PUT', path, student.cookie, { ...absence, lesson: 'other-lesson' }, 409);
  const again = await Promise.all([
    call('PUT', path, student.cookie, absence),
    call('PUT', path, student.cookie, absence),
  ]);
  assert.deepEqual(again[0].json(), again[1].json());
  await call('PUT', path, student.cookie, { ...absence, reason: '다른 명령 본문' }, 409);
  assert.deepEqual((await call('GET', guard + '/requests', parent.cookie)).json(), []);
  const amend = {
    ...absence,
    action: 'amend',
    expected: 1,
    command: randomUUID(),
    reason: '사유 정정',
  };
  await call('PUT', guard + '/requests/' + request, parent.cookie, amend, 404);
  assert.equal((await call('PUT', path, student.cookie, amend)).json().version, 2);
  await call('PUT', path, student.cookie, { ...amend, command: randomUUID() }, 409);
  await call(
    'PUT',
    path,
    student.cookie,
    {
      action: 'process',
      expected: 2,
      state: 'completed',
      result: '직원 전용',
      command: randomUUID(),
    },
    404,
  );
  const guardianId = randomUUID(),
    gp = guard + '/requests/' + guardianId;
  await call('PUT', gp, parent.cookie, {
    ...absence,
    kind: 'consultation',
    lesson: null,
    command: randomUUID(),
  });
  const cancelled = (
    await call('PUT', gp, parent.cookie, { action: 'cancel', expected: 1, command: randomUUID() })
  ).json();
  assert.equal(cancelled.state, 'cancelled');
  await call('PUT', gp, parent.cookie, { ...amend, expected: 2, command: randomUUID() }, 409);
  const update = {
    action: 'process',
    state: 'completed',
    expected: 2,
    command: randomUUID(),
    result: '데스크에서 수업 담당자에게 전달했습니다.',
  };
  const processingPath = desk + '/students/one/requests/' + request,
    historyPath = desk + '/' + request + '/history';
  const beforeRows = (await call('GET', desk)).json();
  const beforeHistory = (await call('GET', historyPath)).json();
  const beforeLink = (await call('GET', desk + '/students?q=one')).json();
  assert.ok(beforeLink.some((row: { id: string }) => row.id === link));
  for (const { cookie } of [teacher, assistant]) {
    await call('GET', historyPath, cookie, undefined, 403);
    await checkHead(historyPath, cookie, 403);
    await call('PUT', processingPath, cookie, { ...update, command: randomUUID() }, 403);
    await call('PUT', desk + '/students/one/link', cookie, { expected: link, code: null }, 403);
    assert.deepEqual((await call('GET', desk)).json(), beforeRows);
    assert.deepEqual((await call('GET', historyPath)).json(), beforeHistory);
    assert.deepEqual((await call('GET', desk + '/students?q=one')).json(), beforeLink);
  }
  await checkHead(historyPath, manager.cookie);
  const saved = (await call('PUT', processingPath, manager.cookie, update)).json();
  assert.equal(saved.state, 'completed');
  assert.ok(!(Object.hasOwn(saved, 'consultation') || Object.hasOwn(saved, 'actor')));
  assert.equal(
    (await call('GET', self + '/requests', student.cookie)).json()[0].result,
    update.result,
  );
  assert.equal(
    (await db.query('SELECT count(*)::int n FROM school.attendance WHERE org=$1', [org])).rows[0].n,
    0,
  );
  await call(
    'PUT',
    path,
    student.cookie,
    { action: 'cancel', expected: 3, command: randomUUID() },
    409,
  );
  assert.deepEqual(
    (await call('GET', desk + '/' + request + '/history'))
      .json()
      .map((h: { revision: number }) => h.revision),
    [3, 2, 1],
  );
  assert.deepEqual((await call('GET', desk.replace(org, other))).json(), []);
  const note = randomUUID(),
    phone = randomUUID();
  await call('PUT', staff + '/students/one/consultations/' + note, manager.cookie, {
    day,
    title: '가명 상담',
    category: 'learning',
    body: '직원 전용 메모',
    counselor: 'ar-manager',
    followups: [],
    commandId: randomUUID(),
    expectedVersion: 0,
  });
  await call('PUT', desk + '/students/one/requests/' + phone, manager.cookie, {
    ...absence,
    channel: 'phone',
    kind: 'consultation',
    lesson: null,
    command: randomUUID(),
  });
  await call(
    'PUT',
    desk + '/students/one/requests/' + phone,
    manager.cookie,
    { ...update, expected: 1, consultation: randomUUID(), command: randomUUID() },
    404,
  );
  await call('PUT', desk + '/students/one/requests/' + phone, manager.cookie, {
    ...update,
    expected: 1,
    consultation: note,
    command: randomUUID(),
  });
  assert.equal(
    (await call('GET', desk)).json().find((r: { id: string }) => r.id === phone).consultation,
    note,
  );
  assert.equal((await call('GET', self + '/requests', student.cookie)).json().length, 1);
  assert.equal((await call('GET', guard + '/requests', parent.cookie)).json().length, 1);
  const reports = staff + '/learning/students/one/reports';
  const staffQueries = [
    desk, desk + '/students?q=one', desk + '/students/one/settings',
    desk + '/students/one/lessons?day=' + day, desk + '/students/one/consultations',
  ];
  for (const url of staffQueries) {
    for (const [cookie, status] of [
      [manager.cookie, 200], [teacher.cookie, 403], [assistant.cookie, 403], ['', 401],
    ] as const) {
      await call('GET', url, cookie, undefined, status);
      await checkHead(url, cookie, status);
    }
  }
  const profile = external + '/profiles/student',
    portalLessons = self + '/lessons?day=' + day,
    portalReports = self + '/reports';
  for (const path of [profile, portalLessons, portalReports]) {
    await checkHead(path, student.cookie);
    await checkHead(path, '', 401);
  }
  for (const path of [portalLessons, portalReports]) {
    await call('GET', path, stranger.cookie, undefined, 404);
    await checkHead(path, stranger.cookie, 404);
  }
  const draft = (await call('GET', reports + '/preview?period=week&day=' + day)).json();
  const pub = (
    await call(
      'POST',
      reports,
      manager.cookie,
      { period: 'week', day, digest: draft.digest, expectedVersion: 0, commandId: randomUUID() },
      201,
    )
  ).json();
  assert.deepEqual((await call('GET', portalReports, student.cookie)).json().map((item: {id: string}) => item.id), [pub.id]);
  const report = self + '/reports/' + pub.id;
  assert.deepEqual((await call('GET', report, student.cookie)).json().snapshot, pub.snapshot);
  await checkHead(report, student.cookie);
  const studentPDFHead = await checkHead(report + '/pdf', student.cookie);
  assert.match(String(studentPDFHead.headers['content-type']), /^application\/pdf/);
  await checkHead(report + '/pdf', '', 401);
  assert.equal(
    (await call('GET', report + '/pdf', student.cookie)).rawPayload.subarray(0, 4).toString(),
    '%PDF',
  );
  await call('GET', report.replace('/one/', '/two/') + '/pdf', student.cookie, undefined, 404);
  assert.deepEqual((await call('GET', '/api/portal/children', student.cookie)).json(), []);
  await call('POST', reports + '/' + pub.id + '/withdraw', manager.cookie, {}, 201);
  await call('GET', report + '/pdf', student.cookie, undefined, 404);
  assert.deepEqual((await call('GET', portalReports, student.cookie)).json(), []);
  const withdrawnHead = await checkHead(report + '/pdf', student.cookie, 404);
  assert.doesNotMatch(String(withdrawnHead.headers['content-type']), /^application\/pdf/);
  await call('PUT', grant, manager.cookie, { ...basis, expected: 1, allowed: false });
  await call('GET', guard + '/requests', parent.cookie, undefined, 404);
  await call(
    'PUT',
    gp,
    parent.cookie,
    { action: 'cancel', expected: 2, command: randomUUID() },
    404,
  );
  await call('PUT', grant, manager.cookie, { ...basis, expected: 2 });
  await db.query(
    "UPDATE school.guardian_links SET ends_on=$1 WHERE org=$2 AND student='one' AND guardian='parent'",
    [day, org],
  );
  await call('GET', guard + '/requests', parent.cookie, undefined, 404);
  assert.deepEqual((await call('GET', external + '/profiles/guardian', parent.cookie)).json(), []);
  await checkHead(self + '/requests', student.cookie);
  await checkHead(guard + '/requests', parent.cookie, 404);
  await call('GET', seatUrl('guardian', org), parent.cookie, undefined, 404);
  await checkHead(seatUrl('guardian', org), parent.cookie, 404);
  await call('PUT', desk + '/students/one/link', manager.cookie, { expected: link, code: null });
  await call('GET', self + '/requests', student.cookie, undefined, 404);
  await checkHead(self + '/requests', student.cookie, 404);
  await call('GET', seatUrl('student', org), student.cookie, undefined, 404);
  await checkHead(seatUrl('student', org), student.cookie, 404);
  await call('POST', external + '/claim', student.cookie, { code }, 404);
  for (const path of [portalLessons, portalReports]) {
    await call('GET', path, student.cookie, undefined, 404);
    await checkHead(path, student.cookie, 404);
  }
  assert.deepEqual((await call('GET', profile, student.cookie)).json(), []);
  await checkHead(profile, student.cookie);
  const replacement = randomUUID();
  await call('PUT', desk + '/students/one/link', manager.cookie, {
    ...issue,
    email: stranger.email,
    code: replacement,
  });
  await db.query(
    "UPDATE school.student_portal_links SET expires_at=now()-interval '1 second' WHERE org=$1 AND student='one' AND revoked_at IS NULL",
    [org],
  );
  await call('POST', external + '/claim', stranger.cookie, { code: replacement }, 404);
});
