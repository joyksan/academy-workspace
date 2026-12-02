import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const ids = Object.fromEntries(
  ['receipt', 'one', 'two', 'card', 'line', 'refund', 'payout'].map((k) => [k, randomUUID()]),
);
export async function restoreBankReconciliation({ desk, teacher, prepare }) {
  const base = '/api/school/A/bank-reconciliation',
    invoices = '/api/school/A/students/S2/billing',
    day = '2025-07-05';
  const put = (b, id = randomUUID()) => desk('PUT', base + '/commands/' + id, b);
  if (prepare) {
    const old = process.env.STAFF_PG_MODE;
    process.env.STAFF_PG_MODE = 'manual';
    try {
      const settings = await desk('GET', '/api/school/A/billing/methods');
      if (!settings.methods.includes('terminal') || !settings.methods.includes('bank'))
        await desk('PUT', '/api/school/A/billing/methods', {
          version: settings.version,
          methods: [...new Set([...settings.methods, 'terminal', 'bank'])],
        });
      for (const [id, amount] of [
        [ids.one, 100000],
        [ids.two, 50000],
        [ids.card, 105000],
      ])
        await desk('PUT', invoices + '/' + id, {
          guardian: 'G1',
          title: '복원 수강료 ' + id.slice(0, 8),
          amount,
        });
      await put(
        {
          kind: 'receipt',
          account: '복원 계좌',
          reference: '원 입금 B4',
          day,
          payer: '가명 납부자',
          amount: 150000,
        },
        ids.receipt,
      );
      await put({
        kind: 'allocate',
        receipt: ids.receipt,
        items: [
          { invoice: ids.one, amount: 100000 },
          { invoice: ids.two, amount: 30000 },
        ],
        day,
        reason: '청구 근거 확인',
      });
      await desk('PUT', invoices + '/' + ids.card + '/operations/' + randomUUID(), {
        kind: 'receipt',
        method: 'terminal',
        amount: 105000,
        businessDay: day,
        evidence: '카드전표-복원',
      });
      await put(
        {
          kind: 'line',
          channel: 'terminal',
          merchant: '복원 가맹점',
          issuer: '가명 카드',
          reference: '원전표-복원',
          orderId: ids.card,
          tradeDay: day,
          dueDay: '2025-07-08',
          gross: 105000,
          fee: 2000,
          net: 103000,
        },
        ids.line,
      );
      await put(
        {
          kind: 'receipt',
          purpose: 'settlement',
          account: '가명 가맹점 계좌',
          reference: '가명 입금 명세',
          day: '2025-07-08',
          payer: '가명 가맹점',
          amount: 103000,
        },
        ids.payout,
      );
      await put({
        kind: 'match',
        bankReceipt: ids.payout,
        line: ids.line,
        invoice: ids.card,
        entry: 'receipt',
        day: '2025-07-08',
        bankReference: '가명 입금 명세',
        actual: 103000,
        reason: '수납·입금 대조',
      });
      await put(
        {
          kind: 'request',
          invoice: ids.card,
          approver: 'M1',
          payment: {
            kind: 'refund',
            amount: 10000,
            method: 'terminal',
            businessDay: '2025-08-01',
            reason: '부분 환불 근거',
          },
        },
        ids.refund,
      );
      await put({ kind: 'decide', request: ids.refund, allowed: true, reason: '환불 근거 확인' });
      await desk('PUT', base + '/refunds/' + ids.refund + '/execute', {});
    } finally {
      process.env.STAFF_PG_MODE = old;
    }
  }
  const data = await desk('GET', base);
  await teacher('GET', base, undefined, 403);
  const receipt = data.receipts.find((r) => r.id === ids.receipt),
    allocations = data.allocations.filter((a) => a.receipt === ids.receipt),
    line = data.lines.find((l) => l.id === ids.line),
    refund = data.requests.find((r) => r.id === ids.refund);
  assert.equal(receipt.remaining, 20000);
  assert.equal(
    allocations.reduce((s, a) => s + a.amount, 0),
    130000,
  );
  const payout = data.receipts.find((r) => r.id === ids.payout);
  assert.equal(payout.remaining, 0);
  assert.equal(line.bankReceipt, ids.payout);
  assert.equal(line.actual, 103000);
  assert.equal(line.confirmed, true);
  assert.equal(refund.state, 'done');
  assert.equal(refund.snapshot.received, 105000);
  const invoicesRead = data.invoices.filter((i) => [ids.one, ids.two, ids.card].includes(i.id));
  assert.equal(invoicesRead.find((i) => i.id === ids.two).received, 30000);
  return { receipt, allocations, payout, line, refund, invoices: invoicesRead };
}
