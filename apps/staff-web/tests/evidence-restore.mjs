import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { authPool, staffAuth } from '../dist/server/identity.js';
import { PDFDocument } from 'pdf-lib';
const participant = {
  email: 'evidence-chain-' + randomUUID() + '@academy.example',
  password: randomBytes(24).toString('hex'),
};
const fileCase = randomUUID(),
  decision = randomUUID(),
  code = randomUUID();
export async function evidenceRestore({
  web,
  ownerUrl,
  desk,
  student,
  inquiry,
  examSession,
  invoice,
  prepare,
}) {
  const db = new URL(ownerUrl);
  assert.match(
    db.pathname,
    prepare ? /^\/staff_check_[0-9a-f]{16}$/ : /^\/staff_restore_[0-9a-f]{16}$/,
  );
  const staff = '/api/school/A',
    evidence = staff + '/evidence/cases/' + fileCase,
    external = '/api/portal/evidence/student/A/' + fileCase;
  if (prepare) {
    const pool = authPool(ownerUrl);
    try {
      await staffAuth(pool, true).api.signUpEmail({
        body: { name: '연속 복원 학생', ...participant },
      });
    } finally {
      await pool.end();
    }
    await desk('PUT', staff + '/academic-requests/students/' + student + '/link', {
      expected: null,
      email: participant.email,
      code,
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    });
  }
  const origin = process.env.STAFF_ORIGIN;
  const login = await web.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers: { origin },
    payload: participant,
  });
  assert.equal(login.statusCode, 200);
  const cookie = login.cookies.map((c) => c.name + '=' + c.value).join('; ');
  async function call(method, url, payload, status = 200) {
    if (url.startsWith('/api/portal/evidence/') || url.startsWith('/api/portal/exam-results/')) {
      const link = new URL(url, 'http://localhost');
      link.searchParams.set('org', 'A');
      link.searchParams.set('student', student);
      url = link.pathname + link.search;
    }
    const r = await web.inject({ method, url, payload, headers: { origin, cookie } });
    assert.equal(r.statusCode, status, r.body.slice(0, 200));
    return r;
  }
  if (prepare) {
    await call('POST', '/api/portal/academic/claim', { code });
    await desk('PUT', evidence, {
      kind: 'scholarship',
      inquiry,
      title: '가명 장학 성적표',
      requiredForm: '공식 발행본',
      channel: 'either',
      reviewer: 'M1',
      due: '2026-11-30',
      keepUntil: null,
    });
    await desk('PUT', evidence + '/account', {
      email: participant.email,
      role: 'student',
      allowed: true,
      expected: 0,
    });
    for (const [expected, label] of [
      [0, '초판'],
      [2, '보완판'],
    ]) {
      const pdf = await PDFDocument.create();
      pdf.addPage().drawText('Synthetic evidence ' + expected);
      await call('PUT', external + '/revisions', {
        action: 'upload',
        command: randomUUID(),
        expected,
        name: label + '.pdf',
        data: Buffer.from(await pdf.save()).toString('base64'),
        note: label,
      });
      if (expected === 0)
        await desk('PUT', evidence + '/revisions', {
          action: 'supplement',
          command: randomUUID(),
          expected: 1,
          note: '발행판을 확인하세요.',
          due: '2026-12-05',
        });
    }
    await desk('PUT', evidence + '/revisions', {
      action: 'verify',
      expected: 3,
      note: '발행판 확인',
      command: randomUUID(),
    });
    await desk('PUT', evidence + '/decisions/' + decision, {
      expected: 0,
      basis: 4,
      policy: '가명 정책 1판',
      state: 'approved',
      invoice,
      startsOn: '2026-11-01',
      endsOn: '2026-11-30',
      note: '가명 장학 선정',
      command: randomUUID(),
    });
    const exam = await desk('GET', staff + '/level-tests/sessions/' + examSession);
    const record = exam.rows.find((r) => r.inquiryId === inquiry);
    assert.equal(record.status, 'graded');
    await desk(
      'PUT',
      staff + '/exam-access/' + examSession + '/releases/' + inquiry + '/' + randomUUID(),
      {
        email: participant.email,
        role: 'student',
        source: record.version,
        expected: 0,
        allowed: true,
        sections: ['독해'],
      },
    );
  }
  const detail = (await call('GET', external)).json();
  assert.deepEqual(
    detail.history.map((r) => r.state),
    ['verified', 'submitted', 'supplement', 'submitted'],
  );
  const file = (await call('GET', external + '/files/' + detail.row.file)).rawPayload;
  assert.equal(file.subarray(0, 4).toString(), '%PDF');
  await call(
    'GET',
    external.replace('/student/A/', '/student/B/') + '/files/' + detail.row.file,
    undefined,
    404,
  );
  const handoff = (await desk('GET', staff + '/evidence/handoffs')).filter(
    (d) => d.decision === decision,
  );
  assert.equal(handoff.length, 1);
  assert.equal(handoff[0].basis, 4);
  assert.equal(handoff[0].invoice, invoice);
  assert.equal(handoff[0].needsReview, false);
  const scores = (await call('GET', '/api/portal/exam-results/student')).json();
  assert.equal(scores.length, 1);
  assert.deepEqual(scores[0].scores, { 독해: 16 });
  return { detail, digest: createHash('sha256').update(file).digest('hex'), handoff, scores };
}
