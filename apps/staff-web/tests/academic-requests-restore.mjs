import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { authPool, staffAuth } from '../dist/server/identity.js';

const account = {
  email: 'academic-restore-' + randomUUID() + '@academy.example',
  password: randomBytes(24).toString('hex'),
};
const request = randomUUID(),
  code = randomUUID();
export async function academicRequestsRestore({ web, ownerUrl, desk, student, prepare }) {
  const db = new URL(ownerUrl);
  assert.match(
    db.pathname,
    prepare ? /^\/staff_check_[0-9a-f]{16}$/ : /^\/staff_restore_[0-9a-f]{16}$/,
  );
  const staff = '/api/school/A/academic-requests',
    target = staff + '/students/' + encodeURIComponent(student);
  if (prepare) {
    const pool = authPool(ownerUrl);
    try {
      await staffAuth(pool, true).api.signUpEmail({
        body: { name: '학사 신청 복원 학생', ...account },
      });
    } finally {
      await pool.end();
    }
    await desk('PUT', target + '/link', {
      email: account.email,
      code,
      expected: null,
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
    });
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
  async function call(method, url, payload, status = 200) {
    const response = await web.inject({ method, url, payload, headers: { origin, cookie } });
    assert.equal(response.statusCode, status, response.body.slice(0, 240));
    return response.json();
  }
  const portal = '/api/portal/academic/student/A/' + encodeURIComponent(student) + '/requests';
  if (prepare) {
    await call('POST', '/api/portal/academic/claim', { code });
    await call('PUT', portal + '/' + request, {
      action: 'submit',
      expected: 0,
      kind: 'consultation',
      day: '2026-11-25',
      reason: '복원 상담 신청',
      command: randomUUID(),
    });
    await desk('PUT', target + '/requests/' + request, {
      action: 'process',
      expected: 1,
      state: 'completed',
      result: '상담 담당 인계',
      command: randomUUID(),
    });
  }
  const profiles = await call('GET', '/api/portal/academic/profiles/student');
  assert.deepEqual(
    profiles.map((p) => [p.org, p.student]),
    [['A', student]],
  );
  const rows = await call('GET', portal);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].version, 2);
  assert.equal(rows[0].state, 'completed');
  assert.equal(Object.hasOwn(rows[0], 'consultation'), false);
  await call('GET', portal.replace('/student/A/', '/student/B/'), undefined, 404);
  await call('POST', '/api/portal/academic/claim', { code }, 404);
  const history = await desk('GET', staff + '/' + request + '/history');
  assert.deepEqual(
    history.map((h) => h.revision),
    [2, 1],
  );
  const reportPath = portal.replace(/requests$/, 'reports');
  const reports = await call('GET', reportPath);
  const release = reports.find((r) => r.period === 'week');
  assert.equal(release.version, 2);
  const published = await call('GET', reportPath + '/' + release.id);
  assert.equal(
    published.snapshot.items.find((i) => i.title === '복원 독해 평가').evidence.questions[0].answer,
    'correct',
  );
  assert.ok(!JSON.stringify(published).includes('가명 비공개'));
  const pdf = await web.inject({
    method: 'GET',
    url: reportPath + '/' + release.id + '/pdf',
    headers: { origin, cookie },
  });
  assert.equal(pdf.statusCode, 200);
  assert.equal(pdf.rawPayload.subarray(0, 4).toString(), '%PDF');
  const withdrawn = (
    await desk('GET', '/api/school/A/learning/students/' + encodeURIComponent(student) + '/reports')
  ).find((r) => r.withdrawnAt);
  await call('GET', reportPath + '/' + withdrawn.id, undefined, 404);
  await call('GET', reportPath + '/' + withdrawn.id + '/pdf', undefined, 404);
  return { profiles, rows, history, published };
}
