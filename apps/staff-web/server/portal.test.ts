import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './api.ts';
import { restrictPublicDemo } from './public-demo.ts';
import { authPool, staffAuth } from './identity.ts';
import { PaymentGateway, TossTestGateway, type Payment } from './payment-gateway.ts';
import { seoulDay } from '../shared/school.ts';

test('공개 데모에서 포털 화면·결제 복귀와 로그인 필요한 자녀 API가 열린다', async (t) => {
  const app = await buildServer();
  t.after(() => app.close());
  const web: FastifyInstance = app.getHttpAdapter().getInstance();
  const origin = new URL('https://staff.example');
  const headers = { host: origin.host };
  restrictPublicDemo(web, origin, 'A');
  for (const path of ['/portal/', '/portal/return/', '/w/A/files/']) {
    web.get(path, async () => 'static page');
  }
  await app.init();
  for (const path of ['/portal/', '/portal/return/']) {
    assert.equal((await web.inject({ url: path, headers })).statusCode, 200);
  }
  assert.equal((await web.inject({ url: '/api/portal/children', headers })).statusCode, 401);
  assert.equal((await web.inject({ url: '/w/A/files/', headers })).statusCode, 404);
  const previewReads = ['/api/w/A/space', '/api/w/A/search', '/api/w/A/audit',
    '/api/w/A/files/F1/reader'];
  for (const url of previewReads) {
    assert.equal((await web.inject({ method: 'GET', url, headers })).statusCode, 404);
    const head = await web.inject({ method: 'HEAD', url, headers });
    assert.equal(head.statusCode, 404);
    assert.equal(head.rawPayload.length, 0);
  }
  for (const [method, url] of [
    ['POST', '/api/session/org'], ['PUT', '/api/w/A/notices/n1/read'], ['POST', '/api/w/A/demo/case'],
  ] as const) assert.equal((await web.inject({ method, url, headers })).statusCode, 404);
  assert.equal((await web.inject({ url: '/portal/', headers: { host: 'other.example' } })).statusCode, 421);
});

