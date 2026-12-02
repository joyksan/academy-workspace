import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';

export async function restoreStudentRegister({ desk, teacher, prepare }) {
  const base = '/api/school/B/student-register',
    src = base + '/students/S4',
    scope = { classId: 'C3', subject: '영어', day: '2026-11-30' };
  const query = () => desk('GET', base + '/preview?' + new URLSearchParams(scope));
  if (prepare) {
    const student = await desk('GET', src);
    const profile = {
      registrationNumber: '복원-가명4',
      address: '가명시 남쪽길 5',
      phone: '010-0000-0044',
      periods: [{ admittedOn: '2026-09-01', leftOn: null }],
      subjects: student.enrollments.map((e) => ({
        classId: e.classId,
        startsOn: e.startsOn,
        subjects: ['영어'],
      })),
    };
    for (const version of [0, 1]) {
      if (version === 1) {
        profile.address = '가명시 남쪽길 15';
        profile.periods[0].leftOn = '2026-11-29';
      }
      await desk('PUT', src + '/commands/' + randomUUID(), {
        expected: version,
        reason: '가명 원본 대조',
        profile,
      });
      const p = await query();
      await desk('PUT', base + '/issues/commands/' + randomUUID(), {
        ...scope,
        digest: p.digest,
        expected: version,
        reason: version ? '퇴원일 정정' : '원본 대조',
      });
    }
  }
  const preview = await query(),
    issues = [];
  assert.deepEqual(
    preview.issues.map((i) => i.version),
    [2, 1],
  );
  for (const i of preview.issues) {
    const issue = await desk('GET', base + '/issues/' + i.id);
    const pdf = await desk('GET', base + '/issues/' + i.id + '/pdf');
    assert.equal(Buffer.from(pdf).subarray(0, 5).toString(), '%PDF-');
    issues.push({ issue, pdf: createHash('sha256').update(pdf).digest('hex') });
    await desk('GET', '/api/school/A/student-register/issues/' + i.id, undefined, 404);
    await teacher('GET', base + '/issues/' + i.id + '/pdf', undefined, 403);
  }
  assert.equal(issues[0].issue.snapshot.rows[0].leftOn, '2026-11-29');
  assert.equal(issues[1].issue.snapshot.rows[0].leftOn, null);
  assert.notEqual(issues[0].pdf, issues[1].pdf);
  return { preview, issues };
}
