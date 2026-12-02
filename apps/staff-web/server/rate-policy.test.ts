import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './api.ts';
import { FeeScheduleWorker } from './rate-policy-worker.ts';
import { seoulDay } from '../shared/school.ts';
import { feeSelection } from './rate-policy-write.ts';
import type { FeeDesk, FeeSettings } from '../shared/rate-policy.ts';
import { authPool, staffAuth } from './identity.ts';

test('청구 기준일의 수강·장학·이월금·미수와 수동·자동 동시 발생', async (t) => {
  const app = await buildServer();
  await app.init();
  const owner = authPool(process.env.STAFF_TEST_OWNER_URL!),
    web: FastifyInstance = app.getHttpAdapter().getInstance(),
    origin = process.env.STAFF_ORIGIN!;
  t.after(async () => {
    await app.close();
    await owner.end();
  });
  async function login(email: string, password: string) {
    const res = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(res.statusCode, 200);
    return res.cookies.map((c) => c.name + '=' + c.value).join('; ');
  }
  const desk = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!),
    teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  const assistantEmail = randomUUID() + '@academy.example', assistantPassword = randomUUID();
  const { user: assistantUser } = await staffAuth(owner, true).api.signUpEmail({
    body: { email: assistantEmail, password: assistantPassword, name: '가명 검증 조교' },
  });
  await owner.query("INSERT INTO school.employees(actor,auth_id,name) VALUES('audit-assistant',$1,'가명 검증 조교')", [assistantUser.id]);
  await owner.query("INSERT INTO school.memberships(org,actor,role) VALUES ('A','audit-assistant','assistant'),('B','audit-assistant','assistant')");
  const assistant = await login(assistantEmail, assistantPassword);
  async function req(method: 'GET' | 'PUT', path: string, body?: object, code = 200, cookie = desk) {
    const res = await web.inject({
      method,
      url: '/api/school/' + path,
      headers: { origin, cookie },
      payload: body,
    });
    assert.equal(res.statusCode, code, path + ' ' + res.body);
    return res.json();
  }
  const settings: FeeSettings = {
    from: '2026-11-01',
    until: null,
    unit: 'month',
    amount: 120000,
    basisDay: 20,
    dueDay: 22,
    scheduled: false,
    credit: true,
    retroactive: true,
    rules: [
      {
        kind: 'multiple',
        amount: 10000,
        priority: 1,
        stack: true,
        from: '2026-11-01',
        until: null,
        policy: '',
      },
      {
        kind: 'scholarship',
        amount: 120000,
        priority: 2,
        stack: true,
        from: '2026-11-01',
        until: null,
        policy: '원비 장학',
      },
    ],
  };
  const item = randomUUID(),
    base = 'A/rate-policy',
    cycle = '2026-11-01',
    query = '?cycle=' + cycle + '&asOf=2026-12-31';
  const list = async (org = 'A'): Promise<FeeDesk> => req('GET', org + '/rate-policy' + query);
  async function rejectPolicyWrite(path: string, body: object, read: () => Promise<unknown>) {
    const snapshot = await read();
    for (const [who, status] of [[teacher, 403], [assistant, 403], ['', 401]] as const) {
      await req('PUT', path, body, status, who);
      assert.deepEqual(await read(), snapshot, path);
    }
  }
  async function save(p: FeeSettings, expected: number) {
    const path = base + '/policies/' + item + '/' + randomUUID();
    const payload = {
      classId: 'C1',
      item: '정기 독해',
      settings: p,
      expected,
    };
    await rejectPolicyWrite(path, payload, list);
    await req('PUT', path, payload);
  }
  const row = async () => (await list()).rows.find((r) => r.item === item && r.student === 'S2')!;
  await save(settings, 0);
  await req('GET', base + query, undefined, 403, teacher);
  assert.equal((await row()).discount, 0, '반이 둘이어도 확인된 서로 다른 과목이 필요하다');
  const profile = {
    registrationNumber: '',
    address: '',
    phone: '',
    periods: [],
    subjects: [
      { classId: 'C1', startsOn: '2026-09-01', subjects: ['영어'] },
      { classId: 'C4', startsOn: '2026-11-15', subjects: ['수학'] },
    ],
  };
  await req('PUT', 'A/student-register/students/S2/commands/' + randomUUID(), {
    expected: 0,
    profile,
    reason: '가명 수강 과목 확인',
  });
  const before = await row();
  assert.equal(before.net, 110000);
  assert.equal(before.gross, 120000);
  const credit = randomUUID();
  const creditPath = base + '/credits/' + credit;
  const creditPayload = {
    student: 'S2',
    amount: 5000,
    source: '가명-001',
    reason: '과납 확인',
  };
  await rejectPolicyWrite(creditPath, creditPayload, list);
  await req('PUT', creditPath, creditPayload);
  await req('PUT', base + '/issues', { cycle, rows: [feeSelection(before)] }, 409);
  const preview = await row();
  assert.deepEqual(
    [preview.gross, preview.discount, preview.credit, preview.net],
    [120000, 10000, 5000, 105000],
  );
  assert.equal(
    (await list()).rows.some((r) => r.student === 'S1'),
    false,
  );
  assert.deepEqual((await list('B')).rows, []);
  await save({ ...settings, scheduled: true }, 1);
  const ready = await row(),
    body = { cycle, rows: [feeSelection(ready)] };
  await rejectPolicyWrite(base + '/issues', body, list);
  const [posted, again] = await Promise.all([
    req('PUT', base + '/issues', body),
    req('PUT', base + '/issues', body),
    app.get(FeeScheduleWorker).runOnce('2026-11-30'),
  ]);
  assert.deepEqual(posted, again);
  const id = posted.receipts[0].id;
  assert.equal((await row()).invoice, id);
  await app.get(FeeScheduleWorker).runOnce('2026-11-30');
  assert.equal(
    (await owner.query('SELECT count(*)::int n FROM billing.fee_credit_uses WHERE occurrence=$1', [id]))
      .rows[0].n,
    1,
  );
  assert.equal((await req('GET', 'B/rate-policy/origin/' + id)).id, null);
  assert.equal((await list()).arrears.find((a) => a.invoice === id)?.remaining, 105000);
  const cancel = randomUUID(),
    url = base + '/voids/' + id + '/' + cancel;
  const voidPayload = { reason: '중복 등록 정정' };
  await rejectPolicyWrite(url, voidPayload, async () => [await list(), await req('GET', base + '/origin/' + id)]);
  await req('PUT', url, voidPayload);
  await req('PUT', url, voidPayload);
  assert.equal((await row()).voided, true);
  assert.equal(
    (await list()).arrears.some((a) => a.invoice === id),
    false,
  );
  assert.equal(
    (await owner.query('SELECT count(*)::int n FROM billing.fee_voids WHERE occurrence=$1', [id]))
      .rows[0].n,
    1,
  );
  const decCycle = '2026-12-01',
    december = async (): Promise<FeeDesk> =>
      req('GET', base + '?cycle=' + decCycle + '&asOf=2026-12-31');
  assert.equal((await december()).rows.find((r) => r.student === 'S2')!.credit, 5000);
  const dec = (await december()).rows.find((r) => r.student === 'S2')!;
  const receipt = (await req('PUT', base + '/issues', { cycle: decCycle, rows: [feeSelection(dec)] }))
    .receipts[0];
  const caseId = randomUUID(),
    ev = 'A/evidence/cases/' + caseId,
    decision = randomUUID();
  await req('PUT', ev, {
    kind: 'scholarship',
    student: 'S2',
    title: '장학 원본',
    requiredForm: '가명 원본',
    channel: 'onsite',
    reviewer: 'M1',
    due: null,
    keepUntil: null,
  });
  await req('PUT', ev + '/revisions', {
    action: 'onsite',
    expected: 0,
    command: randomUUID(),
    note: '현장 확인',
  });
  const grant = {
    expected: 0,
    basis: 1,
    state: 'approved',
    classId: 'C1',
    enrollmentStart: '2026-09-01',
    policy: '원비 장학',
    startsOn: '2026-12-20',
    endsOn: '2026-12-20',
    note: '수강료 지원',
    command: randomUUID(),
  };
  await req('PUT', ev + '/decisions/' + decision, grant);
  const review = await req('GET', base + '/review/' + receipt.id);
  assert.equal(review.delta, -110000);
  const adj = base + '/review/' + receipt.id + '/' + randomUUID(),
    change = { digest: review.digest, reason: '확인된 장학 소급' };
  await rejectPolicyWrite(adj, change, async () => [await december(), await req('GET', base + '/review/' + receipt.id)]);
  await req('PUT', adj, change);
  await req('PUT', adj, change);
  assert.equal((await req('GET', base + '/review/' + receipt.id)).delta, 0);
  assert.equal(
    (await december()).arrears.some((a) => a.invoice === receipt.invoice),
    false,
  );
  assert.equal(
    (await owner.query('SELECT amount FROM billing.fee_credits WHERE source LIKE $1', ['scholarship:%']))
      .rows[0].amount,
    5000,
  );
  await req('PUT', ev + '/decisions/' + decision, {
    ...grant,
    expected: 1,
    state: 'withdrawn',
    note: '자격 변경',
    command: randomUUID(),
  });
  const withdrawal = await req('GET', base + '/review/' + receipt.id);
  assert.equal(withdrawal.delta, 110000);
  await req('PUT', base + '/review/' + receipt.id + '/' + randomUUID(), {
    digest: withdrawal.digest,
    reason: '철회 차액 확인',
  });
  assert.equal((await req('GET', base + '/review/' + receipt.id)).history.at(-1).adjustment, 110000);
  const other = randomUUID();
  await req('PUT', 'B/rate-policy/policies/' + other + '/' + randomUUID(), {
    classId: 'C3',
    item: '다른 학원 원비',
    settings: {
      ...settings,
      retroactive: false,
      rules: settings.rules.filter((r) => r.kind === 'scholarship'),
    },
    expected: 0,
  });
  const b = (await list('B')).rows[0];
  assert.equal(b.net, 120000);
  assert.equal(b.credit, 0);
  const issued = (await req('PUT', 'B/rate-policy/issues', { cycle, rows: [feeSelection(b)] }))
    .receipts[0];
  const bp = 'B/evidence/cases/' + randomUUID(),
    approval = {
      ...grant,
      classId: 'C3',
      enrollmentStart: '2026-09-01',
      startsOn: '2026-11-20',
      endsOn: '2026-12-20',
    };
  await req('PUT', bp, {
    kind: 'scholarship',
    student: 'S4',
    title: '가명 학원 B 장학',
    requiredForm: '확인 서류',
    channel: 'onsite',
    reviewer: 'M1',
    due: null,
    keepUntil: null,
  });
  await req('PUT', bp + '/revisions', {
    action: 'onsite',
    expected: 0,
    command: randomUUID(),
    note: '대면 확인',
  });
  const duplicated = [randomUUID(), randomUUID()];
  for (const decisionId of duplicated)
    await req('PUT', bp + '/decisions/' + decisionId, { ...approval, command: randomUUID() });
  for (const [resource, actor, status] of [
    ...[base + query, 'B/rate-policy/origin/' + issued.id, 'B/rate-policy/review/' + issued.id]
      .flatMap((path) => ([[desk, 200], [teacher, 403], ['', 401]] as const)
        .map(([cookie, status]) => [path, cookie, status] as const)),
  ] as const) {
    await req('GET', resource, undefined, status, actor);
    const head = await web.inject({
      method: 'HEAD', url: '/api/school/' + resource, headers: { origin, cookie: actor },
    });
    assert.equal(head.statusCode, status, resource);
    assert.equal(head.rawPayload.length, 0, resource);
    assert.match(String(head.headers['cache-control']), /no-store/);
  }
  const forbidden = await req('GET', 'B/rate-policy/review/' + issued.id);
  assert.equal(forbidden.delta, -120000);
  await req(
    'PUT',
    'B/rate-policy/review/' + issued.id + '/' + randomUUID(),
    { digest: forbidden.digest, reason: '소급 시도' },
    409,
  );
  const listB = async (cycle: string): Promise<FeeDesk> =>
    req('GET', 'B/rate-policy?cycle=' + cycle + '&asOf=2026-12-31');
  const free = (await listB('2026-12-01')).rows[0];
  assert.equal(free.net, 0);
  assert.equal(free.discounts.length, 1);
  assert.equal(free.discounts[0].sources.length, 2);
  const freeReceipt = await req('PUT', 'B/rate-policy/issues', {
    cycle: '2026-12-01',
    rows: [feeSelection(free)],
  });
  assert.equal(freeReceipt.receipts[0].invoice, null);
  assert.equal((await listB('2027-01-01')).rows.find((r) => r.item === other)?.net, 120000);
  async function addB(unit: FeeSettings['unit'], name: string, from: string) {
    const id = randomUUID();
    await req('PUT', 'B/rate-policy/policies/' + id + '/' + randomUUID(), {
      expected: 0,
      classId: 'C3',
      item: name,
      settings: { ...settings, unit, amount: 9000, from, credit: false, rules: [] },
    });
    return id;
  }
  const pack = await addB('package', '등록 패키지', '2026-09-01'),
    session = await addB('lesson', '정규 회차', '2026-10-01');
  assert.equal((await listB('2026-09-01')).rows.find((r) => r.item === pack)?.net, 9000);
  assert.equal(
    (await listB('2026-10-01')).rows.some((r) => r.item === pack),
    false,
  );
  const fee = (await listB(cycle)).rows.find((r) => r.item === session)!;
  assert.ok(fee.lessons.includes('L4'));
  assert.equal(fee.net, 9000 * fee.units);
  await owner.query("UPDATE school.lessons SET cancelled_at=now() WHERE org='B' AND id='L4'");
  const reduced = (await listB(cycle)).rows.find((r) => r.item === session)!;
  assert.equal(reduced.units, fee.units - 1);
  await req('PUT', 'B/rate-policy/issues', { cycle, rows: [feeSelection(fee)] }, 409);
  const sibling = randomUUID(),
    rule = { ...settings.rules[0], kind: 'sibling', amount: 2500 } as const;
  await req('PUT', base + '/policies/' + sibling + '/' + randomUUID(), {
    expected: 0,
    classId: 'C4',
    item: '형제 할인',
    settings: { ...settings, credit: false, rules: [rule] },
  });
  assert.equal((await list()).rows.find((r) => r.item === sibling)?.discount, 0);
  await req('PUT', 'A/enrollment-operations/S2/family/' + randomUUID(), {
    kind: 'sibling',
    target: 'S3',
    linked: true,
    expected: 0,
    since: '2026-11-01',
    learning: false,
    billing: false,
    reason: '두 학생의 가명 연결',
  });
  assert.deepEqual((await list()).rows.find((r) => r.item === sibling)?.discounts[0].sources, ['S3']);
  const paidCycle = '2027-02-01',
    paidDesk = (await req('GET', base + '?cycle=' + paidCycle + '&asOf=2027-03-31')) as FeeDesk;
  const paidRow = paidDesk.rows.find((r) => r.item === item && r.student === 'S2')!;
  const paid = (await req('PUT', base + '/issues', { cycle: paidCycle, rows: [feeSelection(paidRow)] }))
    .receipts[0];
  await req('PUT', 'A/students/S2/billing/' + paid.invoice + '/operations/' + randomUUID(), {
    kind: 'receipt',
    amount: paidRow.net,
  });
  const paidDecision = randomUUID();
  await req('PUT', ev + '/decisions/' + paidDecision, {
    ...grant,
    invoice: paid.invoice,
    startsOn: '2027-02-20',
    endsOn: '2027-02-20',
    command: randomUUID(),
  });
  const paidChange = await req('GET', base + '/review/' + paid.id),
    awardCmd = randomUUID();
  assert.equal(paidChange.delta, -110000);
  await req('PUT', base + '/review/' + paid.id + '/' + awardCmd, {
    digest: paidChange.digest,
    reason: '수납 뒤 장학 확인',
  });
  const postedAdjust = (await req('GET', base + '/review/' + paid.id)).history[0];
  assert.ok(postedAdjust.credit);
  assert.equal(postedAdjust.resultingInvoice, null);
  await req('PUT', ev + '/decisions/' + paidDecision, {
    ...grant,
    invoice: paid.invoice,
    startsOn: '2027-02-20',
    endsOn: '2027-02-20',
    expected: 1,
    state: 'withdrawn',
    note: '사후 철회',
    command: randomUUID(),
  });
  const followup = await req('GET', base + '/review/' + paid.id);
  await req('PUT', base + '/review/' + paid.id + '/' + randomUUID(), {
    digest: followup.digest,
    reason: '철회 후 추가 청구',
  });
  const newInvoice = (await req('GET', base + '/review/' + paid.id)).history[1].resultingInvoice;
  assert.equal((await req('GET', base + '/origin/' + newInvoice)).id, paid.id);
  const materialId = randomUUID();
  await req('PUT', 'B/rate-policy/policies/' + materialId + '/' + randomUUID(), {
    classId: 'C3',
    item: '장학 교재',
    expected: 0,
    settings: {
      ...settings,
      amount: 30000,
      credit: false,
      material: true,
      rules: settings.rules.filter((r) => r.kind === 'scholarship'),
    },
  });
  const material = (await list('B')).rows.find((r) => r.item === materialId)!;
  assert.equal(material.net, 0);
  const handoff = (await req('PUT', 'B/rate-policy/issues', { cycle, rows: [feeSelection(material)] }))
    .receipts[0];
  const delivery = 'B/rate-policy/handovers/' + handoff.id + '/' + randomUUID(),
    hand = { day: seoulDay(), quantity: 1, note: '장학 교재 학생 수령 확인' };
  await owner.query("INSERT INTO school.memberships(org,actor,role) VALUES ('B','T1','teacher') ON CONFLICT (org,actor) DO UPDATE SET role='teacher',active=true");
  await rejectPolicyWrite(delivery, hand, async () => [
    await list('B'), await req('GET', 'B/rate-policy/review/' + handoff.id),
  ]);
  await req('PUT', delivery, hand);
  await req('PUT', delivery, hand);
  await req('PUT', delivery, { ...hand, quantity: 2 }, 409);
  await req(
    'PUT',
    'B/rate-policy/voids/' + handoff.id + '/' + randomUUID(),
    { reason: '중복 지급 시도' },
    409,
  );
  for (const decisionId of duplicated)
    await req('PUT', bp + '/decisions/' + decisionId, {
      ...approval,
      expected: 1,
      state: 'withdrawn',
      note: '장학 철회',
      command: randomUUID(),
    });
  const delivered = await req('GET', 'B/rate-policy/review/' + handoff.id);
  assert.equal(delivered.handover.quantity, 1);
  assert.equal(delivered.delta, 30000);
  await req('PUT', 'B/rate-policy/review/' + handoff.id + '/' + randomUUID(), {
    digest: delivered.digest,
    reason: '교재 수령 후 장학 철회 차액',
  });
  assert.equal((await req('GET', 'B/rate-policy/review/' + handoff.id)).history[0].adjustment, 30000);
  const oldMode = process.env.STAFF_PG_MODE;
  process.env.STAFF_PG_MODE = 'manual';
  try {
    await req('PUT', 'A/billing/methods', { version: 0, methods: ['bank'] });
    const i = randomUUID(),
      deposit = randomUUID(),
      bank = 'A/bank-reconciliation/commands/';
    await req('PUT', 'A/students/S2/billing/' + i, {
      title: '부분 수납 기준일 대조',
      guardian: 'G1',
      dueDay: '2026-11-01',
      amount: 50000,
    });
    await req('PUT', bank + deposit, {
      kind: 'receipt',
      account: '가명 계좌',
      reference: '부분 입금',
      payer: '가명 보호자',
      amount: 30000,
      day: '2026-11-25',
    });
    const [, concurrent] = await Promise.all([
      req('PUT', bank + randomUUID(), {
        kind: 'allocate',
        receipt: deposit,
        day: '2026-11-25',
        reason: '원 청구 대조',
        items: [{ invoice: i, amount: 30000 }],
      }),
      list(),
    ]);
    assert.ok([20000, 50000].includes(concurrent.arrears.find((a) => a.invoice === i)!.remaining));
    assert.equal((await list()).arrears.find((a) => a.invoice === i)!.remaining, 20000);
  } finally {
    if (oldMode === undefined) delete process.env.STAFF_PG_MODE;
    else process.env.STAFF_PG_MODE = oldMode;
  }
});
