import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function restoreRatePolicy({ desk, teacher, prepare }) {
  const base = '/api/school/B/rate-policy',
    cycle = '2027-03-01',
    title = '가명 복원 독해 월 원비';
  const view = () => desk('GET', base + '?cycle=' + cycle + '&asOf=2027-04-01');
  if (prepare) {
    await desk('PUT', base + '/policies/' + randomUUID() + '/' + randomUUID(), {
      expected: 0,
      classId: 'C3',
      item: title,
      settings: {
        from: cycle,
        until: null,
        unit: 'month',
        amount: 120000,
        basisDay: 1,
        dueDay: 10,
        credit: true,
        scheduled: false,
        retroactive: false,
        rules: [],
      },
    });
    await desk('PUT', base + '/credits/' + randomUUID(), {
      student: 'S4',
      amount: 5000,
      source: '복원-가명-03',
      reason: '원거래 대조',
    });
    const row = (await view()).rows.find((r) => r.title === title && r.student === 'S4');
    const body = {
      cycle,
      rows: [
        {
          item: row.item,
          student: row.student,
          startsOn: row.startsOn,
          guardian: row.payers[0].id,
          digest: row.digest,
        },
      ],
    };
    const first = await desk('PUT', base + '/issues', body),
      duplicate = await desk('PUT', base + '/issues', body);
    assert.deepEqual(first, duplicate);
  }
  const data = await view(),
    row = data.rows.find((r) => r.title === title && r.student === 'S4');
  assert.deepEqual([row.gross, row.credit, row.net], [120000, 5000, 115000]);
  const source = await desk('GET', base + '/origin/' + row.occurrence);
  assert.equal(source.snapshot.credits[0].source, 'desk:복원-가명-03');
  await teacher('GET', base, undefined, 403);
  return { row, source, arrear: data.arrears.find((a) => a.invoice === row.invoice) };
}
