import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { seoulDay } from '../dist/shared/school.js';

const contract = randomUUID(),
  extra = randomUUID(),
  allocation = randomUUID();

// Uses the existing 100,000 receipt and 30,000 refund created by restore.mjs.
export async function settlementRestore({ desk, teacher, invoice, prepare }) {
  const month = seoulDay().slice(0, 7),
    path = '/api/school/A/settlements',
    period = path + '/periods/' + month;
  const last = new Date(month + '-01T12:00:00Z');
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  if (prepare) {
    await desk('PUT', path + '/contracts/' + contract, {
      teacher: 'T1',
      startsOn: '2026-09-01',
      endsOn: last.toISOString().slice(0, 10),
      base: 50000,
      baseDay: 31,
      rate: 4000,
      reason: '복원 시험 계약',
    });
    await desk('PUT', path + '/sources/' + invoice + '/allocations/' + allocation, {
      contract,
      classId: 'C1',
      enrollmentStart: '2026-09-01',
      serviceFrom: '2026-10-01',
      serviceTo: '2026-10-31',
      amount: 100000,
      version: 0,
      reason: '복원 시험 당시 담당 수업 확인',
    });
    await desk('PUT', period + '/extras/' + extra, {
      teacher: 'T1',
      label: '보강 수당',
      amount: 10000,
      reason: '복원 시험 보강',
    });
    const draft = await desk('GET', period);
    await desk('PUT', period + '/close', { digest: draft.digest });
  }
  const record = await desk('GET', period),
    self = await teacher('GET', path + '/mine/' + month);
  assert.equal(record.closed, true);
  assert.equal(record.report.ledger, 70000);
  assert.equal(record.report.attributed, 70000);
  assert.equal(self.statement.total, 88000);
  assert.equal(self.statement.lines.filter((l) => l.kind === 'refund').length, 1);
  assert.equal((await desk('GET', '/api/school/B/settlements/periods/' + month)).report.statements.length, 0);
  return { record, self };
}
