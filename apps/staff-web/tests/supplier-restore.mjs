import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const commands = Array.from({ length: 5 }, () => randomUUID());
const root = '/api/school/A/finance-ledger',
  day = '2019-03-11',
  document = '가명 총판 0311';
export async function supplierRestore({ desk, teacher, prepare }) {
  const bill = {
    kind: 'open',
    supplier: '가명 복원 거래처',
    reference: document,
    reason: '발주·입고 명세 대조',
    day,
    due: day,
    terms: 'received',
    items: [{ name: '가명 교재', ordered: 100, received: 80, billed: 100, price: 1000 }],
  };
  if (prepare) {
    const { id } = await desk('PUT', root + '/supplier-commands/' + commands[0], bill);
    await desk('PUT', root + '/supplier-commands/' + commands[1], {
      bill: id,
      kind: 'pay',
      expected: 1,
      day,
      reference: '가명 이체 0311',
      reason: '검수량 지급',
      amount: 80000,
    });
    await desk('PUT', root + '/expenses/' + commands[2], {
      day,
      label: '귀속 미확인 비용',
      amount: 1500,
      evidence: '가명 비용 0311',
    });
    const source = 'supplier-bill/' + id;
    const voucher = await desk('PUT', root + '/vouchers/commands/' + commands[3], {
      source,
      kind: '계산서',
      state: 'requested',
      provider: '가명 세무 공급자',
      requestRef: document,
      reason: '요청 번호 확인',
      expected: 0,
    });
    await desk('PUT', root + '/vouchers/commands/' + commands[4], {
      source,
      id: voucher.id,
      expected: 1,
      state: 'issued',
      resultRef: '가명 발급 0311',
      reason: '결과서 확인',
    });
  }
  const id = (await desk('GET', root + '/suppliers')).find((b) => b.document === document).id;
  const detail = await desk('GET', root + '/suppliers/' + id);
  const vouchers = await desk(
    'GET',
    root + '/vouchers?source=' + encodeURIComponent('supplier-bill/' + id),
  );
  const cash = await desk('GET', root + '/periods/2019-03'),
    accrual = await desk('GET', root + '/accruals/2019-03');
  assert.equal(detail.bill.state.paid, 80000);
  assert.deepEqual(
    vouchers.map((v) => v.state),
    ['issued', 'requested'],
  );
  assert.equal(cash.expense, 81500);
  assert.equal(accrual.purchases, 100000);
  await teacher('GET', root + '/suppliers/' + id, undefined, 403);
  return { detail, vouchers, cash, accrual };
}
