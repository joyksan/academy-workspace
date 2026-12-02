import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
const from = '2024-07-01',
  to = '2024-07-31',
  base = '/api/school/A/operating-registers';
const expense = randomUUID(),
  issue = randomUUID(),
  receipt = randomUUID(),
  sourceCommand = randomUUID();
const getPreview = (desk, kind, campus = '') =>
  desk('GET', base + '/' + kind + '/preview?' + new URLSearchParams({ from, to, campus }));
async function verifyRegisters({ desk, teacher, prepare }) {
  if (prepare) {
    await desk('PUT', '/api/school/A/finance-ledger/expenses/' + expense, {
      day: from,
      label: '장부 복원 현금 지출',
      evidence: '가명 복원 증빙',
      amount: 11000,
      campus: '본관',
      subject: '독해',
    });
    await desk('PUT', '/api/school/A/finance-ledger/expenses/' + randomUUID(), {
      day: from,
      label: '별관 복원 현금 지출',
      evidence: '별관 복원 증빙',
      amount: 2300,
      campus: '별관',
      subject: '문법',
    });
    const path = '/api/school/A/students/S2/billing/' + receipt;
    await desk('PUT', path, { title: '장부 복원 수강료', amount: 47000, guardian: 'G1' });
    await desk('PUT', path + '/operations/' + randomUUID(), {
      kind: 'receipt',
      amount: 47000,
      method: 'bank',
      businessDay: from,
    });
    const source = (await getPreview(desk, 'receipts')).snapshot.rows.find(
      (r) => JSON.parse(r.source)[0] === receipt,
    ).source;
    await desk('PUT', base + '/sources/receipts/' + sourceCommand, {
      source,
      expected: 0,
      reason: '복원용 확인',
      data: {
        serial: 'RE-47',
        registration: '가명-47',
        payer: '가명 납부자',
        birth: '1984-01-03',
        subject: '독해',
        start: from,
        end: to,
        issuer: '가명 학원',
        tuition: '47000',
      },
    });
    const staff = await getPreview(desk, 'staff');
    for (const row of staff.snapshot.rows.filter((r) => r.missing.length))
      await desk('PUT', base + '/sources/staff/' + randomUUID(), {
        source: row.source,
        expected: row.version,
        reason: '복원용 인사 원본',
        data: {
          ...row.data,
          name: row.name,
          serial: row.source,
          campus: row.data.employee === 'T1' ? '별관' : '본관',
          campusEffective: from,
          position: '가명 직명',
          birth: '1980-01-01',
          address: '가명 주소',
          phone: '가명 번호',
          school: '가명 학교',
          duty: '가명 업무',
          hired: from,
          left: row.data.employee === 'T1' ? '2024-07-15' : '',
        },
      });
    for (const [kind, campus] of [
      ['cash', ''],
      ['receipts', ''],
      ['staff', ''],
      ['cash', '본관'],
      ['cash', '별관'],
      ['staff', '본관'],
      ['staff', '별관'],
    ]) {
      const p = await getPreview(desk, kind, campus);
      await desk(
        'PUT',
        base + '/' + kind + '/issues/' + (kind === 'cash' && !campus ? issue : randomUUID()),
        {
          from,
          to,
          campus,
          expected: p.issues[0]?.version ?? 0,
          digest: p.digest,
          reason: '가명 점검 자료',
        },
      );
    }
  }
  const result = {};
  for (const [kind, campus] of [
    ['cash', ''],
    ['receipts', ''],
    ['staff', ''],
    ['cash', '본관'],
    ['cash', '별관'],
    ['staff', '본관'],
    ['staff', '별관'],
  ]) {
    const p = await getPreview(desk, kind, campus),
      id = p.issues[0].id;
    const bytes = await desk(
      'GET',
      base + '/' + kind + '/issues/' + id + '/pdf?' + new URLSearchParams({ campus }),
    );
    result[[kind, campus].filter(Boolean).join('/')] = {
      preview: p,
      hash: createHash('sha256').update(bytes).digest('hex'),
    };
  }
  assert.ok(result.cash.preview.snapshot.summary.includes('수입 47000원 · 지출 13300원'));
  assert.ok(result['cash/본관'].preview.snapshot.summary.includes('수입 0원 · 지출 11000원'));
  assert.ok(result['cash/별관'].preview.snapshot.summary.includes('수입 0원 · 지출 2300원'));
  assert.ok(result['staff/별관'].preview.snapshot.rows.every((r) => r.data.employee === 'T1'));
  assert.notEqual(result['cash/본관'].hash, result['cash/별관'].hash);
  assert.ok(result.staff.preview.snapshot.rows.some((r) => r.data.left === '2024-07-15'));
  await teacher('GET', base + '/options', undefined, 403);
  return result;
}

export async function operatingRegistersRestore(args) {
  const previous = process.env.STAFF_PG_MODE;
  try {
    process.env.STAFF_PG_MODE = 'manual';
    return await verifyRegisters(args);
  } finally {
    if (previous === undefined) delete process.env.STAFF_PG_MODE;
    else process.env.STAFF_PG_MODE = previous;
  }
}