test('보호자 계정의 자녀·목적·원 수신자 검증과 오늘 담당 회차', async (t) => {
  const app = await buildServer();
  await app.init();
  const web: FastifyInstance = app.getHttpAdapter().getInstance();
  const owner = authPool(process.env.STAFF_TEST_OWNER_URL!);
  t.after(async () => {
    await app.close();
    await owner.end();
  });
  const origin = process.env.STAFF_ORIGIN!;
  const auth = staffAuth(owner, true);
  const org = 'PORTAL_B',
    other = 'PORTAL_A';
  async function account(name: string) {
    const email = name + '-' + randomUUID() + '@academy.example';
    const password = randomBytes(24).toString('hex');
    const created = await auth.api.signUpEmail({ body: { name, email, password } });
    const res = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(res.statusCode, 200, res.body);
    return { email, id: created.user.id, cookie: res.cookies.map((c) => c.name + '=' + c.value).join('; ') };
  }
  const [manager, teacher, parent, joint, assistant] = await Promise.all(
    ['desk', 'teacher', 'parent', 'joint', 'assistant'].map(account),
  );
  const req = (method: 'GET' | 'HEAD' | 'PUT' | 'POST', url: string, cookie = manager.cookie, payload?: object) =>
    web.inject({ method, url, headers: { origin, cookie }, payload });
  async function readContract(path: string, cookie: string, expected: number) {
    const get = await req('GET', path, cookie);
    const head = await req('HEAD', path, cookie);
    assert.equal(get.statusCode, expected, path);
    assert.equal(head.statusCode, expected, path);
    assert.equal(head.rawPayload.length, 0, path);
    assert.match(String(head.headers['cache-control']), /no-store/, path);
    if (expected !== 200) assert.doesNotMatch(String(head.headers['content-type']), /application\/pdf/, path);
  }
  async function ok(method: 'GET' | 'PUT' | 'POST', path: string, cookie = manager.cookie, body?: object) {
    const result = await req(method, path, cookie, body);
    assert.ok([200, 201].includes(result.statusCode), path + ' ' + result.statusCode + ' ' + result.body);
    return result.json();
  }
  await owner.query(
    "INSERT INTO school.organizations(id,name) VALUES ($1,'가명 포털 학원 B'),($2,'가명 포털 학원 A')",
    [org, other],
  );
  await owner.query(
    "INSERT INTO school.employees VALUES('portal-manager',$1,'운영 가'),('portal-teacher',$2,'강사 가')",
    [manager.id, teacher.id],
  );
  await owner.query(
    "INSERT INTO school.memberships VALUES($1,'portal-manager','operator',true),($1,'portal-teacher','teacher',true),($2,'portal-manager','operator',true)",
    [org, other],
  );
  await owner.query("INSERT INTO school.employees VALUES('portal-assistant',$1,'조교 가')", [assistant.id]);
  await owner.query("INSERT INTO school.memberships VALUES($1,'portal-assistant','assistant',true)", [org]);
  for (const tenant of [org, other]) {
    await owner.query("INSERT INTO school.students VALUES($1,'one','가람','본관'),($1,'two','나린','본관')", [
      tenant,
    ]);
    await owner.query(
      "INSERT INTO school.guardians VALUES($1,'main','보호자 가'),($1,'shared','보호자 나')",
      [tenant],
    );
    await owner.query(
      `INSERT INTO school.guardian_links VALUES ($1,'one','main',true,true,'2020-01-01',NULL),
      ($1,'two','main',false,true,'2020-01-01',NULL),($1,'one','shared',true,false,'2020-01-01',NULL)`,
      [tenant],
    );
  }
  const staff = '/api/school/' + org,
    portal = '/api/portal/' + org + '/children/one';
  const accountPath = staff + '/portal-accounts';
  assert.equal((await req('GET', '/api/portal/children', '')).statusCode, 401);
  await readContract(accountPath, teacher.cookie, 403);
  await readContract(accountPath, manager.cookie, 200);
  await readContract(accountPath, '', 401);
  await readContract('/api/portal/children', '', 401);
  await readContract('/api/portal/children', parent.cookie, 200);
  assert.equal((await req('GET', staff + '/students', parent.cookie)).statusCode, 403);
  assert.deepEqual(await ok('GET', '/api/portal/children', parent.cookie), []);
  const link = async (guardian: string, email: string | null, expected: string | null = null) =>
    ok('PUT', accountPath + '/' + guardian, manager.cookie, { email, expected });
  const expectAccountWriteDenied = async (guardian: string, data: object) => {
    const before = await ok('GET', accountPath);
    for (const [cookie, status] of [[teacher.cookie, 403], [assistant.cookie, 403], ['', 401]] as const) {
      const denied = await req('PUT', accountPath + '/' + guardian, cookie, data);
      assert.equal(denied.statusCode, status);
      assert.deepEqual(await ok('GET', accountPath), before);
    }
  };
  await expectAccountWriteDenied('main', { email: parent.email, expected: null });
  assert.deepEqual(await ok('GET', '/api/portal/children', parent.cookie), []);
  const main = await link('main', parent.email);
  assert.equal((await link('main', parent.email)).linked, main.linked);
  assert.equal(
    (await req('PUT', accountPath + '/shared', manager.cookie, { email: parent.email, expected: null }))
      .statusCode,
    409,
  );
  const second = await link('shared', joint.email);
  assert.equal((await ok('GET', '/api/portal/children', parent.cookie)).length, 2);
  assert.equal((await ok('GET', '/api/portal/children', joint.cookie)).length, 1);
  assert.equal((await req('GET', '/api/portal/' + other + '/children/one', parent.cookie)).statusCode, 404);

  const reports = staff + '/learning/students/one/reports',
    day = seoulDay();
  const draft = await ok('GET', reports + '/preview?period=week&day=' + day);
  const publication = {
    period: 'week', day, digest: draft.digest, expectedVersion: 0, commandId: randomUUID(),
  };
  const beforePublish = await ok('GET', reports);
  for (const [cookie, status] of [[teacher.cookie, 403], [assistant.cookie, 403], ['', 401]] as const) {
    assert.equal((await req('POST', reports, cookie, publication)).statusCode, status);
    assert.deepEqual(await ok('GET', reports), beforePublish);
  }
  const published = await ok('POST', reports, manager.cookie, publication);
  const secondReports = reports.replace('/one/', '/two/');
  const siblingDraft = await ok('GET', secondReports + '/preview?period=week&day=' + day);
  const siblingReport = await ok('POST', secondReports, manager.cookie, {
    period: 'week',
    day,
    digest: siblingDraft.digest,
    expectedVersion: 0,
    commandId: randomUUID(),
  });
  const sibling = portal.replace('/one', '/two');
  assert.deepEqual((await ok('GET', sibling, parent.cookie)).reports, []);
  assert.equal(
    (await req('GET', sibling + '/reports/' + siblingReport.id + '/pdf', parent.cookie)).statusCode,
    404,
  );
  const report = portal + '/reports/' + published.id;
  assert.deepEqual((await ok('GET', report, joint.cookie)).snapshot, published.snapshot);
  const pdf = await req('GET', report + '/pdf', parent.cookie);
  assert.equal(pdf.statusCode, 200, pdf.body.slice(0, 200));
  assert.equal(pdf.rawPayload.subarray(0, 4).toString(), '%PDF');
  assert.match(String(pdf.headers['cache-control']), /no-store/);
  assert.equal((await req('GET', report.replace('/one/', '/two/'), parent.cookie)).statusCode, 404);
  assert.equal((await req('GET', report.replace(org, other) + '/pdf', parent.cookie)).statusCode, 404);
  const withdrawal = reports + '/' + published.id + '/withdraw';
  const issuedBefore = await ok('GET', reports + '/' + published.id);
  for (const [cookie, status] of [[teacher.cookie, 403], [assistant.cookie, 403], ['', 401]] as const) {
    assert.equal((await req('POST', withdrawal, cookie)).statusCode, status);
    assert.deepEqual(await ok('GET', reports + '/' + published.id), issuedBefore);
    await readContract(report + '/pdf', joint.cookie, 200);
  }
  await ok('POST', withdrawal);
  assert.equal((await ok('GET', portal, joint.cookie)).reports.length, 0);
  for (const suffix of ['', '/pdf'])
    assert.equal((await req('GET', report + suffix, joint.cookie)).statusCode, 404);

  const oldMode = process.env.STAFF_PG_MODE,
    oldRegistry = process.env.STAFF_TOSS_TEST_MERCHANTS;
  t.after(() => {
    if (oldMode === undefined) delete process.env.STAFF_PG_MODE;
    else process.env.STAFF_PG_MODE = oldMode;
    if (oldRegistry === undefined) delete process.env.STAFF_TOSS_TEST_MERCHANTS;
    else process.env.STAFF_TOSS_TEST_MERCHANTS = oldRegistry;
  });
  const merchant = {
    mid: 'portal-test',
    org,
    label: '포털 시험 상점',
    clientKey: 'test_ck_portal',
    secretKey: 'test_sk_portal',
    webhookKey: randomBytes(32).toString('hex'),
  };
  process.env.STAFF_PG_MODE = 'toss-test';
  process.env.STAFF_TOSS_TEST_MERCHANTS = JSON.stringify([merchant]);
  const settings = staff + '/billing/methods';
  async function sharing(share: boolean) {
    await ok('PUT', settings, manager.cookie, {
      ...(await ok('GET', settings)),
      merchant: merchant.mid,
      allowInvoiceShare: share,
    });
  }
  await sharing(true);
  const id = randomUUID(),
    later = randomUUID(),
    invoice = portal + '/invoices/' + id;
  const original = staff + '/students/one/billing/';
  for (const key of [id, later])
    await ok('PUT', original + key, manager.cookie, {
      title: '가명 수강료',
      amount: 100000,
      guardian: 'main',
    });
  const token = (
    await ok('PUT', original + id + '/payer-link', manager.cookie, {
      version: 0,
      action: 'issue',
      command: randomUUID(),
    })
  ).token;
  assert.equal((await ok('POST', '/api/payer/invoice', '', { token })).checkout.orderId, id);
  await sharing(false);
  assert.equal((await req('POST', '/api/payer/invoice', '', { token })).statusCode, 404);
  assert.equal((await ok('GET', portal, joint.cookie)).invoices.length, 0);
  assert.equal((await req('GET', invoice, joint.cookie)).statusCode, 404);
  assert.equal((await req('GET', invoice.replace(org, other), parent.cookie)).statusCode, 404);
  assert.equal((await ok('GET', invoice, parent.cookie)).checkout.clientKey, merchant.clientKey);
  const command = { orderId: id, amount: 100000, paymentKey: 'portal-fixture' };
  assert.equal((await req('POST', invoice + '/confirm', joint.cookie, command)).statusCode, 404);
  assert.equal(
    (await req('POST', invoice + '/confirm', parent.cookie, { ...command, amount: 1 })).statusCode,
    404,
  );
  let paid: Payment | null = null,
    attempts = 0;
  const wire = new TossTestGateway(async (_url, init) => {
    assert.equal(
      new Headers(init?.headers).get('Authorization'),
      'Basic ' + Buffer.from(merchant.secretKey + ':').toString('base64'),
    );
    if (init?.method === 'POST') {
      assert.deepEqual(JSON.parse(String(init.body)), command);
      attempts++;
      paid = {
        mId: merchant.mid,
        orderId: id,
        paymentKey: command.paymentKey,
        currency: 'KRW',
        status: 'DONE',
        approvedAt: new Date().toISOString(),
        totalAmount: 100000,
        balanceAmount: 100000,
        cancels: [],
      };
      throw Error('시험 승인 응답 유실');
    }
    return Response.json(paid ?? { code: 'NOT_FOUND_PAYMENT' }, { status: paid ? 200 : 404 });
  });
  const gateway = app.get(PaymentGateway);
  t.mock.method(gateway.toss, 'readByPaymentKey', wire.readByPaymentKey.bind(wire));
  t.mock.method(gateway.toss, 'read', wire.read.bind(wire));
  t.mock.method(gateway.toss, 'execute', wire.execute.bind(wire));
  const first = await req('POST', invoice + '/confirm', parent.cookie, command);
  assert.ok(first.statusCode >= 500, first.body);
  await Promise.all([
    ok('POST', invoice + '/confirm', parent.cookie, command),
    ok('POST', invoice + '/confirm', parent.cookie, command),
  ]);
  assert.equal(attempts, 1);
  assert.equal((await ok('GET', invoice, parent.cookie)).settled, true);
  assert.deepEqual(
    (
      await owner.query(
        "SELECT amount,source FROM billing.entries JOIN billing.audit USING(org,invoice,reference) WHERE invoice=$1 AND kind='receipt'",
        [id],
      )
    ).rows,
    [{ amount: 100000, source: 'guardian' }],
  );
  const monthlyDraft = await ok('GET', reports + '/preview?period=month&day=' + day);
  const monthly = await ok('POST', reports, manager.cookie, {
    period: 'month',
    day,
    digest: monthlyDraft.digest,
    expectedVersion: 0,
    commandId: randomUUID(),
  });
  const activePdf = portal + '/reports/' + monthly.id + '/pdf';
  const certificates = portal + '/certificates', month = seoulDay().slice(0,7);
  const issue = certificates + '/commands/' + randomUUID();
  for (const cookie of [joint.cookie, '']) {
    const denied = certificates + '/commands/' + randomUUID();
    assert.equal((await req('PUT', denied, cookie, { month })).statusCode, cookie ? 404 : 401);
  }
  assert.deepEqual(await ok('GET', certificates + '?month=' + month, parent.cookie), []);
  const certificate = await ok('PUT',issue,parent.cookie,{month});
  assert.equal(certificate.version, 1);
  assert.deepEqual(await ok('PUT',issue,parent.cookie,{month}),certificate);
  assert.deepEqual(await ok('PUT',certificates+'/commands/'+randomUUID(),parent.cookie,{month}),certificate);
  const certPdf = certificates+'/'+certificate.id+'/pdf';
  assert.equal((await req('GET',certPdf,parent.cookie)).rawPayload.subarray(0,4).toString(),'%PDF');
  assert.equal((await ok('GET',certificates+'?month='+month,parent.cookie))[0].total,'100000');
  assert.equal((await req('GET',certPdf,joint.cookie)).statusCode,404);
  assert.equal((await req('GET',certPdf.replace(org,other),parent.cookie)).statusCode,404);
  const ledger=staff+'/finance-ledger', voucherPath=ledger+'/vouchers/commands/';
  const source=(await ok('GET',ledger+'/periods/'+month,manager.cookie)).rows.find((r:{invoice:string})=>r.invoice===id).id;
  const voucher=await ok('PUT',voucherPath+randomUUID(),manager.cookie,{source,kind:'현금영수증',provider:'toss-test',requestRef:'receipt-one',
    reason:'원 수납 확인',expected:0,state:'requested'});
  const lookup={id:voucher.id,source,expected:1,reason:'접수번호 재조회',action:'lookup'};
  const lookupKey=voucherPath+randomUUID();
  assert.equal((await ok('PUT',lookupKey,manager.cookie,lookup)).version,1);
  assert.ok(paid);
  (paid as Payment).cashReceipts=[{receiptKey:'receipt-one',issueNumber:'가명-1',issueStatus:'COMPLETED',transactionType:'CONFIRM'}];
  assert.equal((await ok('PUT',lookupKey,manager.cookie,lookup)).version,2);
  assert.equal((await ok('PUT',lookupKey,manager.cookie,lookup)).version,2);
  assert.equal((await req('GET',ledger+'/vouchers?source='+encodeURIComponent(source),parent.cookie)).statusCode,403);
  for (const path of [portal, activePdf, activePdf.slice(0, -4), certificates + '?month=' + month, certPdf, invoice]) {
    await readContract(path, parent.cookie, 200);
    await readContract(path, '', 401);
  }
  await owner.query(
    "UPDATE school.guardian_links SET ends_on=(now() AT TIME ZONE 'Asia/Seoul')::date WHERE org=$1 AND guardian='main' AND student='one'",
    [org],
  );
  assert.deepEqual(
    (await ok('GET', '/api/portal/children', parent.cookie)).map((c: { student: string }) => c.student),
    ['two'],
  );
  for (const path of [portal, activePdf, activePdf.slice(0, -4), certificates + '?month=' + month, certPdf, invoice])
    await readContract(path, parent.cookie, 404);
  assert.equal((await req('PUT', certificates + '/commands/' + randomUUID(), parent.cookie, { month })).statusCode, 404);
  assert.equal((await req('GET', portal + '/invoices/' + later, parent.cookie)).statusCode, 404);
  assert.equal(
    (
      await req('POST', portal + '/invoices/' + later + '/confirm', parent.cookie, {
        ...command,
        orderId: later,
      })
    ).statusCode,
    404,
  );
  assert.equal((await req('GET', activePdf, parent.cookie)).statusCode, 404);
  assert.equal((await req('GET',certPdf,parent.cookie)).statusCode,404);
  assert.equal((await req('GET', activePdf, joint.cookie)).statusCode, 200);
  await expectAccountWriteDenied('shared', { email: null, expected: second.linked });
  await readContract(activePdf, joint.cookie, 200);
  await link('shared', null, second.linked);
  assert.equal((await req('GET', activePdf, joint.cookie)).statusCode, 404);
  assert.deepEqual(await ok('GET', '/api/portal/children', joint.cookie), []);

  // Homonymous student/guardian IDs in both academies remain separate under the same login.
  await ok('PUT', '/api/school/' + other + '/portal-accounts/shared', manager.cookie, {
    email: parent.email,
    expected: null,
  });
  const otherChild = portal.replace(org, other);
  assert.equal((await ok('GET', otherChild, parent.cookie)).child.learning, true);
  assert.equal((await ok('GET', otherChild, parent.cookie)).child.billing, false);
  assert.equal((await req('GET', otherChild + '/reports/' + monthly.id, parent.cookie)).statusCode, 404);
  assert.equal((await req('GET', otherChild + '/invoices/' + id, parent.cookie)).statusCode, 404);

  await owner.query("INSERT INTO school.classes VALUES ($1,'class','수업 가','본관')", [org]);
  await owner.query("INSERT INTO school.assignments VALUES ($1,'class','portal-teacher',true)", [org]);
  await owner.query("INSERT INTO school.enrollments VALUES ($1,'two','class','2020-01-01',NULL)", [org]);
  await owner.query(
    "INSERT INTO school.lessons VALUES ($1,'first','class',$2,'09:00','정규'),($1,'second','class',$2,'10:00','보강')",
    [org, day],
  );
  await owner.query(
    "INSERT INTO school.learning_items(org,id,lesson,kind,title,maximum,actor) VALUES ($1,$2,'first','assessment','가명 평가',100,'portal-teacher')",
    [org, randomUUID()],
  );
  const schedule = staff + '/teacher-day',
    attendance = staff + '/lessons/first/attendance/two';
  await readContract(schedule, teacher.cookie, 200);
  await readContract(schedule, '', 401);
  assert.equal((await ok('GET', schedule + '?day=2000-01-01', teacher.cookie)).lessons.length, 0);
  assert.deepEqual(
    (await ok('GET', schedule, teacher.cookie)).lessons.map((l: { id: string; hasAssessment: boolean }) => [
      l.id,
      l.hasAssessment,
    ]),
    [
      ['first', true],
      ['second', false],
    ],
  );
  await ok('PUT', attendance, teacher.cookie, {
    status: 'present',
    expectedVersion: 0,
    commandId: randomUUID(),
  });
  await owner.query("UPDATE school.assignments SET active=false WHERE org=$1 AND actor='portal-teacher'", [
    org,
  ]);
  assert.equal((await ok('GET', schedule, teacher.cookie)).lessons.length, 0);
  assert.equal(
    (
      await req('PUT', attendance, teacher.cookie, {
        status: 'late',
        expectedVersion: 1,
        commandId: randomUUID(),
      })
    ).statusCode,
    404,
  );
});

