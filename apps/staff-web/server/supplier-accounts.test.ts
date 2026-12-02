import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildServer } from './api.ts';
import { supplierAmounts, type SupplierBill } from '../shared/supplier-ledger.ts';

test('거래처 명세와 현금 원장 · 부분 지급, 입고 보완, 이체 대기, 반품·상계, 정정과 격리', async (t) => {
  const app = await buildServer();
  await app.init();
  t.after(() => app.close());
  const web = app.getHttpAdapter().getInstance(),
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
  async function call(path: string, body?: object, code = 200, org = 'A', cookie = desk) {
    const r = await web.inject({
      method: body ? 'PUT' : 'GET',
      url: '/api/school/' + org + '/finance-ledger/' + path,
      headers: { origin, cookie },
      payload: body,
    });
    assert.equal(r.statusCode, code, r.body);
    return r.json();
  }
  const day = '2025-01-15',
    base = {
      kind: 'open',
      supplier: '학원 총판',
      reference: '115-A',
      day,
      due: day,
      campus: '본관',
      subject: '영어',
      terms: 'received',
      reason: '거래처 원본 확인',
      items: [{ name: '교재', ordered: 100, received: 80, billed: 100, price: 1000 }],
    };
  const key = randomUUID();
  const create = () => call('supplier-commands/' + key, base);
  const [created, retry] = await Promise.all([create(), create()]);
  assert.deepEqual(created, retry);
  await call('supplier-commands/' + randomUUID(), base, 409);
  await call('supplier-commands/' + key, { ...base, reason: '다른 내용' }, 409);
  const id = created.id;
  const command = (kind: string, expected: number, extra: Record<string, unknown> = {}, code = 200) =>
    call(
      'supplier-commands/' + randomUUID(),
      {
        bill: id,
        kind,
        day,
        expected,
        reference: '원본-' + randomUUID(),
        reason: '가명 대조',
        ...extra,
      },
      code,
    );
  async function amounts() {
    const { bill }: { bill: SupplierBill } = await call('suppliers/' + id);
    return supplierAmounts(bill.state, bill.terms);
  }
  assert.deepEqual(await amounts(), { face: 100000, balance: 100000, available: 80000 });
  await command('pay', 1, { amount: 100000 }, 409);
  await command('pay', 1, { amount: 80000 });
  assert.deepEqual(await amounts(), { face: 100000, balance: 20000, available: 0 });
  await command('revise', 2, { items: [{ ...base.items[0], received: 100 }] });
  await command('pending', 3, { amount: 20000, reference: '은행-115' });
  await command('pay', 4, { amount: 20000 }, 409);
  await command('confirm-payment', 4, { pendingReference: '다른 번호' }, 409);
  await command('confirm-payment', 4, { pendingReference: '은행-115' });
  await command('revise', 5, { items: [{ ...base.items[0], received: 90, billed: 90 }] });
  await command('refund', 6, { amount: 4000 });
  const target = await call('supplier-commands/' + randomUUID(), {
    ...base,
    terms: 'advance',
    reference: '115-B',
    items: [{ ...base.items[0], received: 0 }],
  });
  await command('offset', 7, { amount: 6000, target: target.id, targetVersion: 1 });
  assert.equal((await amounts()).balance, 0);
  const other: SupplierBill = (await call('suppliers/' + target.id)).bill;
  assert.equal(supplierAmounts(other.state, other.terms).available, 94000);
  await call('supplier-commands/' + randomUUID(), {
    kind: 'pending',
    bill: target.id,
    expected: 2,
    day: '2025-01-17',
    amount: 100,
    reference: '이체-17',
    reason: '결과 대기',
  });
  await call(
    'supplier-commands/' + randomUUID(),
    {
      kind: 'confirm-payment',
      bill: target.id,
      expected: 3,
      day: '2025-01-16',
      pendingReference: '이체-17',
      reference: '확인-16',
      reason: '이전 일자',
    },
    400,
  );
  await call('supplier-commands/' + randomUUID(), {
    kind: 'cancel-pending',
    bill: target.id,
    expected: 3,
    day: '2025-01-18',
    pendingReference: '이체-17',
    reference: '확인-18',
    reason: '미실행 확인',
  });
  const expense = randomUUID(),
    expenseData = { label: '지점 미확인 우편비', day, amount: 1500, evidence: '우편-1' };
  await call('expenses/' + expense, expenseData);
  await call('expenses/' + expense, expenseData);
  const before = await call('periods/2025-01');
  const source = 'supplier-bill/' + id,
    path = 'vouchers/commands/';
  const voucherUrl = 'vouchers?source=' + encodeURIComponent(source);
  const voucherCommand = path + randomUUID();
  const requestVoucher = {
    source,
    kind: '계산서',
    provider: '가명 공급자',
    requestRef: '공급-1',
    state: 'requested',
    reason: '공급자 접수',
    expected: 0,
  };
  const unchangedVoucher = await call(voucherUrl);
  for (const [actor, status] of [[teacher, 403], ['', 401]] as const) {
    await call(voucherCommand, requestVoucher, status, 'A', actor);
    assert.deepEqual(await call(voucherUrl), unchangedVoucher);
    assert.deepEqual(await call('periods/2025-01'), before);
  }
  const voucher = await call(voucherCommand, requestVoucher);
  const finalKey = randomUUID(),
    issued = {
      source,
      id: voucher.id,
      expected: 1,
      state: 'issued',
      resultRef: '발급-1',
      reason: '원본 대조',
    };
  const pendingVoucher = await call(voucherUrl);
  await call(path + finalKey, issued, 403, 'A', teacher);
  assert.deepEqual(await call(voucherUrl), pendingVoucher);
  assert.deepEqual(await call('periods/2025-01'), before);
  await call(path + finalKey, issued);
  await call(path + finalKey, issued);
  await call(path + randomUUID(), { ...issued, expected: 2, state: 'cancelled', resultRef: '정정-2' });
  assert.deepEqual(
    (await call('vouchers?source=' + encodeURIComponent(source))).map((v: { state: string }) => v.state),
    ['cancelled', 'issued', 'requested'],
  );
  assert.equal(before.expense, 101500);
  assert.equal(before.income, 4000);
  assert.equal(before.rows.find((r: { label: string }) => r.label === expenseData.label).campus, '');
  await call('expenses/' + randomUUID(), { ...expenseData, evidence: '정정-1', reversed: expense });
  const after = await call('periods/2025-01');
  assert.equal(after.closing - after.opening, -96000);
  const filtered = await call(
    'periods/2025-01?' + new URLSearchParams({ campus: '본관', subject: '영어' }),
  );
  assert.equal(filtered.expense, 100000);
  assert.equal(filtered.income, 4000);
  const noCampus = await call('accruals/2025-01?' + new URLSearchParams({ campus: '별관' }));
  assert.equal(noCampus.purchases, 0);
  const reads = [
    'vouchers?source=' + encodeURIComponent(source), 'suppliers', 'suppliers/' + id,
    'suppliers/' + id + '/return-credits', 'periods/2025-01', 'accruals/2025-01',
  ];
  for (const [resource, org, cookie, status] of [
    ...reads.flatMap((path) => ([[desk, 200], [teacher, 403], ['', 401]] as const)
      .map(([cookie, status]) => [path, 'A', cookie, status] as const)),
    ['suppliers/' + id, 'B', desk, 404],
    ['suppliers/' + id + '/return-credits', 'B', desk, 404],
  ] as const) {
    const url = '/api/school/' + org + '/finance-ledger/' + resource;
    await call(resource, undefined, status, org, cookie);
    const head = await web.inject({ method: 'HEAD', url, headers: { origin, cookie } });
    assert.equal(head.statusCode, status, url);
    assert.equal(head.rawPayload.length, 0, url);
    assert.match(String(head.headers['cache-control']), /no-store/);
  }
  await call('suppliers/' + id, undefined, 404, 'B');
  await call('suppliers', undefined, 403, 'A', teacher);
  await call('supplier-commands/' + randomUUID(), base, 403, 'A', teacher);
});
