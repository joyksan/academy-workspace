import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { PDFDocument } from 'pdf-lib';
import { buildServer } from './api.ts';
import type { PublishedReport, ReportPreview, ReportItem } from '../shared/learning.ts';
import { reportRange } from './learning-reports.ts';

test('반 이동·평가 및 과제 이력·주월간 발행본을 두 가명 학원에서 대조한다', async (t) => {
  const app = await buildServer();
  await app.init();
  const web: FastifyInstance = app.getHttpAdapter().getInstance(),
    origin = process.env.STAFF_ORIGIN!;
  const owner = new Pool({ connectionString: process.env.STAFF_TEST_OWNER_URL });
  t.after(async () => {
    await app.close();
    await owner.end();
  });
  async function login(email: string, password: string) {
    const r = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(r.statusCode, 200);
    const cookie = r.cookies.map((c) => c.name + '=' + c.value).join('; ');
    return async (method: HTTPMethods, url: string, payload?: object, status: number | number[] = 200) => {
      const r = await web.inject({ method, url: '/api/school/' + url, headers: { origin, cookie }, payload });
      const statuses = Array.isArray(status) ? status : [status];
      assert.ok(statuses.includes(r.statusCode), method + ' ' + url + ' ' + r.statusCode + ' ' + r.body);
      return r;
    };
  }
  const desk = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  async function checkHead(
    get: typeof desk, path: string, status = 200, pdf = false,
  ) {
    const head = await get('HEAD', path, undefined, status);
    assert.equal(head.rawPayload.length, 0, path);
    assert.match(String(head.headers['cache-control']), /no-store/, path);
    if (pdf) {
      if (status === 200) assert.match(String(head.headers['content-type']), /^application\/pdf/);
      else assert.doesNotMatch(String(head.headers['content-type']), /^application\/pdf/);
    }
  }
  const base = 'A/learning',
    exam = randomUUID(),
    task = randomUUID(),
    next = randomUUID(),
    miss = randomUUID(),
    other = randomUUID();
  const create = (lesson: string, id: string, kind: 'assessment' | 'assignment', title: string) =>
    [
      'PUT',
      base + '/lessons/' + lesson + '/items/' + id,
      { kind, title, maximum: kind === 'assessment' ? 100 : null },
    ] as const;
  const mark = base + '/items/' + exam + '/marks/S1';
  const zero = {
    status: 'scored',
    score: 0,
    comment: '0점 원본',
    commandId: randomUUID(),
    expectedVersion: 0,
  };
  const reports = base + '/students/S1/reports';
  await t.test('당시 명부의 0점·결시·과제 수행도와 강사 배정권, 중복·충돌', async () => {
    for (const [id, kind, title] of [
      [exam, 'assessment', '어휘'],
      [task, 'assignment', '문장 쓰기'],
    ] as const)
      await teacher(...create('L1', id, kind, title));
    await teacher(...create('L3', next, 'assessment', '이동 뒤 독해'), 404);
    await desk(...create('L3', next, 'assessment', '이동 뒤 독해'));
    await teacher(...create('L2', miss, 'assessment', '독해'));
    assert.deepEqual(
      (await teacher('GET', base + '/items/' + exam))
        .json()
        .rows.map((r: { student: string }) => r.student)
        .sort(),
      ['S1', 'S2'],
    );
    const tries = await Promise.all([teacher('PUT', mark, zero), teacher('PUT', mark, zero)]);
    assert.ok(tries.every((r) => r.json().version === 1));
    const another = base + '/items/' + exam + '/marks/S2';
    const concurrent = await Promise.all([
      teacher('PUT', another, { ...zero, score: 81.5, commandId: randomUUID() }, [200, 409]),
      desk('PUT', another, { ...zero, score: 79, commandId: randomUUID() }, [200, 409]),
    ]);
    assert.deepEqual(concurrent.map((r) => r.statusCode).sort(), [200, 409]);
    assert.equal((await teacher('GET', another + '/history')).json().length, 1);
    await teacher('PUT', mark, { ...zero, score: 1 }, 409);
    await teacher('PUT', mark, { ...zero, commandId: randomUUID(), score: 88 }, 409);
    await teacher('PUT', mark, { ...zero, expectedVersion: 1, commandId: randomUUID(), score: 127 }, 400);
    await teacher('PUT', base + '/items/' + task + '/marks/S1', {
      ...zero,
      commandId: randomUUID(),
      status: 'partial',
      score: null,
      comment: '앞 두 문장',
    });
    await teacher('PUT', base + '/items/' + miss + '/marks/S1', {
      ...zero,
      commandId: randomUUID(),
      status: 'absent',
      score: null,
      comment: '시험에 결시',
    });
    await teacher('PUT', base + '/items/' + next + '/marks/S1', zero, 404);
    await teacher('PUT', base + '/items/' + exam + '/marks/S5', zero, 404);
    const lessonReads = [base + '/lessons/L1/items', base + '/items/' + exam, another + '/history'];
    for (const url of lessonReads) {
      await checkHead(desk, url);
      await checkHead(teacher, url);
    }
    const studentItems = base + '/students/S2/items';
    const read = await teacher('GET', studentItems);
    assert.ok(read.json().some((row: { id: string }) => row.id === exam));
    const head = await teacher('HEAD', studentItems);
    assert.equal(head.rawPayload.length, 0);
    assert.match(String(head.headers['cache-control']), /no-store/);
    await teacher('GET', studentItems.replace('A/', 'B/'), undefined, 403);
    const revoked = await owner.query<{class_id: string}>(
      "UPDATE school.assignments SET active=false WHERE org='A' AND actor='T1' AND active RETURNING class_id",
    );
    try {
      await teacher('GET', base + '/items/' + exam, undefined, 404);
      for (const url of lessonReads) await checkHead(teacher, url, 404);
      const hidden = await teacher('HEAD', studentItems, undefined, 404);
      assert.equal(hidden.rawPayload.length, 0);
      assert.match(String(hidden.headers['cache-control']), /no-store/);
      await teacher('GET', studentItems, undefined, 404);
      assert.ok((await desk('GET', studentItems)).json().some((row: { id: string }) => row.id === exam));
      const scoreHistory = (await desk('GET', mark + '/history')).json();
      await teacher('PUT', mark, zero, 404);
      await teacher('PUT', mark, {
        ...zero, expectedVersion: 1, score: 85, commandId: randomUUID(),
      }, 404);
      assert.deepEqual((await desk('GET', mark + '/history')).json(), scoreHistory);
    } finally {
      await owner.query(
        "UPDATE school.assignments SET active=true WHERE org='A' AND actor='T1' AND class_id=ANY($1::text[])",
        [revoked.rows.map((row) => row.class_id)],
      );
    }
  });
  const preview = async (period: 'week' | 'month', day = '2026-11-09') =>
    (await desk('GET', reports + '/preview?period=' + period + '&day=' + day)).json<ReportPreview>();
  const cmd = (draft: ReportPreview) => ({
    commandId: randomUUID(),
    day: draft.snapshot.start,
    period: draft.snapshot.period,
    digest: draft.digest,
    expectedVersion: draft.latestVersion,
  });
  let published: PublishedReport;
  await t.test('기간 경계·원본 대조·동시 발행 및 발행 후 정정·이전 판 회수', async () => {
    assert.deepEqual(reportRange('week', '2026-12-01'), { start: '2026-11-30', end: '2026-12-06' });
    const weekly = await preview('week'),
      monthly = await preview('month'),
      empty = await preview('week', '2025-01-08');
    assert.deepEqual(
      weekly.snapshot.lessons.map((l) => l.lesson),
      ['L1', 'L2'],
    );
    assert.deepEqual(empty.snapshot.items, []);
    const sources = new Set<string>([exam, miss, next, task]);
    const items = monthly.snapshot.items.filter((i) => sources.has(i.id));
    assert.deepEqual(
      items.map((i) => [i.id, i.status, i.score, i.className]),
      [
        [exam, 'scored', 0, '독해 기초'],
        [task, 'partial', null, '독해 기초'],
        [miss, 'absent', null, '독해 기초'],
        [next, 'unrecorded', null, '독해 심화'],
      ],
    );
    assert.ok(!weekly.snapshot.items.some((i) => i.id === next));
    const first = cmd(weekly);
    const publications = await Promise.all(
      [first, cmd(weekly), first].map((command) => desk('POST', reports, command, 201)),
    );
    published = publications[0].json();
    assert.ok(publications.every((p) => p.json().id === published.id));
    const corrected = {
      ...zero,
      expectedVersion: 1,
      commandId: randomUUID(),
      score: 77,
      comment: '근거 문장을 추가했습니다. '.repeat(190),
    };
    await teacher('PUT', mark, corrected);
    await desk('POST', reports, cmd(weekly), 409);
    const updated = await preview('week');
    const edited = (await desk('POST', reports, cmd(updated), 201)).json<PublishedReport>();
    assert.equal(edited.version, 2);
    assert.equal(edited.snapshot.items.find((i) => i.id === exam)?.score, 77);
    assert.equal(
      (await desk('GET', reports + '/' + published.id))
        .json<PublishedReport>()
        .snapshot.items.find((i) => i.id === exam)?.score,
      0,
    );
    const pdf = await desk('GET', reports + '/' + edited.id + '/pdf');
    assert.match(String(pdf.headers['content-type']), /application\/pdf/);
    const file = await PDFDocument.load(pdf.rawPayload);
    assert.ok(file.getPageCount() >= 2);
    assert.match(file.getTitle()!, /서가람.*2판/);
    assert.deepEqual(
      (await teacher('GET', mark + '/history')).json().map((i: ReportItem) => [i.version, i.score]),
      [
        [2, 77],
        [1, 0],
      ],
    );
    await teacher('POST', reports + '/' + published.id + '/withdraw', {}, 403);
    // Explicit staff reading permission is separate from publishing; S2 currently attends T1's class.
    const readerReports = reports.replace('S1', 'S2');
    const readerDraft = (
      await desk('GET', readerReports + '/preview?period=week&day=2026-11-09')
    ).json<ReportPreview>();
    const visible = (await desk('POST', readerReports, cmd(readerDraft), 201)).json<PublishedReport>();
    await teacher('GET', readerReports, undefined, 403);
    const accessPath = base + '/students/S2/report-access';
    assert.deepEqual((await desk('GET', accessPath)).json(), { readOnly: false });
    assert.deepEqual((await teacher('GET', accessPath)).json(), { readOnly: false });
    await teacher('GET', accessPath.replace('A/', 'B/'), undefined, 403);
    await owner.query("INSERT INTO school.learning_report_readers(org,student,actor) VALUES('A','S2','T1')");
    try {
      assert.equal((await teacher('GET', readerReports)).json()[0].id, visible.id);
      assert.deepEqual((await teacher('GET', accessPath)).json(), { readOnly: true });
      const accessHead = await teacher('HEAD', accessPath);
      assert.equal(accessHead.rawPayload.length, 0);
      assert.match(String(accessHead.headers['cache-control']), /no-store/);
      await checkHead(teacher, readerReports);
      await checkHead(teacher, readerReports + '/' + visible.id);
      await checkHead(teacher, readerReports + '/' + visible.id + '/pdf', 200, true);
      await teacher('GET', readerReports + '/' + visible.id + '/pdf');
      const key = ['A', 'S2', 'T1'];
      await owner.query("DELETE FROM school.learning_report_readers WHERE (org,student,actor)=($1,$2,$3)", key);
      assert.deepEqual((await teacher('GET', accessPath)).json(), { readOnly: false });
      await teacher('GET', readerReports, undefined, 403);
      await checkHead(teacher, readerReports, 403);
      await teacher('GET', readerReports + '/' + visible.id, undefined, 403);
      await checkHead(teacher, readerReports + '/' + visible.id + '/pdf', 403, true);
      assert.ok(!(await desk('GET', readerReports + '/' + visible.id)).json().withdrawnAt);
      await owner.query("INSERT INTO school.learning_report_readers(org,student,actor) VALUES($1,$2,$3)", key);
      await checkHead(teacher, readerReports + '/' + visible.id + '/pdf', 200, true);
      await teacher('POST', readerReports + '/' + visible.id + '/withdraw', {}, 403);
      await desk('POST', readerReports + '/' + visible.id + '/withdraw', {}, 201);
      assert.deepEqual((await teacher('GET', readerReports)).json(), []);
      await checkHead(teacher, readerReports);
      await checkHead(teacher, readerReports + '/' + visible.id, 404);
      await checkHead(teacher, readerReports + '/' + visible.id + '/pdf', 404, true);
      await teacher('GET', readerReports + '/' + visible.id + '/pdf', undefined, 404);
    } finally {
      await owner.query(
        "DELETE FROM school.learning_report_readers WHERE org='A' AND student='S2' AND actor='T1'",
      );
    }
    const withdrawn = (
      await desk('POST', reports + '/' + published.id + '/withdraw', {}, 201)
    ).json<PublishedReport>();
    assert.ok(withdrawn.withdrawnAt && withdrawn.withdrawnBy);
    assert.ok(!(await desk('GET', reports + '/' + edited.id)).json().withdrawnAt);
    assert.equal((await desk('POST', reports, first, 201)).json().id, published.id);
    assert.equal((await desk('GET', reports)).json().length, 2);
  });
  await t.test('다른 학원 직접 주소·원본·발행본 차단, 두 번째 학원 자체 리포트 발행', async () => {
    await desk('GET', 'B/learning/items/' + exam, undefined, 404);
    await desk('GET', 'B/learning/students/S4/reports/' + published.id, undefined, 404);
    await desk('GET', reports.replace('S1', 'S4') + '/preview?period=week&day=2026-11-09', undefined, 404);
    await teacher('GET', 'B/learning/lessons/L4/items', undefined, 403);
    await desk('PUT', 'B/learning/lessons/L4/items/' + other, {
      kind: 'assessment',
      title: '독해',
      maximum: 30,
    });
    await desk('PUT', 'B/learning/items/' + other + '/marks/S4', {
      ...zero,
      score: 22.5,
      commandId: randomUUID(),
    });
    const b = 'B/learning/students/S4/reports';
    const draft = (await desk('GET', b + '/preview?day=2026-11-09&period=month')).json<ReportPreview>();
    assert.deepEqual(
      draft.snapshot.items.map((i) => [i.id, i.score]),
      [[other, 22.5]],
    );
    const publishedB = (await desk('POST', b, cmd(draft), 201)).json();
    await desk('GET', reports + '/' + publishedB.id + '/pdf', undefined, 404);
    await teacher('GET', 'A/learning/reports', undefined, 403);
    await checkHead(desk, reports + '/preview?period=week&day=2026-11-09');
    await checkHead(desk, reports.replace('S1', 'S4') + '/preview?period=week&day=2026-11-09', 404);
    await checkHead(desk, 'A/learning/reports');
    await checkHead(teacher, 'A/learning/reports', 403);
    const recentA = (await desk('GET', 'A/learning/reports')).json<{ id: string; student: string }[]>();
    const recentB = (await desk('GET', 'B/learning/reports')).json<{ id: string; student: string }[]>();
    assert.ok(recentA.some((r) => r.id === published.id && r.student === 'S1'));
    assert.ok(recentA.every((r) => r.id !== publishedB.id));
    assert.ok(recentB.some((r) => r.id === publishedB.id && r.student === 'S4'));
    assert.ok(recentB.every((r) => r.id !== published.id));
  });
});
