import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planStockMovement, type StockMovement } from '../shared/textbook-stock.ts';

test('교재 수불은 실물 증감만 적용하고 실사는 기준 시각 이후 수불을 보존한다', () => {
  const balances = new Map([['main', 0], ['annex', 0]]);
  function apply(move: StockMovement) {
    const result = planStockMovement(move, balances);
    assert.ok('lines' in result);
    for (const line of result.lines) balances.set(line.warehouse, line.remaining);
    return result.lines;
  }
  apply({ kind: 'receive', warehouse: 'main', quantity: 20 });
  apply({ kind: 'issue', warehouse: 'main', quantity: 18 });
  apply({ kind: 'student-return', warehouse: 'main', quantity: 2 });
  assert.equal(balances.get('main'), 4);
  apply({ kind: 'transfer', warehouse: 'main', destination: 'annex', quantity: 3 });
  assert.deepEqual([...balances.values()], [1, 3]);
  assert.deepEqual(planStockMovement({ kind: 'issue', warehouse: 'main', quantity: 2 }, balances), { error: 'insufficient' });
  assert.deepEqual([...balances.values()], [1, 3]);
  assert.deepEqual(planStockMovement({ kind: 'transfer', warehouse: 'main', destination: 'main', quantity: 1 }, balances), { error: 'warehouse' });
  assert.deepEqual(planStockMovement({ kind: 'receive', warehouse: 'main', quantity: 0.5 }, balances), { error: 'quantity' });
  assert.deepEqual(
    planStockMovement({ kind: 'count', warehouse: 'main', atCutoff: 20, counted: 18 }, new Map([['main', 19]])),
    { lines: [{ warehouse: 'main', delta: -2, remaining: 17 }] },
  );
});
