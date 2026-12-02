import type { InvoiceRow } from '../shared/billing.ts';
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID, webcrypto } from 'node:crypto';
import { CompactEncrypt } from 'jose';
import { Pool } from 'pg';
import { unzipSync, strFromU8 } from 'fflate';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './api.ts';
import { applyPayment, orderFor } from './billing-ledger.ts';
import {
  PaymentGateway,
  TossTestGateway,
  paymentConfiguration,
  uncertain,
  type Order,
  type Operation,
  type Payment,
} from './payment-gateway.ts';
import { SchoolStore } from './school.ts';
import { Store } from './store.ts';
import type { BillingView } from '../shared/billing.ts';

import {
  additionalRefund,
  causeMonthFor,
  returnDeadline,
  splitTuitionMonths,
  supportsWithdrawal,
  tuitionAmount,
  withdrawalBasis,
} from '../shared/tuition.ts';

const tuition = { startsOn: '2026-10-01', endsOn: '2026-10-31', baseAmount: 120000, discount: 20000,
  discountReason: '가명 개별 감액', totalMinutes: 600 };
const withdrawal = { started: true, causeDay: '2026-10-10', elapsedMinutes: 200, previousRefunded: 0 };

test('수강료와 수강 포기 기준의 분수 경계', () => {
  assert.equal(tuitionAmount(tuition), 100000);
  assert.equal(tuitionAmount({ ...tuition, discountReason: '' }), null);
  assert.equal(tuitionAmount({ ...tuition, endsOn: '2026-09-30' }), null);
  const basis = (elapsedMinutes: number, previousRefunded = 0) =>
    withdrawalBasis(tuition, { ...withdrawal, elapsedMinutes, previousRefunded }, 100000)!;
  assert.deepEqual(additionalRefund(basis(199.99)), { whole: 66666, remainder: 2, label: '66,666원 + 2/3원' });
  assert.equal(additionalRefund(basis(200, 10000)).whole, 40000);
  assert.equal(additionalRefund(basis(299.99)).whole, 50000);
  assert.equal(additionalRefund(basis(300)).whole, 0);
  assert.equal(additionalRefund(basis(299.99, 80000)).whole, 0);
  assert.ok(supportsWithdrawal({ ...tuition, startsOn: '2026-12-12', endsOn: '2027-01-11' }));
  assert.ok(supportsWithdrawal({ ...tuition, startsOn: '2028-01-31', endsOn: '2028-02-29' }));
  assert.ok(!supportsWithdrawal({ ...tuition, startsOn: '2026-12-12', endsOn: '2027-01-12' }));
  const before = { ...withdrawal, started: false, elapsedMinutes: 0, causeDay: tuition.startsOn };
  assert.equal(additionalRefund(withdrawalBasis(tuition, before, 100000)!).whole, 100000);
  assert.equal(withdrawalBasis(tuition, { ...before, causeDay: '2026-10-02' }, 100000), null);
  assert.equal(withdrawalBasis(tuition, { ...before, causeDay: '2025-12-01' }, 100000), null);
  assert.equal(withdrawalBasis({ ...tuition, endsOn: '2026-11-03' }, withdrawal, 100000), null);

  const multiTuition = {
    startsOn: '2026-10-01',
    endsOn: '2026-11-30',
    totalMinutes: 1200,
    baseAmount: 230000,
    discount: 20000,
    discountReason: '다개월 감액',
    months: [
      { startsOn: '2026-10-01', endsOn: '2026-10-31', totalMinutes: 600, amount: 120000 },
      { startsOn: '2026-11-01', endsOn: '2026-11-30', totalMinutes: 600, amount: 90000 },
    ],
  };
  assert.equal(tuitionAmount(multiTuition), 210000);
  assert.ok(supportsWithdrawal(multiTuition));
  assert.equal(tuitionAmount({ ...multiTuition, months: [{ ...multiTuition.months[0], amount: 121000 }, multiTuition.months[1]] }), null);
  assert.equal(tuitionAmount({ ...multiTuition, months: [{ ...multiTuition.months[0], totalMinutes: 599 }, multiTuition.months[1]] }), null);
  assert.equal(tuitionAmount({ ...multiTuition, months: [multiTuition.months[0], { ...multiTuition.months[1], startsOn: '2026-11-02' }] }), null);
  assert.equal(tuitionAmount({ ...tuition, months: multiTuition.months }), null);
  assert.ok(!supportsWithdrawal({ ...multiTuition, months: undefined }));

  const multiRefund = (causeDay: string, started: boolean, elapsedMinutes: number, previousRefunded = 0, basisObj = multiTuition) =>
    withdrawalBasis(basisObj, { causeDay, started, elapsedMinutes, previousRefunded }, tuitionAmount(basisObj)!)!;
  assert.equal(additionalRefund(multiRefund('2026-10-01', false, 0)).whole, 210000);
  assert.equal(additionalRefund(multiRefund('2026-10-10', true, 199.99)).whole, 170000);
  const indivisibleMulti = {
    ...multiTuition,
    baseAmount: 210000,
    months: [
      { ...multiTuition.months[0], amount: 100000 },
      { ...multiTuition.months[1], amount: 90000 },
    ],
  };
  assert.deepEqual(
    additionalRefund(multiRefund('2026-10-10', true, 199.99, 0, indivisibleMulti)),
    { whole: 156666, remainder: 2, label: '156,666원 + 2/3원' },
  );
  const exactThird = multiRefund('2026-10-10', true, 200);
  assert.equal(exactThird.rule, 'classroom-multi-month-v1');
  assert.equal(additionalRefund(exactThird).whole, 150000);
  assert.equal(additionalRefund(multiRefund('2026-10-10', true, 200, 10000)).whole, 140000);
  assert.equal(additionalRefund(multiRefund('2026-10-10', true, 300)).whole, 90000);
  assert.equal(additionalRefund(multiRefund('2026-11-01', false, 0)).whole, 90000);
  assert.equal(additionalRefund(multiRefund('2026-11-10', true, 199.99)).whole, 60000);
  assert.equal(additionalRefund(multiRefund('2026-11-10', true, 200, 10000)).whole, 35000);
  assert.equal(additionalRefund(multiRefund('2026-11-10', true, 300)).whole, 0);
  assert.equal(withdrawalBasis(multiTuition, { causeDay: '2026-10-15', started: false, elapsedMinutes: 0, previousRefunded: 0 }, 210000), null);
  assert.equal(returnDeadline('2026-10-10'), '2026-10-15');
  assert.equal(returnDeadline('2026-10-28'), '2026-11-02');
  assert.deepEqual(splitTuitionMonths('2026-10-15', '2026-12-14', 200000, 1200), [
    { startsOn: '2026-10-15', endsOn: '2026-11-14', totalMinutes: 600, amount: 100000 },
    { startsOn: '2026-11-15', endsOn: '2026-12-14', totalMinutes: 600, amount: 100000 },
  ]);
  assert.equal(causeMonthFor(multiTuition, '2026-11-12')?.index, 1);
});

