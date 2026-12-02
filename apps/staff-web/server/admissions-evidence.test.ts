import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { authPool, staffAuth } from './identity.ts';
import { buildServer } from './api.ts';

test('입학·장학 파일의 목적·보완·현장 확인과 지정 채점/선택 공개 시험', async (t) => {
  const app = await buildServer();
  await app.init();
  const web: FastifyInstance = app.getHttpAdapter().getInstance(),
    db = authPool(process.env.STAFF_TEST_OWNER_URL!);
  t.after(async () => {
    await app.close();
    await db.end();
  });
  const origin = process.env.STAFF_ORIGIN!,
    auth = staffAuth(db, true);
  async function create(name: string) {
    const email = randomUUID() + '@academy.example',
      password = randomBytes(24).toString('hex');
    const user = await auth.api.signUpEmail({ body: { name, email, password } });
    const r = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(r.statusCode, 200);
    return {
      id: user.user.id,
      email,
      cookie: r.cookies.map((x) => x.name + '=' + x.value).join('; '),
    };
  }
  const [desk, finance, teacher, assistant, parent, applicant, outside] = await Promise.all(
    ['운영', '재무', '강사', '조교', '보호자', '지원자', '외부인'].map(create),
  );
  async function req(
    method: 'GET' | 'HEAD' | 'POST' | 'PUT',
    url: string,
    who = desk,
    body?: object,
    expected = 200,
  ) {
    if (
      /^\/api\/portal\/(evidence|exam-results)\/(guardian|student|candidate)(\/|\?|$)/.test(url)
    ) {
      const path = new URL(url, 'http://localhost');
      if (!path.searchParams.has('org')) path.searchParams.set('org', org);
      const param = path.pathname.includes('/candidate') ? 'inquiry' : 'student';
      if (!path.searchParams.has(param))
        path.searchParams.set(param, param === 'inquiry' ? inquiry : 'one');
      url = path.pathname + path.search;
    }
    const r = await web.inject({
      method,
      url,
      headers: { origin, cookie: who.cookie },
      payload: body,
    });
    assert.equal(r.statusCode, expected, method + ' ' + url + ' ' + r.body.slice(0, 200));
    return r;
  }
  const org = 'EVID_A',
    other = 'EVID_B',
    staff = '/api/school/' + org,
    external = '/api/portal';
  for (const [id, role, user] of [
    ['edesk', 'operator', desk],
    ['efin', 'operator', finance],
    ['etea', 'teacher', teacher],
    ['eassist', 'assistant', assistant],
  ] as const) {
    await db.query('INSERT INTO school.employees VALUES($1,$2,$3)', [id, user.id, id]);
    for (const tenant of [org, other]) {
      await db.query(
        "INSERT INTO school.organizations(id,name) VALUES($1,'입학 시험 학원') ON CONFLICT DO NOTHING",
        [tenant],
      );
      await db.query('INSERT INTO school.memberships VALUES($1,$2,$3,true)', [tenant, id, role]);
    }
  }
  const inquiry = randomUUID();
  for (const tenant of [org, other]) {
    await db.query(
      "INSERT INTO school.students VALUES($1,'one','가람','본관'),($1,'two','나린','본관')",
      [tenant],
    );
    await db.query("INSERT INTO school.classes VALUES($1,'class','기본반','본관')", [tenant]);
    await db.query("INSERT INTO school.enrollments VALUES($1,'one','class','2026-01-01',null)", [
      tenant,
    ]);
    await db.query("INSERT INTO school.guardians VALUES($1,'parent','보호자')", [tenant]);
    await db.query(
      "INSERT INTO school.guardian_links VALUES($1,'one','parent',true,false,'2020-01-01',null),($1,'two','parent',true,false,'2020-01-01',null)",
      [tenant],
    );
    await db.query(
      "INSERT INTO school.inquiries(org,id,name,contact,contact_key,course,source,owner) VALUES($1,$2,'가명 지원자','가명 연락처','synthetic','일반','방문','edesk')",
      [tenant, inquiry],
    );
  }
  await req('PUT', staff + '/portal-accounts/parent', desk, {
    email: parent.email,
    expected: null,
  });
  const id = randomUUID(),
    path = staff + '/evidence/cases/' + id,
    p = external + '/evidence/guardian/' + org + '/' + id;
  const spec = {
    kind: 'scholarship',
    student: 'one',
    title: '장학 성적표',
    requiredForm: '공식 발행 원본',
    channel: 'either',
    reviewer: 'edesk',
    due: '2026-11-29',
    keepUntil: null,
  };
  await req('PUT', path, desk, spec);
  await req('PUT', path, desk, spec);
  await req('GET', path, teacher, undefined, 403);
  await req('GET', path, finance, undefined, 403);
  await req('GET', p, parent, undefined, 404);
  const hand = staff + '/evidence/handoffs';
  async function rejectsEvidenceWrite(
    endpoint: string, payload: object, reader = desk, unassigned = true,
  ) {
    const snapshot = async () => [
      (await req('GET', path, reader)).json(),
      (await req('GET', hand, finance)).json(),
      (await db.query('SELECT file, digest, octet_length(bytes) AS size, purged_at FROM school.evidence_files WHERE org=$1 AND case_id=$2 ORDER BY file', [org, id])).rows,
    ];
    const before = await snapshot();
    const actors: (typeof desk)[] = [teacher, assistant, { ...outside, cookie: '' }];
    if (unassigned) actors.push(finance);
    for (const actor of actors) {
      await req('PUT', endpoint, actor, payload, actor.cookie ? 403 : 401);
      assert.deepEqual(await snapshot(), before);
    }
  }
  const grant = { role: 'guardian', email: parent.email, expected: 0, allowed: true };
  await rejectsEvidenceWrite(path + '/account', grant);
  await req('GET', p, parent, undefined, 404);
  await req('PUT', path + '/account', desk, grant);
  await req('PUT', path + '/account', desk, { ...grant, email: outside.email }, 400);
  assert.deepEqual(
    (await req('GET', external + '/evidence/guardian', parent))
      .json()
      .map((r: { id: string }) => r.id),
    [id],
  );
  const second = randomUUID();
  await req('PUT', staff + '/evidence/cases/' + second, desk, { ...spec, student: 'two' });
  await req('GET', p.replace(id, second), parent, undefined, 404);
  await req('GET', p.replace(org, other), parent, undefined, 404);
  const anonymous = { ...outside, cookie: '' };
  const portalList = external + '/evidence/guardian';
  const portalIdentity = external + '/evidence/identities/guardian';
  const compareRead = async (url: string, who = desk, status = 200) => {
    const read = await req('GET', url, who, undefined, status);
    const head = await req('HEAD', url, who, undefined, status);
    assert.equal(head.rawPayload.length, 0, url);
    assert.match(String(head.headers['cache-control']), /no-store/);
    return read;
  };
  for (const url of [staff + '/evidence', staff + '/evidence/options', staff + '/evidence/handoffs', path]) {
    await compareRead(url);
    await compareRead(url, teacher, 403);
    await compareRead(url, assistant, 403);
    await compareRead(url, anonymous, 401);
  }
  await compareRead(path.replace(org, other), desk, 404);
  for (const url of [portalIdentity, portalList, p]) await compareRead(url, anonymous, 401);
  const identity = (await compareRead(portalIdentity, parent)).json();
  assert.ok(identity.some((x: { org: string; student: string }) => x.org === org && x.student === 'one'));
  assert.deepEqual((await compareRead(portalIdentity, outside)).json(), []);
  assert.deepEqual((await compareRead(portalList, outside)).json(), []);
  await compareRead(portalList, parent);
  await compareRead(p, parent);
  await compareRead(p, outside, 404);
  await compareRead(p.replace(org, other), parent, 404);
  const file = async (text: string) => {
    const pdf = await PDFDocument.create();
    pdf.addPage().drawText(text);
    return Buffer.from(await pdf.save()).toString('base64');
  };
  const upload = {
    action: 'upload',
    command: randomUUID(),
    expected: 0,
    data: await file('first'),
    name: '가명.pdf',
    note: '첫 제출',
  };
  await req('PUT', p + '/revisions', parent, { ...upload, name: 'page.html' }, 400);
  await req('PUT', p + '/revisions', parent, { ...upload, data: upload.data.slice(0, 12) }, 400);
  await Promise.all([
    req('PUT', p + '/revisions', parent, upload),
    req('PUT', p + '/revisions', parent, upload),
  ]);
  await req('PUT', p + '/revisions', parent, { ...upload, note: '다른 내용' }, 409);
  const siblingCase = staff + '/evidence/cases/' + second;
  await req('PUT', siblingCase + '/account', desk, grant);
  const sibling = p.replace(id, second);
  await req('GET', sibling, parent, undefined, 404);
  assert.equal((await req('GET', sibling + '?student=two', parent)).json().row.title, spec.title);
  await req('PUT', sibling + '/revisions', parent, upload, 404);
  const rightList = (await req('GET', external + '/evidence/guardian?student=two', parent)).json();
  assert.deepEqual(
    rightList.map((row: { id: string; name: string }) => [row.id, row.name]),
    [[second, '나린']],
  );
  for (const [name, bytes] of [
    ['손상.png', Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('0000IHDRx')])],
    ['손상.jpg', Buffer.from('ffd8ffe00001ffd9', 'hex')],
  ] as const) {
    await req(
      'PUT',
      sibling + '/revisions?student=two',
      parent,
      { ...upload, name, data: bytes.toString('base64') },
      400,
    );
  }
  const huge = await sharp({
    create: { width: 4100, height: 4000, channels: 3, background: '#ffffff' },
  })
    .png()
    .toBuffer();
  await req(
    'PUT',
    sibling + '/revisions?student=two',
    parent,
    { ...upload, name: '초과.png', data: huge.toString('base64') },
    400,
  );
  assert.equal((await req('GET', sibling + '?student=two', parent)).json().row.version, 0);
  const validImage = await sharp({
    create: { width: 4, height: 4, channels: 3, background: '#fff' },
  })
    .png()
    .toBuffer();
  await req('PUT', sibling + '/revisions?student=two', parent, {
    ...upload,
    name: '가명.png',
    data: validImage.toString('base64'),
  });
  const f = p + '/files/' + upload.command;
  const staffFile = path + '/files/' + upload.command;
  async function checkFileHead(url: string, who = desk, expected = 200) {
    const result = await req('HEAD', url, who, undefined, expected);
    assert.equal(result.rawPayload.length, 0);
    assert.match(String(result.headers['cache-control']), /no-store/);
    if (expected !== 200) assert.equal(result.headers['content-disposition'], undefined);
    return result;
  }
  assert.match(String((await checkFileHead(f + '?preview=1', parent)).headers['content-disposition']), /^inline/);
  assert.match(String((await checkFileHead(staffFile)).headers['content-disposition']), /^attachment/);
  await checkFileHead(staffFile, finance, 403);
  await checkFileHead(f, outside, 404);
  await checkFileHead(f, { ...outside, cookie: '' }, 401);
  assert.match(
    String((await req('GET', f + '?preview=1', parent)).headers['content-disposition']),
    /^inline/,
  );
  await req('GET', f, outside, undefined, 404);
  await req('GET', path + '/files/' + upload.command, finance, undefined, 403);
  assert.equal((await req('GET', f, parent)).rawPayload.toString('base64'), upload.data);
  await req(
    'PUT',
    p + '/revisions',
    parent,
    { action: 'verify', expected: 1, command: randomUUID() },
    404,
  );
  await req('PUT', path + '/revisions', desk, {
    action: 'supplement',
    expected: 1,
    command: randomUUID(),
    note: '더 선명한 원본',
    due: '2026-12-10',
  });
  const upload2 = {
    ...upload,
    expected: 2,
    command: randomUUID(),
    data: await file('corrected'),
    note: '보완판',
  };
  await req('PUT', p + '/revisions', parent, upload2);
  await req(
    'PUT',
    path + '/revisions',
    desk,
    { action: 'verify', expected: 1, command: randomUUID() },
    409,
  );
  const verify = { action: 'verify', expected: 3, command: randomUUID(), note: '확인' };
  await rejectsEvidenceWrite(path + '/revisions', verify);
  await req('PUT', path + '/revisions', desk, verify);
  const decision = randomUUID(),
    dp = path + '/decisions/' + decision,
    approval = {
      expected: 0,
      basis: 4,
      state: 'approved',
      classId: 'class',
      enrollmentStart: '2026-01-01',
      startsOn: '2026-11-01',
      endsOn: '2026-11-30',
      note: '정책 충족',
      policy: '가명 정책 1',
      command: randomUUID(),
    };
  await rejectsEvidenceWrite(dp, approval);
  await req('PUT', dp, desk, approval);
  await req('PUT', dp, desk, approval);
  assert.equal((await req('GET', hand, finance)).json()[0].decision, decision);
  assert.equal((await req('GET', hand, finance)).body.includes('가명.pdf'), false);
  await req('PUT', p + '/revisions', parent, {
    ...upload2,
    expected: 4,
    note: '확인 후 정정',
    command: randomUUID(),
  });
  assert.equal((await req('GET', hand, finance)).json()[0].needsReview, true);
  const withdraw = {
    ...approval,
    expected: 1,
    state: 'withdrawn',
    command: randomUUID(),
    note: '보완 후 재검토',
    policy: '전송된 다른 정책',
    classId: 'other',
    startsOn: '2026-09-01',
  };
  await rejectsEvidenceWrite(dp, withdraw);
  await req('PUT', dp, desk, withdraw);
  const currentHandoffs = (await req('GET', hand, finance)).json();
  assert.deepEqual(
    currentHandoffs.map((x: { state: string; classId: string; policy: string }) => [
      x.state,
      x.classId,
      x.policy,
    ]),
    [['withdrawn', 'class', '가명 정책 1']],
  );
  const log = (await req('GET', p, parent)).json();
  assert.equal(log.history.length, 5);
  assert.equal(log.history[4].file, upload.command);
  const revoke = { ...grant, allowed: false, expected: 1 };
  await rejectsEvidenceWrite(path + '/account', revoke);
  await checkFileHead(f, parent);
  await req('PUT', path + '/account', desk, revoke);
  await compareRead(p, parent, 404);
  assert.deepEqual((await compareRead(portalList, parent)).json(), []);
  await checkFileHead(f, parent, 404);
  await req('GET', f, parent, undefined, 404);
  await req('PUT', path + '/account', desk, { ...grant, expected: 2 });
  await db.query(
    "UPDATE school.guardian_links SET ends_on='2026-01-02' WHERE org=$1 AND student='one'",
    [org],
  );
  await req('GET', f, parent, undefined, 404);
  await req('GET', f + '?preview=1', parent, undefined, 404);
  await checkFileHead(f + '?preview=1', parent, 404);
  await req('GET', p, parent, undefined, 404);
  await db.query(
    "INSERT INTO school.guardian_links VALUES($1,'one','parent',true,false,'2026-01-03',null)",
    [org],
  );
  await req('GET', f, parent, undefined, 404);
  await req('PUT', path + '/account', desk, { ...grant, expected: 3 });
  await req('GET', f, parent);
  const take = { previous: 'edesk', reason: '퇴직한 담당자의 서류 인수', command: randomUUID() };
  await req('PUT', path + '/custody', finance, take, 409);
  await req('PUT', path + '/purge', desk, { confirm: true }, 409);
  await db.query("UPDATE school.memberships SET active=false WHERE org=$1 AND actor='edesk'", [
    org,
  ]);
  const custodySnapshot = async () => [
    (await db.query('SELECT custodian, reviewer FROM school.evidence_cases WHERE org=$1 AND id=$2', [org, id])).rows,
    (await db.query('SELECT command, previous, successor FROM school.evidence_transfers WHERE org=$1 AND case_id=$2 ORDER BY command', [org, id])).rows,
  ];
  const beforeCustody = await custodySnapshot();
  for (const who of [teacher, assistant, { ...outside, cookie: '' }]) {
    await req('PUT', path + '/custody', who, take, who.cookie ? 403 : 401);
    assert.deepEqual(await custodySnapshot(), beforeCustody);
  }
  await req('PUT', path + '/custody', finance, take);
  await req('PUT', path + '/custody', finance, take);
  const adopted = (await req('GET', path, finance)).json();
  assert.equal(adopted.custody.length, 1);
  assert.equal(adopted.row.custodian, 'efin');
  assert.equal(adopted.custody[0].reason, take.reason);
  await req('PUT', path + '/account', finance, { ...grant, expected: 4, allowed: false });
  await req('GET', f, parent, undefined, 404);
  await db.query(
    "UPDATE school.evidence_cases SET keep_until='2020-01-01' WHERE org=$1 AND id=$2",
    [org, id],
  );
  await rejectsEvidenceWrite(path + '/purge', { confirm: true }, finance, false);
  await req('GET', staffFile, finance, undefined, 404);
  await req('PUT', path + '/purge', finance, { confirm: false }, 400);
  assert.equal((await req('PUT', path + '/purge', finance, { confirm: true })).json().removed, 3);
  assert.equal((await req('PUT', path + '/purge', finance, { confirm: true })).json().removed, 0);
  assert.equal(
    (await req('GET', path, finance)).json().history.every((h: { purged: boolean }) => h.purged),
    true,
  );
  await db.query("UPDATE school.memberships SET active=true WHERE org=$1 AND actor='edesk'", [org]);
  await req('GET', path, desk, undefined, 403);
  const remote = path.replace(org, other);
  await req('PUT', remote, desk, { ...spec, channel: 'onsite' });
  const onsite = (
    await req('PUT', remote + '/revisions', desk, {
      expected: 0,
      action: 'onsite',
      command: randomUUID(),
      note: '가명 원본 대조',
    })
  ).json();
  assert.equal(onsite.version, 1);
  assert.equal((await req('GET', remote)).json().row.file, null);
  assert.deepEqual((await req('GET', hand.replace(org, other), finance)).json(), []);
  const session = randomUUID(),
    levels = staff + '/level-tests',
    roster = levels + '/sessions/' + session,
    grades = roster + '/inquiries/' + inquiry,
    access = staff + '/exam-access/' + session;
  const exam = {
    name: '배정 시험',
    day: '2026-11-15',
    time: '10:00',
    capacity: 2,
    sections: [
      { name: '독해', max: 20 },
      { name: '사전', max: 5 },
    ],
  };
  await req('PUT', roster, desk, exam);
  await req('PUT', grades + '/' + randomUUID(), desk, { action: 'reserve', expected: 0 });
  for (const who of [teacher, assistant]) {
    await req('GET', roster, who, undefined, 403);
    assert.deepEqual((await req('GET', levels + '/assigned', who)).json(), []);
  }
  await req('PUT', access + '/assignees/etea', desk, { expected: 0, allowed: true });
  await req('PUT', access + '/assignees/eassist', desk, { expected: 0, allowed: true });
  assert.equal((await req('GET', levels + '/assigned', assistant)).json().length, 1);
  assert.equal((await req('GET', roster, teacher)).json().rows[0].inquiryName, '가명 지원자');
  await req('GET', levels + '/inquiries/' + inquiry, teacher, undefined, 403);
  await req('PUT', grades + '/' + randomUUID(), teacher, { action: 'cancel', expected: 1 }, 403);
  await req('PUT', grades + '/' + randomUUID(), assistant, {
    action: 'record',
    status: 'graded',
    expected: 1,
    scores: { 독해: 0, 사전: 4 },
    note: '직원 비공개',
  });
  const pub = access + '/releases/' + inquiry + '/',
    cmd = randomUUID(),
    release = {
      role: 'candidate',
      email: applicant.email,
      source: 2,
      expected: 0,
      sections: ['독해'],
      allowed: true,
    };
  await req('PUT', pub + cmd, desk, release);
  await req('PUT', pub + cmd, desk, release);
  const releases = async () => (await db.query(
    'SELECT version,source,account,role,allowed,scores,actor,command FROM school.exam_releases WHERE org=$1 AND session_id=$2 AND inquiry=$3 ORDER BY account,role,version',
    [org, session, inquiry],
  )).rows;
  const beforeDeniedRelease = await releases();
  assert.equal(beforeDeniedRelease.length, 1);
  assert.equal(beforeDeniedRelease[0].actor, 'edesk');
  await req('PUT', pub + randomUUID(), assistant, { ...release, expected: 1 }, 403);
  assert.deepEqual(await releases(), beforeDeniedRelease);
  const published = external + '/exam-results/candidate';
  for (const url of [access + '/assignees', access + '/releases']) {
    await compareRead(url, desk);
    await compareRead(url, assistant, 403);
    await compareRead(url, anonymous, 401);
  }
  await compareRead(published, applicant);
  await compareRead(published, outside);
  await compareRead(published, anonymous, 401);

  assert.deepEqual((await req('GET', published, applicant)).json()[0].scores, { 독해: 0 });
  assert.equal((await req('GET', published, applicant)).body.includes('직원 비공개'), false);
  assert.deepEqual((await req('GET', published, outside)).json(), []);
  await req('PUT', grades + '/' + randomUUID(), teacher, {
    action: 'record',
    status: 'graded',
    expected: 2,
    scores: { 독해: 8, 사전: 2 },
  });
  assert.deepEqual((await req('GET', published, applicant)).json()[0].scores, { 독해: 0 });
  await req('PUT', pub + randomUUID(), desk, { ...release, expected: 1 }, 409);
  await req('PUT', pub + randomUUID(), desk, { ...release, source: 3, expected: 1 });
  await req('PUT', pub + randomUUID(), desk, {
    ...release,
    source: 3,
    expected: 2,
    allowed: false,
    sections: [],
  });
  assert.deepEqual((await compareRead(published, applicant)).json(), []);
  await req('PUT', access + '/assignees/etea', desk, { expected: 1, allowed: false });
  await req('GET', roster, teacher, undefined, 403);
  const candidateCase = staff + '/evidence/cases/' + randomUUID();
  await req('PUT', candidateCase, desk, { ...spec, student: null, inquiry, kind: 'admission' });
  await req('PUT', candidateCase + '/account', desk, {
    role: 'candidate',
    email: applicant.email,
    expected: 0,
    allowed: true,
  });
  assert.equal((await req('GET', external + '/evidence/candidate', applicant)).json().length, 1);
  await db.query(
    "UPDATE school.inquiries SET stage='registered',student='one',conversion='{}' WHERE org=$1 AND id=$2",
    [org, inquiry],
  );
  assert.deepEqual((await req('GET', external + '/evidence/candidate', applicant)).json(), []);
});
