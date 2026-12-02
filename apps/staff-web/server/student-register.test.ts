import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { PDFDocument } from 'pdf-lib';
import { registerPdf } from './register-pdf.ts';
import type { RegisterPreview, RegisterProfile } from '../shared/student-register.ts';
import { buildServer } from './api.ts';
import { authPool } from './identity.ts';

test('기준일 수강생 대장의 원본·입퇴원 효력·발급판·개인정보 출력 권한', async (t) => {
  const app = await buildServer();
  await app.init();
  const owner = authPool(process.env.STAFF_TEST_OWNER_URL!);
  t.after(async () => {
    await app.close();
    await owner.end();
  });
  const web: FastifyInstance = app.getHttpAdapter().getInstance(),
    origin = process.env.STAFF_ORIGIN!;
  async function login(email: string, password: string) {
    const res = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(res.statusCode, 200);
    return res.cookies.map((c) => c.name + '=' + c.value).join('; ');
  }
  const desk = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  async function call(
    method: HTTPMethods,
    path: string,
    payload?: object,
    code: number | number[] = 200,
    cookie = desk,
  ) {
    const res = await web.inject({
      method,
      url: '/api/school/' + path,
      headers: { origin, cookie },
      payload,
    });
    assert.ok(
      (Array.isArray(code) ? code : [code]).includes(res.statusCode),
      method + ' ' + path + ' ' + res.statusCode + ' ' + res.body,
    );
    return res;
  }
  const base = 'A/student-register',
    path = base + '/students/S2/commands/';
  const date = '2026-12-01',
    scope = { day: date, classId: 'C4', subject: '영어' };
  const preview = async (day = date, classId = 'C4', subject = '영어'): Promise<RegisterPreview> =>
    (await call('GET', base + '/preview?' + new URLSearchParams({ day, classId, subject }))).json();
  const profile: RegisterProfile = {
    registrationNumber: '가명-12',
    address: '가명시 나무길 1',
    phone: '010-0000-1234',
    periods: [
      { admittedOn: '2026-11-16', leftOn: '2026-12-01' },
      { admittedOn: '2027-01-10', leftOn: null },
    ],
    subjects: [
      { classId: 'C4', startsOn: '2026-11-15', subjects: ['영어'] },
      { classId: 'C1', startsOn: '2026-09-01', subjects: ['수학'] },
    ],
  };
  let oldId = '',
    oldPdf: Buffer,
    firstDigest = '';
  await t.test('누락 항목은 미리보기에서 확인, 실제 입퇴원과 과목 수강 효력 분리', async () => {
    const incomplete = await preview();
    assert.deepEqual(incomplete.snapshot.rows[0].missing, [
      '등록번호',
      '주소',
      '전화번호',
      '입원일',
      '교습과목',
    ]);
    await call(
      'PUT',
      base + '/issues/commands/' + randomUUID(),
      { ...scope, digest: incomplete.digest, expected: 0, reason: '발급' },
      409,
    );
    const key = randomUUID(),
      body = { expected: 0, reason: '입퇴원 원본 대조', profile };
    const results = await Promise.all([
      call('PUT', path + key, body),
      call('PUT', path + key, body),
    ]);
    assert.deepEqual(
      results.map((r) => r.json().version),
      [1, 1],
    );
    await call('PUT', path + key, { ...body, reason: '다른 요청' }, 409);
    await call(
      'PUT',
      path + randomUUID(),
      {
        ...body,
        expected: 1,
        profile: { ...profile, periods: [{ admittedOn: '2026-12-10', leftOn: '2026-11-01' }] },
      },
      400,
    );
    await call(
      'PUT',
      path + randomUUID(),
      {
        ...body,
        expected: 1,
        profile: {
          ...profile,
          subjects: [{ classId: 'C3', startsOn: '2026-09-01', subjects: ['수학'] }],
        },
      },
      400,
    );
    assert.equal((await preview('2026-11-15')).snapshot.rows.length, 0);
    assert.equal((await preview('2026-11-16')).snapshot.rows[0].leftOn, null);
    assert.equal((await preview('2026-11-30')).snapshot.rows[0].leftOn, null);
    assert.equal((await preview(date)).snapshot.rows[0].leftOn, date);
    assert.equal((await preview('2027-01-10')).snapshot.rows.length, 2);
    assert.equal((await preview(date, 'C4', '수학')).snapshot.rows.length, 0);
    const studentWithTransfer = await call('GET', base + '/students/S1');
    assert.ok(
      studentWithTransfer
        .json()
        .enrollments.some((v: { endsOn: string }) => v.endsOn === '2026-11-15'),
    );
    await call('PUT', base + '/students/S1/commands/' + randomUUID(), {
      expected: 0,
      reason: '반 이동, 계속 재원',
      profile: {
        ...profile,
        periods: [{ admittedOn: '2026-09-01', leftOn: null }],
        subjects: studentWithTransfer
          .json()
          .enrollments.map((v: { classId: string; startsOn: string }) => ({
            classId: v.classId,
            startsOn: v.startsOn,
            subjects: ['영어'],
          })),
      },
    });
    for (const cls of ['C1', 'C2']) {
      const row = (await preview('2026-11-25', cls, '영어')).snapshot.rows.find(
        (r) => r.student === 'S1',
      );
      assert.equal(row?.leftOn, null);
      assert.equal(row?.admittedOn, '2026-09-01');
    }
  });
  await t.test('재입원일 미확인 학생과 정상 학생이 섞인 반은 정식 발급 전 확인', async () => {
    const classId = 'C2',
      day = '2026-11-25',
      subject = '영어',
      url = base + '/students/S3/commands/';
    const prior = { admittedOn: '2026-01-05', leftOn: '2026-06-30' };
    const source = {
      ...profile,
      periods: [prior],
      subjects: [{ classId, startsOn: '2026-09-01', subjects: [subject] }],
    };
    await call('PUT', url + randomUUID(), {
      expected: 0,
      reason: '6월 퇴원 서류만 확인',
      profile: source,
    });
    const mixed = await preview(day, classId, subject);
    assert.ok(mixed.snapshot.rows.some((r) => r.student === 'S1' && !r.missing.length));
    assert.deepEqual(mixed.snapshot.rows.find((r) => r.student === 'S3')?.missing, ['입원일']);
    await call(
      'PUT',
      base + '/issues/commands/' + randomUUID(),
      { classId, day, subject, digest: mixed.digest, expected: 0, reason: '미확인 재입원' },
      409,
    );
    await call('PUT', url + randomUUID(), {
      expected: 1,
      reason: '실제 재입원일 확인',
      profile: { ...source, periods: [prior, { admittedOn: '2026-11-26', leftOn: null }] },
    });
    assert.deepEqual(
      (await preview(day, classId, subject)).snapshot.rows.map((r) => r.student),
      ['S1'],
    );
    assert.equal(
      (await preview('2026-11-26', classId, subject)).snapshot.rows.find((r) => r.student === 'S3')
        ?.admittedOn,
      '2026-11-26',
    );
  });
  await t.test('같은 원본 동시 발급·늦은 정정·원 PDF 보존·복수 페이지', async () => {
    const p = await preview();
    firstDigest = p.digest;
    const issue = (key: string, expected: number, digest: string, reason: string, code = 200) =>
      call('PUT', base + '/issues/commands/' + key, { ...scope, expected, digest, reason }, code);
    const key = randomUUID(),
      pair = await Promise.all([
        issue(key, 0, p.digest, '최초 발급'),
        issue(key, 0, p.digest, '최초 발급'),
      ]);
    oldId = pair[0].json().id;
    assert.equal(oldId, pair[1].json().id);
    const res = await call('GET', base + '/issues/' + oldId + '/pdf');
    oldPdf = res.rawPayload;
    assert.match(String(res.headers['cache-control']), /no-store/);
    const file = await PDFDocument.load(oldPdf);
    const size = file.getPage(0).getSize();
    assert.ok(Math.abs(size.width - 842) < 1 && Math.abs(size.height - 595) < 1);
    await call('PUT', path + randomUUID(), {
      expected: 1,
      reason: '실제 퇴원일 정정',
      profile: {
        ...profile,
        address: '가명시 새길 50',
        periods: [{ admittedOn: '2026-11-16', leftOn: '2026-12-10' }],
      },
    });
    await issue(randomUUID(), 1, p.digest, '오래된 미리보기', 409);
    const next = await preview();
    assert.equal(next.snapshot.rows[0].leftOn, null);
    const second = await issue(randomUUID(), 1, next.digest, '퇴원일 정정');
    assert.equal(second.json().version, 2);
    const prev = (await call('GET', base + '/issues/' + oldId)).json();
    assert.equal(prev.digest, firstDigest);
    assert.equal(prev.snapshot.rows[0].leftOn, date);
    assert.deepEqual((await call('GET', base + '/issues/' + oldId + '/pdf')).rawPayload, oldPdf);
    const history = (await call('GET', base + '/students/S2/history')).json();
    assert.deepEqual(
      history.map((v: { version: number; reason: string }) => [v.version, v.reason]),
      [
        [2, '실제 퇴원일 정정'],
        [1, '입퇴원 원본 대조'],
      ],
    );
    const access = (await call('GET', base + '/issues/' + oldId + '/access')).json();
    assert.equal(
      access.filter((entry: { action: string }) => entry.action === 'download').length,
      2,
    );
    const long = await registerPdf(
      {
        ...p.snapshot,
        rows: Array.from({ length: 32 }, () => ({
          ...p.snapshot.rows[0],
          address: '가명주소'.repeat(55),
        })),
      },
      1,
    );
    assert.ok((await PDFDocument.load(long)).getPageCount() > 2);
  });
  await t.test('역할·학원·출력 권한 회수와 접근 감사', async () => {
    for (const url of [
      base + '/options',
      base + '/students/S2',
      base + '/issues/' + oldId,
      base + '/issues/' + oldId + '/pdf',
    ])
      await call('GET', url, undefined, 403, teacher);
    await call('GET', base + '/issues/' + oldId + '/pdf', undefined, 401, '');
    await call('GET', 'B/student-register/issues/' + oldId + '/pdf', undefined, 404);
    await call('GET', 'B/student-register/students/S2', undefined, 404);
    await owner.query("UPDATE school.memberships SET role='operator' WHERE org='A' AND actor='T1'");
    await call('PUT', base + '/permissions/T1', {
      expected: 0,
      allowed: false,
      reason: '가명 열람 전용',
    });
    const read = (await call('GET', base + '/issues/' + oldId, undefined, 200, teacher)).json();
    assert.equal(read.snapshot.rows[0].address, profile.address);
    await call('GET', base + '/issues/' + oldId + '/access', undefined, 403, teacher);
    await call('GET', base + '/issues/' + oldId + '/pdf', undefined, 403, teacher);
    await call(
      'PUT',
      base + '/permissions/M1',
      { expected: 0, allowed: false, reason: '재위임' },
      403,
      teacher,
    );
    await owner.query("UPDATE school.memberships SET active=false WHERE org='A' AND actor='T1'");
    await call('GET', base + '/issues/' + oldId, undefined, 403, teacher);
    const log = await owner.query(
      'SELECT action,count(*)::int AS n FROM school.register_access WHERE issue=$1 GROUP BY action',
      [oldId],
    );
    assert.equal(log.rows.find((v) => v.action === 'download').n, 2);
    const issue = base + '/issues/' + oldId;
    const urls = [
      base + '/options',
      base + '/students/S2',
      base + '/students/S2/history',
      base + '/preview?' + new URLSearchParams(scope),
      issue,
      issue + '/access',
      issue + '/pdf',
    ];
    const auditCount = async () =>
      (await owner.query('SELECT count(*)::int AS n FROM school.register_access')).rows[0].n;
    const before = await auditCount();
    for (const [url, actor, status] of [
      ...urls.flatMap((url) => [[url, teacher, 403], [url, '', 401]] as const),
      [issue.replace(/^A\//, 'B/') + '/pdf', desk, 404],
    ] as const) {
      const rejected = await call('HEAD', url, undefined, status, actor);
      assert.equal(rejected.rawPayload.length, 0, url);
      assert.match(String(rejected.headers['cache-control']), /no-store/);
      assert.equal(rejected.headers['content-disposition'], undefined);
    }
    assert.equal(await auditCount(), before);
    for (const url of urls) {
      const allowed = await call('HEAD', url);
      assert.equal(allowed.rawPayload.length, 0, url);
      assert.match(String(allowed.headers['cache-control']), /no-store/);
      if (url.endsWith('/pdf')) {
        assert.equal(allowed.headers['content-type'], 'application/pdf');
        assert.match(String(allowed.headers['content-disposition']), /^attachment;/);
      }
    }
    assert.equal(await auditCount(), before + 5);
  });
});
