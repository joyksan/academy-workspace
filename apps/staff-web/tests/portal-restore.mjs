import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { authPool, staffAuth } from '../dist/server/identity.js';
import { seoulDay } from '../dist/shared/school.js';
import { createHash } from 'node:crypto';

const account = {
  email: 'guardian-' + randomUUID() + '@academy.example',
  password: randomBytes(24).toString('hex'),
};
export async function portalRestore({ web, ownerUrl, desk, student, invoice, prepare }) {
  const database = new URL(ownerUrl);
  assert.match(
    database.pathname,
    prepare ? /^\/staff_check_[a-f0-9]{16}$/ : /^\/staff_restore_[a-f0-9]{16}$/,
  );
  if (prepare) {
    const pool = authPool(database.href);
    try {
      await staffAuth(pool, true).api.signUpEmail({
        body: { ...account, name: '복원 시험 보호자' },
      });
    } finally {
      await pool.end();
    }
    const link = await desk('PUT', '/api/school/A/portal-accounts/G1', {
      email: account.email,
      expected: null,
    });
    assert.ok(link.linked);
  }
  const origin = process.env.STAFF_ORIGIN;
  const login = await web.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers: { origin },
    payload: account,
  });
  assert.equal(login.statusCode, 200);
  const cookie = login.cookies.map((c) => c.name + '=' + c.value).join('; ');
  const read = (url) => web.inject({ method: 'GET', url, headers: { origin, cookie } });
  const json = async (url) => {
    const result = await read(url);
    assert.equal(result.statusCode, 200, result.body.slice(0, 200));
    return result.json();
  };
  const base = '/api/portal/A/children/' + encodeURIComponent(student),
    staff = '/api/school/A/learning/students/' + encodeURIComponent(student) + '/reports';
  const children = await json('/api/portal/children');
  assert.ok(
    children.some((c) => c.org === 'A' && c.student === student && c.learning && c.billing),
  );
  const household = await json(base);
  assert.deepEqual(household.reports.map((r) => r.period + r.version).sort(), ['month1', 'week2']);
  const live = household.reports.find((r) => r.period === 'week');
  const monthly = household.reports.find((r) => r.period === 'month');
  const monthReport = await json(base + '/reports/' + monthly.id);
  assert.deepEqual(monthReport.snapshot, (await desk('GET', staff + '/' + monthly.id)).snapshot);
  const report = await json(base + '/reports/' + live.id);
  const employeeRecord = await desk('GET', staff + '/' + live.id);
  assert.deepEqual(report.snapshot, employeeRecord.snapshot);
  assert.equal(
    report.snapshot.items.find((i) => i.title === '복원 독해 평가').evidence.questions[0].answer,
    'correct',
  );
  assert.equal(
    report.snapshot.items.find((i) => i.title === '복원 문장 과제').evidence.check,
    'requested',
  );
  assert.ok(!JSON.stringify(report).includes('가명 비공개'));
  const versions = await desk('GET', staff),
    withdrawn = versions.find((r) => r.withdrawnAt);
  assert.ok(withdrawn);
  assert.equal((await read(base + '/reports/' + withdrawn.id)).statusCode, 404);
  assert.equal((await read(base + '/reports/' + withdrawn.id + '/pdf')).statusCode, 404);
  assert.equal(
    (await read(base + '/reports/' + live.id + '/pdf')).rawPayload.subarray(0, 4).toString(),
    '%PDF',
  );
  const bill = await json(base + '/invoices/' + invoice);
  assert.equal(bill.id, invoice);
  assert.equal(bill.amount, 100000);
  assert.equal(bill.settled, true);
  const month=seoulDay().slice(0,7), certificates=base+'/certificates';
  if(prepare) {
    const issued=await web.inject({method:'PUT',url:certificates+'/commands/'+randomUUID(),headers:{origin,cookie},payload:{month}});
    assert.equal(issued.statusCode,200,issued.body);
  }
  const history=await json(certificates+'?month='+month);
  assert.equal(Number(history[0].total),70000);
  const pdf=await read(certificates+'/'+history[0].id+'/pdf');assert.equal(pdf.statusCode,200);
  const certificateHash=createHash('sha256').update(pdf.rawPayload).digest('hex');
  assert.equal((await read(base.replace('/A/', '/B/') + '/invoices/' + invoice)).statusCode, 404);
  return { children, household, report, monthReport, bill, history, certificateHash };
}
