import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Movement, SettlementPreview } from '../shared/settlements.ts';
import { buildServer } from './api.ts';
import { authPool, staffAuth } from './identity.ts';
import { SchoolStore } from './school.ts';

test('원 거래 귀속과 정산 · 마감 뒤 환불, 늦은 귀속, 세 강사와 두 학원', async (t) => {
  const org = 'SETTLE',
    root = '/api/school/' + org,
    settle = root + '/settlements';
  const previous = process.env.STAFF_PG_MODE;
  process.env.STAFF_PG_MODE = 'manual';
  const app = await buildServer();
  await app.init();
  const owner = authPool(process.env.STAFF_TEST_OWNER_URL!);
  t.after(async () => {
    await app.close();
    await owner.end();
    if (previous) process.env.STAFF_PG_MODE = previous;
    else delete process.env.STAFF_PG_MODE;
  });
  const auth = staffAuth(owner, true),
    web: FastifyInstance = app.getHttpAdapter().getInstance(),
    origin = process.env.STAFF_ORIGIN!;
  const password = randomUUID();
  const login = async (email: string, pw: string) => {
    const res = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password: pw },
    });
    assert.equal(res.statusCode, 200, res.body);
    return res.cookies.map((c) => c.name + '=' + c.value).join('; ');
  };
  await owner.query('INSERT INTO school.organizations(id,name) VALUES($1,$2)', [org, '정산 검수 학원']);
  for (const [actor, role] of [
    ['SET-T2', 'teacher'],
    ['SET-T3', 'teacher'],
    ['SET-M2', 'operator'],
  ]) {
    const email = actor.toLowerCase() + '@academy.example';
    const { user } = await auth.api.signUpEmail({ body: { email, password, name: actor } });
    await owner.query('INSERT INTO school.employees(actor,auth_id,name) VALUES($1,$2,$1)', [actor, user.id]);
    await owner.query('INSERT INTO school.memberships(org,actor,role) VALUES($1,$2,$3)', [org, actor, role]);
  }
  await owner.query(
    `INSERT INTO school.memberships(org,actor,role) VALUES($1,'T1','teacher'),($1,'M1','operator')`,
    [org],
  );
  await owner.query(`INSERT INTO school.students(org,id,name,campus) VALUES($1,'S1','정산가람','본관')`, [
    org,
  ]);
  await owner.query(`INSERT INTO school.guardians(org,id,name) VALUES($1,'G1','정산보호자')`, [org]);
  await owner.query(
    `INSERT INTO school.guardian_links(org,student,guardian,learning,billing,starts_on)
    VALUES($1,'S1','G1',false,true,'2022-01-01')`,
    [org],
  );
  await owner.query(
    `INSERT INTO school.classes(org,id,name,campus) VALUES($1,'C1','독해','본관'),($1,'C2','문법','본관')`,
    [org],
  );
  await owner.query(
    `INSERT INTO school.assignments(org,class_id,actor) VALUES($1,'C1','T1'),($1,'C2','SET-T3')`,
    [org],
  );
  await owner.query(
    `INSERT INTO school.enrollments(org,student,class_id,starts_on)
    VALUES($1,'S1','C1','2022-01-01'),($1,'S1','C2','2022-01-01')`,
    [org],
  );
  const manager = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const manager2 = await login('set-m2@academy.example', password),
    teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  const teacher2 = await login('set-t2@academy.example', password),
    teacher3 = await login('set-t3@academy.example', password);
  async function req(url: string, body?: object, cookie = manager, expected = 200) {
    const res = await web.inject({
      method: body ? 'PUT' : 'GET',
      url,
      headers: { origin, cookie },
      payload: body,
    });
    assert.equal(res.statusCode, expected, url + ' ' + res.body);
    return res.json();
  }
  const month1 = '2023-07',
    month2 = '2023-08',
    p1 = settle + '/periods/' + month1,
    p2 = settle + '/periods/' + month2;
  const agreement = randomUUID(),
    later = randomUUID(),
    other = randomUUID(),
    newTeacher = randomUUID();
  const contract = (actor: string, start: string, end: string, base: number, rate: number) => ({
    teacher: actor,
    startsOn: start,
    endsOn: end,
    base,
    baseDay: 31,
    rate,
    reason: '가명 정산 계약',
  });
  const first = contract('T1', month1 + '-01', month1 + '-31', 50000, 4000);
  await req(settle + '/contracts/' + agreement, first);
  await req(settle + '/contracts/' + agreement, first);
  await req(settle + '/contracts/' + agreement, { ...first, rate: 3000 }, manager, 409);
  await req(settle + '/contracts/' + randomUUID(), first, manager, 409);
  await req(settle + '/contracts/' + later, contract('T1', month2 + '-01', month2 + '-31', 0, 9000));
  await req(settle + '/contracts/' + other, contract('SET-T3', month1 + '-01', month2 + '-31', 0, 2500));
  await req(settle + '/contracts/' + newTeacher, contract('SET-T2', month1 + '-01', month2 + '-31', 0, 1000));
  const methods = await req(root + '/billing/methods');
  await req(root + '/billing/methods', { ...methods, methods: ['bank'] });
  const book = root + '/students/S1/billing/',
    item = randomUUID(),
    unassigned = randomUUID(),
    group = randomUUID();
  await req(book + item, { title: '독해 수강료', amount: 100000, guardian: 'G1' });
  await req(book + unassigned, { title: '문법 수강료', amount: 20000, guardian: 'G1' });
  await req(root + '/billing/groups/' + group, {
    ids: [item, unassigned],
    mode: 'reissue',
    title: '두 반 묶음',
    reason: '한 건 납부',
    dueDay: null,
    withLinks: false,
  });
  const pay = (kind: string, amount: number, businessDay: string, targetInvoice?: string) => ({
    kind,
    amount,
    businessDay,
    method: 'bank',
    ...(kind === 'refund' ? { targetInvoice, reason: '가명 원 과목 부분 환불' } : {}),
  });
  await req(book + group + '/operations/' + randomUUID(), pay('receipt', 120000, month1 + '-05'));
  await req(book + group + '/operations/' + randomUUID(), pay('refund', 30000, month1 + '-12', item));
  const alloc = {
    contract: agreement,
    classId: 'C1',
    enrollmentStart: '2022-01-01',
    serviceFrom: month1 + '-01',
    serviceTo: month1 + '-31',
    amount: 100000,
    version: 0,
    reason: '원 항목 당시 독해 담당 확인',
  };
  const allocate = settle + '/sources/' + item + '/allocations/';
  await req(allocate + randomUUID(), { ...alloc, contract: other }, manager, 400);
  await req(allocate + randomUUID(), { ...alloc, contract: later }, manager, 400);
  await req(allocate + randomUUID(), alloc);
  await req(allocate + randomUUID(), alloc, manager, 409);
  const before: SettlementPreview = await req(p1);
  const bonus = randomUUID(),
    extra = { teacher: 'T1', label: '보강 수당', amount: 10000, reason: '보강 기록 대조' };
  await req(p1 + '/extras/' + bonus, extra);
  await req(p1 + '/extras/' + bonus, extra);
  await req(p1 + '/close', { digest: before.digest }, manager, 409);
  const draft: SettlementPreview = await req(p1);
  assert.deepEqual(await req(p1), draft);
  assert.deepEqual(
    [draft.report.ledger, draft.report.attributed, draft.report.unresolved],
    [90000, 70000, 20000],
  );
  assert.equal(draft.report.statements.find((s) => s.teacher === 'T1')?.total, 88000);
  assert.equal(draft.report.movements.filter((m) => m.item === item).length, 2);
  assert.equal((await req(settle + '/mine/' + month1, undefined, teacher)).statement, null);
  const closed = await Promise.all([
    req(p1 + '/close', { digest: draft.digest }),
    req(p1 + '/close', { digest: draft.digest }, manager2),
  ]);
  assert.deepEqual(closed[0], closed[1]);
  assert.deepEqual(await req(p1), closed[0]);
  for (const [url, cookie, status] of [
    ...[settle + '/options', settle + '/sources/' + item, p1 + '/outstanding'].flatMap((url) =>
      ([[manager, 200], [teacher, 403], ['', 401]] as const)
        .map(([cookie, status]) => [url, cookie, status] as const),
    ),
    ['/api/school/B/settlements/sources/' + item, manager, 404],
  ] as const) {
    await req(url, undefined, cookie, status);
    const head = await web.inject({ method: 'HEAD', url, headers: { origin, cookie } });
    assert.equal(head.statusCode, status, url);
    assert.equal(head.rawPayload.length, 0, url);
    assert.match(String(head.headers['cache-control']), /no-store/);
  }
  const linked = await req(settle + '/sources/' + item);
  assert.deepEqual(linked.postedMonths, [month1]);
  assert.equal(linked.history[0].version, 1);
  await req(p1 + '/extras/' + randomUUID(), extra, manager, 409);
  await req(allocate + randomUUID(), { ...alloc, version: 1 }, manager, 409);
  await req(p1, undefined, teacher, 403);
  await req('/api/school/B/settlements/sources/' + item, undefined, manager, 404);
  await req('/api/school/B/settlements/mine/' + month1, undefined, teacher, 403);
  assert.equal((await req(settle + '/mine/' + month1, undefined, teacher)).statement.total, 88000);
  await req(settle + '/mine/' + month1 + '?teacher=T1', undefined, teacher2, 404);
  const second = await req(settle + '/mine/' + month1, undefined, teacher2);
  assert.equal(second.statement.total, 0);
  assert.deepEqual(second.months, [month1]);
  assert.ok(!JSON.stringify(await req(settle + '/mine/' + month1, undefined, teacher)).includes(item));
  await owner.query(
    `UPDATE school.assignments SET active=false WHERE org=$1 AND class_id='C1' AND actor='T1'`,
    [org],
  );
  await owner.query(`INSERT INTO school.assignments(org,class_id,actor) VALUES($1,'C1','SET-T2')`, [org]);
  const refund = pay('refund', 30000, month2 + '-05', item),
    refundPath = book + group + '/operations/' + randomUUID();
  await req(refundPath, refund);
  await req(refundPath, refund);
  const next: SettlementPreview = await req(p2);
  assert.deepEqual(
    next.report.statements.map((s) => [s.teacher, s.total]),
    [
      ['SET-T2', 0],
      ['SET-T3', 0],
      ['T1', -12000],
    ],
  );
  const movement = next.report.movements[0];
  assert.equal(movement.contract, agreement);
  assert.equal(movement.priorMonth, month1);
  assert.deepEqual(await req(p1), closed[0]);
  assert.deepEqual(await req(p2), next);
  const late = ((await req(p2 + '/outstanding')) as Movement[]).find((m) => m.item === unassigned)!;
  assert.equal(late.net, 20000);
  await req(settle + '/sources/' + unassigned + '/allocations/' + randomUUID(), {
    ...alloc,
    classId: 'C2',
    contract: other,
    amount: 20000,
  });
  const carry = {
    invoice: late.invoice,
    reference: late.reference,
    item: unassigned,
    reason: '계약상 8월 정산 조정',
  };
  const correction = p2 + '/carries/' + randomUUID();
  await req(correction, carry);
  await req(correction, carry);
  const corrected: SettlementPreview = await req(p2);
  assert.equal(corrected.report.ledger, -10000);
  assert.equal(corrected.report.statements.find((s) => s.teacher === 'SET-T3')?.total, 5000);
  await req(p2 + '/close', { digest: corrected.digest });
  for (const [cookie, amount] of [
    [teacher, -12000],
    [teacher2, 0],
    [teacher3, 5000],
  ] as const)
    assert.equal((await req(settle + '/mine/' + month2, undefined, cookie)).statement.total, amount);
  assert.deepEqual(await req(p1), closed[0]);
  // Older grouped refunds had no original-item pointer. Preserve this deployed ledger shape.
  const { auth_id } = (await owner.query("SELECT auth_id FROM school.employees WHERE actor='M1'")).rows[0];
  await app
    .get(SchoolStore)
    .scope(auth_id, org, (db) =>
      db.query(
        "INSERT INTO billing.entries(org,invoice,reference,kind,amount,occurred_at,business_day) VALUES($1,$2,$3,'refund',1000,now(),'2023-09-01')",
        [org, group, 'legacy-' + randomUUID()],
      ),
    );
  const legacy: SettlementPreview = await req(settle + '/periods/2023-09');
  assert.deepEqual(
    [legacy.report.ledger, legacy.report.attributed, legacy.report.unresolved],
    [-1000, 0, -1000],
  );
  assert.equal(legacy.report.movements[0].item, null);
  await owner.query(`UPDATE school.memberships SET active=false WHERE org=$1 AND actor='T1'`, [org]);
  await req(settle + '/mine/' + month1, undefined, teacher, 403);
});
