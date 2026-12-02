import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';

const expense = randomUUID(),
  leave = randomUUID(),
  attendance = randomUUID(),
  contract = randomUUID(),
  grant = randomUUID();
const month = '2037-06',
  day = month + '-12',
  base = '/api/school/A/personnel',
  settle = '/api/school/A/settlements';
export async function personnelRestore({ desk, teacher, prepare }) {
  const outcome = { reason: '가명 원본 대조', status: 'approved', version: 1 };
  if (prepare) {
    const document = await PDFDocument.create();
    document.addPage([100, 100]);
    const file = { name: '가명 지출.pdf', data: Buffer.from(await document.save()).toString('base64') };
    const input = { day, reviewer: 'M1', reason: '가명 근무' };
    await desk('PUT', base + '/grants/' + grant, {
      employee: 'T1',
      starts: month + '-01',
      ends: month + '-30',
      days: 2,
      reason: '가명 협의',
    });
    await teacher('PUT', base + '/requests/' + leave, { ...input, kind: 'leave', ends: day });
    await desk('PUT', base + '/requests/' + leave + '/decisions/' + randomUUID(), outcome);
    await teacher('PUT', base + '/requests/' + expense, {
      ...input,
      kind: 'expense',
      category: '수업 교구',
      items: [{ label: '교구', amount: 14000 }],
      file,
    });
    await desk('PUT', base + '/requests/' + expense + '/decisions/' + randomUUID(), {
      ...outcome,
      accepted: [12000],
    });
    await teacher('PUT', base + '/requests/' + attendance, {
      ...input,
      kind: 'attendance',
      day: month + '-13',
      start: '13:00',
      end: '17:00',
    });
    await desk('PUT', base + '/requests/' + attendance + '/decisions/' + randomUUID(), {
      ...outcome,
      month,
      adjustment: 7000,
    });
    await desk('PUT', settle + '/contracts/' + contract, {
      teacher: 'T1',
      startsOn: month + '-01',
      endsOn: month + '-30',
      base: 50000,
      baseDay: 15,
      rate: 0,
      perStudent: 300,
      classIds: ['C1'],
      reason: '복원용 인당 계약',
    });
    const draft = await desk('GET', settle + '/periods/' + month);
    await desk('PUT', settle + '/periods/' + month + '/estimate', { digest: draft.digest });
    await desk('PUT', settle + '/periods/' + month + '/close', { digest: draft.digest });
  }
  const board = await teacher('GET', base + '?day=' + day);
  const claim = await teacher('GET', base + '/requests/' + expense);
  const evidence = await desk('GET', base + '/requests/' + expense + '/evidence');
  const mine = await teacher('GET', settle + '/mine/' + month),
    period = await desk('GET', settle + '/periods/' + month);
  assert.equal(board.grants[0].days - board.grants[0].used, 1);
  assert.deepEqual(claim.decision.accepted, [12000]);
  assert.equal(mine.statement.total, 57000 + 300 * period.report.units.length);
  assert.equal(mine.statement.total, mine.estimate.statement.total);
  assert.equal(mine.statement.lines.filter((l) => l.label === '승인 근태 조정')[0].amount, 7000);
  await desk('GET', '/api/school/B/personnel/requests/' + expense, undefined, 404);
  return {
    expense,
    board,
    claim,
    evidenceHash: createHash('sha256').update(evidence).digest('hex'),
    mine,
    period,
  };
}
