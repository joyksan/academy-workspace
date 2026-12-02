import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildServer } from './api.ts';
import { authPool, staffAuth } from './identity.ts';

test('교재 수불은 두 보관 위치가 함께 반영되고 동시 출고·재시도·학원 경계를 지킨다', async (t) => {
  const app = await buildServer();
  await app.init();
  t.after(() => app.close());
  const web = app.getHttpAdapter().getInstance();
  const origin = process.env.STAFF_ORIGIN!;
  async function login(email: string, password: string) {
    const res = await web.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { origin }, payload: { email, password } });
    assert.equal(res.statusCode, 200);
    return res.cookies.map((v: { name: string; value: string }) => v.name + '=' + v.value).join('; ');
  }
  const admin = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  const owner = authPool(process.env.STAFF_TEST_OWNER_URL!);
  t.after(() => owner.end());
  const email = randomUUID() + '@academy.example', password = randomUUID();
  const assistantActor = 'stock-assistant-' + randomUUID();
  const { user } = await staffAuth(owner, true).api.signUpEmail({ body: { email, password, name: '가명 조교' } });
  await owner.query("INSERT INTO school.employees(actor,auth_id,name) VALUES($1,$2,'가명 조교')", [assistantActor, user.id]);
  await owner.query("INSERT INTO school.memberships(org,actor,role) VALUES('A',$1,'assistant')", [assistantActor]);
  const assistant = await login(email, password);
  const call = (path: string, payload?: object, org = 'A', cookie = admin) => web.inject({
    method: payload ? 'PUT' : 'GET',
    url: '/api/school/' + org + '/textbook-stock/' + path,
    headers: { origin, cookie },
    payload,
  });
  const head = async (path: string, cookie: string, status: number, org = 'A') => {
    const res = await web.inject({ method: 'HEAD', url: '/api/school/' + org + '/textbook-stock/' + path,
      headers: { origin, cookie } });
    assert.equal(res.statusCode, status);
    assert.equal(res.rawPayload.length, 0);
    assert.match(String(res.headers['cache-control']), /no-store/);
  };
  const book = randomUUID(), warehouse = randomUUID(), destination = randomUUID();
  const bookForm = { sku: 'DEMO-P5-STOCK', title: '가명 교재', edition: '2026 개정' };
  const catalogBefore = (await call('board')).json();
  assert.equal((await call('catalog/' + book, bookForm, 'A', assistant)).statusCode, 403);
  assert.equal((await call('catalog/' + book)).statusCode, 404);
  assert.deepEqual((await call('board')).json(), catalogBefore);
  const phase = await call('catalog/' + book, bookForm);
  assert.equal(phase.statusCode, 200, phase.body);
  assert.equal((await call('catalog/' + book, bookForm)).statusCode, 200);
  assert.equal((await call('catalog/' + randomUUID(), bookForm)).statusCode, 409);
  assert.equal((await call('catalog/' + book, bookForm, 'B')).statusCode, 200);
  const storage = { name: '입고 보관', campus: '동관' };
  const warehousePath = 'warehouses/' + warehouse;
  assert.equal((await call(warehousePath, storage, 'A', assistant)).statusCode, 403);
  assert.equal((await call(warehousePath)).statusCode, 404);
  assert.equal((await call('warehouses/' + warehouse, { name: '입고 보관', campus: '동관' })).statusCode, 200);
  assert.equal((await call('warehouses/' + destination, { name: '교실 지급 준비', campus: '동관' })).statusCode, 200);
  const receive = { book, kind: 'receive', warehouse, quantity: 1, reason: '가명 첫 입고' };
  const receiveKey = randomUUID(), receivePath = 'movements/' + receiveKey;
  const [one, repeat] = await Promise.all([call(receivePath, receive), call(receivePath, receive)]);
  assert.equal(one.statusCode, 200, one.body);
  assert.equal(repeat.statusCode, 200, repeat.body);
  assert.deepEqual(one.json(), repeat.json());
  assert.equal((await call(receivePath, { ...receive, quantity: 2 })).statusCode, 409);
  const transfer = { ...receive, kind: 'transfer', destination, reason: '가명 지점 이동' };
  const path = 'balance?book=' + book + '&warehouse=';
  async function denyMovement(command: string, body: object) {
    const balances = async () => Promise.all([warehouse, destination].map(async (id) => (await call(path + id)).json()));
    const before = await balances();
    assert.equal((await call(command, body, 'A', assistant)).statusCode, 403);
    assert.equal((await call(command)).statusCode, 404);
    assert.deepEqual(await balances(), before);
  }
  await denyMovement('movements/' + randomUUID(), transfer);
  const moved = await Promise.all([call('movements/' + randomUUID(), transfer), call('movements/' + randomUUID(), transfer)]);
  assert.deepEqual(moved.map((v: { statusCode: number }) => v.statusCode).sort(), [200, 409]);
  const success = moved.find((v: { statusCode: number }) => v.statusCode === 200)!;
  assert.deepEqual(success.json().lines.map((v: { delta: number }) => v.delta).sort(), [-1, 1]);
  assert.equal((await call(path + warehouse)).json().quantity, 0);
  assert.equal((await call(path + destination)).json().quantity, 1);
  assert.equal((await call(path + destination, undefined, 'A', teacher)).statusCode, 403);
  const deniedA = randomUUID(), deniedB = randomUUID();
  assert.equal((await call('movements/' + deniedA, receive, 'A', teacher)).statusCode, 403);
  assert.equal((await call(path + destination, undefined, 'B')).statusCode, 404);
  assert.equal((await call('movements/' + deniedB, receive, 'B')).statusCode, 404);
  assert.equal((await call('movements/' + deniedA)).statusCode, 404);
  assert.equal((await call('movements/' + deniedB, undefined, 'B')).statusCode, 404);
  assert.equal((await call(path + warehouse)).json().quantity, 0);
  assert.equal((await call(path + destination)).json().quantity, 1);
  assert.equal((await call('movements/' + randomUUID(), { ...receive, quantity: 0 })).statusCode, 400);
  const board = await call('board?warehouse=' + destination + '&q=' + encodeURIComponent('2026 개정'));
  assert.equal(board.statusCode, 200, board.body);
  assert.deepEqual(board.json().rows.map((x: { quantity: number }) => x.quantity), [1]);
  assert.deepEqual(board.json().rows[0].locations, [{ id: destination, name: '교실 지급 준비', campus: '동관' }]);
  const noStock = (await call('board?warehouse=' + warehouse)).json().rows[0];
  assert.equal(noStock.quantity, 0);
  assert.equal(noStock.locations[0].id, warehouse);
  const availableLocations = (await call('board')).json().rows[0];
  assert.equal(availableLocations.locationCount, 1);
  assert.deepEqual(availableLocations.locations.map((x: { id: string }) => x.id), [destination]);
  assert.equal((await call('board?warehouse=' + destination, undefined, 'B')).statusCode, 404);
  assert.equal((await call('board', undefined, 'A', teacher)).statusCode, 403);
  assert.equal((await call('board?page=0')).statusCode, 400);
  const issue = { ...receive, kind: 'issue', warehouse: destination, lesson: 'L1', student: 'S2' };
  const issueId = randomUUID();
  const issuePath = 'movements/' + issueId;
  assert.equal((await call(issuePath, { ...issue, student: 'S3' })).statusCode, 404);
  const { day: lessonDay } = (await owner.query(
    "SELECT day::text FROM school.lessons WHERE org='A' AND id=$1", [issue.lesson],
  )).rows[0];
  const issueQuery = 'issues?book=' + book + '&day=' + lessonDay;
  const readIssues = async () => {
    const lookup = await call(issueQuery);
    assert.equal(lookup.statusCode, 200);
    return lookup.json();
  };
  const issueBefore = await readIssues();
  await denyMovement(issuePath, issue);
  assert.deepEqual(await readIssues(), issueBefore);
  const delivered = await call(issuePath, issue);
  assert.equal(delivered.statusCode, 200, delivered.body);
  assert.equal(delivered.json().lines[0].remaining, 0);
  assert.deepEqual((await call(issuePath, issue)).json(), delivered.json());
  assert.equal((await call('movements/' + randomUUID(), issue)).statusCode, 409);

  const returned = { ...receive, kind: 'student-return', warehouse, original: issueId };
  const invalid = await call('movements/' + randomUUID(), { ...returned, original: receiveKey });
  assert.equal(invalid.statusCode, 404);
  const returnBefore = await readIssues();
  assert.ok(returnBefore.rows.some((row: { id: string }) => row.id === issueId));
  await denyMovement('movements/' + randomUUID(), returned);
  assert.deepEqual(await readIssues(), returnBefore);
  const returns = await Promise.all([call('movements/' + randomUUID(), returned), call('movements/' + randomUUID(), returned)]);
  assert.deepEqual(returns.map((v: { statusCode: number }) => v.statusCode).sort(), [200, 409]);
  assert.equal((await call(path + warehouse)).json().quantity, 1);
  assert.equal((await call(path + destination)).json().quantity, 0);

  assert.equal((await call('movements/' + randomUUID(), { ...receive, quantity: 19 })).statusCode, 200);
  const countKey = randomUUID(), countPath = 'counts/' + countKey;
  const unopenedCount = 'counts?book=' + book + '&warehouse=' + warehouse;
  const beforeCount = (await call(unopenedCount)).json();
  assert.equal((await call(countPath, { book, warehouse }, 'A', assistant)).statusCode, 403);
  assert.deepEqual((await call(unopenedCount)).json(), beforeCount);
  const started = await call(countPath, { book, warehouse });
  assert.equal(started.statusCode, 200, started.body);
  assert.equal(started.json().basis, 20);
  assert.deepEqual((await call(countPath, { book, warehouse })).json(), started.json());
  assert.equal((await call('counts/' + randomUUID(), { book, warehouse })).statusCode, 409);
  assert.equal((await call('movements/' + randomUUID(), transfer)).statusCode, 200);
  const confirmed = { counted: 18, reason: '기준 시각 재고 차이' };
  const confirmPath = countPath + '/confirm/' + randomUUID();
  const countRead = 'counts?book=' + book + '&warehouse=' + warehouse;
  const countBefore = (await call(countRead)).json();
  const stockBefore = (await call(path + warehouse)).json();
  assert.ok(countBefore.count);
  await head(countRead, admin, 200);
  await head(countRead, '', 401);
  for (const cookie of [teacher, assistant]) {
    await head(countRead, cookie, 403);
    assert.equal((await call(countRead, undefined, 'A', cookie)).statusCode, 403);
    assert.equal((await call(confirmPath, confirmed, 'A', cookie)).statusCode, 403);
    assert.equal((await call(countPath + '/cancel', {}, 'A', cookie)).statusCode, 403);
    assert.deepEqual((await call(countRead)).json(), countBefore);
    assert.deepEqual((await call(path + warehouse)).json(), stockBefore);
  }
  const applied = await call(confirmPath, confirmed);
  assert.equal(applied.statusCode, 200, applied.body);
  assert.deepEqual(applied.json().lines, [{ warehouse, delta: -2, remaining: 17 }]);
  assert.deepEqual((await call(confirmPath, confirmed)).json(), applied.json());
  assert.equal((await call(countPath + '/confirm/' + randomUUID(), confirmed)).statusCode, 409);
  assert.equal((await call('movements/' + randomUUID(), { ...receive, occurredAt: '2000-01-01T00:00:00Z' })).statusCode, 409);

  const reviewId = randomUUID(), reviewPath = 'counts/' + reviewId;
  const startedDestination = await call(reviewPath, { book, warehouse: destination });
  assert.equal(startedDestination.statusCode, 200, startedDestination.body);
  const late = { ...receive, warehouse: destination, occurredAt: '2000-01-01T00:00:00Z' };
  assert.equal((await call('movements/' + randomUUID(), late)).statusCode, 200);
  assert.equal((await call(reviewPath + '/confirm/' + randomUUID(), { counted: 1, reason: '지연 수불이 있습니다' })).statusCode, 409);
  assert.equal((await call(reviewPath + '/cancel', {})).statusCode, 200);
  assert.equal((await call('counts?book=' + book + '&warehouse=' + destination)).json().count, null);

  const restock = 'warehouses/' + warehouse + '/replenishment';
  const stockRule = { book, minimum: 120, target: 150, expected: null };
  const rule = randomUUID(), rulePath = restock + '/' + rule;
  assert.deepEqual((await call(restock)).json(), { rows: [], more: false });
  assert.equal((await call(rulePath, { ...stockRule, target: 119 })).statusCode, 400);
  assert.equal((await call(rulePath, stockRule, 'A', teacher)).statusCode, 403);
  assert.equal((await call(rulePath, stockRule, 'B')).statusCode, 404);
  assert.equal((await call(restock, undefined, 'A', teacher)).statusCode, 403);
  assert.equal((await call(restock, undefined, 'B')).statusCode, 404);
  const beforeAssistantRule = (await call(restock)).json();
  assert.equal((await call(rulePath, stockRule, 'A', assistant)).statusCode, 403);
  assert.deepEqual((await call(restock)).json(), beforeAssistantRule);
  const savedRule = await call(rulePath, stockRule);
  assert.equal(savedRule.statusCode, 200, savedRule.body);
  assert.deepEqual((await call(rulePath, stockRule)).json(), savedRule.json());
  assert.equal((await call(rulePath, { ...stockRule, expected: rule })).statusCode, 409);
  const versions = await Promise.all(Array.from({ length: 2 }, () =>
    call(restock + '/' + randomUUID(), { ...stockRule, expected: rule })));
  assert.deepEqual(versions.map((v) => v.statusCode).sort(), [200, 409]);
  assert.deepEqual((await call(rulePath, stockRule)).json(), savedRule.json());
  const readRule = async () => {
    const result = await call(restock + '?book=' + book);
    assert.equal(result.statusCode, 200, result.body);
    const { rows } = result.json();
    assert.equal(rows.length, 1);
    const { quantity, expected, suggested } = rows[0];
    return { quantity, expected, suggested };
  };
  assert.deepEqual(await readRule(), { quantity: 17, expected: 0, suggested: 133 });

  const finance = () => web.inject({ method: 'GET', url: '/api/school/A/finance-ledger/suppliers', headers: { origin, cookie: admin } });
  const documentsOnly = (rows: (Record<string,unknown> & { stock?: unknown })[]) =>
    rows.map(({ stock: _stock, ...bill }) => bill);
  const payablesBefore = await finance();
  assert.equal(payablesBefore.statusCode, 200, payablesBefore.body);
  const orderId = randomUUID(), orderPath = 'orders/' + orderId;
  const order = { book, warehouse, quantity: 100, supplier: '가명 총판', reference: 'ORDER-01' };
  const stockOrderList = 'orders?book=' + book + '&warehouse=' + warehouse;
  const beforeCreateOrder = (await call(stockOrderList)).json();
  assert.equal((await call(orderPath, order, 'A', assistant)).statusCode, 403);
  assert.deepEqual((await call(stockOrderList)).json(), beforeCreateOrder);
  const requested = await call(orderPath, order);
  assert.equal(requested.statusCode, 200, requested.body);
  assert.deepEqual(await readRule(), { quantity: 17, expected: 0, suggested: 133 });
  assert.deepEqual((await call(orderPath, order)).json(), requested.json());
  assert.equal((await call(orderPath, { ...order, quantity: 99 })).statusCode, 409);
  assert.equal((await call('orders/' + randomUUID(), order)).statusCode, 409);
  const list = 'orders?book=' + book + '&warehouse=' + warehouse;
  const step = (kind: 'approve' | 'dispatch', key = randomUUID(), cookie = admin) => call(orderPath + '/steps/' + key, { step: kind, note: '가명 처리 근거' }, 'A', cookie);
  const part = { ...receive, order: orderId, quantity: 80, delivery: 'DELIVERY-1' };
  const firstPath = 'movements/' + randomUUID();
  assert.equal((await call(firstPath, part)).statusCode, 409);
  assert.equal((await step('dispatch')).statusCode, 409);
  const approval = randomUUID();
  const beforeAssistantApproval = (await call(list)).json();
  assert.equal((await step('approve', approval, assistant)).statusCode, 403);
  assert.deepEqual((await call(list)).json(), beforeAssistantApproval);
  assert.deepEqual(await readRule(), { quantity: 17, expected: 0, suggested: 133 });
  assert.equal((await step('approve', approval)).statusCode, 200);
  assert.deepEqual(await readRule(), { quantity: 17, expected: 0, suggested: 133 });
  const beforeDispatch = (await call(list)).json();
  assert.equal((await step('dispatch', randomUUID(), assistant)).statusCode, 403);
  assert.deepEqual((await call(list)).json(), beforeDispatch);
  assert.deepEqual(await readRule(), { quantity: 17, expected: 0, suggested: 133 });
  assert.equal((await step('dispatch')).statusCode, 200);
  assert.deepEqual(await readRule(), { quantity: 17, expected: 100, suggested: 33 });
  assert.equal((await step('approve', approval)).statusCode, 200);
  assert.equal((await call(firstPath, { ...part, warehouse: destination })).statusCode, 404);
  const beforeArrival = (await call(list)).json();
  assert.equal((await call(firstPath, part, 'A', assistant)).statusCode, 403);
  assert.deepEqual((await call(list)).json(), beforeArrival);
  assert.deepEqual(await readRule(), { quantity: 17, expected: 100, suggested: 33 });
  const firstArrival = await call(firstPath, part);
  assert.equal(firstArrival.statusCode, 200, firstArrival.body);
  assert.deepEqual((await call(firstPath, part)).json(), firstArrival.json());
  assert.equal((await call('movements/' + randomUUID(), { ...part, quantity: 1 })).statusCode, 409);
  let currentOrder = (await call(list)).json().rows[0];
  assert.equal(currentOrder.received, 80);
  assert.deepEqual(await readRule(), { quantity: 97, expected: 20, suggested: 33 });
  assert.equal((await call(path + warehouse)).json().quantity, 97);
  assert.deepEqual((await finance()).json(), payablesBefore.json());
  const financeCommand = (body: object, org = 'A') => web.inject({ method: 'PUT',
    url: '/api/school/' + org + '/finance-ledger/supplier-commands/' + randomUUID(), headers: { origin, cookie: admin }, payload: body,
  });
  const sourceBill = { kind: 'open', day: '2025-01-15', due: '2025-01-20', terms: 'received',
    reason: '가명 명세 원본', reference: 'MANIFEST-01', supplier: order.supplier, campus: '동관',
    items: [{ name: '가명 교재 2026 개정', ordered: 100, received: 100, billed: 100, price: 12000 }],
  };
  const otherBill = await financeCommand(sourceBill, 'B');
  assert.equal(otherBill.statusCode, 200, otherBill.body);
  const bill = await financeCommand(sourceBill);
  assert.equal(bill.statusCode, 200, bill.body);
  const payableAfterRegistration = await finance();
  const statement = { bill: bill.json().id, version: 1, lineNumber: 1 };
  const billPath = orderPath + '/bill';
  const linkPath = billPath + '/' + randomUUID();
  assert.equal((await call(linkPath, { ...statement, bill: otherBill.json().id })).statusCode, 404);
  assert.equal((await call(linkPath, { ...statement, lineNumber: 2 })).statusCode, 404);
  assert.equal((await call(linkPath, { ...statement, version: 2 })).statusCode, 409);
  const beforeAssistantMatch = (await call(billPath)).json();
  assert.equal((await call(billPath, undefined, 'A', assistant)).statusCode, 403);
  assert.equal((await call(linkPath, statement, 'A', assistant)).statusCode, 403);
  assert.deepEqual((await call(billPath)).json(), beforeAssistantMatch);
  assert.deepEqual((await finance()).json(), payableAfterRegistration.json());
  const linked = await call(linkPath, statement);
  assert.equal(linked.statusCode, 200, linked.body);
  assert.deepEqual((await call(linkPath, statement)).json(), linked.json());
  assert.equal((await call(billPath + '/' + randomUUID(), statement)).statusCode, 409);
  const diff = (await call(billPath)).json().match;
  assert.equal(diff.item.billed - diff.received, 20);
  assert.equal(diff.item.price, 12000);
  assert.equal(diff.stale, false);
  const financeDetail = () => web.inject({ method: 'GET', url: '/api/school/A/finance-ledger/suppliers/' + statement.bill, headers: { origin, cookie: admin } });
  const financeAfterFirstReceipt = (await financeDetail()).json().bill;
  assert.equal(financeAfterFirstReceipt.stock.lines[0].received, 80);
  const tooMuch = { day: sourceBill.day, kind: 'pay', expected: 1, bill: statement.bill, reason: '가명 한도 점검', reference: 'CHECK-01', amount: 81 * 12000 };
  assert.equal((await financeCommand(tooMuch)).statusCode, 409);
  assert.equal((await call(billPath, undefined, 'A', teacher)).statusCode, 403);

  const second = { ...part, quantity: 20, delivery: 'DELIVERY-2' };
  const finalDeliveries = await Promise.all([call('movements/' + randomUUID(), second), call('movements/' + randomUUID(), { ...second, delivery: 'DELIVERY-3' })]);
  assert.deepEqual(finalDeliveries.map((v: { statusCode: number }) => v.statusCode).sort(), [200, 409]);
  currentOrder = (await call(list)).json().rows[0];
  assert.equal(currentOrder.received, 100);
  assert.equal((await call(path + warehouse)).json().quantity, 117);
  assert.deepEqual(documentsOnly((await finance()).json()), documentsOnly(payableAfterRegistration.json()));
  assert.equal((await call(billPath)).json().match.received, 100);
  const hold = await financeCommand({ day: sourceBill.day, kind: 'hold', expected: 1, bill: statement.bill, reason: '가명 지급 보류', reference: 'HOLD-01' });
  assert.equal(hold.statusCode, 200, hold.body);
  assert.equal((await call(billPath)).json().match.stale, false);
  const revised = await financeCommand({ day: sourceBill.day, kind: 'revise', expected: 2, bill: statement.bill,
    reason: '가명 항목 정정', reference: 'MANIFEST-01', items: [{ ...sourceBill.items[0], billed: 99, received: 100 }],
  });
  assert.equal(revised.statusCode, 200, revised.body);
  assert.equal((await call(billPath)).json().match.stale, true);
  assert.equal((await call(billPath + '/' + randomUUID(), statement)).statusCode, 409);
  assert.equal((await call(billPath + '/' + randomUUID(), { ...statement, version: 3 })).statusCode, 200);
  const refreshed = (await call(billPath)).json().match;
  assert.equal(refreshed.stale, false);
  assert.equal(refreshed.item.billed, 99);
  const payableBeforeReturn = await finance();
  const returnsPath = orderPath + '/returns';
  const returnBoard = (await call(returnsPath)).json();
  assert.equal(returnBoard.receipts.length, 2);
  const stockQuery = '?book=' + book + '&warehouse=' + warehouse;
  const routes = [
    'catalog/' + book, 'movements/' + receiveKey, 'warehouses/' + warehouse,
    restock + '?book=' + book, 'issues?book=' + book + '&day=2026-11-09',
    'balance' + stockQuery, 'orders' + stockQuery, billPath, returnsPath,
  ];
  for (const read of routes) {
    for (const [cookie, status] of [[admin, 200], [teacher, 403], [assistant, 403], ['', 401]] as const) {
      assert.equal((await call(read, undefined, 'A', cookie)).statusCode, status, read);
      await head(read, cookie, status);
    }
  }
  for (const read of ['movements/' + receiveKey, 'warehouses/' + warehouse, billPath, returnsPath]) {
    assert.equal((await call(read, undefined, 'B')).statusCode, 404, read);
    await head(read, admin, 404, 'B');
  }
  const firstReceipt = returnBoard.receipts.find((x: { reference: string }) => x.reference === 'DELIVERY-1');
  assert.equal(firstReceipt.quantity, 80);
  const supplierReturn = { ...receive, kind: 'supplier-return', original: firstReceipt.id, quantity: 3, returnReference: 'BACK-01' };
  const sent = randomUUID(), sentPath = 'movements/' + sent;
  assert.equal((await call(sentPath, { ...supplierReturn, warehouse: destination })).statusCode, 404);
  assert.equal((await call(sentPath, { ...supplierReturn, original: receiveKey })).statusCode, 404);
  const beforeReturnStock = (await call(path + warehouse)).json();
  assert.equal((await call(sentPath, supplierReturn, 'A', assistant)).statusCode, 403);
  assert.deepEqual((await call(returnsPath)).json(), returnBoard);
  assert.deepEqual((await call(path + warehouse)).json(), beforeReturnStock);
  const dispatched = await call(sentPath, supplierReturn);
  assert.equal(dispatched.statusCode, 200, dispatched.body);
  assert.equal(dispatched.json().lines[0].remaining, 114);
  assert.deepEqual((await call(sentPath, supplierReturn)).json(), dispatched.json());
  assert.equal((await call('movements/' + randomUUID(), supplierReturn)).statusCode, 409);
  assert.equal((await call('movements/' + randomUUID(), { ...supplierReturn, quantity: 78, returnReference: 'BACK-02' })).statusCode, 409);
  assert.equal((await call(returnsPath)).json().returns[0].status, 'sent');
  const signal = { status: 'accepted', note: '가명 공급사 수락 근거' };
  const returnResultBase = returnsPath + '/' + sent + '/result/';
  const resultPath = returnResultBase + randomUUID();
  const beforeReturnResult = (await call(returnsPath)).json();
  assert.equal((await call(resultPath, signal, 'A', assistant)).statusCode, 403);
  assert.deepEqual((await call(returnsPath)).json(), beforeReturnResult);
  assert.equal((await call(path + warehouse)).json().quantity, 114);
  const accepted = await call(resultPath, signal);
  assert.equal(accepted.statusCode, 200, accepted.body);
  assert.deepEqual((await call(resultPath, signal)).json(), accepted.json());
  assert.equal((await call(returnResultBase + randomUUID(), { ...signal, status: 'rejected' })).statusCode, 409);
  assert.equal((await call(returnsPath)).json().returns[0].status, 'accepted');
  assert.equal((await call(returnsPath, undefined, 'A', teacher)).statusCode, 403);
  assert.equal((await call(returnsPath, undefined, 'B')).statusCode, 404);
  assert.equal((await call(path + warehouse)).json().quantity, 114);
  const place = await call('warehouses/' + warehouse);
  assert.equal(place.statusCode, 200, place.body);
  assert.equal(place.json().books[0].quantity, 114);
  assert.equal(place.json().ledger[0].delta, -3);
  assert.equal((await call('warehouses/' + warehouse, undefined, 'B')).statusCode, 404);
  assert.equal((await call('catalog/' + book, undefined, 'A', teacher)).statusCode, 403);
  const oldBook = (await call('catalog/' + book)).json();
  assert.equal(oldBook.sourceKind, 'unclassified');
  assert.equal(oldBook.isbn, null);
  const published = { ...bookForm, sku: 'P5-PUBLISHED', sourceKind: 'published', publisher: '가명 출판사', isbn: '0-306-40615-2' };
  const hardcover = randomUUID(), hardcoverPath = 'catalog/' + hardcover;
  assert.equal((await call(hardcoverPath, { ...published, isbn: '9780306406158' })).statusCode, 400);
  const registeredPublished = await call(hardcoverPath, published);
  assert.equal(registeredPublished.statusCode, 200, registeredPublished.body);
  assert.equal((await call(hardcoverPath, { ...published, isbn: '978-0-306-40615-7' })).statusCode, 200);
  assert.equal((await call(hardcoverPath)).json().isbn, '9780306406157');
  assert.equal((await call('board?q=0-306-40615-2')).json().rows[0].id, hardcover);
  assert.equal((await call(hardcoverPath, undefined, 'B')).statusCode, 404);
  const meta=hardcoverPath+'/metadata/'+randomUUID();
  const correction={expected:0,sourceKind:'academy',revisionDay:'2026-11-11',reason:'가명 정정'};
  assert.equal((await call(meta,correction,'A',teacher)).statusCode,403);
  assert.equal((await call(meta,correction,'B')).statusCode,404);
  const beforeMetadata = (await call(hardcoverPath)).json();
  assert.equal((await call(meta,correction,'A',assistant)).statusCode,403);
  assert.deepEqual((await call(hardcoverPath)).json(), beforeMetadata);
  const corrected=await call(meta,correction);
  assert.equal(corrected.statusCode,200,corrected.body);
  assert.deepEqual((await call(meta,correction)).json(),corrected.json());
  assert.equal((await call(hardcoverPath+'/metadata/'+randomUUID(),correction)).statusCode,409);
  assert.equal((await call(hardcoverPath,published)).statusCode,200);
  const after=(await call(hardcoverPath)).json();
  assert.equal(after.sourceKind,'academy');
  assert.equal(after.publisher,null);
  assert.equal(after.isbn,null);
  assert.equal(after.revisionDay,'2026-11-11');
  assert.equal((await call('board?q=0-306-40615-2')).json().rows.length,0);
  const upgraded=await call('catalog/'+book+'/metadata/'+randomUUID(),{...correction,sourceKind:'published',
    revisionDay:'',publisher:'가명 출판사',isbn:'0-306-40615-2'});
  assert.equal(upgraded.statusCode,200,upgraded.body);
  const current=(await call('catalog/'+book)).json();
  assert.deepEqual(current.balances,oldBook.balances);
  assert.deepEqual(current.ledger,oldBook.ledger);
  assert.equal((await call('board?q=0-306-40615-2')).json().rows[0].id,book);
  const own = 'catalog/' + randomUUID();
  assert.equal((await call(own, { ...bookForm, sku: 'P5-OWN', sourceKind: 'academy', revisionDay: '2026-11-30' })).statusCode, 200);
  assert.equal((await call(own)).json().revisionDay, '2026-11-30');
  assert.equal((await call(own)).json().isbn, null);
  assert.deepEqual(documentsOnly((await finance()).json()), documentsOnly(payableBeforeReturn.json()));
  const afterDispatch = (await call(billPath)).json().match;
  assert.equal(afterDispatch.received, 100);
  assert.equal(afterDispatch.returned, 3);
  const financeAfterReturn = (await financeDetail()).json().bill;
  assert.equal(financeAfterReturn.stock.lines[0].returned, 3);
  assert.equal(financeAfterReturn.stock.lines[0].received, 100);
  assert.equal((await call(list, undefined, 'A', teacher)).statusCode, 403);
  assert.equal((await call(list, undefined, 'B')).statusCode, 404);
  assert.equal((await call(orderPath + '/steps/' + randomUUID(), { step: 'approve', note: '가명' }, 'B')).statusCode, 404);
  const rejectSent = randomUUID();
  const extraReturn = await call('movements/' + rejectSent, {
    ...supplierReturn, quantity: 2, returnReference: 'REJECTED-RETURN',
  });
  assert.equal(extraReturn.statusCode, 200, extraReturn.body);
  const recoveryPrefix = returnsPath + '/' + rejectSent + '/recovery/';
  const recoveryPath = recoveryPrefix + randomUUID();
  const recoveryForm = { reference: 'BACK-IN-01', note: '가명 실물 재포장 확인', resalable: true, quantity: 1 };
  assert.equal((await call(recoveryPath, recoveryForm)).statusCode, 409);
  assert.equal((await call(returnsPath + '/' + rejectSent + '/result/' + randomUUID(),
    { status: 'rejected', note: '가명 공급사 거절' })).statusCode, 200);
  assert.equal((await call(recoveryPath, { ...recoveryForm, resalable: false })).statusCode, 400);
  assert.equal((await call(recoveryPath, recoveryForm, 'A', teacher)).statusCode, 403);
  assert.equal((await call(recoveryPath, recoveryForm, 'B')).statusCode, 404);
  assert.equal((await call(path + warehouse)).json().quantity, 112);
  assert.equal((await call(billPath)).json().match.returned, 5);
  const beforeAssistantRecovery = (await call(returnsPath)).json();
  const beforeAssistantSupplier = (await financeDetail()).json();
  assert.equal((await call(recoveryPath, recoveryForm, 'A', assistant)).statusCode, 403);
  assert.deepEqual((await call(returnsPath)).json(), beforeAssistantRecovery);
  assert.deepEqual((await financeDetail()).json(), beforeAssistantSupplier);
  assert.equal((await call(path + warehouse)).json().quantity, 112);
  const recovered = await Promise.all([call(recoveryPath, recoveryForm), call(recoveryPath, recoveryForm)]);
  assert.equal(recovered[0].statusCode, 200, recovered[0].body);
  assert.deepEqual(recovered[0].json(), recovered[1].json());
  assert.equal((await call(recoveryPrefix + randomUUID(), recoveryForm)).statusCode, 409);
  assert.equal((await call(recoveryPath, { ...recoveryForm, reference: 'BACK-IN-02' })).statusCode, 409);
  assert.equal((await call(returnsPath + '/' + sent + '/recovery/' + randomUUID(), recoveryForm)).statusCode, 409);
  assert.equal((await call(path + warehouse)).json().quantity, 113);
  assert.equal((await call(billPath)).json().match.returned, 4);
  assert.equal((await financeDetail()).json().bill.stock.lines[0].returned, 4);
  assert.equal((await call(recoveryPrefix + randomUUID(), { ...recoveryForm, reference: 'BACK-IN-02', quantity: 2 })).statusCode, 409);
  assert.equal((await call(recoveryPrefix + randomUUID(), { ...recoveryForm, reference: 'BACK-IN-02' })).statusCode, 200);
  assert.equal((await call(path + warehouse)).json().quantity, 114);
  const afterRecovery = (await call(billPath)).json().match;
  assert.equal(afterRecovery.received, 100);
  assert.equal(afterRecovery.returned, 3);
  assert.equal((await financeDetail()).json().bill.stock.lines[0].returned, 3);
  assert.equal((await call(returnsPath)).json().returns.find((r: { id: string }) => r.id === rejectSent).recoveryReference, 'BACK-IN-02');
  const receiptAfterRecovery = (await call(returnsPath)).json().receipts.find((r: { id: string }) => r.id === firstPath.split('/').at(-1));
  assert.equal(receiptAfterRecovery.returned, 3);
  const credits = '/finance-ledger/suppliers/' + statement.bill + '/return-credits';
  const creditCall = (key?: string, data?: object, org = 'A', cookie = admin) => web.inject({
    method: data ? 'PUT' : 'GET', url: '/api/school/' + org + credits + (key ? '/' + key : ''),
    headers: { origin, cookie }, payload: data,
  });
  const candidate = (await creditCall()).json().candidates;
  assert.deepEqual(candidate.map(({ sent: n }: { sent: string }) => n), [sent]);
  const creditForm = { sent, version: 3, lineNumber: 1, document: 'CREDIT-111', day: '2025-01-16', amount: 36000, note: '가명 차감 명세 확인' };
  const creditId = randomUUID();
  assert.equal((await creditCall(creditId, { ...creditForm, version: 1 })).statusCode, 409);
  assert.equal((await creditCall(creditId, { ...creditForm, sent: rejectSent })).statusCode, 409);
  assert.equal((await creditCall(creditId, creditForm, 'A', teacher)).statusCode, 403);
  assert.equal((await creditCall(creditId, creditForm, 'B')).statusCode, 404);
  const baselineDetail = (await financeDetail()).json();
  const credit = await creditCall(creditId, creditForm);
  assert.equal(credit.statusCode, 200, credit.body);
  assert.deepEqual((await creditCall(creditId, creditForm)).json(), credit.json());
  assert.equal((await creditCall(creditId, { ...creditForm, amount: 123 })).statusCode, 409);
  assert.equal((await creditCall(randomUUID(), creditForm)).statusCode, 409);
  const afterCredit = (await creditCall()).json();
  assert.equal(afterCredit.candidates.length, 0);
  assert.equal(afterCredit.evidence[0].document, creditForm.document);
  assert.equal(afterCredit.evidence[0].amount, 36000);
  assert.deepEqual((await financeDetail()).json(), baselineDetail);

  const inspectId = randomUUID(), inst = 'orders/' + inspectId;
  assert.equal((await call(inst, { ...order, reference: 'INSPECT-ORDER', quantity: 10 })).statusCode, 200);
  const inspect = inst + '/inspection';
  const inspectionHold = randomUUID(), holdPath = inspect + '/' + inspectionHold;
  const evidence = { quantity: 6, delivery: 'PHYSICAL-HOLD-1', label: '가명 격리 선반', note: '표지 손상 확인 대기' };
  assert.equal((await call(holdPath, evidence)).statusCode, 409);
  for (const kind of ['approve', 'dispatch'])
    assert.equal((await call(inst + '/steps/' + randomUUID(), { step: kind, note: '가명 검수 발주' })).statusCode, 200);
  const stockedBeforeHold = (await call(path + warehouse)).json().quantity;
  for (const cookie of [teacher, assistant]) {
    assert.equal((await call(holdPath, evidence, 'A', cookie)).statusCode, 403);
    assert.deepEqual((await call(inspect)).json().rows, []);
    assert.equal((await call(path + warehouse)).json().quantity, stockedBeforeHold);
  }
  const [recorded, repeated] = await Promise.all([call(holdPath, evidence), call(holdPath, evidence)]);
  assert.equal(recorded.statusCode, 200, recorded.body);
  assert.deepEqual(recorded.json(), repeated.json());
  const direct = { ...receive, order: inspectId, delivery: evidence.delivery, quantity: 1 };
  assert.equal((await call('movements/' + randomUUID(), direct)).statusCode, 409);
  assert.equal((await call('movements/' + randomUUID(), { ...direct, delivery: 'DIRECT-OVER', quantity: 5 })).statusCode, 409);
  assert.equal((await call(path + warehouse)).json().quantity, stockedBeforeHold);
  assert.equal((await call(inspect)).json().rows[0].status, 'held');
  assert.equal((await call(inspect, undefined, 'A', teacher)).statusCode, 403);
  assert.equal((await call(inspect, undefined, 'B')).statusCode, 404);
  assert.equal((await call(holdPath, { ...evidence, quantity: 5 })).statusCode, 409);
  const decisionBase = holdPath + '/results/';
  const approveBody = { status: 'accept', note: '가명 정상 판본' };
  const op = decisionBase + randomUUID();
  const heldBefore = (await call(inspect)).json();
  await head(inspect, admin, 200);
  await head(inspect, '', 401);
  await head(inspect, admin, 404, 'B');
  for (const cookie of [teacher, assistant]) {
    await head(inspect, cookie, 403);
    assert.equal((await call(op, approveBody, 'A', cookie)).statusCode, 403);
    assert.deepEqual((await call(inspect)).json(), heldBefore);
    assert.equal((await call(path + warehouse)).json().quantity, stockedBeforeHold);
  }
  const [acceptedHold, clash] = await Promise.all([call(op, approveBody), call(op, approveBody)]);
  assert.equal(acceptedHold.statusCode, 200, acceptedHold.body);
  assert.deepEqual(clash.json(), acceptedHold.json());
  assert.equal((await call(decisionBase + randomUUID(), approveBody)).statusCode, 409);
  assert.equal((await call(path + warehouse)).json().quantity, stockedBeforeHold + 6);

  const rejectedHold = randomUUID(), rejectedPath = inspect + '/' + rejectedHold;
  assert.equal((await call(rejectedPath, { ...evidence, delivery: 'PHYSICAL-HOLD-2', quantity: 4 })).statusCode, 200);
  const rejectedResult = rejectedPath + '/results/' + randomUUID();
  const rejectBody = { status: 'return', note: '가명 불합격 실물 반송 완료', shipment: 'RETURN-HOLD-01' };
  const rejectBefore = (await call(inspect)).json();
  assert.equal((await call(rejectedResult, rejectBody, 'A', assistant)).statusCode, 403);
  assert.deepEqual((await call(inspect)).json(), rejectBefore);
  assert.equal((await call(path + warehouse)).json().quantity, stockedBeforeHold + 6);
  const returnedHold = await call(rejectedResult, rejectBody);
  assert.equal(returnedHold.statusCode, 200, returnedHold.body);
  assert.deepEqual((await call(rejectedResult, rejectBody)).json(), returnedHold.json());
  assert.equal((await call(path + warehouse)).json().quantity, stockedBeforeHold + 6);
  assert.equal((await call('movements/' + randomUUID(), { ...direct, delivery: 'PHYSICAL-HOLD-2', quantity: 4 })).statusCode, 409);
  const replacement = await call('movements/' + randomUUID(), { ...direct, delivery: 'REPLACEMENT', quantity: 4 });
  assert.equal(replacement.statusCode, 200, replacement.body);
  assert.equal((await call(path + warehouse)).json().quantity, stockedBeforeHold + 10);
  const afterInspection = (await call(inspect)).json().rows;
  assert.equal(afterInspection.find((r: { id: string }) => r.id === rejectedHold).shipmentReference, 'RETURN-HOLD-01');
  assert.equal(afterInspection.find((r: { id: string }) => r.id === inspectionHold).status, 'accept');
  assert.deepEqual(documentsOnly((await finance()).json()), documentsOnly(payableBeforeReturn.json()));

  const stockInA = (await call(path + warehouse)).json();
  const movementInA = (await call(receivePath)).json();
  assert.equal((await call(warehousePath, storage, 'B')).statusCode, 200);
  assert.equal((await call(path + warehouse, undefined, 'B')).json().quantity, 0);
  const receiveInB = { ...receive, quantity: 17, reason: '가명 학원 B 입고' };
  const added = await call(receivePath, receiveInB, 'B');
  assert.equal(added.statusCode, 200, added.body);
  assert.deepEqual(added.json().lines.map((line: { delta: number }) => line.delta), [17]);
  assert.equal((await call(path + warehouse, undefined, 'B')).json().quantity, 17);
  assert.equal((await call(receivePath, undefined, 'B', assistant)).statusCode, 403);
  assert.deepEqual((await call(path + warehouse)).json(), stockInA);
  assert.deepEqual((await call(receivePath)).json(), movementInA);
});
