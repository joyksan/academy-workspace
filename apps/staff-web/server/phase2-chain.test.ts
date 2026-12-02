import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { buildServer } from './api.ts';
import { authPool, staffAuth } from './identity.ts';
import { PaymentGateway, TossTestGateway, type Payment } from './payment-gateway.ts';
import { seoulDay } from '../shared/school.ts';
import type { PublishedReport, ReportPreview } from '../shared/learning.ts';
import type { SettlementPreview } from '../shared/settlements.ts';

test('학원 B의 한 입학 문의에서 자녀 리포트·원 수신자의 수납·같은 청구 항목 강사 정산까지', async (t) => {
  const org = 'B',
    staff = '/api/school/' + org,
    day = seoulDay(),
    month = day.slice(0, 7);
  const merchant = {
    org,
    mid: 'phase2-chain-b',
    label: '학원 B 가명 상점',
    clientKey: 'test_ck_chain',
    secretKey: 'test_sk_chain',
    webhookKey: randomBytes(32).toString('hex'),
  };
  const oldMode = process.env.STAFF_PG_MODE,
    oldRegistry = process.env.STAFF_TOSS_TEST_MERCHANTS;
  process.env.STAFF_PG_MODE = 'toss-test';
  process.env.STAFF_TOSS_TEST_MERCHANTS = JSON.stringify([merchant]);
  t.after(() => {
    if (oldMode === undefined) delete process.env.STAFF_PG_MODE;
    else process.env.STAFF_PG_MODE = oldMode;
    if (oldRegistry === undefined) delete process.env.STAFF_TOSS_TEST_MERCHANTS;
    else process.env.STAFF_TOSS_TEST_MERCHANTS = oldRegistry;
  });
  const app = await buildServer();
  await app.init();
  const owner = authPool(process.env.STAFF_TEST_OWNER_URL!);
  t.after(async () => {
    await app.close();
    await owner.end();
  });
  const web: FastifyInstance = app.getHttpAdapter().getInstance(),
    origin = process.env.STAFF_ORIGIN!;
  async function login(email: string, password: string) {
    const res = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(res.statusCode, 200);
    const cookie = res.cookies.map((c) => c.name + '=' + c.value).join('; ');
    return async (method: HTTPMethods, url: string, payload?: object, expected = 200) => {
      const res = await web.inject({ method, url, headers: { origin, cookie }, payload });
      assert.equal(
        res.statusCode,
        expected,
        method + ' ' + url + ' ' + (res.statusCode !== expected ? res.body : ''),
      );
      return res.json();
    };
  }
  const parentEmail = 'chain-' + randomUUID() + '@academy.example',
    pw = randomBytes(20).toString('hex');
  await staffAuth(owner, true).api.signUpEmail({
    body: { email: parentEmail, password: pw, name: '가명 보호자 B' },
  });
  const [desk, teacher, parent] = await Promise.all([
    login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!),
    login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!),
    login(parentEmail, pw),
  ]);
  await owner.query("INSERT INTO school.memberships(org,actor,role) VALUES('B','T1','teacher')");
  await owner.query("INSERT INTO school.assignments(org,class_id,actor) VALUES('B','C3','T1')");

  const inquiry = staff + '/admissions',
    intake = {
      name: '연결가람',
      contact: '가명 연락처 B-03',
      course: '독해 기초',
      source: '전화',
      owner: 'M1',
      note: '자료 안내',
    };
  const card = await desk('PUT', inquiry + '/intake/' + randomUUID(), intake);
  assert.deepEqual(
    (await desk('POST', inquiry + '/candidates', { name: intake.name, contact: intake.contact })).map(
      (r: { id: string }) => r.id,
    ),
    [card.id],
  );
  const repeat = await desk('PUT', inquiry + '/intake/' + randomUUID(), {
    ...intake,
    target: card.id,
    expected: 1,
    source: '방문',
    note: '등록 재문의',
  });
  assert.equal(repeat.id, card.id);
  const conversion = {
    expected: 2,
    input: {
      name: intake.name,
      campus: '동관',
      guardian: { id: 'G4' },
      learning: true,
      billing: true,
      guardianSince: day,
      classIds: ['C3'],
      startsOn: day,
    },
  };
  const registered = await desk('PUT', inquiry + '/' + card.id + '/registration/' + randomUUID(), conversion);
  const student = registered.student as string;
  assert.ok(student);
  assert.equal(
    (await desk('PUT', inquiry + '/' + card.id + '/registration/' + randomUUID(), conversion)).student,
    student,
  );
  assert.equal(registered.events.filter((e: { kind: string }) => e.kind === 'registration').length, 1);
  await desk('GET', '/api/school/A/admissions/' + card.id, undefined, 404);
  const lesson = 'C3-' + day.replaceAll('-', ''),
    roster = staff + '/lessons/' + lesson;
  assert.ok((await teacher('GET', roster)).rows.some((r: { id: string }) => r.id === student));
  await teacher('PUT', roster + '/attendance/' + student, {
    status: 'present',
    expectedVersion: 0,
    commandId: randomUUID(),
  });
  const work = staff + '/learning',
    exam = randomUUID(),
    task = randomUUID();
  await teacher('PUT', work + '/lessons/' + lesson + '/items/' + exam, {
    kind: 'assessment',
    title: '가명 독해 평가',
    maximum: 30,
  });
  await teacher('PUT', work + '/lessons/' + lesson + '/items/' + task, {
    kind: 'assignment',
    title: '근거 찾기',
    maximum: null,
  });
  for (const [id, status, score, comment] of [
    [exam, 'scored', 22.5, '해석 확인'],
    [task, 'partial', null, '두 문장 수행'],
  ] as const)
    await teacher('PUT', work + '/items/' + id + '/marks/' + student, {
      status,
      score,
      comment,
      expectedVersion: 0,
      commandId: randomUUID(),
    });
  const reports = work + '/students/' + student + '/reports';
  await desk('PUT', staff + '/portal-accounts/G4', { email: parentEmail, expected: null });
  const family = await parent('GET', '/api/portal/children');
  assert.ok(family.some((c: { student: string }) => c.student === 'S4'));
  assert.ok(
    family.some(
      (c: { student: string; learning: boolean; billing: boolean }) =>
        c.student === student && c.learning && c.billing,
    ),
  );
  const child = '/api/portal/B/children/' + student;
  for (const period of ['week', 'month']) {
    const draft: ReportPreview = await desk('GET', reports + '/preview?period=' + period + '&day=' + day);
    assert.ok(
      draft.snapshot.lessons.some((l) => l.lesson === lesson && l.status === 'present' && l.version === 1),
    );
    assert.equal(draft.snapshot.items.find((i) => i.id === exam)?.score, 22.5);
    assert.equal(draft.snapshot.items.find((i) => i.id === task)?.status, 'partial');
    const published: PublishedReport = await desk(
      'POST',
      reports,
      { period, day, digest: draft.digest, expectedVersion: 0, commandId: randomUUID() },
      201,
    );
    const record = child + '/reports/' + published.id;
    assert.deepEqual((await parent('GET', record)).snapshot, published.snapshot);
    await parent('GET', record.replace('/B/', '/A/'), undefined, 404);
  }
  assert.equal((await parent('GET', child)).reports.length, 2);

  const settings = staff + '/billing/methods',
    initial = await desk('GET', settings);
  await desk('PUT', settings, { ...initial, merchant: merchant.mid, allowInvoiceShare: true });
  const id = randomUUID(),
    amount = 100000,
    invoice = staff + '/students/' + student + '/billing/' + id;
  await desk('PUT', invoice, { title: '독해 기초 수강료', guardian: 'G4', amount });
  const token = (
    await desk('PUT', invoice + '/payer-link', { version: 0, action: 'issue', command: randomUUID() })
  ).token;
  await desk('PUT', settings, { ...(await desk('GET', settings)), allowInvoiceShare: false });
  const proxy = await web.inject({
    method: 'POST',
    url: '/api/payer/invoice',
    headers: { origin },
    payload: { token },
  });
  assert.equal(proxy.statusCode, 404);
  const bill = child + '/invoices/' + id;
  assert.equal((await parent('GET', bill)).checkout.orderId, id);
  await parent('GET', bill.replace('/B/', '/A/'), undefined, 404);
  const command = { orderId: id, amount, paymentKey: 'chain-b-' + randomUUID() };
  let paid: Payment | null = null,
    captures = 0;
  const transport = new TossTestGateway(async (_url, init) => {
    if (init?.method === 'POST') {
      assert.deepEqual(JSON.parse(String(init.body)), command);
      captures++;
      paid = {
        mId: merchant.mid,
        orderId: id,
        paymentKey: command.paymentKey,
        currency: 'KRW',
        status: 'DONE',
        approvedAt: new Date().toISOString(),
        totalAmount: amount,
        balanceAmount: amount,
        cancels: [],
      };
    }
    return Response.json(paid ?? { code: 'NOT_FOUND_PAYMENT' }, { status: paid ? 200 : 404 });
  });
  const gateway = app.get(PaymentGateway);
  t.mock.method(gateway.toss, 'read', transport.read.bind(transport));
  t.mock.method(gateway.toss, 'execute', transport.execute.bind(transport));
  await parent('POST', bill + '/confirm', command);
  await parent('POST', bill + '/confirm', command);
  assert.equal(captures, 1);
  assert.equal((await parent('GET', bill)).settled, true);
  assert.deepEqual(
    (
      await owner.query(
        "SELECT e.amount,a.source FROM billing.entries e JOIN billing.audit a USING(org,invoice,reference) WHERE e.org='B' AND e.invoice=$1 AND e.kind='receipt'",
        [id],
      )
    ).rows,
    [{ amount, source: 'guardian' }],
  );

  const settle = staff + '/settlements',
    contract = randomUUID(),
    period = settle + '/periods/' + month;
  await desk('PUT', settle + '/contracts/' + contract, {
    teacher: 'T1',
    startsOn: day,
    endsOn: day,
    base: 0,
    baseDay: 1,
    rate: 4000,
    reason: '가명 수업별 계약',
  });
  const allocation = settle + '/sources/' + id;
  assert.equal((await desk('GET', allocation)).student, student);
  await desk('PUT', allocation + '/allocations/' + randomUUID(), {
    contract,
    classId: 'C3',
    enrollmentStart: day,
    serviceFrom: day,
    serviceTo: day,
    amount,
    version: 0,
    reason: '입학 등록 회차와 청구 원 항목 대조',
  });
  const draft: SettlementPreview = await desk('GET', period);
  assert.deepEqual(
    [draft.report.ledger, draft.report.attributed, draft.report.unresolved],
    [amount, amount, 0],
  );
  const movement = draft.report.movements.find((m) => m.item === id);
  assert.deepEqual(
    [movement?.invoice, movement?.teacher, movement?.contract, movement?.share],
    [id, 'T1', contract, 40000],
  );
  const closed: SettlementPreview = await desk('PUT', period + '/close', { digest: draft.digest });
  assert.ok(closed.closed);
  assert.equal((await teacher('GET', settle + '/mine/' + month)).statement.total, 40000);
  await desk('GET', allocation.replace('/B/', '/A/'), undefined, 404);
});
