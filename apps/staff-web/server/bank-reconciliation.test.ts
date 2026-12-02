import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { Pool } from 'pg';
import { buildServer } from './api.ts';
import { PaymentGateway } from './payment-gateway.ts';
import { ServiceUnavailableException } from '@nestjs/common';
import type { BankBoard } from '../shared/bank-reconciliation.ts';
import { seoulDay } from '../shared/school.ts';

test('입금 배분·원장, 환불 결재와 가맹점 정산 대사', async (t) => {
  const original = process.env.STAFF_PG_MODE;
  process.env.STAFF_PG_MODE = 'manual';
  const app = await buildServer();
  await app.init();
  const owner = new Pool({ connectionString: process.env.STAFF_TEST_OWNER_URL });
  t.after(async () => {
    await app.close();
    await owner.end();
    if (original) process.env.STAFF_PG_MODE = original;
    else delete process.env.STAFF_PG_MODE;
  });
  const web: FastifyInstance = app.getHttpAdapter().getInstance(),
    origin = process.env.STAFF_ORIGIN!;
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
  const desk = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!),
    teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  async function http(method: HTTPMethods, url: string, payload?: object, code = 200, cookie = desk) {
    const r = await web.inject({ method, url, headers: { origin, cookie }, payload });
    assert.equal(r.statusCode, code, method + ' ' + url + ' ' + r.body);
    return r;
  }
  const base = '/api/school/A/bank-reconciliation',
    invoices = '/api/school/A/students/S2/billing',
    day = '2026-09-02';
  const board = async () => (await http('GET', base)).json<BankBoard>();
  const put = (b: object, id: string = randomUUID(), code = 200, root = base) =>
    http('PUT', root + '/commands/' + id, b, code);
  async function issue(title: string, amount: number) {
    const id = randomUUID();
    await http('PUT', invoices + '/' + id, { title, amount, guardian: 'G1' });
    return id;
  }
  await http('PUT', '/api/school/A/billing/methods', { version: 0, methods: ['bank', 'terminal'] });
  const one = await issue('은행 배분 A', 100000),
    two = await issue('은행 배분 B', 50000),
    deposit = randomUUID();
  const raw = {
    kind: 'receipt',
    account: '가명 통장',
    reference: 'A-01',
    payer: '가명 가족',
    amount: 150000,
    day,
  };
  await t.test('원 입금 중복·동액 동명 타 조직, 여러 청구 미수와 미배분 잔액', async () => {
    const same = await Promise.all([put(raw, deposit), put(raw, deposit)]);
    assert.ok(same.every((r) => r.json().id === deposit));
    assert.equal((await put(raw)).json().id, deposit);
    await put({ ...raw, amount: 140000 }, randomUUID(), 409);
    const other = base.replace('/A/', '/B/');
    await put(raw, randomUUID(), 200, other);
    await http('GET', base, undefined, 403, teacher);
    const allocation = {
      kind: 'allocate',
      receipt: deposit,
      day,
      reason: '가명 납부자 확인',
      items: [
        { invoice: one, amount: 100000 },
        { invoice: two, amount: 30000 },
      ],
    };
    const beforeAllocation = await board();
    for (const [cookie, status] of [[desk, 200], [teacher, 403], ['', 401]] as const) {
      const head = await http('HEAD', base, undefined, status, cookie);
      assert.equal(head.rawPayload.length, 0);
      assert.match(String(head.headers['cache-control']), /no-store/);
    }
    await http('PUT', base + '/commands/' + randomUUID(), allocation, 403, teacher);
    assert.deepEqual(await board(), beforeAllocation);
    const key = randomUUID();
    await Promise.all([put(allocation, key), put(allocation, key)]);
    await put({ ...allocation, reason: '변경' }, key, 409);
    const b = await board();
    assert.equal(b.receipts[0].remaining, 20000);
    assert.equal(b.allocations.length, 2);
    assert.equal(b.invoices.find((i) => i.id === two)?.received, 30000);
    const page = (await http('GET', '/api/school/A/billing?status=partPaid')).json();
    assert.deepEqual(
      page.rows.map((i: { id: string }) => i.id),
      [two],
    );
    assert.equal((await http('GET', '/api/school/A/billing/report')).json().outstanding, 20000);
    assert.deepEqual((await http('GET', other)).json().allocations, []);
    await put({ ...allocation, items: [{ invoice: one, amount: 1 }] }, randomUUID(), 404, other);
    const family = await owner.query("SELECT auth_id FROM school.employees WHERE actor='T1'");
    await owner.query(
      "INSERT INTO school.guardian_accounts(org,guardian,account,linked_by) VALUES('A','G1',$1,'M1')",
      [family.rows[0].auth_id],
    );
    const child = (
      await http('GET', '/api/portal/A/children/S2/invoices/' + two, undefined, 200, teacher)
    ).json();
    assert.equal(child.received, 30000);
    assert.equal(child.amount, 50000);
    assert.equal(child.settled, false);
    assert.ok(!JSON.stringify(child).includes(raw.payer));
    await http('GET', '/api/portal/A/children/S1/invoices/' + two, undefined, 404, teacher);
  });
  await t.test('마감 뒤 열려 있는 월에 역배분·재배분하고 확인된 과납만 이월·실환급', async () => {
    const ref = (await board()).allocations.find((a) => a.invoice === two)!;
    await owner.query(
      "INSERT INTO billing.settlement_closings(org,month,digest,report,actor,request_id) VALUES('A','2026-09-01','test','{}','M1',$1)",
      [randomUUID()],
    );
    const reverse = { kind: 'reverse', receipt: deposit, allocation: ref.id, day, reason: '귀속 대상 정정' };
    await put(reverse, randomUUID(), 409);
    const next = '2026-10-01',
      key = randomUUID();
    await Promise.all([put({ ...reverse, day: next }, key), put({ ...reverse, day: next }, key)]);
    await put({ ...reverse, day: next }, randomUUID(), 409);
    const third = await issue('수강료 재배분', 40000),
      body = {
        kind: 'allocate',
        receipt: deposit,
        day: next,
        reason: '귀속 확인',
        items: [{ invoice: third, amount: 30000 }],
      };
    await put(body);
    const credits = {
      kind: 'credit',
      student: 'S2',
      amount: 15000,
      receipt: deposit,
      day: next,
      reason: '잔액 후속 청구 적용',
    };
    const ckey = randomUUID();
    await Promise.all([put(credits, ckey), put(credits, ckey)]);
    await put({ ...credits, amount: 6000 }, randomUUID(), 409);
    await put({ kind: 'return', receipt: deposit, day: next, amount: 5000, reason: '실제 이체 참조 01' });
    const b = await board();
    assert.equal(b.receipts[0].remaining, 0);
    assert.equal(b.invoices.find((i) => i.id === two)?.received, 0);
    assert.equal(b.invoices.find((i) => i.id === third)?.received, 30000);
    assert.equal(
      (await owner.query('SELECT amount FROM billing.fee_credits WHERE id=$1', [ckey])).rows[0].amount,
      15000,
    );
    assert.deepEqual(
      (
        await owner.query(
          "SELECT sum(income)::int AS income,sum(expense)::int AS expense FROM billing.bank_cash_movements WHERE org='A'",
        )
      ).rows[0],
      { income: 150000, expense: 5000 },
    );
  });
  await t.test('승인 한도·대리 권한 재확인, 반려 후 새 신청과 결제 재시도', async () => {
    const finance = '/api/school/A/students/S2/billing/' + one,
      req = { kind: 'refund', amount: 10000, method: 'bank', businessDay: '2026-10-02', reason: '가명 반환' };
    await owner.query("UPDATE school.memberships SET role='operator' WHERE org='A' AND actor='T1'");
    const p = {
      kind: 'policy',
      expected: 0,
      threshold: 5000,
      approver: 'M1',
      delegate: 'T1',
      startsOn: seoulDay(),
      endsOn: seoulDay(),
    };
    await put(p);
    await http('PUT', finance + '/operations/' + randomUUID(), req, 409);
    const id = randomUUID();
    await put({ kind: 'request', invoice: one, approver: 'M1', payment: req }, id);
    await http('PUT', base + '/refunds/' + id + '/execute', {}, 409);
    await put({ ...p, expected: 1, delegate: '', startsOn: '', endsOn: '' });
    const decision = { kind: 'decide', request: id, allowed: false, reason: '반환 근거 보완' };
    const beforeDecision = await board();
    await http('PUT', base + '/commands/' + randomUUID(), decision, 403, teacher);
    assert.deepEqual(await board(), beforeDecision);
    await put(decision);
    await http('PUT', base + '/refunds/' + id + '/execute', {}, 409);
    const second = randomUUID();
    await put({ kind: 'request', invoice: one, approver: 'M1', payment: req }, second);
    await put({ kind: 'decide', request: second, allowed: true, reason: '근거 확인' });
    await Promise.all([
      http('PUT', base + '/refunds/' + second + '/execute', {}),
      http('PUT', base + '/refunds/' + second + '/execute', {}),
    ]);
    assert.equal((await board()).invoices.find((i) => i.id === one)?.refunded, 10000);
    assert.equal(
      (await owner.query('SELECT FROM billing.entries WHERE invoice=$1 AND operation=$2', [one, second]))
        .rowCount,
      1,
    );
    await put({
      kind: 'policy',
      expected: 2,
      threshold: 0,
      approver: '',
      allowReturn: false,
      allowCredit: false,
    });
    const extra = randomUUID();
    await put({ ...raw, reference: '과납 설정 확인', day: '2026-10-02', amount: 5000 }, extra);
    const remainder = { receipt: extra, day: '2026-10-02', reason: '가명 확인', amount: 5000, student: 'S2' };
    await put({ ...remainder, kind: 'credit' }, randomUUID(), 409);
    await put({ ...remainder, kind: 'return' }, randomUUID(), 409);
    assert.equal((await board()).receipts.find((r) => r.id === extra)?.remaining, 5000);
    await put({ kind: 'policy', expected: 3, threshold: 0, allowCredit: true, allowReturn: true });
  });
  await t.test('가맹점 거래 수수료·실입금 차이와 부분 취소의 다음 달 대사', async () => {
    const target = await issue('현장 수강료', 105000),
      other = await issue('다른 현장 수강료', 105000),
      trade = '2026-10-28';
    for (const id of [target, other])
      await http('PUT', invoices + '/' + id + '/operations/' + randomUUID(), {
        kind: 'receipt',
        amount: 105000,
        method: 'terminal',
        businessDay: trade,
      });
    const line = {
      kind: 'line',
      channel: 'terminal',
      merchant: '가명 가맹점',
      issuer: '가명 카드',
      reference: 'T-010',
      gross: 105000,
      fee: 2000,
      net: 103000,
      tradeDay: trade,
      dueDay: '2026-11-02',
    };
    const id = randomUUID();
    await put(line, id);
    assert.equal((await put(line)).json().id, id);
    assert.equal((await board()).lines[0].confirmed, null);
    const otherOrg = base.replace('/A/', '/B/');
    await put(line, randomUUID(), 200, otherOrg);
    const m = {
      kind: 'match',
      line: id,
      invoice: target,
      entry: 'receipt',
      bankReference: '입금-11',
      day: '2026-11-02',
      actual: 102000,
      reason: '거래 명세 대조',
    };
    await put(m);
    assert.equal((await board()).lines[0].confirmed, false);
    const bankReceipt = randomUUID();
    const bankSource = {
      kind: 'receipt',
      purpose: 'settlement',
      account: '가명 수납계좌',
      reference: '입금-11',
      payer: '가명 가맹점',
      day: '2026-11-02',
      amount: 103000,
    };
    await put(bankSource, bankReceipt);
    await put({ ...bankSource, purpose: 'tuition' }, randomUUID(), 409);
    await put(
      { kind: 'return', receipt: bankReceipt, day: '2026-11-02', amount: 103000, reason: '원본 확인' },
      randomUUID(),
      409,
    );
    await put({ ...m, actual: 103000, bankReceipt });
    assert.equal((await board()).receipts.find((r) => r.id === bankReceipt)?.remaining, 0);
    assert.equal(
      (
        await owner.query('SELECT FROM billing.bank_cash_movements WHERE source=$1', [
          'bank/receipt/' + bankReceipt,
        ])
      ).rowCount,
      0,
    );
    assert.equal((await board()).lines[0].confirmed, true);
    await put({ ...m, actual: 103000 }, randomUUID(), 409);
    const refund = randomUUID();
    await http('PUT', invoices + '/' + target + '/operations/' + refund, {
      kind: 'refund',
      amount: 15000,
      reason: '단말 부분 취소',
      method: 'terminal',
      businessDay: '2026-11-03',
    });
    const reversal = randomUUID();
    await put(
      {
        ...line,
        reference: 'T-011',
        orderId: target,
        gross: -15000,
        fee: -300,
        net: -14700,
        tradeDay: '2026-11-03',
        dueDay: '2026-11-06',
      },
      reversal,
    );
    await put({
      ...m,
      line: reversal,
      entry: 'refund/' + refund,
      day: '2026-11-06',
      bankReference: '입금-12',
      actual: -14700,
    });
    assert.equal(
      (
        await owner.query(
          "SELECT sum(expense-income)::int AS fee FROM billing.bank_cash_movements WHERE org='A' AND source LIKE 'bank/fee/%'",
        )
      ).rows[0].fee,
      1700,
    );
  });

  await t.test('부분 수납한 교습비에서 실제 납부액·경과 시간·승인 산정판을 보존', async () => {
    const invoice = randomUUID(),
      receipt = randomUUID(),
      refund = randomUUID(),
      day = '2026-10-10';
    const tuition = {
      startsOn: '2026-10-01',
      endsOn: '2026-10-31',
      totalMinutes: 600,
      baseAmount: 100000,
      discount: 0,
      discountReason: '',
    };
    await http('PUT', invoices + '/' + invoice, {
      title: '부분 수납 교습비',
      amount: 100000,
      guardian: 'G1',
      tuition,
    });
    await put(
      {
        kind: 'receipt',
        account: '가명 통장',
        payer: '가명 납부',
        reference: '반환 산정 B',
        day,
        amount: 60000,
      },
      receipt,
    );
    await put({ kind: 'allocate', receipt, day, reason: '납부 확인', items: [{ invoice, amount: 60000 }] });
    const payment = {
      kind: 'refund',
      amount: 30000,
      reason: '수강 포기',
      method: 'bank',
      businessDay: day,
      withdrawal: { causeDay: day, started: true, elapsedMinutes: 200, previousRefunded: 0 },
    };
    await put({ kind: 'request', invoice, approver: 'M1', payment }, refund);
    const saved = (await board()).requests.find((r) => r.id === refund)!;
    assert.equal(saved.snapshot.basis?.paid, 60000);
    assert.equal(saved.snapshot.tuition?.endsOn, tuition.endsOn);
    assert.equal(saved.snapshot.basis?.elapsedMinutes, 200);
    await put({ kind: 'decide', request: refund, allowed: true, reason: '실납부 산정 확인' });
    await http('PUT', base + '/refunds/' + refund + '/execute', {});
    const evidence = (await http('GET', invoices))
      .json()
      .invoices.find((i: { id: string }) => i.id === invoice)
      .entries.find((e: { kind: string }) => e.kind === 'refund');
    assert.equal(evidence.refundBasis.paid, 60000);
  });
  await t.test('단말 전표 선접수 뒤 PG 대사, 승인된 환불 응답 유실과 동일 명령 재시도', async (t) => {
    process.env.STAFF_PG_MODE = 'local';
    const invoice = await issue('PG 연계 수강료', 105000),
      line = randomUUID(),
      request = randomUUID();
    const source = {
      kind: 'line',
      channel: 'terminal',
      merchant: '가명 PG 단말',
      issuer: '가명 신용',
      reference: '지연 단말 전표',
      orderId: invoice,
      paymentKey: 'local-' + invoice,
      tradeDay: '2026-10-24',
      dueDay: '2026-10-27',
      gross: 105000,
      fee: 2000,
      net: 103000,
    };
    await put(source, line);
    const match = {
      kind: 'match',
      line,
      invoice,
      entry: 'receipt',
      day: '2026-10-27',
      bankReference: '원 입금 031',
      actual: 103000,
      reason: '가맹점 조회 근거',
    };
    await put(match, randomUUID(), 409);
    const path = invoices + '/' + invoice;
    await http('PUT', path + '/operations/' + randomUUID(), { kind: 'receipt', amount: 105000 });
    await put(match);
    const payment = { kind: 'refund', amount: 15000, reason: '수강 변경 확정' };
    await put({ kind: 'request', invoice, approver: 'M1', payment }, request);
    await put({ kind: 'decide', request, allowed: true, reason: '원본 확인' });
    const gateway = app.get(PaymentGateway),
      execute = gateway.execute.bind(gateway);
    const connection = t.mock.method(gateway, 'execute', async (...args: Parameters<typeof execute>) => {
      await execute(...args);
      throw new ServiceUnavailableException('가명 응답 유실');
    });
    await http('PUT', base + '/refunds/' + request + '/execute', {}, 503);
    connection.mock.restore();
    await http('PUT', base + '/refunds/' + request + '/execute', {});
    await http('POST', '/api/pg/local/events', {
      eventType: 'PAYMENT_STATUS_CHANGED',
      data: { orderId: invoice, status: 'PARTIAL_CANCELED' },
    });
    const boardAfter = await board();
    assert.equal(boardAfter.requests.find((r) => r.id === request)?.state, 'done');
    assert.equal(boardAfter.invoices.find((r) => r.id === invoice)?.refunded, 15000);
    const reversed = randomUUID();
    await put(
      {
        ...source,
        kind: 'line',
        channel: 'pg',
        reference: '취소 정산',
        cancelKey: request,
        gross: -15000,
        fee: -300,
        net: -14700,
        tradeDay: '2026-11-01',
        dueDay: '2026-11-04',
      },
      reversed,
    );
    await put({ ...match, line: reversed, actual: -14700, entry: 'receipt' }, randomUUID(), 409);
    await put({ ...match, line: reversed, day: '2026-11-04', actual: -14700, entry: 'refund/' + request });
    assert.ok((await board()).lines.find((r) => r.id === reversed)?.confirmed);
  });
});