test('가명 PG 원장, 재처리와 조직 권한', async (t) => {
  const app = await buildServer();
  await app.init();
  const web: FastifyInstance = app.getHttpAdapter().getInstance();
  const school = app.get(SchoolStore),
    gateway = app.get(PaymentGateway);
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
  const manager = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  const users = (await owner.query('SELECT actor,auth_id FROM school.employees')).rows;
  const mid = users.find((u) => u.actor === 'M1').auth_id,
    tid = users.find((u) => u.actor === 'T1').auth_id;
  const base = '/api/school/A/students/S2/billing',
    id = randomUUID(),
    invoice = base + '/' + id;
  const order: Order = { id, org: 'A', student: 'S2', amount: 100000, provider: 'local' };
  const issue = { title: '11월 수강료', amount: 100000, guardian: 'G1' };
  const req = (method: 'GET' | 'HEAD' | 'PUT' | 'POST', url: string, payload?: object, cookie = manager) =>
    web.inject({ method, url, headers: { origin, cookie }, payload });
  const view = async () => (await req('GET', base)).json<BillingView>().invoices.find((i) => i.id === id)!;
  const submit = (key: string, payload: object) => req('PUT', invoice + '/operations/' + key, payload);
  const pay = { kind: 'receipt', amount: 100000 },
    refund = { kind: 'refund', amount: 30000, reason: '가명 수강 변경' };
  const webhook = (data: object, provider = 'local') =>
    web.inject({
      method: 'POST',
      url: '/api/pg/' + provider + '/events',
      payload: { eventType: 'PAYMENT_STATUS_CHANGED', data: { orderId: id, ...data } },
    });

  await t.test('청구 조회와 설정의 GET·HEAD 역할 및 조직 범위', async () => {
    const list = '/api/school/A/billing';
    const urls = [list, list + '/report?month=2026-11', list + '/connections/toss', list + '/methods', base];
    for (const [url, cookie, status] of [
      ...urls.flatMap((url) => ([[manager, 200], [teacher, 403], ['', 401]] as const)
        .map(([cookie, status]) => [url, cookie, status] as const)),
      [base.replace('/A/', '/B/'), teacher, 403],
      [base.replace('/A/', '/B/'), manager, 404],
    ] as const) {
      assert.equal((await req('GET', url, undefined, cookie)).statusCode, status, url);
      const head = await req('HEAD', url, undefined, cookie);
      assert.equal(head.statusCode, status, url);
      assert.equal(head.rawPayload.length, 0, url);
      assert.match(String(head.headers['cache-control']), /no-store/);
    }
  });

  await t.test('현재 청구 관계·역할·학생·조직과 발행 멱등성', async () => {
    assert.equal((await req('GET', base, undefined, '')).statusCode, 401);
    assert.equal((await req('GET', base, undefined, teacher)).statusCode, 403);
    assert.equal((await req('PUT', invoice, issue, teacher)).statusCode, 403);
    for (const g of ['G1', 'G2'])
      assert.equal(
        (await req('PUT', invoice.replace('S2', 'S1'), { ...issue, guardian: g })).statusCode,
        400,
      );
    for (const amount of [0, -1, 1.5, 1_000_000_000])
      assert.equal((await req('PUT', invoice, { ...issue, amount })).statusCode, 400);
    const draft = { ...issue, tuition };
    assert.equal((await req('PUT', invoice, { ...draft, amount: 99999 })).statusCode, 400);
    const deliveries = await Promise.all([req('PUT', invoice, draft), req('PUT', invoice, draft)]);
    assert.deepEqual((await view()).tuition, tuition);
    assert.equal((await req('PUT', invoice, { ...draft, tuition: { ...tuition, totalMinutes: 300 } })).statusCode, 409);
    assert.ok(
      deliveries.every((r) => r.statusCode === 200),
      deliveries[0].body,
    );
    assert.equal((await req('PUT', invoice, { ...issue, title: '다른 청구' })).statusCode, 409);
    const list = '/api/school/A/billing';
    assert.equal((await req('GET', list, undefined, teacher)).statusCode, 403);
    assert.equal((await req('GET', list + '?status=unpaid&q=S2')).json().rows[0].id, id);
    assert.deepEqual((await req('GET', list + '?status=partial')).json().rows, []);
    assert.deepEqual((await req('GET', list.replace('/A/', '/B/'))).json().rows, []);
    assert.equal(
      (await req('GET', base.replace('/A/students/S2', '/B/students/S4'))).json().invoices.length,
      0,
    );
    assert.equal((await req('POST', invoice.replace('S2', 'S3') + '/reconcile')).statusCode, 404);
    assert.equal(
      (await req('POST', invoice.replace('/A/students/S2', '/B/students/S4') + '/reconcile')).statusCode,
      404,
    );
    await owner.query("UPDATE school.guardian_links SET billing=false WHERE org='A' AND student='S2'");
    try {
      assert.deepEqual((await req('GET', base)).json().recipients, []);
      assert.equal((await req('PUT', base + '/' + randomUUID(), issue)).statusCode, 400);
      assert.equal((await req('PUT', invoice, draft)).statusCode, 200);
    } finally {
      await owner.query("UPDATE school.guardian_links SET billing=true WHERE org='A' AND student='S2'");
    }
    assert.equal((await webhook({ status: 'DONE', totalAmount: 100000 })).statusCode, 503);
    assert.equal((await view()).received, 0);
    await school.scope(tid, 'A', async (c) => {
      for (const table of ['invoices', 'operations', 'entries', 'audit', 'simulated_transactions'])
        assert.equal((await c.query('SELECT FROM billing.' + table)).rowCount, 0);
    });
    await owner.query("UPDATE school.memberships SET role='assistant' WHERE actor='T1' AND org='A'");
    try {
      assert.equal((await req('GET', base, undefined, teacher)).statusCode, 403);
    } finally {
      await owner.query("UPDATE school.memberships SET role='teacher' WHERE actor='T1' AND org='A'");
    }
  });
  await t.test('승인·환불 응답 유실, 웹훅 선도착과 중복·역순', async (t) => {
    const key = randomUUID(),
      refundId = randomUUID();
    assert.equal((await submit(randomUUID(), { ...pay, amount: 99999 })).statusCode, 400);
    const result = await Promise.all([submit(key, pay), submit(key, pay)]);
    assert.ok(
      result.every((r) => r.statusCode === 200),
      JSON.stringify(result.map((r) => r.body)),
    );
    const before = await gateway.read(order);
    assert.equal(before?.balanceAmount, 100000);
    const execute = gateway.execute.bind(gateway);
    const lost = t.mock.method(gateway, 'execute', async (o: Order, op: Operation) => {
      await execute(o, op);
      throw uncertain();
    });
    assert.equal((await submit(refundId, { ...refund, withdrawal })).statusCode, 503);
    lost.mock.restore();
    assert.equal((await view()).pending?.id, refundId);
    assert.equal((await view()).net, 100000);
    assert.equal((await gateway.read(order))?.balanceAmount, 70000);
    assert.equal((await submit(randomUUID(), refund)).statusCode, 409);
    assert.equal((await webhook({ status: 'DONE' }, 'toss-test')).statusCode, 404);
    assert.equal((await view()).net, 100000);
    for (const data of [
      { status: 'PARTIAL_CANCELED' },
      { status: 'PARTIAL_CANCELED' },
      { status: 'DONE', balanceAmount: 100000 },
    ]) {
      const r = await webhook(data);
      assert.equal(r.statusCode, 200, r.body);
    }
    await school.scope(mid, 'A', async (c) => applyPayment(c, await orderFor(c, id, 'S2'), before));
    assert.equal((await submit(refundId, { ...refund, withdrawal })).statusCode, 200);
    assert.equal((await submit(refundId, { ...refund, amount: 20000 })).statusCode, 409);
    assert.equal((await submit(refundId, { ...refund, withdrawal: { ...withdrawal, elapsedMinutes: 201 } })).statusCode, 409);
    assert.equal((await submit(randomUUID(), { ...refund, withdrawal })).statusCode, 409);
    const snapshot = (await view()).entries.find(e => e.kind === 'refund')?.refundBasis;
    assert.deepEqual(snapshot, { ...withdrawal, paid: 100000, rule: 'classroom-withdrawal-v1', numerator: 1, denominator: 2 });
    const match = (await req('POST', invoice + '/reconcile')).json();
    assert.deepEqual([match.state, match.providerBalance, match.ledgerBalance], ['matched', 70000, 70000]);
    const historical = t.mock.method(gateway, 'read', async () => before);
    const stale = (await req('POST', invoice + '/reconcile')).json();
    historical.mock.restore();
    assert.deepEqual([stale.state, stale.providerBalance, stale.ledgerBalance], ['different', 100000, 70000]);
    const state = await view();
    assert.deepEqual(
      [state.received, state.refunded, state.net, state.pending, state.entries.length],
      [100000, 30000, 70000, null, 3],
    );
    const audit = (
      await owner.query(
        "SELECT a.actor,a.source,a.request_id,o.actor AS requester FROM billing.audit a JOIN billing.entries e USING(invoice,reference) LEFT JOIN billing.operations o ON o.id=e.operation WHERE a.invoice=$1 AND e.kind='refund'",
        [id],
      )
    ).rows;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actor, null);
    assert.equal(audit[0].source, 'webhook');
    assert.equal(audit[0].requester, 'M1');
    assert.match(audit[0].request_id, /^[\da-f-]{36}$/);
    const fresh = await gateway.read(order);
    assert.ok(fresh);
    for (const invalid of [
      { ...fresh, currency: 'USD' },
      { ...fresh, orderId: randomUUID() },
      { ...fresh, balanceAmount: 99999 },
      { ...fresh, paymentKey: 'different' },
      { ...fresh, cancels: [...fresh.cancels!, ...fresh.cancels!] },
    ])
      await assert.rejects(
        school.scope(mid, 'A', async (c) => applyPayment(c, await orderFor(c, id), invalid)),
      );
    assert.equal((await view()).entries.length, 3);
  });
  await t.test('PG 호출 전 중단된 명령을 저장된 요청 번호로 재개한다', async (t) => {
    const target = base + '/' + randomUUID(),
      command = randomUUID();
    assert.equal((await req('PUT', target, issue)).statusCode, 200);
    const unavailable = t.mock.method(gateway, 'read', async () => {
      throw uncertain();
    });
    assert.equal((await req('PUT', target + '/operations/' + command, pay)).statusCode, 503);
    unavailable.mock.restore();
    const retry = target + '/operations/' + command + '/retry';
    assert.equal((await req('POST', retry, undefined, teacher)).statusCode, 403);
    assert.equal((await req('POST', retry)).statusCode, 200);
    assert.equal((await req('POST', retry)).statusCode, 200);
    assert.equal(
      (
        await owner.query("SELECT FROM billing.entries WHERE invoice=$1 AND kind='receipt'", [
          target.split('/').pop(),
        ])
      ).rowCount,
      1,
    );
  });
  await t.test('부분 취소 통지가 최초 도착하면 원 승인과 취소를 함께 복구한다', async () => {
    const other = { ...order, id: randomUUID() };
    assert.equal((await req('PUT', base + '/' + other.id, issue)).statusCode, 200);
    const receipt: Operation = {
      id: randomUUID(),
      kind: 'receipt',
      reason: '',
      amount: 100000,
      created_at: new Date(),
      payment_key: 'local-' + other.id,
      state: 'pending',
    };
    await gateway.execute(other, receipt);
    const cancel = await gateway.execute(other, {
      ...receipt,
      id: randomUUID(),
      kind: 'refund',
      amount: 30000,
    });
    for (const status of ['PARTIAL_CANCELED', 'DONE', 'PARTIAL_CANCELED'])
      assert.equal((await webhook({ orderId: other.id, status })).statusCode, 200);
    const state = (await req('GET', base)).json<BillingView>().invoices.find((i) => i.id === other.id)!;
    assert.deepEqual([state.entries.length, state.net, state.refunded], [3, cancel.balanceAmount, 30000]);
    assert.equal(state.entries.find((e) => e.kind === 'refund')?.actor, null);
  });
  await t.test('초과 환불 경쟁, 전액 반환 후 재수납 제한, 감사 불변', async () => {
    const results = await Promise.all([
      submit(randomUUID(), { ...refund, amount: 50000 }),
      submit(randomUUID(), { ...refund, amount: 50000 }),
    ]);
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
    assert.equal((await view()).net, 20000);
    assert.equal((await submit(randomUUID(), { ...refund, amount: 20001 })).statusCode, 409);
    assert.equal((await submit(randomUUID(), { ...refund, amount: 20000 })).statusCode, 200);
    assert.equal((await submit(randomUUID(), pay)).statusCode, 409);
    assert.equal((await gateway.read(order))?.balanceAmount, 0);
    assert.equal((await view()).net, 0);
    for (const table of ['entries', 'audit']) {
      for (const sql of [
        'DELETE FROM billing.' + table + ' WHERE false',
        'UPDATE billing.' + table + ' SET reference=reference WHERE false',
      ])
        await assert.rejects(
          school.scope(mid, 'A', (c) => c.query(sql)),
          /permission denied/,
        );
    }
    assert.equal((await owner.query('SELECT FROM billing.audit WHERE invoice=$1', [id])).rowCount, 5);
  });

  await t.test('서울 기준 거래월·미수납·기한 경과·전체 건수와 선택 엑셀', async () => {
    const list = '/api/school/A/billing';
    const month = list + '/report?month=2024-02';
    const today = (await owner.query("SELECT (now() AT TIME ZONE 'Asia/Seoul')::date::text AS day")).rows[0]
      .day;
    const unpaid = randomUUID(),
      sample = { ...issue, amount: 900, title: '=검증용 청구', dueDay: '2024-02-29' };
    const previous = (await req('GET', month)).json().outstanding;
    assert.equal(
      (await req('PUT', base + '/' + unpaid, { ...sample, dueDay: '2025-02-29' })).statusCode,
      400,
    );
    assert.equal((await req('PUT', base + '/' + unpaid, sample)).statusCode, 200);
    assert.equal((await req('PUT', base + '/' + unpaid, { ...sample, dueDay: today })).statusCode, 409);
    for (let i = 0; i < 31; i++)
      assert.equal(
        (await req('PUT', base + '/' + randomUUID(), { ...sample, dueDay: i % 2 ? today : null })).statusCode,
        200,
      );
    const search = '?q=' + encodeURIComponent('=검증용 청구');
    const page = (await req('GET', list + search)).json();
    assert.equal(page.rows.length, 30);
    assert.equal(page.counts.all, 32);
    assert.equal(page.counts.unpaid, 32);
    assert.equal(page.counts.overdue, 1);
    const scoped = (await req('GET', list + search + '&student=S2&page=2')).json();
    assert.equal(scoped.counts.all, 32);
    assert.equal(scoped.rows.length, 2);
    for (const path of [list + search + '&student=S', '/api/school/B/billing?student=S2']) {
      const empty = (await req('GET', path)).json();
      assert.equal(empty.counts.all, 0);
      assert.deepEqual(empty.rows, []);
    }
    assert.equal((await req('GET', list + search + '&student=S2', undefined, teacher)).statusCode, 403);
    assert.deepEqual(
      (await req('GET', list + search + '&status=overdue')).json().rows.map((i: { id: string }) => i.id),
      [unpaid],
    );
    assert.equal((await req('GET', list + search + '&page=2')).json().rows.length, 2);
    await owner.query(
      `UPDATE billing.entries SET occurred_at=CASE WHEN kind='charge' THEN '2024-01-31T14:59:59Z'::timestamptz
      WHEN kind='receipt' THEN '2024-01-31T15:00Z'::timestamptz ELSE '2024-02-29T15:00Z'::timestamptz END WHERE invoice=$1`,
      [id],
    );
    const report = (await req('GET', month)).json();
    assert.deepEqual(report.totals, { charged: 0, received: 100000, refunded: 0, net: 100000 });
    assert.deepEqual(
      report.days.map((d: { day: string }) => d.day),
      ['2024-02-01'],
    );
    assert.equal(report.outstanding, previous + 32 * 900);
    assert.equal((await req('GET', list + '/report?month=2024-03')).json().totals.net, -100000);
    assert.equal((await req('GET', list + '/report?month=2024-13')).statusCode, 400);
    assert.equal((await req('GET', month, undefined, teacher)).statusCode, 403);
    assert.equal((await req('GET', month.replace('/A/', '/B/'))).json().days.length, 0);
    const inPeriod = async (period: string, dateBy: string) =>
      (await req('GET', list + '?' + new URLSearchParams({ period, dateBy }))).json();
    await owner.query(
      "UPDATE billing.invoices i SET issued_at=e.occurred_at FROM billing.entries e WHERE i.id=$1 AND e.invoice=i.id AND e.kind='charge'",
      [id],
    );
    assert.deepEqual((await inPeriod('2024-01', 'issued')).rows.map((row: InvoiceRow) => row.id), [id]);
    assert.equal((await inPeriod('2024-02', 'issued')).counts.all, 0);
    const receipts = await inPeriod('2024-02-01..2024-02-01', 'receipt');
    assert.deepEqual(receipts.rows.map((row: InvoiceRow) => [row.id, row.matchedDay]), [[id, '2024-02-01']]);
    assert.equal((await inPeriod('2024-02', 'refund')).counts.all, 0);
    assert.equal((await inPeriod('2024-03', 'refund')).rows[0].id, id);
    assert.equal((await inPeriod('2024-02-29..2024-02-29', 'due')).rows[0].id, unpaid);
    const range = '/report?period=2024-02-01..2024-03-01';
    const both = (await req('GET', list + range)).json();
    assert.deepEqual(both.totals, { charged: 0, received: 100000, refunded: 100000, net: 0 });
    assert.equal(both.outstanding, report.outstanding);
    assert.deepEqual((await req('GET', list.replace('/A/', '/B/') + range)).json().days, []);
    assert.equal((await req('GET', list + range, undefined, teacher)).statusCode, 403);
    for (const invalid of ['2025-02-29..2025-03-01', '2024-02-02..2024-02-01', '2024-02-01..', '0000-12']) {
      assert.equal((await req('GET', list + '?period=' + invalid)).statusCode, 400);
      assert.equal((await req('GET', list + '/report?period=' + invalid)).statusCode, 400);
    }
    assert.equal((await req('GET', list + '?period=all&dateBy=nope')).statusCode, 400);
    const exportRows = (ids: string[], org = 'A', cookie = manager) =>
      req('POST', list.replace('/A/', '/' + org + '/') + '/export', { ids }, cookie);
    assert.equal((await exportRows([unpaid], 'A', teacher)).statusCode, 403);
    assert.equal((await exportRows([unpaid], 'B')).statusCode, 404);
    assert.equal((await exportRows([unpaid, unpaid])).statusCode, 400);
    assert.equal((await exportRows([unpaid, randomUUID()])).statusCode, 404);
    const downloaded = await exportRows([unpaid, id]);
    assert.equal(downloaded.statusCode, 200);
    const zip = unzipSync(downloaded.rawPayload);
    assert.match(strFromU8(zip['xl/sharedStrings.xml']), /=검증용 청구/);
    const sheet = strFromU8(zip['xl/worksheets/sheet1.xml']);
    assert.match(sheet, /<v>900<\/v>/);
    assert.doesNotMatch(sheet, /<f>/);
    assert.deepEqual((await owner.query('SELECT invoices,actor FROM billing.exports')).rows, [
      { invoices: [unpaid, id], actor: 'M1' },
    ]);
  });

  await t.test('서명된 원문만 주문 조회를 시작하고 재전송에도 하나의 수납·환불을 기록한다', async (t) => {
    const names = ['STAFF_PG_MODE', 'STAFF_TOSS_CLIENT_KEY', 'STAFF_TOSS_SECRET_KEY', 'STAFF_TOSS_WEBHOOK_SECURITY_KEY'];
    const previous = names.map((name) => process.env[name]);
    t.after(() => names.forEach((name, index) => {
      if (previous[index] === undefined) delete process.env[name];
      else process.env[name] = previous[index];
    }));
    const secret = randomBytes(32).toString('hex');
    process.env.STAFF_PG_MODE = 'toss-test';
    process.env.STAFF_TOSS_CLIENT_KEY = 'test_ck_fixture';
    process.env.STAFF_TOSS_SECRET_KEY = 'test_sk_fixture';
    delete process.env.STAFF_TOSS_WEBHOOK_SECURITY_KEY;
    const orderId = randomUUID();
    assert.equal((await req('PUT', base + '/' + orderId, issue)).statusCode, 200);
    const at = new Date().toISOString();
    const payment: Payment = {
      orderId, paymentKey: 'test-payment', currency: 'KRW', status: 'DONE', totalAmount: 100000,
      balanceAmount: 100000, approvedAt: at, cancels: [],
    };
    const read = t.mock.method(gateway.toss, 'read', async () => payment);
    const keyedRead = t.mock.method(gateway.toss, 'readByPaymentKey', async (_order: Order, key: string) => {
      assert.equal(key, payment.paymentKey);
      return payment;
    });
    const key = await webcrypto.subtle.importKey(
      'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
    );
    const raw = JSON.stringify({ eventType: 'PAYMENT_STATUS_CHANGED', data: { orderId, status: 'DONE', totalAmount: 1 } }, null, 2);
    async function signature(payload: string, time: string) {
      const digest = await webcrypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload + ':' + time));
      return 'v1:' + Buffer.from(digest).toString('base64');
    }
    const event = (payload: string, time: string, sig?: string) => web.inject({
      method: 'POST', url: '/api/pg/toss-test/events', payload,
      headers: { 'content-type': 'application/json', 'tosspayments-webhook-transmission-time': time,
        ...(sig ? { 'tosspayments-webhook-signature': sig } : {}) },
    });
    const signed = await signature(raw, at);
    assert.equal((await event(raw, at, signed)).statusCode, 503);
    process.env.STAFF_TOSS_WEBHOOK_SECURITY_KEY = secret;
    const decodedKeySignature = 'v1:' + createHmac('sha256', Buffer.from(secret, 'hex'))
      .update(raw + ':' + at).digest('base64');
    for (const response of [
      await event(raw, at), await event(raw + ' ', at, signed), await event(raw, 'invalid', signed),
      await event(raw, at, signed.replace('v1:', 'v2:')),
      await event(raw, at, decodedKeySignature),
    ]) assert.equal(response.statusCode, 401);
    for (const offset of [-360000, 360000]) {
      const time = new Date(Date.now() + offset).toISOString();
      assert.equal((await event(raw, time, await signature(raw, time))).statusCode, 401);
    }
    assert.equal(read.mock.callCount(), 0);
    assert.equal(keyedRead.mock.callCount(), 0);
    const multiple = 'v1:' + Buffer.alloc(32).toString('base64') + ',' + signed;
    assert.equal((await event(raw, at, multiple)).statusCode, 200);
    const cancel = { transactionKey: randomUUID(), cancelAmount: 30000, cancelReason: '가명 반환', canceledAt: at, cancelStatus: 'DONE' };
    const canceled = JSON.stringify({ eventType: 'PAYMENT_STATUS_CHANGED', data: { orderId, status: 'PARTIAL_CANCELED', lastTransactionKey: cancel.transactionKey } });
    const cancelSig = await signature(canceled, at);
    assert.equal((await event(canceled, at, cancelSig)).statusCode, 503);
    Object.assign(payment, { status: 'PARTIAL_CANCELED', balanceAmount: 70000, cancels: [cancel] });
    for (let i = 0; i < 2; i++) assert.equal((await event(canceled, at, cancelSig)).statusCode, 200);
    assert.equal(read.mock.callCount(), 1);
    assert.equal(keyedRead.mock.callCount(), 3);
    const invoice = (await req('GET', base)).json<BillingView>().invoices.find((row) => row.id === orderId)!;
    assert.deepEqual([invoice.received, invoice.refunded, invoice.net, invoice.entries.length], [100000, 30000, 70000, 3]);
    assert.equal((await owner.query('SELECT FROM billing.audit WHERE invoice=$1', [orderId])).rowCount, 3);
  });

  await t.test('직접 수납은 학원별 수단과 실제 거래일로 원장을 기록한다', async (t) => {
    const previous = process.env.STAFF_PG_MODE;
    delete process.env.STAFF_PG_MODE;
    t.after(() => { if (previous !== undefined) process.env.STAFF_PG_MODE = previous; });
    const settings = '/api/school/A/billing/methods';
    const bank = { methods: ['bank'], version: 0 };
    const settingsBefore = (await req('GET', settings)).json();
    for (const [actor, status] of [[teacher, 403], ['', 401]] as const) {
      assert.equal((await req('PUT', settings, bank, actor)).statusCode, status);
      assert.deepEqual((await req('GET', settings)).json(), settingsBefore);
    }
    await owner.query("UPDATE school.memberships SET role='assistant' WHERE org='A' AND actor='T1'");
    try {
      assert.equal((await req('PUT', settings, bank, teacher)).statusCode, 403);
      assert.deepEqual((await req('GET', settings)).json(), settingsBefore);
    } finally {
      await owner.query("UPDATE school.memberships SET role='teacher' WHERE org='A' AND actor='T1'");
    }
    assert.equal((await req('PUT', settings, { ...bank, methods: ['unverified'] })).statusCode, 400);
    const configured = { methods: ['bank'], version: 1, allowInvoiceShare: true, deposit: null };
    assert.deepEqual((await req('PUT', settings, bank)).json(), configured);
    assert.deepEqual((await req('PUT', settings, bank)).json(), configured);
    assert.equal((await req('PUT', settings, { ...bank, methods: ['cash'] })).statusCode, 409);
    assert.deepEqual((await req('GET', settings.replace('/A/', '/B/'))).json().methods, []);
    assert.equal((await req('GET', '/api/school/A/billing')).json().counts.all, 0);
    const manualId = randomUUID(), target = base + '/' + manualId;
    assert.equal((await req('PUT', target, issue)).statusCode, 200);
    assert.equal((await req('PUT', target + '/notice', {})).statusCode, 409);
    const charge = { kind: 'receipt', amount: issue.amount, method: 'bank', businessDay: '2024-04-30', evidence: 'A-0042' };
    const key = randomUUID();
    const book = (body: object, command = key) => req('PUT', target + '/operations/' + command, body);
    assert.equal((await book({ ...charge, method: 'cash' })).statusCode, 409);
    assert.equal((await book({ ...charge, businessDay: '2999-01-01' })).statusCode, 400);
    assert.equal((await book({ ...charge, amount: 1 })).statusCode, 400);
    assert.equal((await req('PUT', target + '/operations/' + key, charge, teacher)).statusCode, 403);
    const parallel = await Promise.all([book(charge), book(charge), book(charge)]);
    assert.deepEqual(parallel.map((r) => r.statusCode), [200, 200, 200]);
    assert.equal((await book({ ...charge, evidence: 'changed' })).statusCode, 409);
    assert.equal((await book(charge, randomUUID())).statusCode, 409);
    assert.equal((await req('PUT', settings, { version: 1, methods: ['cash','terminal'] })).statusCode, 200);
    assert.equal((await book(charge)).statusCode, 200);
    const giveBack = { ...charge, ...refund, businessDay: '2024-05-03', evidence: 'A-0050' };
    assert.equal((await book({ ...giveBack, businessDay: '2024-04-01' }, randomUUID())).statusCode, 409);
    const refundKey = randomUUID();
    assert.equal((await book(giveBack, refundKey)).statusCode, 200);
    assert.equal((await book(giveBack, refundKey)).statusCode, 200);
    const statement = (await req('GET', base)).json<BillingView>().invoices[0];
    assert.deepEqual([statement.id, statement.received, statement.net, statement.entries.length], [manualId, 100000, 70000, 3]);
    assert.deepEqual(statement.entries.filter((e) => e.kind === 'receipt').map((e) => [e.method, e.evidence, e.businessDay]), [['bank','A-0042','2024-04-30']]);
    const report = '/api/school/A/billing/report?month=2024-';
    assert.equal((await req('GET', report + '04')).json().totals.received, 100000);
    assert.equal((await req('GET', report + '05')).json().totals.refunded, 30000);
    assert.equal((await req('GET', report + '02')).json().totals.received, 0);
    for (const method of ['cash','terminal']) {
      const other = base + '/' + randomUUID();
      assert.equal((await req('PUT', other, issue)).statusCode, 200);
      assert.equal((await req('PUT', other + '/operations/' + randomUUID(), { ...charge, method })).statusCode, 200);
    }
    assert.equal((await req('POST', target + '/reconcile')).statusCode, 409);
    assert.equal((await req('POST', '/api/school/A/billing/export', { ids: [id] })).statusCode, 404);
    assert.equal((await owner.query('SELECT FROM billing.simulated_transactions WHERE invoice=$1', [manualId])).rowCount, 0);
    assert.equal((await owner.query('SELECT FROM billing.audit WHERE invoice=$1 AND actor=$2', [manualId, 'M1'])).rowCount, 3);
    assert.equal((await owner.query("SELECT FROM billing.collection_settings WHERE org='A' AND actor='M1'")).rowCount, 2);
  });

  await t.test('모바일 대납은 현재 허용된 청구 한 건에서만 입금 정보를 연다', async (t) => {
    const prev = process.env.STAFF_PG_MODE;
    const oldShareKey = process.env.STAFF_KAKAO_JAVASCRIPT_KEY;
    delete process.env.STAFF_KAKAO_JAVASCRIPT_KEY;
    process.env.STAFF_PG_MODE = 'manual';
    t.after(() => {
      if (prev === undefined) delete process.env.STAFF_PG_MODE;
      else process.env.STAFF_PG_MODE = prev;
      if (oldShareKey === undefined) delete process.env.STAFF_KAKAO_JAVASCRIPT_KEY;
      else process.env.STAFF_KAKAO_JAVASCRIPT_KEY = oldShareKey;
    });
    const methods = '/api/school/A/billing/methods';
    const freshPolicy = () => req('GET', methods).then((r) => r.json());
    const configure = async (changes: object) =>
      req('PUT', methods, { ...(await freshPolicy()), ...changes });
    assert.equal((await freshPolicy()).allowInvoiceShare, true);
    const token = () => randomBytes(32).toString('hex');
    const mobile = (key: string) => req('POST', '/api/payer/invoice', { token: key }, '');
    const deposit = {
      academy: '참여 학원 A',
      bank: '검증 은행',
      number: '000-000000-00',
      holder: '가명 수납처',
    };
    const target = base + '/' + randomUUID();
    assert.equal((await req('PUT', target, issue)).statusCode, 200);
    const endpoint = target + '/payer-link';
    assert.equal((await req('GET', endpoint, undefined, '')).statusCode, 401);
    assert.equal((await req('GET', endpoint, undefined, teacher)).statusCode, 403);
    assert.equal((await req('GET', endpoint.replace('/A/', '/B/'))).statusCode, 404);
    const requestLink = (version: number, action = 'issue') => ({ version, action, command: randomUUID() });
    assert.equal((await req('PUT', endpoint, requestLink(0))).statusCode, 409);
    assert.equal((await configure({ deposit: { ...deposit, number: '???' } })).statusCode, 400);
    assert.equal((await configure({ methods: ['bank'], deposit })).statusCode, 200);
    let key = '';
    let version = 0;
    const change = async (action = 'issue') => {
      const body = requestLink(version, action);
      const r = await req('PUT', endpoint, body);
      assert.equal(r.statusCode, 200, r.body);
      version = r.json().version;
      if (action === 'issue') {
        key = r.json().token;
        assert.match(key, /^[0-9a-f]{64}$/);
      }
      return body;
    };
    const beforeDeniedIssue = (await req('GET', endpoint)).json();
    const deniedCommand = requestLink(0);
    assert.equal((await req('PUT', endpoint, deniedCommand, teacher)).statusCode, 403);
    assert.deepEqual((await req('GET', endpoint)).json(), beforeDeniedIssue);
    async function checkLinkHead(url: string, cookie: string, status: number) {
      const result = await req('HEAD', url, undefined, cookie);
      assert.equal(result.statusCode, status);
      assert.equal(result.rawPayload.length, 0);
      assert.match(String(result.headers['cache-control']), /no-store/);
    }
    await checkLinkHead(endpoint, manager, 200);
    await checkLinkHead(endpoint, teacher, 403);
    await checkLinkHead(endpoint, '', 401);
    await checkLinkHead(endpoint.replace('/A/', '/B/'), manager, 404);
    const first = await change();
    const replay = (await req('PUT', endpoint, first)).json();
    assert.equal(replay.version, 1);
    assert.equal(replay.token, null);
    assert.equal((await req('GET', endpoint)).json().token, undefined);
    const read = await mobile(key);
    assert.equal(read.statusCode, 200, read.body);
    assert.match(read.headers['cache-control'] as string, /no-store/);
    const { academy, ...account } = deposit;
    assert.deepEqual(read.json(), {
      academy,
      student: '서○',
      amount: 100000,
      dueDay: null,
      settled: false,
      deposit: account,
    });
    process.env.STAFF_KAKAO_JAVASCRIPT_KEY = 'not-a-javascript-app-key';
    assert.equal((await mobile(key)).json().kakaoShareKey, undefined);
    process.env.STAFF_KAKAO_JAVASCRIPT_KEY = 'a'.repeat(32);
    assert.equal((await mobile(key)).json().kakaoShareKey, 'a'.repeat(32));
    assert.equal((await mobile(token())).statusCode, 404);
    assert.equal((await mobile('1')).statusCode, 404);
    const b = (await req('GET', methods.replace('/A/', '/B/'))).json();
    assert.equal(b.allowInvoiceShare, true);
    assert.equal(b.deposit, null);
    await req('PUT', methods.replace('/A/', '/B/'), { ...b, allowInvoiceShare: false });
    assert.equal((await mobile(key)).statusCode, 200);
    const stale = key;
    await change();
    assert.equal((await mobile(stale)).statusCode, 404);
    assert.equal((await req('PUT', endpoint, first)).statusCode, 409);
    await change('revoke');
    assert.equal((await mobile(key)).statusCode, 404);
    await change();
    await configure({ allowInvoiceShare: false });
    assert.equal((await mobile(key)).statusCode, 404);
    await configure({ allowInvoiceShare: true });
    assert.equal((await mobile(key)).statusCode, 404);
    await change();
    await configure({ methods: ['terminal'] });
    await configure({ methods: ['bank'] });
    assert.equal((await mobile(key)).statusCode, 404);
    await change();
    await configure({ deposit: { ...deposit, holder: '다른 가명 수납처' } });
    assert.equal((await mobile(key)).statusCode, 404);
    await change();
    const invoiceId = target.split('/').pop()!;
    const hashes = await owner.query(
      'SELECT token_hash FROM billing.payer_links WHERE invoice=$1 AND version=$2',
      [invoiceId, version],
    );
    assert.equal(hashes.rows[0].token_hash.length, 32);
    assert.notEqual(hashes.rows[0].token_hash.toString('hex'), key);
    await owner.query(
      "UPDATE billing.payer_links SET expires=now()-interval '1 second' WHERE invoice=$1 AND version=$2",
      [invoiceId, version],
    );
    assert.equal((await mobile(key)).statusCode, 404);
    await change();
    assert.equal(
      (
        await req('PUT', target + '/operations/' + randomUUID(), {
          kind: 'receipt',
          method: 'bank',
          amount: 100000,
          businessDay: '2026-01-10',
        })
      ).statusCode,
      200,
    );
    assert.equal((await mobile(key)).json().settled, true);
    assert.equal((await mobile(key)).json().deposit, null);
    assert.equal((await mobile(key)).json().kakaoShareKey, undefined);
    assert.equal((await req('PUT', endpoint, requestLink(version))).statusCode, 409);
    await owner.query(
      "UPDATE school.guardian_links SET billing=false WHERE org='A' AND student='S2' AND guardian='G1'",
    );
    try {
      assert.equal((await mobile(key)).statusCode, 404);
    } finally {
      await owner.query(
        "UPDATE school.guardian_links SET billing=true WHERE org='A' AND student='S2' AND guardian='G1'",
      );
    }
  });

  await t.test('선택한 청구의 명세서, 합산 납부와 재발행에서 이중 수납을 막는다', async (t) => {
    const previous = process.env.STAFF_PG_MODE;
    process.env.STAFF_PG_MODE = 'manual';
    t.after(() => {
      process.env.STAFF_PG_MODE = previous;
    });
    const report = () => req('GET', '/api/school/A/billing/report').then((r) => r.json());
    const settings = '/api/school/A/billing/methods';
    const policy = (await req('GET', settings)).json();
    assert.equal(
      (
        await req('PUT', settings, {
          ...policy,
          methods: ['bank'],
          allowInvoiceShare: true,
          deposit: { academy: '학원 A', bank: '가명 은행', number: '000000000', holder: '가명 수납처' },
        })
      ).statusCode,
      200,
    );
    const fresh = async () => {
      const ids = [randomUUID(), randomUUID()];
      for (const [index, key] of ids.entries()) {
        const r = await req('PUT', base + '/' + key, {
          ...issue,
          title: index ? '교재비' : '수강료',
          amount: index ? 15000 : 100000,
        });
        assert.equal(r.statusCode, 200, r.body);
      }
      return ids;
    };
    const collect = (id: string, amount: number) =>
      req('PUT', base + '/' + id + '/operations/' + randomUUID(), {
        kind: 'receipt',
        amount,
        method: 'bank',
        businessDay: '2026-01-10',
      });
    const link = (id: string) =>
      req('PUT', base + '/' + id + '/payer-link', { version: 0, command: randomUUID(), action: 'issue' });
    const mobile = (token: string) => req('POST', '/api/payer/invoice', { token }, '');
    const groups = '/api/school/A/billing/groups/';
    const ids = await fresh();
    const body = {
      ids,
      mode: 'statement',
      title: '11월 납부 명세서',
      reason: '',
      dueDay: null,
      withLinks: true,
    };
    const path = groups + randomUUID();
    assert.equal((await req('PUT', path, body, teacher)).statusCode, 403);
    assert.equal((await req('PUT', path.replace('/A/', '/B/'), body)).statusCode, 404);
    const otherPupil = randomUUID();
    assert.equal(
      (await req('PUT', base.replace('S2', 'S3') + '/' + otherPupil, { ...issue, guardian: 'G3' }))
        .statusCode,
      200,
    );
    assert.equal((await req('PUT', path, { ...body, ids: [ids[0], otherPupil] })).statusCode, 409);
    const otherRecipient = randomUUID();
    await owner.query(
      "INSERT INTO school.guardian_links VALUES ('A','S2','G2',false,true,'2026-01-01',NULL)",
    );
    try {
      assert.equal(
        (await req('PUT', base + '/' + otherRecipient, { ...issue, guardian: 'G2' })).statusCode,
        200,
      );
      assert.equal((await req('PUT', path, { ...body, ids: [ids[0], otherRecipient] })).statusCode, 409);
    } finally {
      await owner.query(
        "DELETE FROM school.guardian_links WHERE (org,student,guardian,starts_on)=('A','S2','G2','2026-01-01')",
      );
    }
    const before = await report();
    const statement = await req('PUT', path, body);
    assert.equal(statement.statusCode, 200, statement.body);
    const links = statement.json().links;
    assert.equal((await req('PUT', path, body)).json().links, undefined);
    assert.deepEqual(await report(), before);
    assert.equal((await mobile(links[ids[1]])).json().amount, 15000);
    assert.equal((await collect(ids[0], 100000)).statusCode, 200);
    assert.equal((await mobile(links[ids[0]])).json().settled, true);
    assert.equal((await mobile(links[ids[1]])).json().settled, false);
    assert.equal(
      (await req('PUT', groups + randomUUID(), { ...body, mode: 'combined', withLinks: false })).statusCode,
      409,
    );
    const reason = { reason: '청구 대상 재확인' };
    const rotated = await req('PUT', base + '/' + ids[1] + '/payer-link', {
      version: 1, command: randomUUID(), action: 'issue',
    });
    assert.equal(rotated.statusCode, 200, rotated.body);
    const statementRelease = path + '/releases/' + randomUUID();
    assert.equal((await req('PUT', statementRelease, reason)).statusCode, 200);
    assert.equal((await mobile(links[ids[0]])).statusCode, 404);
    assert.equal((await mobile(rotated.json().token)).statusCode, 200);
    for (const mode of ['combined', 'reissue']) {
      const id = randomUUID(),
        source = await fresh();
      const old = (await link(source[0])).json().token;
      assert.equal((await mobile(old)).statusCode, 200);
      const b = {
        ...body,
        ids: source,
        mode,
        withLinks: false,
        reason: mode === 'reissue' ? '보호자 요청' : '',
      };
      if (mode === 'reissue')
        assert.equal((await req('PUT', groups + id, { ...b, reason: '' })).statusCode, 400);
      const prior = await report();
      const responses = await Promise.all([req('PUT', groups + id, b), req('PUT', groups + id, b)]);
      for (const r of responses) assert.equal(r.statusCode, 200, r.body);
      assert.equal((await req('PUT', groups + id, { ...b, title: '다른 명세서' })).statusCode, 409);
      assert.deepEqual(await report(), prior);
      assert.equal((await mobile(old)).statusCode, 404);
      assert.equal((await collect(source[0], 100000)).statusCode, 404);
      const newLink = (await link(id)).json().token;
      assert.equal((await mobile(newLink)).json().amount, 115000);
      assert.equal((await collect(id, 115000)).statusCode, 200);
      assert.equal((await mobile(newLink)).json().settled, true);
      const list = (await req('GET', base)).json<BillingView>().invoices;
      const payable = list.find((row) => row.id === id)!;
      assert.equal(payable.received, 115000);
      assert.deepEqual(
        payable.items!.map((i) => i.amount),
        [100000, 15000],
      );
      assert.equal(payable.groupReason, b.reason);
      assert.deepEqual(list.find((row) => row.id === source[0])!.groupedInto, { id, mode, settled: true });
      assert.equal((await report()).outstanding, prior.outstanding - 115000);
      assert.equal((await req('PUT', groups + id + '/releases/' + randomUUID(), reason)).statusCode, 409);
    }

    const sources = await fresh();
    const prior = await report();
    for (const mode of ['combined', 'reissue']) {
      const group = randomUUID();
      assert.equal((await req('PUT', groups + group, {
        ...body, mode, ids: sources, withLinks: false, reason: '청구 합산',
      })).statusCode, 200);
      const groupLink = (await link(group)).json().token;
      const release = groups + group + '/releases/' + randomUUID();
      assert.equal((await req('PUT', release, reason, teacher)).statusCode, 403);
      assert.equal((await req('PUT', release.replace('/A/', '/B/'), reason)).statusCode, 404);
      for (const result of await Promise.all([req('PUT', release, reason), req('PUT', release, reason)]))
        assert.equal(result.statusCode, 200, result.body);
      assert.equal((await req('PUT', release, { reason: '다른 이유' })).statusCode, 409);
      assert.equal((await mobile(groupLink)).statusCode, 404);
      assert.equal((await collect(group, 115000)).statusCode, 404);
      assert.deepEqual(await report(), prior);
    }

    const source = sources[0], replacement = randomUUID();
    const beforeLink = (await link(source)).json().token;
    const revised = { ...issue, amount: 70000, dueDay: '2027-01-10', ...reason };
    const revision = '/api/school/A/billing/invoices/' + source + '/revisions/' + replacement;
    assert.equal((await req('PUT', revision.replace('/A/', '/B/'), revised)).statusCode, 404);
    assert.equal((await req('PUT', revision, revised, teacher)).statusCode, 403);
    assert.equal((await req('PUT', revision, { ...revised, reason: '' })).statusCode, 400);
    for (const result of await Promise.all([req('PUT', revision, revised), req('PUT', revision, revised)]))
      assert.equal(result.statusCode, 200, result.body);
    assert.equal((await req('PUT', revision, { ...revised, amount: 80000 })).statusCode, 409);
    const records = (await req('GET', base)).json<BillingView>().invoices;
    const original = records.find(i => i.id === source)!;
    assert.equal(original.closure?.replacement, replacement);
    assert.equal(original.closure?.reason, reason.reason);
    assert.equal(original.memberships?.filter(m => m.released).length, 2);
    assert.equal(records.find(i => i.id === replacement)?.revisedFrom, source);
    assert.equal((await mobile(beforeLink)).statusCode, 404);
    assert.equal((await collect(source, 100000)).statusCode, 404);
    assert.equal((await report()).outstanding, prior.outstanding - 30000);
    assert.equal((await report()).totals.charged, prior.totals.charged - 30000);
    assert.equal((await collect(replacement, 70000)).statusCode, 200);
    assert.equal((await req('PUT', '/api/school/A/billing/invoices/' + replacement + '/revisions/' + randomUUID(), revised)).statusCode, 400);
    assert.equal((await req('PUT', '/api/school/A/billing/invoices/' + replacement + '/revisions/' + randomUUID(), { ...revised, amount: 80000 })).statusCode, 409);
    const [concurrent] = await fresh();
    const [correction, receipt] = await Promise.all([
      req('PUT', '/api/school/A/billing/invoices/' + concurrent + '/revisions/' + randomUUID(), revised),
      collect(concurrent, 100000),
    ]);
    assert.ok(
      (correction.statusCode === 200 && receipt.statusCode === 404) ||
      (correction.statusCode === 409 && receipt.statusCode === 200),
    );

    const race = await fresh(),
      groupId = randomUUID();
    const [grouped, received] = await Promise.all([
      req('PUT', groups + groupId, { ...body, ids: race, mode: 'combined', withLinks: false }),
      collect(race[0], 100000),
    ]);
    assert.ok(
      (grouped.statusCode === 200 && received.statusCode === 404) ||
        (grouped.statusCode === 409 && received.statusCode === 200),
    );
  });

  await t.test('묶음 PG 주문의 한 번 승인, 부분 환불과 외부 승인 선도착', async () => {
    const ids = [randomUUID(), randomUUID()],
      key = randomUUID();
    for (const id of ids) assert.equal((await req('PUT', base + '/' + id, issue)).statusCode, 200);
    const endpoint = '/api/school/A/billing/groups/' + key;
    const body = { ids, mode: 'combined', title: '합산 납부', withLinks: false, dueDay: null, reason: '' };
    const combine = await req('PUT', endpoint, body);
    assert.equal(combine.statusCode, 200, combine.body);
    const operations = base + '/' + key + '/operations/';
    const payment = { kind: 'receipt', amount: 200000 },
      command = randomUUID();
    assert.equal((await req('PUT', operations + command, payment)).statusCode, 200);
    assert.equal((await req('PUT', operations + command, payment)).statusCode, 200);
    assert.equal(
      (await req('PUT', operations + randomUUID(), { kind: 'refund', amount: 30000, reason: '교재 반환' }))
        .statusCode,
      200,
    );
    const result = (await req('GET', base)).json<BillingView>().invoices.find((row) => row.id === key)!;
    assert.equal(result.net, 170000);
    assert.equal(result.entries.length, 2);
    assert.equal(
      (await owner.query('SELECT FROM billing.simulated_transactions WHERE invoice=$1', [key])).rowCount,
      2,
    );
    const waiting = [randomUUID(), randomUUID()];
    for (const id of waiting) assert.equal((await req('PUT', base + '/' + id, issue)).statusCode, 200);
    await owner.query(
      "INSERT INTO billing.simulated_transactions(invoice,command,kind,amount) VALUES($1,$2,'receipt',100000)",
      [waiting[0], randomUUID()],
    );
    const failed = await req('PUT', '/api/school/A/billing/groups/' + randomUUID(), {
      ...body,
      ids: waiting,
    });
    assert.equal(failed.statusCode, 409);
    assert.equal(
      (await owner.query('SELECT FROM billing.invoice_group_items WHERE invoice=ANY($1)', [waiting]))
        .rowCount,
      0,
    );
  });

  await t.test('다개월 수강료와 묶음 청구의 원 과목별 반환·미배분 취소·권한 격리', async (t) => {
    const multiCourse = {
      startsOn: '2026-10-01',
      endsOn: '2026-11-30',
      totalMinutes: 1200,
      baseAmount: 230000,
      discount: 20000,
      discountReason: '다개월 감액',
      months: [
        { startsOn: '2026-10-01', endsOn: '2026-10-31', totalMinutes: 600, amount: 120000 },
        { startsOn: '2026-11-01', endsOn: '2026-11-30', totalMinutes: 600, amount: 90000 },
      ],
    };
    const badMultiId = randomUUID();
    assert.equal(
      (
        await req('PUT', base + '/' + badMultiId, {
          title: '잘못된 다개월',
          amount: 210000,
          guardian: 'G1',
          tuition: { ...multiCourse, months: [multiCourse.months[0], { ...multiCourse.months[1], amount: 80000 }] },
        })
      ).statusCode,
      400,
    );

    const tuitionId = randomUUID();
    const bookId = randomUUID();
    const otherStudentInvoice = randomUUID();
    const orgBInvoice = randomUUID();
    assert.equal(
      (
        await req('PUT', base + '/' + tuitionId, {
          title: '2개월 수강료',
          amount: 210000,
          guardian: 'G1',
          tuition: multiCourse,
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await req('PUT', base + '/' + bookId, {
          title: '묶음 교재비',
          amount: 15000,
          guardian: 'G1',
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await req('PUT', base.replace('S2', 'S3') + '/' + otherStudentInvoice, {
          title: '다른 학생 청구',
          amount: 10000,
          guardian: 'G3',
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await req('PUT', '/api/school/B/students/S4/billing/' + orgBInvoice, {
          title: 'B학원 청구',
          amount: 10000,
          guardian: 'G4',
        })
      ).statusCode,
      200,
    );

    const bundleId = randomUUID();
    assert.equal(
      (
        await req('PUT', '/api/school/A/billing/groups/' + bundleId, {
          ids: [tuitionId, bookId],
          mode: 'combined',
          title: '다개월 묶음',
          withLinks: false,
          dueDay: null,
          reason: '',
        })
      ).statusCode,
      200,
    );
    const ops = base + '/' + bundleId + '/operations/';
    assert.equal((await req('PUT', ops + randomUUID(), { kind: 'receipt', amount: 225000 })).statusCode, 200);

    const tuitionWithdrawal = { causeDay: '2026-10-10', started: true, elapsedMinutes: 200, previousRefunded: 0 };
    assert.equal(
      (
        await req('PUT', ops + randomUUID(), {
          kind: 'refund',
          amount: 10000,
          reason: '교재에 산식 첨부 거부',
          targetInvoice: bookId,
          withdrawal: tuitionWithdrawal,
        })
      ).statusCode,
      400,
    );
    for (const invalidTarget of [otherStudentInvoice, orgBInvoice, randomUUID()]) {
      assert.equal(
        (
          await req('PUT', ops + randomUUID(), {
            kind: 'refund',
            amount: 5000,
            reason: '타 항목 거부',
            targetInvoice: invalidTarget,
          })
        ).statusCode,
        400,
      );
    }
    assert.equal(
      (
        await req(
          'PUT',
          ops + randomUUID(),
          { kind: 'refund', amount: 5000, reason: '교사 차단', targetInvoice: bookId },
          teacher,
        )
      ).statusCode,
      403,
    );

    const bookRefundCmd = randomUUID();
    const bookRefundPayload = {
      kind: 'refund',
      amount: 10000,
      reason: '교재 일부 반품',
      targetInvoice: bookId,
    };
    assert.equal((await req('PUT', ops + bookRefundCmd, bookRefundPayload)).statusCode, 200);
    assert.equal(
      (
        await req('PUT', ops + randomUUID(), {
          kind: 'refund',
          amount: 6000,
          reason: '교재 초과 환불',
          targetInvoice: bookId,
        })
      ).statusCode,
      409,
    );

    // Regression check for BillingService.execute PG balance comparison with per-item previousRefunded=0.
    const tuitionRefundCmd = randomUUID();
    const tuitionRefundPayload = {
      kind: 'refund',
      amount: 150000,
      reason: '첫달 1/3 경과 반환',
      targetInvoice: tuitionId,
      withdrawal: tuitionWithdrawal,
    };
    const resTuitionRefund = await req('PUT', ops + tuitionRefundCmd, tuitionRefundPayload);
    assert.equal(resTuitionRefund.statusCode, 200, resTuitionRefund.body);
    assert.equal((await req('PUT', ops + tuitionRefundCmd, tuitionRefundPayload)).statusCode, 200);
    assert.equal(
      (
        await req('PUT', ops + tuitionRefundCmd, {
          kind: 'refund',
          amount: 150000,
          reason: '첫달 1/3 경과 반환',
          targetInvoice: bookId,
        })
      ).statusCode,
      409,
    );
    assert.equal(
      (await req('PUT', ops + randomUUID(), { ...tuitionRefundPayload, amount: 10000 })).statusCode,
      409,
    );

    const billingView = (await req('GET', base)).json<BillingView>();
    const bundle = billingView.invoices.find((row) => row.id === bundleId)!;
    assert.deepEqual(
      [bundle.received, bundle.refunded, bundle.net, bundle.unallocatedRefunded],
      [225000, 160000, 65000, 0],
    );
    const tuitionItem = bundle.items!.find((item) => item.id === tuitionId)!;
    const bookItem = bundle.items!.find((item) => item.id === bookId)!;
    assert.deepEqual([tuitionItem.refunded, tuitionItem.remaining], [150000, 60000]);
    assert.deepEqual([bookItem.refunded, bookItem.remaining], [10000, 5000]);
    assert.equal(billingView.invoices.find((row) => row.id === tuitionId)!.groupedInto?.refunded, 150000);
    const tuitionEntry = bundle.entries.find((e) => e.targetInvoice === tuitionId)!;
    assert.equal(tuitionEntry.targetTitle, '2개월 수강료');
    assert.equal(tuitionEntry.refundBasis?.rule, 'classroom-multi-month-v1');

    const studentDetail = (await req('GET', '/api/school/A/students/S2')).json();
    assert.ok(
      studentDetail.timeline.some(
        (ev: { kind: string; detail: string }) =>
          ev.kind === 'billing' && ev.detail.includes('다개월 묶음 (2개월 수강료)') && ev.detail.includes('150,000원'),
      ),
    );

    // Direct store cancellation without operation must not be arbitrarily distributed across items.
    await owner.query(
      "INSERT INTO billing.simulated_transactions(invoice,command,kind,amount) VALUES($1,$2,'refund',40000)",
      [bundleId, randomUUID()],
    );
    const reconciled = (await req('POST', base + '/' + bundleId + '/reconcile')).json();
    assert.deepEqual([reconciled.state, reconciled.providerBalance, reconciled.ledgerBalance], ['matched', 25000, 25000]);
    const afterStoreCancel = (await req('GET', base)).json<BillingView>().invoices.find((row) => row.id === bundleId)!;
    assert.equal(afterStoreCancel.unallocatedRefunded, 40000);
    assert.equal(afterStoreCancel.items!.find((item) => item.id === tuitionId)!.refunded, 150000);
    assert.equal(afterStoreCancel.items!.find((item) => item.id === tuitionId)!.remaining, 25000);
    assert.equal(afterStoreCancel.items!.find((item) => item.id === bookId)!.refunded, 10000);
    assert.equal(afterStoreCancel.items!.find((item) => item.id === bookId)!.remaining, 5000);
    assert.equal(
      (
        await req('PUT', ops + randomUUID(), {
          kind: 'refund',
          amount: 26000,
          reason: '전체 순수납 초과',
          targetInvoice: tuitionId,
        })
      ).statusCode,
      409,
    );

    // Direct manual collection mode with reissue grouped invoice.
    const prevMode = process.env.STAFF_PG_MODE;
    process.env.STAFF_PG_MODE = 'manual';
    t.after(() => {
      if (prevMode === undefined) delete process.env.STAFF_PG_MODE;
      else process.env.STAFF_PG_MODE = prevMode;
    });
    const mSettings = '/api/school/A/billing/methods';
    const currentSettings = (await req('GET', mSettings)).json();
    await req('PUT', mSettings, { ...currentSettings, methods: ['bank'] });
    const mTuitionId = randomUUID();
    const mBookId = randomUUID();
    const mReissueId = randomUUID();
    assert.equal(
      (
        await req('PUT', base + '/' + mTuitionId, {
          title: '직접 2개월 수강료',
          amount: 210000,
          guardian: 'G1',
          tuition: multiCourse,
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (await req('PUT', base + '/' + mBookId, { title: '직접 교재비', amount: 15000, guardian: 'G1' }))
        .statusCode,
      200,
    );
    assert.equal(
      (
        await req('PUT', '/api/school/A/billing/groups/' + mReissueId, {
          ids: [mTuitionId, mBookId],
          mode: 'reissue',
          title: '직접 재발행 묶음',
          reason: '수납 전 재발행',
          dueDay: null,
          withLinks: false,
        })
      ).statusCode,
      200,
    );
    const mOps = base + '/' + mReissueId + '/operations/';
    assert.equal(
      (
        await req('PUT', mOps + randomUUID(), {
          kind: 'receipt',
          amount: 225000,
          method: 'bank',
          businessDay: '2026-10-05',
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await req('PUT', mOps + randomUUID(), {
          kind: 'refund',
          amount: 140000,
          reason: '두 항목 중 수강료 부분 반환',
          method: 'bank',
          businessDay: '2026-10-12',
          targetInvoice: mTuitionId,
          withdrawal: tuitionWithdrawal,
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await req('PUT', mOps + randomUUID(), {
          kind: 'refund',
          amount: 10000,
          reason: '기환불 불일치 거부',
          method: 'bank',
          businessDay: '2026-10-12',
          targetInvoice: mTuitionId,
          withdrawal: tuitionWithdrawal,
        })
      ).statusCode,
      409,
    );
    assert.equal(
      (
        await req('PUT', mOps + randomUUID(), {
          kind: 'refund',
          amount: 15000,
          reason: '교재 전액 반품',
          method: 'bank',
          businessDay: '2026-10-12',
          targetInvoice: mBookId,
        })
      ).statusCode,
      200,
    );
  });

  await t.test('학원별 상점 전환 후 모바일 승인과 상점 직접 취소를 원래 청구에 한 번 반영한다', async (t) => {
    const oldMode = process.env.STAFF_PG_MODE,
      oldRegistry = process.env.STAFF_TOSS_TEST_MERCHANTS;
    t.after(() => {
      if (oldMode === undefined) delete process.env.STAFF_PG_MODE;
      else process.env.STAFF_PG_MODE = oldMode;
      if (oldRegistry === undefined) delete process.env.STAFF_TOSS_TEST_MERCHANTS;
      else process.env.STAFF_TOSS_TEST_MERCHANTS = oldRegistry;
    });
    const merchants = ['first', 'second', 'other'].map((name, i) => ({
      mid: name,
      org: i === 2 ? 'B' : 'A',
      label: '학원 ' + name,
      clientKey: 'test_ck_' + name,
      secretKey: 'test_sk_' + name,
      webhookKey: randomBytes(32).toString('hex'),
    }));
    process.env.STAFF_PG_MODE = 'toss-test';
    process.env.STAFF_TOSS_TEST_MERCHANTS = JSON.stringify(merchants);
    const settings = '/api/school/A/billing/methods';
    const change = async (merchant: string) =>
      req('PUT', settings, { ...(await req('GET', settings)).json(), merchant, allowInvoiceShare: true });
    const options = (await req('GET', settings)).json();
    assert.deepEqual(
      options.merchants.map((m: { value: string }) => m.value),
      ['first', 'second'],
    );
    assert.doesNotMatch(JSON.stringify(options), /test_sk_|webhookKey/);
    assert.equal((await change('other')).statusCode, 400);
    const id = randomUUID(),
      target = base + '/' + id;
    assert.equal((await req('PUT', target, issue)).statusCode, 409);
    assert.equal((await change('first')).statusCode, 200);
    assert.equal((await req('PUT', target, issue)).statusCode, 200);
    assert.equal((await change('second')).statusCode, 200);
    assert.equal((await req('PUT', target, issue)).statusCode, 200);
    const issueLink = async (version: number, action: string) =>
      req('PUT', target + '/payer-link', { version, action, command: randomUUID() });
    const old = (await issueLink(0, 'issue')).json().token;
    assert.equal((await issueLink(1, 'revoke')).statusCode, 200);
    const token = (await issueLink(2, 'issue')).json().token;
    const mobile = (token: string) => req('POST', '/api/payer/invoice', { token }, '');
    assert.equal((await mobile(old)).statusCode, 404);
    const view = (await mobile(token)).json();
    assert.deepEqual(view.checkout, { orderId: id, clientKey: 'test_ck_first' });
    assert.equal(view.deposit, null);
    let payment: Payment | null = null;
    const wire = new TossTestGateway(async (_url, init) => {
      assert.equal(
        new Headers(init?.headers).get('Authorization'),
        'Basic ' + Buffer.from('test_sk_first:').toString('base64'),
      );
      if (init?.method === 'POST') {
        assert.deepEqual(JSON.parse(init.body as string), {
          paymentKey: 'fixture-payment',
          orderId: id,
          amount: 100000,
        });
        assert.equal(payment, null);
        payment = {
          mId: 'first',
          orderId: id,
          paymentKey: 'fixture-payment',
          totalAmount: 100000,
          balanceAmount: 100000,
          currency: 'KRW',
          status: 'DONE',
          approvedAt: new Date().toISOString(),
          cancels: [],
        };
      }
      return Response.json(payment ?? { code: 'NOT_FOUND_PAYMENT' }, { status: payment ? 200 : 404 });
    });
    t.mock.method(gateway.toss, 'read', wire.read.bind(wire));
    t.mock.method(gateway.toss, 'readByPaymentKey', wire.readByPaymentKey.bind(wire));
    t.mock.method(gateway.toss, 'execute', wire.execute.bind(wire));
    const confirm = (overrides: object = {}) =>
      req(
        'POST',
        '/api/payer/invoice/confirm',
        { token, orderId: id, amount: 100000, paymentKey: 'fixture-payment', ...overrides },
        '',
      );
    assert.equal((await confirm({ token: old })).statusCode, 404);
    assert.equal((await confirm({ orderId: randomUUID() })).statusCode, 404);
    assert.equal((await confirm({ amount: 1 })).statusCode, 404);
    const concurrent = await Promise.all([confirm(), confirm()]);
    for (const res of concurrent) assert.equal(res.statusCode, 200, res.body);
    assert.equal((await mobile(token)).json().settled, true);
    assert.equal((await mobile(token)).json().checkout, undefined);
    const paid = (
      await owner.query("SELECT source,actor FROM billing.audit WHERE invoice=$1 AND reference='receipt'", [
        id,
      ])
    ).rows;
    assert.deepEqual(paid, [{ source: 'payer', actor: null }]);
    Object.assign(payment!, {
      status: 'PARTIAL_CANCELED',
      balanceAmount: 70000,
      cancels: [
        {
          transactionKey: 'merchant-refund',
          cancelAmount: 30000,
          cancelStatus: 'DONE',
          canceledAt: new Date().toISOString(),
          cancelReason: '상점 직접 취소',
        },
      ],
    });
    const notify = async (index: number) => {
      const merchant = merchants[index],
        now = new Date().toISOString();
      const payload = JSON.stringify({
        eventType: 'PAYMENT_STATUS_CHANGED',
        data: { orderId: id, status: 'PARTIAL_CANCELED', lastTransactionKey: 'merchant-refund' },
      });
      const key = await webcrypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(merchant.webhookKey),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      );
      const sig = Buffer.from(
        await webcrypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload + ':' + now)),
      ).toString('base64');
      return web.inject({
        method: 'POST',
        url: '/api/pg/toss-test/' + merchant.mid + '/events',
        payload,
        headers: {
          'content-type': 'application/json',
          'tosspayments-webhook-transmission-time': now,
          'tosspayments-webhook-signature': 'v1:' + sig,
        },
      });
    };
    assert.equal((await notify(2)).statusCode, 200);
    assert.equal(
      (await owner.query("SELECT FROM billing.entries WHERE invoice=$1 AND kind='refund'", [id])).rowCount,
      0,
    );
    for (const res of [await notify(0), await notify(0)]) assert.equal(res.statusCode, 200, res.body);
    const record = (await req('GET', base)).json<BillingView>().invoices.find((i) => i.id === id)!;
    assert.deepEqual(
      [record.received, record.refunded, record.net, record.entries.length],
      [100000, 30000, 70000, 3],
    );
  });
  await t.test('설정의 키 등록과 교체는 학원 권한을 확인하고 비밀값을 다시 노출하지 않는다', async () => {
    const path = '/api/school/A/billing/connections/toss';
    const input = {
      mid: 'ui_fixture',
      label: '키 등록 시험',
      version: 0,
      clientKey: 'test_ck_ui',
      secretKey: 'test_sk_ui',
      webhookKey: 'ac'.repeat(32),
    };
    const settingsBefore = (await req('GET', path)).json();
    for (const [actor, status] of [[teacher, 403], ['', 401]] as const) {
      assert.equal((await req('PUT', path, input, actor)).statusCode, status);
      assert.deepEqual((await req('GET', path)).json(), settingsBefore);
    }
    await owner.query("UPDATE school.memberships SET role='assistant' WHERE org='A' AND actor='T1'");
    try {
      assert.equal((await req('PUT', path, input, teacher)).statusCode, 403);
      assert.deepEqual((await req('GET', path)).json(), settingsBefore);
    } finally {
      await owner.query("UPDATE school.memberships SET role='teacher' WHERE org='A' AND actor='T1'");
    }
    assert.equal((await req('PUT', path, { ...input, secretKey: 'live_sk_fixture' })).statusCode, 400);
    const otherOrg = path.replace('/A/', '/B/');
    for (const [target, mid] of [[path, input.clientKey], [otherOrg, 'test_ck_other_shop']]) {
      const invalidMid = await req('PUT', target, { ...input, mid });
      assert.equal(invalidMid.statusCode, 400);
      assert.deepEqual((await req('GET', target)).json(), []);
    }
    const put = await req('PUT', path, input);
    assert.equal(put.statusCode, 200, put.body);
    const list = (await req('GET', path)).json();
    assert.deepEqual(list, [{ id: input.mid, mid: input.mid, label: input.label, version: 1, webhookConfigured: true }]);
    assert.deepEqual((await req('GET', otherOrg)).json(), []);
    assert.equal((await req('PUT', otherOrg, input)).statusCode, 409);
    assert.equal((await req('PUT', path, input)).statusCode, 409);
    assert.equal(
      (await req('PUT', path, { ...input, version: 1, secretKey: 'test_sk_rotated' })).statusCode,
      200,
    );
    const persisted = await owner.query(
      'SELECT encrypted,actor,version FROM billing.toss_connections WHERE mid=$1 ORDER BY version',
      [input.mid],
    );
    assert.equal(persisted.rowCount, 2);
    assert.equal(persisted.rows[1].actor, 'M1');
    assert.doesNotMatch(JSON.stringify(persisted.rows), /test_sk_|acacacacac/);
    const settings = '/api/school/A/billing/methods';
    assert.equal(
      (await req('PUT', settings, { ...(await req('GET', settings)).json(), merchant: input.mid }))
        .statusCode,
      200,
    );
    const id = randomUUID();
    assert.equal((await req('PUT', base + '/' + id, issue)).statusCode, 200);
    const issued = (await req('GET', base)).json().invoices.find((item: { id: string }) => item.id === id);
    assert.equal(issued.merchantClientKey, input.clientKey);
    const link = (
      await req('PUT', base + '/' + id + '/payer-link', {
        version: 0,
        action: 'issue',
        command: randomUUID(),
      })
    ).json();
    const publicInvoice = await req('POST', '/api/payer/invoice', { token: link.token }, '');
    assert.deepEqual(publicInvoice.json().checkout, { orderId: id, clientKey: input.clientKey });
    assert.doesNotMatch(publicInvoice.body, /test_sk_|acacacacac/);
  });
  await t.test('기존 클라이언트 키 연결은 해당 주문을 대조해 실제 MID를 복구한다', async (t) => {
    const path = '/api/school/A/billing/connections/toss';
    const settings = '/api/school/A/billing/methods';
    const connectionId = 'test_ck_stored_as_mid';
    const keys = {
      label: '기존 가명 상점',
      clientKey: connectionId,
      secretKey: 'test_sk_existing',
      webhookKey: 'cd'.repeat(32),
    };
    const encrypted = await new CompactEncrypt(
      Buffer.from(JSON.stringify({ ...keys, org: 'A', mid: connectionId, version: 1 })),
    )
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
      .encrypt(Buffer.from(process.env.STAFF_MERCHANT_ENCRYPTION_KEY!, 'hex'));
    await owner.query(
      `INSERT INTO billing.toss_connections(mid,version,org,label,client_key,encrypted,actor)
       VALUES($1,1,'A',$2,$1,$3,'M1')`,
      [connectionId, keys.label, encrypted],
    );
    await owner.query('INSERT INTO billing.toss_merchant_ids VALUES($1,$1)', [connectionId]);

    const findConnection = async (org: string) =>
      (await req('GET', path.replace('/A/', '/' + org + '/')))
        .json()
        .find((item: { id: string }) => item.id === connectionId);
    assert.equal(
      (await req('PUT', path, { ...keys, connectionId, version: 1, clientKey: 'test_ck_other' })).statusCode,
      400,
    );
    assert.equal(
      (await req('PUT', path, { ...keys, connectionId, version: 1 })).statusCode,
      200,
    );
    const savedSettings = await req('PUT', settings, {
      ...(await req('GET', settings)).json(),
      merchant: connectionId,
    });
    assert.equal(savedSettings.statusCode, 200);
    const id = randomUUID();
    const target = base + '/' + id;
    assert.equal((await req('PUT', target, issue)).statusCode, 200);

    const candidate: Payment = {
      mId: 'restored_fixture_mid',
      orderId: id,
      paymentKey: 'existing_order_payment',
      totalAmount: issue.amount,
      currency: 'KRW',
      status: 'IN_PROGRESS',
      balanceAmount: issue.amount,
      approvedAt: '',
      cancels: [],
    };
    let response = { ...candidate, totalAmount: issue.amount + 1 };
    const wire = new TossTestGateway(async (url, init) => {
      assert.equal(String(url), 'https://api.tosspayments.com/v1/payments/orders/' + id);
      assert.equal(init?.method, 'GET');
      assert.equal(
        new Headers(init?.headers).get('Authorization'),
        'Basic ' + Buffer.from(keys.secretKey + ':').toString('base64'),
      );
      return Response.json(response);
    }, app.get(Store));
    t.mock.method(gateway.toss, 'read', wire.read.bind(wire));
    const reconcile = () => req('POST', target + '/reconcile');
    assert.equal((await reconcile()).statusCode, 503);
    assert.equal((await findConnection('A')).mid, null);
    assert.equal(await findConnection('B'), undefined);
    response = { ...candidate, mId: 'ui_fixture' };
    assert.equal((await reconcile()).statusCode, 503);
    response = { ...candidate, mId: connectionId };
    assert.equal((await reconcile()).statusCode, 503);
    response = candidate;
    const reconciled = await Promise.all([reconcile(), reconcile()]);
    assert.deepEqual(reconciled.map((result) => result.statusCode), [200, 200]);
    assert.equal(reconciled[0].json().state, 'unconfirmed');
    assert.equal((await findConnection('A')).mid, candidate.mId);
    response = { ...candidate, mId: 'another_fixture_mid' };
    assert.equal((await reconcile()).statusCode, 503);
    assert.equal((await findConnection('A')).mid, candidate.mId);
    const billing = (await req('GET', base)).json<BillingView>().invoices.find((invoice) => invoice.id === id)!;
    assert.equal(billing.merchantClientKey, keys.clientKey);
    assert.deepEqual(billing.entries.map((entry) => entry.kind), ['charge']);
  });
  await t.test('키 한 쌍으로 등록한 상점은 확인된 MID를 고정하고 웹훅을 별도로 연다', async (t) => {
    const path = '/api/school/A/billing/connections/toss';
    const other = path.replace('/A/', '/B/');
    const keys = {
      label: '가명 개별 상점',
      version: 0,
      clientKey: 'test_ck_pair',
      secretKey: 'test_sk_pair',
    };
    assert.equal(
      (await req('PUT', path, { ...keys, clientKey: 'test_gck_widget', secretKey: 'test_gsk_widget' }))
        .statusCode,
      400,
    );
    const attempts = await Promise.all([req('PUT', path, keys), req('PUT', path, { ...keys, mid: '' })]);
    assert.deepEqual(attempts.map((r) => r.statusCode).sort(), [200, 409]);
    const connectionId: string = attempts.find((r) => r.statusCode === 200)!.json().id;
    assert.match(connectionId, /^~[\w-]{43}$/);
    assert.equal((await req('PUT', other, keys)).statusCode, 409);
    assert.equal((await req('PUT', other, { ...keys, mid: 'different_alias' })).statusCode, 409);
    const list = () =>
      req('GET', path).then((r) => r.json().find((m: { id: string }) => m.id === connectionId));
    assert.deepEqual(await list(), {
      id: connectionId,
      mid: null,
      label: keys.label,
      version: 1,
      webhookConfigured: false,
    });
    const eventPath = '/api/pg/toss-test/' + connectionId + '/events';
    const delivery = () =>
      web.inject({ method: 'POST', url: eventPath, payload: { eventType: 'PAYMENT_STATUS_CHANGED' } });
    assert.equal((await delivery()).statusCode, 503);

    const settings = '/api/school/A/billing/methods';
    assert.equal(
      (await req('PUT', settings, { ...(await req('GET', settings)).json(), merchant: connectionId }))
        .statusCode,
      200,
    );
    const order: Order = {
      id: randomUUID(),
      org: 'A',
      student: 'S2',
      amount: issue.amount,
      provider: 'toss-test',
      merchant: connectionId,
    };
    assert.equal((await req('PUT', base + '/' + order.id, issue)).statusCode, 200);
    const payment = {
      mId: 'candidate_a',
      orderId: order.id,
      paymentKey: 'pair_payment',
      totalAmount: order.amount,
      currency: 'KRW',
      status: 'DONE',
      balanceAmount: order.amount,
      approvedAt: new Date().toISOString(),
      cancels: [],
    };
    const transport = (result: object) =>
      new TossTestGateway(async () => Response.json(result), app.get(Store));
    await assert.rejects(transport({ ...payment, totalAmount: order.amount + 1 }).read(order), /PG 결과/);
    await assert.rejects(transport({ ...payment, orderId: randomUUID() }).read(order), /PG 결과/);
    await assert.rejects(transport({ ...payment, mId: 'ui_fixture' }).read(order), /PG 결과/);
    assert.equal((await list()).mid, null);
    const competing = ['candidate.a', 'candidate.b'].map((mId) => transport({ ...payment, mId }).read(order));
    const results = await Promise.allSettled(competing);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const pinned = (await list()).mid;
    assert.ok(['candidate.a', 'candidate.b'].includes(pinned));
    assert.equal((await transport({ ...payment, mId: pinned }).read(order))?.mId, pinned);
    const otherKeys = {
      ...keys,
      clientKey: 'test_ck_other_pair',
      secretKey: 'test_sk_other_pair',
      webhookKey: 'f1'.repeat(32),
    };
    const second = await req('PUT', other, otherKeys);
    assert.equal(second.statusCode, 200);
    const otherSettings = settings.replace('/A/', '/B/');
    const otherOrder: Order = {
      ...order,
      id: randomUUID(),
      org: 'B',
      student: 'S4',
      merchant: second.json().id,
    };
    assert.equal(
      (
        await req('PUT', otherSettings, {
          ...(await req('GET', otherSettings)).json(),
          merchant: otherOrder.merchant,
        })
      ).statusCode,
      200,
    );
    const otherBase = '/api/school/B/students/S4/billing';
    assert.equal(
      (await req('PUT', otherBase + '/' + otherOrder.id, { ...issue, guardian: 'G4' }))
        .statusCode,
      200,
    );
    const readOther = async () =>
      (await req('GET', otherBase)).json<BillingView>().invoices.find((invoice) => invoice.id === otherOrder.id)!;
    const otherCharge = (await readOther()).entries[0];
    assert.equal(otherCharge.kind, 'charge');
    const otherApprovedAt = new Date(Date.parse(otherCharge.at) + 1000).toISOString();
    await assert.rejects(
      transport({ ...payment, orderId: otherOrder.id, mId: pinned }).read(otherOrder),
      /PG 결과/,
    );
    const rotate = { ...keys, connectionId, version: 1, webhookKey: 'ed'.repeat(32) };
    assert.equal((await req('PUT', path, { ...rotate, clientKey: 'test_ck_changed' })).statusCode, 400);
    assert.equal((await req('PUT', path, rotate)).statusCode, 200);
    assert.equal((await delivery()).statusCode, 401);
    assert.equal(
      (await req('PUT', path, { ...keys, connectionId, version: 2, secretKey: 'test_sk_changed' }))
        .statusCode,
      400,
    );
    assert.equal((await list()).webhookConfigured, true);
    assert.equal((await list()).mid, pinned);

    const target = base + '/' + order.id;
    const link = await req('PUT', target + '/payer-link', {
      version: 0,
      action: 'issue',
      command: randomUUID(),
    });
    assert.equal(link.statusCode, 200);
    const confirmed = { ...payment, mId: pinned, secret: 'payment-secret-fixture' };
    let remote: Payment | null = null;
    let staleOrderRead = false;
    const wire = new TossTestGateway(async (url, init) => {
      assert.equal(
        new Headers(init?.headers).get('Authorization'),
        'Basic ' + Buffer.from(keys.secretKey + ':').toString('base64'),
      );
      if (String(url).endsWith('/confirm')) {
        assert.deepEqual(JSON.parse(String(init?.body)), {
          paymentKey: payment.paymentKey,
          orderId: order.id,
          amount: order.amount,
        });
        remote = confirmed;
      } else {
        assert.ok([
          'https://api.tosspayments.com/v1/payments/orders/' + order.id,
          'https://api.tosspayments.com/v1/payments/' + payment.paymentKey,
        ].includes(String(url)));
        if (staleOrderRead && String(url).includes('/orders/')) {
          return Response.json({ ...confirmed, status: 'IN_PROGRESS', balanceAmount: order.amount });
        }
      }
      return Response.json(remote ?? { code: 'NOT_FOUND_PAYMENT' }, { status: remote ? 200 : 404 });
    }, app.get(Store));
    const otherWire = new TossTestGateway(async (url, init) => {
      assert.equal(String(url), 'https://api.tosspayments.com/v1/payments/orders/' + otherOrder.id);
      assert.equal(
        new Headers(init?.headers).get('Authorization'),
        'Basic ' + Buffer.from(otherKeys.secretKey + ':').toString('base64'),
      );
      return Response.json({
        ...payment, orderId: otherOrder.id, paymentKey: 'other_pair_payment', mId: 'other_pair_mid',
        approvedAt: otherApprovedAt,
      });
    }, app.get(Store));
    t.mock.method(gateway.toss, 'read', (order: Order) => {
      if (order.org === 'B') return otherWire.read(order);
      return wire.read(order);
    });
    t.mock.method(gateway.toss, 'readByPaymentKey', wire.readByPaymentKey.bind(wire));
    t.mock.method(gateway.toss, 'execute', wire.execute.bind(wire));
    const approval = await req(
      'POST',
      '/api/payer/invoice/confirm',
      {
        token: link.json().token,
        orderId: order.id,
        amount: order.amount,
        paymentKey: payment.paymentKey,
      },
      '',
    );
    assert.equal(approval.statusCode, 200, approval.body);
    const now = new Date().toISOString();
    const cancel = {
      transactionKey: 'pair_refund',
      cancelAmount: 30000,
      cancelStatus: 'DONE',
      canceledAt: now,
      cancelReason: '시험 반환',
    };
    remote = { ...confirmed, status: 'PARTIAL_CANCELED', balanceAmount: 70000, cancels: [cancel] };
    staleOrderRead = true;
    const payload = JSON.stringify({
      eventType: 'PAYMENT_STATUS_CHANGED',
      data: {
        orderId: order.id,
        status: remote.status,
        lastTransactionKey: cancel.transactionKey,
      },
    });
    const signature = createHmac('sha256', rotate.webhookKey)
      .update(payload + ':' + now)
      .digest('base64');
    const headers = {
      'content-type': 'application/json',
      'tosspayments-webhook-transmission-time': now,
      'tosspayments-webhook-signature': 'v1:' + signature,
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await web.inject({ method: 'POST', url: eventPath, payload, headers });
      assert.equal(res.statusCode, 200, res.body);
    }
    const compared = await req('POST', target + '/reconcile');
    assert.equal(compared.statusCode, 200, compared.body);
    assert.deepEqual(
      [compared.json().state, compared.json().providerBalance, compared.json().ledgerBalance],
      ['matched', 70000, 70000],
    );
    const otherEventPath = '/api/pg/toss-test/' + otherOrder.merchant + '/events';
    const otherPayload = JSON.stringify({
      eventType: 'PAYMENT_STATUS_CHANGED',
      data: { orderId: otherOrder.id, status: 'DONE' },
    });
    const sendOther = (url: string, key: string) => web.inject({
      method: 'POST', url, payload: otherPayload,
      headers: {
        ...headers,
        'tosspayments-webhook-signature': 'v1:' + createHmac('sha256', key)
          .update(otherPayload + ':' + now).digest('base64'),
      },
    });
    assert.equal((await sendOther(otherEventPath, rotate.webhookKey)).statusCode, 401);
    assert.equal((await sendOther(eventPath, rotate.webhookKey)).statusCode, 200);
    assert.deepEqual((await readOther()).entries.map((entry) => entry.kind), ['charge']);
    assert.equal((await sendOther(otherEventPath, otherKeys.webhookKey)).statusCode, 200);
    assert.deepEqual((await readOther()).entries.map((entry) => entry.kind), ['receipt', 'charge']);
    const beforeRetry = (await req('GET', base)).json<BillingView>().invoices.find((i) => i.id === order.id)!;
    const retryEnv = ['STAFF_PUBLIC_DEMO', 'STAFF_PUBLIC_DEMO_ORG', 'STAFF_TOSS_TEST_SECRET_RETRY_CONNECTION'];
    const savedRetryEnv = retryEnv.map((key) => process.env[key]);
    t.after(() => retryEnv.forEach((key, index) => {
      const previous = savedRetryEnv[index];
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    }));
    process.env.STAFF_PUBLIC_DEMO = '1';
    process.env.STAFF_PUBLIC_DEMO_ORG = 'A';
    delete process.env.STAFF_TOSS_TEST_SECRET_RETRY_CONNECTION;
    const retryData = {
      ...JSON.parse(payload).data,
      mId: pinned,
      paymentKey: payment.paymentKey,
      secret: confirmed.secret,
    };
    const retryHeaders = {
      'content-type': 'application/json',
      'tosspayments-webhook-transmission-time': now,
      'tosspayments-webhook-transmission-retried-count': '6',
    };
    const retry = (data = retryData, overrides = {}) => web.inject({
      method: 'POST',
      url: eventPath,
      payload: { eventType: 'PAYMENT_STATUS_CHANGED', data },
      headers: { ...retryHeaders, ...overrides },
    });
    assert.equal((await retry()).statusCode, 401);
    process.env.STAFF_TOSS_TEST_SECRET_RETRY_CONNECTION = connectionId;
    assert.equal((await retry({ ...retryData, secret: 'wrong' })).statusCode, 401);
    assert.equal((await retry({ ...retryData, secret: undefined })).statusCode, 401);
    assert.equal((await retry({ ...retryData, paymentKey: 'unlinked' })).statusCode, 401);
    assert.equal((await retry({ ...retryData, mId: 'other_mid' })).statusCode, 401);
    assert.equal((await retry({ ...retryData, orderId: otherOrder.id })).statusCode, 401);
    assert.equal((await web.inject({
      method: 'POST',
      url: otherEventPath,
      payload: { eventType: 'PAYMENT_STATUS_CHANGED', data: retryData },
      headers: retryHeaders,
    })).statusCode, 404);
    assert.equal((await retry(retryData, { 'tosspayments-webhook-signature': 'invalid' })).statusCode, 401);
    assert.equal((await retry(retryData, { 'tosspayments-webhook-transmission-retried-count': '0' })).statusCode, 401);
    assert.equal((await retry(retryData, {
      'tosspayments-webhook-transmission-time': new Date(Date.now() - 360_000).toISOString(),
    })).statusCode, 401);
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await retry();
      assert.equal(res.statusCode, 200, res.body);
    }
    const invoice = (await req('GET', base)).json<BillingView>().invoices.find((i) => i.id === order.id)!;
    assert.deepEqual(invoice.entries, beforeRetry.entries);
    assert.deepEqual(
      [invoice.received, invoice.refunded, invoice.net, invoice.entries.length],
      [100000, 30000, 70000, 3],
    );
  });
});

test('토스 시험 어댑터 승인·조회·명시적 부분 취소 HTTP 계약', async (t) => {
  const previous = [
    process.env.STAFF_PG_MODE,
    process.env.STAFF_TOSS_CLIENT_KEY,
    process.env.STAFF_TOSS_SECRET_KEY,
  ];
  t.after(() =>
    ['STAFF_PG_MODE', 'STAFF_TOSS_CLIENT_KEY', 'STAFF_TOSS_SECRET_KEY'].forEach((k, i) => {
      if (previous[i] === undefined) delete process.env[k];
      else process.env[k] = previous[i];
    }),
  );
  process.env.STAFF_PG_MODE = 'toss-test';
  process.env.STAFF_TOSS_CLIENT_KEY = 'test_ck_fixture';
  process.env.STAFF_TOSS_SECRET_KEY = 'live_sk_disabled';
  assert.throws(paymentConfiguration);
  process.env.STAFF_TOSS_SECRET_KEY = 'test_sk_fixture';
  const calls: { url: string; init?: RequestInit }[] = [];
  const order: Order = { id: randomUUID(), org: 'A', student: 'S2', amount: 100000, provider: 'toss-test' };
  const op: Operation = {
    id: randomUUID(),
    kind: 'receipt',
    amount: 100000,
    reason: '',
    payment_key: 'synthetic/key',
    state: 'pending',
    created_at: new Date(),
  };
  const gateway = new TossTestGateway(async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(
      JSON.stringify(init?.method === 'GET' ? { code: 'NOT_FOUND_PAYMENT' } : { orderId: order.id }),
      { status: init?.method === 'GET' ? 404 : 200 },
    );
  });
  assert.equal(await gateway.read(order), null);
  await gateway.execute(order, op);
  const refund = { ...op, id: randomUUID(), kind: 'refund' as const, amount: 30000 };
  await gateway.execute(order, refund);
  assert.ok(calls[0].url.endsWith('/orders/' + order.id));
  assert.ok(calls[1].url.endsWith('/confirm'));
  assert.deepEqual(JSON.parse(String(calls[1].init?.body)), {
    paymentKey: op.payment_key,
    orderId: order.id,
    amount: 100000,
  });
  assert.ok(calls[2].url.endsWith('/synthetic%2Fkey/cancel'));
  assert.deepEqual(JSON.parse(String(calls[2].init?.body)), {
    cancelAmount: 30000,
    cancelReason: '시험 환불 ' + refund.id,
  });
  assert.equal(new Headers(calls[2].init?.headers).get('Idempotency-Key'), refund.id);
  assert.equal(
    new Headers(calls[2].init?.headers).get('Authorization'),
    'Basic ' + Buffer.from('test_sk_fixture:').toString('base64'),
  );
  const timeout = new TossTestGateway(async () => {
    throw Error('timeout');
  });
  await assert.rejects(timeout.execute(order, refund), /PG 결과/);
});