test('로컬 가명 보호자 발급은 재시도 시 기존 계정과 비밀번호를 유지한다', async (t) => {
  const { mkdtemp, stat, readFile, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join, resolve } = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const { prepareGuardianDemo } = await import(
    pathToFileURL(resolve('scripts/portal-demo-accounts.mjs')).href
  );
  const folder = await mkdtemp(join(tmpdir(), 'guardian-accounts-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'accounts.env');
  const args = { ownerUrl: process.env.STAFF_TEST_OWNER_URL!, file, disposable: true };
  await writeFile(file, '# 기존 설정\nDEMO_SENTINEL=keep', { mode: 0o600 });
  const created = await prepareGuardianDemo(args);
  const bytes = await readFile(file);
  assert.ok(bytes.toString().startsWith('# 기존 설정\nDEMO_SENTINEL=keep\n'));
  assert.ok(bytes.toString().includes('GUARDIAN_A_EMAIL=guardian-a@academy.example'));
  const { mergePortalAccountEnv } = await import(
    pathToFileURL(resolve('scripts/portal-account-env.mjs')).href
  );
  assert.throws(() => mergePortalAccountEnv({ GUARDIAN_A_EMAIL: 'different@academy.example' }, file), /덮어쓰지/);
  assert.deepEqual(await readFile(file), bytes);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  const copies = await Promise.all([prepareGuardianDemo(args), prepareGuardianDemo(args)]);
  assert.deepEqual(copies, [created, created]);
  assert.deepEqual(await readFile(file), bytes);
  await assert.rejects(prepareGuardianDemo({ ...args, file: join(folder, 'new.env') }), /복원/);
  const db = authPool(args.ownerUrl);
  try {
    const existing = (
      await db.query('SELECT id FROM staff_auth."user" WHERE email=ANY($1::text[])', [created])
    ).rows;
    assert.equal(existing.length, 2);
    const automaticallyLinked = await db.query(
      'SELECT FROM school.guardian_accounts WHERE account=ANY($1::text[])',
      [existing.map((r) => r.id)],
    );
    assert.equal(automaticallyLinked.rowCount, 0);
  } finally {
    await db.end();
  }
});
