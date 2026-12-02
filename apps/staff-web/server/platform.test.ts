import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './api.ts';
import { redactLogPayload, registerDynamicOrgFallback } from './platform.ts';
import { SchoolStore } from './school.ts';
import { authPool, staffAuth } from './identity.ts';

test('플랫폼 코어 미들웨어, pg_trgm 검색, Inbox, 저장 뷰, 동적 조직을 검증한다', async (t) => {
  const app = await buildServer();
  await app.init();
  const web: FastifyInstance = app.getHttpAdapter().getInstance();
  const owner = new Pool({ connectionString: process.env.STAFF_TEST_OWNER_URL });
  const school = app.get(SchoolStore);
  t.after(async () => {
    await app.close();
    await owner.end();
  });

  const origin = process.env.STAFF_ORIGIN!;
  const login = async (email: string, password: string) => {
    const res = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(res.statusCode, 200, res.body);
    return res.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  };
  const manager = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);

  const req = (
    cookie: string,
    url: string,
    opts?: { method?: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'DELETE'; payload?: object; headers?: Record<string, string> },
  ) =>
    web.inject({
      method: opts?.method ?? 'GET',
      url: `/api/school/${url}`,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(opts?.method && opts.method !== 'GET' ? { origin } : {}),
        ...opts?.headers,
      },
      payload: opts?.payload,
    });

  await t.test('표준 오류 계약, 보안 헤더, X-Request-Id 및 PII 마스킹', async () => {
    const reqUuid = randomUUID();
    const okRes = await req(manager, 'session', { headers: { 'x-request-id': reqUuid } });
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.headers['x-request-id'], reqUuid);
    assert.equal(okRes.headers['x-content-type-options'], 'nosniff');
    assert.equal(okRes.headers['x-frame-options'], 'DENY');
    assert.equal(okRes.headers['referrer-policy'], 'strict-origin-when-cross-origin');
    assert.equal(okRes.headers['permissions-policy'], 'camera=(), microphone=(), geolocation=()');
    assert.equal(okRes.headers['cross-origin-opener-policy'], 'same-origin-allow-popups');

    const replacedRes = await req(manager, 'session', { headers: { 'x-request-id': 'not-a-uuid' } });
    assert.match(String(replacedRes.headers['x-request-id']), /^[a-f0-9-]{36}$/i);
    assert.notEqual(replacedRes.headers['x-request-id'], 'not-a-uuid');

    const badSort = await req(manager, 'A/students?sortBy=bad_col');
    assert.equal(badSort.statusCode, 400);
    const body = badSort.json();
    assert.equal(body.statusCode, 400);
    assert.equal(body.code, 'VALIDATION_ERROR');
    assert.ok(body.fieldErrors?.sortBy);
    assert.equal(body.requestId, badSort.headers['x-request-id']);

    assert.equal((await req(manager, 'A/consultations?sortBy=evil')).json().code, 'VALIDATION_ERROR');
    assert.equal((await req(manager, 'A/billing?sortBy=evil')).json().code, 'VALIDATION_ERROR');

    const redacted = redactLogPayload({
      password: 'secret-pw',
      phone: '010-1234-5678',
      email: 'desk@academy.example',
      nested: { clientKey: 'ck_test', secretKey: 'sk_test', safe: 'ok' },
    }) as Record<string, unknown>;
    assert.equal(redacted.password, '[REDACTED]');
    assert.equal(redacted.phone, '[REDACTED]');
    assert.equal(redacted.email, '[REDACTED]');
    assert.deepEqual(redacted.nested, { clientKey: '[REDACTED]', secretKey: '[REDACTED]', safe: 'ok' });
    assert.deepEqual(
      redactLogPayload(new Error('공급자 오류 010-1234-5678 desk@academy.example test_sk_example secret="only for tests"')),
      { name: 'Error', message: '공급자 오류 [REDACTED] [REDACTED] [REDACTED] [REDACTED]' },
    );
  });

  await t.test('pg_trgm 인덱스 및 학생·상담·청구 정렬 및 키셋 페이지네이션', async () => {
    const idx = await owner.query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes
       WHERE indexname IN ('students_search_trgm', 'consultation_versions_search_trgm', 'billing_invoices_title_trgm')`,
    );
    assert.equal(idx.rowCount, 3);
    for (const row of idx.rows) assert.match(row.indexdef, /gin_trgm_ops/);

    const page1 = await req(manager, 'A/students?sortBy=name&sortDir=asc&limit=2');
    assert.equal(page1.statusCode, 200);
    assert.deepEqual(
      page1.json().map((s: { id: string }) => s.id),
      ['S3', 'S1'],
    );
    const cursor1 = page1.headers['x-next-cursor'];
    assert.ok(typeof cursor1 === 'string' && cursor1.length > 0);

    const page2 = await req(
      manager,
      `A/students?sortBy=name&sortDir=asc&limit=2&cursor=${encodeURIComponent(String(cursor1))}`,
    );
    assert.equal(page2.statusCode, 200);
    assert.deepEqual(
      page2.json().map((s: { id: string }) => s.id),
      ['S5', 'S2'],
    );
    assert.equal(page2.headers['x-next-cursor'], undefined);

    const idDesc1 = await req(manager, 'A/students?sortBy=id&sortDir=desc&limit=2');
    assert.deepEqual(
      idDesc1.json().map((s: { id: string }) => s.id),
      ['S5', 'S3'],
    );
    const idDesc2 = await req(
      manager,
      `A/students?sortBy=id&sortDir=desc&limit=2&cursor=${encodeURIComponent(String(idDesc1.headers['x-next-cursor']))}`,
    );
    assert.deepEqual(
      idDesc2.json().map((s: { id: string }) => s.id),
      ['S2', 'S1'],
    );

    const escaped = await req(manager, `A/students?q=${encodeURIComponent('50%_')}`);
    assert.equal(escaped.statusCode, 200);
    assert.deepEqual(escaped.json(), []);

    const lessonsSorted = await req(manager, 'A/lessons?sortBy=name&sortDir=asc&limit=2');
    assert.equal(lessonsSorted.statusCode, 200);
    assert.equal(lessonsSorted.json().length, 2);

    const cS1 = randomUUID();
    const cS2 = randomUUID();
    assert.equal(
      (
        await req(manager, `A/students/S1/consultations/${cS1}`, {
          method: 'PUT',
          payload: {
            day: '2026-11-26',
            counselor: 'M1',
            title: '가나다 정밀점검 상담',
            body: '미배정 학생 정밀점검 상담 기록',
            expectedVersion: 0,
            commandId: randomUUID(),
          },
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await req(teacher, `A/students/S2/consultations/${cS2}`, {
          method: 'PUT',
          payload: {
            day: '2026-11-25',
            counselor: 'T1',
            title: '하하 정밀점검 상담',
            body: '담당 학생 정밀점검 상담 기록',
            expectedVersion: 0,
            commandId: randomUUID(),
          },
        })
      ).statusCode,
      200,
    );

    const cSorted = await req(
      manager,
      `A/consultations?q=${encodeURIComponent('정밀점검')}&sortBy=student&sortDir=asc&limit=1`,
    );
    assert.equal(cSorted.statusCode, 200);
    assert.equal(cSorted.json().rows.length, 1);
    assert.equal(cSorted.json().more, true);
    assert.equal(cSorted.json().rows[0].studentName, '서가람');

    const cSortedDesc = await req(
      manager,
      `A/consultations?q=${encodeURIComponent('정밀점검')}&sortBy=student&sortDir=desc&limit=1`,
    );
    assert.equal(cSortedDesc.statusCode, 200);
    assert.equal(cSortedDesc.json().rows[0].studentName, '서나린');

    const iLow = randomUUID();
    const iHigh = randomUUID();
    assert.equal(
      (
        await req(manager, `A/students/S2/billing/${iLow}`, {
          method: 'PUT',
          payload: { title: '교재 정밀점검 비용', amount: 45000, guardian: 'G1' },
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await req(manager, `A/students/S3/billing/${iHigh}`, {
          method: 'PUT',
          payload: { title: '수강 정밀점검 비용', amount: 210000, guardian: 'G3' },
        })
      ).statusCode,
      200,
    );

    const bSorted = await req(
      manager,
      `A/billing?q=${encodeURIComponent('정밀점검')}&sortBy=amount&sortDir=asc&limit=1`,
    );
    assert.equal(bSorted.statusCode, 200);
    assert.equal(bSorted.json().rows.length, 1);
    assert.equal(bSorted.json().rows[0].amount, 45000);
    assert.equal(bSorted.json().more, true);

    const bSortedDesc = await req(
      manager,
      `A/billing?q=${encodeURIComponent('정밀점검')}&sortBy=amount&sortDir=desc&limit=1`,
    );
    assert.equal(bSortedDesc.statusCode, 200);
    assert.equal(bSortedDesc.json().rows[0].amount, 210000);
  });

  await t.test('권한 분리 통합 ⌘K 검색', async () => {
    const mRes = await req(manager, `A/search?q=${encodeURIComponent('정밀점검')}`);
    assert.equal(mRes.statusCode, 200);
    const mData = mRes.json();
    assert.equal(mData.consultations.length, 2);
    assert.equal(mData.invoices.length, 2);

    const tRes = await req(teacher, `A/search?q=${encodeURIComponent('정밀점검')}`);
    assert.equal(tRes.statusCode, 200);
    const tData = tRes.json();
    assert.deepEqual(
      tData.consultations.map((c: { student: string }) => c.student),
      ['S2'],
    );
    assert.deepEqual(tData.invoices, []);

    const crossRes = await req(teacher, `A/search?q=${encodeURIComponent('서가람')}`);
    assert.deepEqual(
      crossRes.json().students.map((s: { id: string }) => s.id),
      ['S5'],
    );
  });

  await t.test('통합 검색의 역할·담당 회수와 HEAD', async () => {
    const email = randomUUID() + '@academy.example', password = randomUUID();
    const assistantId = 'search-assistant-' + randomUUID();
    const identity = authPool(process.env.STAFF_TEST_OWNER_URL!);
    const { user } = await staffAuth(identity, true).api.signUpEmail({ body: { email, password, name: '가명 검색 조교' } })
      .finally(() => identity.end());
    await owner.query("INSERT INTO school.employees VALUES($1,$2,'가명 검색 조교')", [assistantId, user.id]);
    await owner.query("INSERT INTO school.memberships VALUES('A',$1,'assistant',true)", [assistantId]);
    await owner.query("INSERT INTO school.assignments(org,class_id,actor) VALUES('A','C1',$1)", [assistantId]);
    const assistant = await login(email, password);
    const classQuery = 'A/search?q=S2';
    const selected = await req(assistant, classQuery);
    assert.equal(selected.statusCode, 200);
    assert.deepEqual(selected.json(), { students: [], consultations: [], invoices: [] });
    const response = await req(assistant, 'A/search?q=' + encodeURIComponent('정밀점검'));
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json().consultations, []);
    assert.deepEqual(response.json().invoices, []);
    const assertHead = async (cookie: string, path: string, status: number) => {
      const result = await req(cookie, path, { method: 'HEAD' });
      assert.equal(result.statusCode, status);
      assert.equal(result.rawPayload.length, 0);
      assert.equal(result.headers['cache-control'], 'private, no-store');
    };
    await assertHead(assistant, classQuery, 200);
    await assertHead(assistant, classQuery.replace(/^A/, 'B'), 403);
    await assertHead('', classQuery, 401);
    await owner.query("UPDATE school.memberships SET role='teacher' WHERE (org,actor)=('A',$1)", [assistantId]);
    const assigned = await req(assistant, classQuery);
    assert.equal(assigned.statusCode, 200);
    assert.deepEqual(assigned.json().students.map((row: { id: string }) => row.id), ['S2']);
    await owner.query("UPDATE school.assignments SET active=false WHERE (org,class_id,actor)=('A','C1',$1)", [assistantId]);
    const revoked = await req(assistant, classQuery);
    assert.equal(revoked.statusCode, 200);
    assert.deepEqual(revoked.json(), { students: [], consultations: [], invoices: [] });
    await assertHead(assistant, classQuery, 200);
    await owner.query("UPDATE school.memberships SET active=false WHERE (org,actor)=('A',$1)", [assistantId]);
    const inactive = await req(assistant, classQuery);
    assert.equal(inactive.statusCode, 403);
    assert.ok(!inactive.json().students);
    await assertHead(assistant, classQuery, 403);
    assert.ok((await req(manager, classQuery)).json().students.some((row: { id: string }) => row.id === 'S2'));
  });

  await t.test('Inbox 알림 RLS 격리와 읽음/모두 읽음 처리', async () => {
    const nM1A = randomUUID();
    const nT1A1 = randomUUID();
    const nT1A2 = randomUUID();
    const nM1B = randomUUID();
    await owner.query(
      `INSERT INTO school.inbox_notifications(id, org, recipient, kind, title, target_area, target_student)
       VALUES
         ($1, 'A', 'M1', 'billing', '학원 A 청구 확인', 'billing', 'S2'),
         ($2, 'A', 'T1', 'consultation', '학생 S2 상담 알림 1', 'consultations', 'S2'),
         ($3, 'A', 'T1', 'attendance', '수업 출결 확인 2', 'attendance', NULL),
         ($4, 'B', 'M1', 'system', '학원 B 알림', 'work', NULL)`,
      [nM1A, nT1A1, nT1A2, nM1B],
    );

    for (const [cookie, path, status] of [
      [manager, 'A/space', 200], [teacher, 'A/space', 200], [teacher, 'B/space', 403], ['', 'A/space', 401],
      [manager, 'A/views?area=billing', 200], [teacher, 'A/views', 200], [teacher, 'A/views?area=billing', 403],
      [teacher, 'B/views', 403], ['', 'A/views', 401],
    ] as const) {
      assert.equal((await req(cookie, path)).statusCode, status, path);
      const head = await req(cookie, path, { method: 'HEAD' });
      assert.equal(head.statusCode, status, path);
      assert.equal(head.rawPayload.length, 0, path);
      assert.equal(head.headers['cache-control'], 'private, no-store');
    }
    const spaceM1A = (await req(manager, 'A/space')).json();
    const m1Ids = new Set(spaceM1A.notices.map((n: { id: string }) => n.id));
    assert.ok(m1Ids.has(nM1A));
    assert.ok(!m1Ids.has(nT1A1) && !m1Ids.has(nT1A2) && !m1Ids.has(nM1B));
    const spaceT1A = (await req(teacher, 'A/space')).json();
    const t1Ids = new Set(spaceT1A.notices.map((n: { id: string }) => n.id));
    assert.ok(t1Ids.has(nT1A1) && t1Ids.has(nT1A2));
    assert.ok(!t1Ids.has(nM1A) && !t1Ids.has(nM1B));

    assert.equal((await req(manager, `A/notices/${nT1A1}/read`, { method: 'PUT' })).statusCode, 404);
    assert.equal((await req(manager, `A/notices/${nM1B}/read`, { method: 'PUT' })).statusCode, 404);

    assert.equal((await req(teacher, `A/notices/${nT1A1}/read`, { method: 'PUT' })).statusCode, 200);
    assert.equal((await req(teacher, `A/notices/${nT1A1}/read`, { method: 'PUT' })).statusCode, 200);

    const readAll = await req(teacher, 'A/notices/read-all', { method: 'PUT' });
    assert.equal(readAll.statusCode, 200);
    assert.equal(readAll.json().updated, 1);

    const afterT1 = (await req(teacher, 'A/space')).json();
    assert.ok(afterT1.notices.every((n: { read: boolean }) => n.read === true));

    const spaceM1B = (await req(manager, 'B/space')).json();
    assert.equal(spaceM1B.notices.find((n: { id: string }) => n.id === nM1B)?.read, false);
  });

  await t.test('저장된 보기 CRUD, 역할 제한 및 RLS 격리', async () => {
    assert.equal(
      (
        await req(teacher, 'A/views', {
          method: 'POST',
          payload: { area: 'billing', name: '미납 목록', scope: 'private', query: {} },
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await req(teacher, 'A/views', {
          method: 'POST',
          payload: { area: 'students', name: '공용 뷰 시도', scope: 'org', query: {} },
        })
      ).statusCode,
      403,
    );

    const tCreated = await req(teacher, 'A/views', {
      method: 'POST',
      payload: { area: 'students', name: '내 담당반', scope: 'private', query: { q: '서' } },
    });
    assert.equal(tCreated.statusCode, 201);
    const tViewId = tCreated.json().id;

    const mOrgStudents = await req(manager, 'A/views', {
      method: 'POST',
      payload: { area: 'students', name: '전사 학생', scope: 'org', query: {} },
    });
    assert.equal(mOrgStudents.statusCode, 201);
    const mViewId = mOrgStudents.json().id;

    const mOrgBilling = await req(manager, 'A/views', {
      method: 'POST',
      payload: { area: 'billing', name: '미납 대장', scope: 'org', query: { status: 'unpaid' } },
    });
    assert.equal(mOrgBilling.statusCode, 201);

    const tList = (await req(teacher, 'A/views')).json();
    assert.deepEqual(
      tList.map((v: { id: string }) => v.id).sort(),
      [mViewId, tViewId].sort(),
    );
    assert.equal((await req(teacher, 'A/views?area=billing')).statusCode, 403);
    assert.equal((await req(teacher, `A/views/${mViewId}`, { method: 'DELETE' })).statusCode, 404);
    assert.deepEqual((await req(manager, 'B/views')).json(), []);

    const tAuthId = (await owner.query("SELECT auth_id FROM school.employees WHERE actor = 'T1'")).rows[0]
      .auth_id;
    await assert.rejects(
      school.scope(tAuthId, 'A', (c) =>
        c.query(
          "INSERT INTO school.saved_views(org, owner, area, name, scope, query) VALUES ('A','T1','billing','직접우회','private','{}')",
        ),
      ),
      /row-level security/,
    );
    await school.scope(tAuthId, 'A', async (c) => {
      const del = await c.query('DELETE FROM school.saved_views WHERE id = $1', [mViewId]);
      assert.equal(del.rowCount, 0);
    });
  });

  await t.test('동적 조직 마스터(C) 추가 및 비활성화 차단', async () => {
    await owner.query("INSERT INTO school.organizations(id, name) VALUES ('C', '학원 C')");
    await owner.query("INSERT INTO school.memberships(org, actor, role) VALUES ('C', 'M1', 'operator')");
    await owner.query("INSERT INTO school.students(org, id, name, campus) VALUES ('C', 'SC1', '최다은', '본관')");

    const sessActive = (await req(manager, 'session')).json().session;
    assert.ok(sessActive.memberships.some((m: { id: string; name: string }) => m.id === 'C' && m.name === '학원 C'));

    const cSpace = await req(manager, 'C/space');
    assert.equal(cSpace.statusCode, 200);
    assert.equal(cSpace.json().org, 'C');
    const cStudents = await req(manager, 'C/students');
    assert.equal(cStudents.statusCode, 200);
    assert.deepEqual(
      cStudents.json().map((s: { id: string }) => s.id),
      ['SC1'],
    );
    assert.deepEqual((await req(manager, 'C/student-count')).json(), { total: 1 });
    assert.deepEqual((await req(manager, 'C/student-count?q=absent')).json(), { total: 0 });
    assert.equal((await req(teacher, 'C/student-count')).statusCode, 403);
    const teacherList = (await req(teacher, 'A/students')).json();
    assert.deepEqual((await req(teacher, 'A/student-count')).json(), { total: teacherList.length });

    process.env.STAFF_PUBLIC_DEMO = '1';
    process.env.STAFF_PUBLIC_DEMO_ORG = 'A';
    try {
      const publicSession = (await req(manager, 'session')).json().session;
      assert.deepEqual((await req('', 'session')).json(), { session: null, showFilePreview: false });
      assert.deepEqual(publicSession.memberships.map((m: { id: string }) => m.id), ['A']);
      assert.equal(publicSession.org, 'A');
      assert.equal((await req(manager, 'A/students')).statusCode, 200);
      assert.equal((await req(manager, 'B/students')).statusCode, 403);
      assert.equal((await req(manager, 'C/students')).statusCode, 403);
      assert.equal((await req(teacher, 'A/billing')).statusCode, 403);
    } finally {
      delete process.env.STAFF_PUBLIC_DEMO;
      delete process.env.STAFF_PUBLIC_DEMO_ORG;
    }
    assert.equal((await req(manager, 'C/student-count')).statusCode, 200);

    await owner.query("UPDATE school.organizations SET active = false WHERE id = 'C'");
    const sessInactive = (await req(manager, 'session')).json().session;
    assert.ok(!sessInactive.memberships.some((m: { id: string }) => m.id === 'C'));
    assert.equal((await req(manager, 'C/students')).statusCode, 403);
    assert.equal((await req(manager, 'C/student-count')).statusCode, 403);
  });

  await t.test('격리된 인스턴스 속도 제한(429 + Retry-After)', async () => {
    const prevAuth = process.env.STAFF_RATE_LIMIT_AUTH_MAX;
    const prevApi = process.env.STAFF_RATE_LIMIT_API_MAX;
    process.env.STAFF_RATE_LIMIT_AUTH_MAX = '2';
    process.env.STAFF_RATE_LIMIT_API_MAX = '3';
    const limitedApp = await buildServer();
    try {
      await limitedApp.init();
      const limitedWeb: FastifyInstance = limitedApp.getHttpAdapter().getInstance();
      for (let i = 0; i < 3; i++) {
        const res = await limitedWeb.inject({ url: '/api/school/session' });
        assert.equal(res.statusCode, 200);
      }
      const blocked = await limitedWeb.inject({ url: '/api/school/session' });
      assert.equal(blocked.statusCode, 429);
      assert.ok(Number(blocked.headers['retry-after']) >= 1);
      assert.equal(blocked.json().code, 'TOO_MANY_REQUESTS');
    } finally {
      await limitedApp.close();
      if (prevAuth === undefined) delete process.env.STAFF_RATE_LIMIT_AUTH_MAX;
      else process.env.STAFF_RATE_LIMIT_AUTH_MAX = prevAuth;
      if (prevApi === undefined) delete process.env.STAFF_RATE_LIMIT_API_MAX;
      else process.env.STAFF_RATE_LIMIT_API_MAX = prevApi;
    }
  });

  await t.test('useStaticAssets + registerDynamicOrgFallback 기동 및 동적 조직 HTML 폴백·404 분기', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'staff-fallback-'));
    await mkdir(join(tempDir, 's', 'A', 'work'), { recursive: true });
    await mkdir(join(tempDir, 's', 'A', 'students'), { recursive: true });
    await writeFile(join(tempDir, 'index.html'), '<html><body>root-shell</body></html>', 'utf8');
    await writeFile(join(tempDir, '404.html'), '<html><body>custom-404</body></html>', 'utf8');
    await writeFile(join(tempDir, 's', 'A', 'work', 'index.html'), '<html><body>work-shell</body></html>', 'utf8');
    await writeFile(
      join(tempDir, 's', 'A', 'students', 'index.html'),
      '<html><body>students-shell</body></html>',
      'utf8',
    );

    const staticApp = await buildServer();
    try {
      staticApp.useStaticAssets({ root: tempDir, index: ['index.html'] });
      registerDynamicOrgFallback(staticApp, tempDir);
      await staticApp.listen(0, '127.0.0.1');
      const baseUrl = await staticApp.getUrl();

      const rootRes = await fetch(`${baseUrl}/`);
      assert.equal(rootRes.status, 200);
      assert.match(rootRes.headers.get('content-type') ?? '', /^text\/html/);
      assert.ok(rootRes.headers.get('x-request-id'));
      assert.equal(rootRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(rootRes.headers.get('x-frame-options'), 'DENY');
      assert.match(await rootRes.text(), /root-shell/);

      const orgARes = await fetch(`${baseUrl}/s/A/work/`);
      assert.equal(orgARes.status, 200);
      assert.match(orgARes.headers.get('content-type') ?? '', /^text\/html/);
      assert.match(await orgARes.text(), /work-shell/);

      const orgCWorkRes = await fetch(`${baseUrl}/s/C/work/`);
      assert.equal(orgCWorkRes.status, 200);
      assert.match(orgCWorkRes.headers.get('content-type') ?? '', /^text\/html/);
      assert.ok(orgCWorkRes.headers.get('x-request-id'));
      assert.equal(orgCWorkRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(orgCWorkRes.headers.get('x-frame-options'), 'DENY');
      assert.match(await orgCWorkRes.text(), /work-shell/);

      const orgCStudentsRes = await fetch(`${baseUrl}/s/C/students?student=SC1`);
      assert.equal(orgCStudentsRes.status, 200);
      assert.match(orgCStudentsRes.headers.get('content-type') ?? '', /^text\/html/);
      assert.match(await orgCStudentsRes.text(), /students-shell/);

      const headRes = await fetch(`${baseUrl}/s/C/work/`, { method: 'HEAD' });
      assert.equal(headRes.status, 200);
      assert.match(headRes.headers.get('content-type') ?? '', /^text\/html/);
      assert.equal(await headRes.text(), '');

      for (const path of ['/s/C/unknown-area/', '/does-not-exist']) {
        const html404 = await fetch(`${baseUrl}${path}`);
        assert.equal(html404.status, 404);
        assert.match(html404.headers.get('content-type') ?? '', /^text\/html/);
        assert.equal(html404.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(html404.headers.get('x-frame-options'), 'DENY');
        assert.match(await html404.text(), /custom-404/);
      }

      for (const method of ['GET', 'POST'] as const) {
        const api404 = await fetch(`${baseUrl}/api/nonexistent`, { method });
        assert.equal(api404.status, 404);
        assert.match(api404.headers.get('content-type') ?? '', /^application\/json/);
        const body = (await api404.json()) as {
          statusCode: number;
          code: string;
          message: string;
          requestId: string;
        };
        assert.equal(body.statusCode, 404);
        assert.equal(body.code, 'NOT_FOUND');
        assert.equal(body.message, '요청한 경로를 찾을 수 없습니다.');
        assert.equal(body.requestId, api404.headers.get('x-request-id'));
      }

      const postOrgRes = await fetch(`${baseUrl}/s/C/work/`, { method: 'POST' });
      assert.equal(postOrgRes.status, 404);
      assert.match(postOrgRes.headers.get('content-type') ?? '', /^application\/json/);
      const postOrgBody = (await postOrgRes.json()) as { code: string };
      assert.equal(postOrgBody.code, 'NOT_FOUND');

      const missingNoticeRes = await fetch(`${baseUrl}/api/school/A/notices/${randomUUID()}/read`, {
        method: 'PUT',
        headers: {
          cookie: manager,
          origin,
        },
      });
      assert.equal(missingNoticeRes.status, 404);
      assert.match(missingNoticeRes.headers.get('content-type') ?? '', /^application\/json/);
      const missingNoticeBody = (await missingNoticeRes.json()) as { code: string; message: string };
      assert.equal(missingNoticeBody.code, 'NOT_FOUND');
      assert.notEqual(missingNoticeBody.message, '요청한 경로를 찾을 수 없습니다.');
    } finally {
      await staticApp.close();
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
