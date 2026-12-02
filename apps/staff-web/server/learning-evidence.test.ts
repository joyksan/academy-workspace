import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Pool } from 'pg';
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { buildServer } from './api.ts';
import type { ReportPreview, PublishedReport } from '../shared/learning.ts';
import { type LearningEvidence, type MarkComparison } from '../shared/learning-evidence.ts';

// Read actual text-show operators using the embedded Korean font's Unicode map.
async function reportText(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  function text(stream:unknown){
    assert.ok(stream instanceof PDFRawStream);
    return Buffer.from(decodePDFRawStream(stream).decode()).toString('ascii');
  }
  const pages = doc.getPages().map((page) => {
    const fonts = page.node.Resources()!.lookup(PDFName.of('Font'), PDFDict);
    const font = doc.context.lookup(fonts.values()[0], PDFDict);
    const map = new Map<string, string>();
    const cmap = text(font.lookup(PDFName.of('ToUnicode')));
    for (const [, glyph, unicode] of cmap.matchAll(/<([0-9a-f]{4})>\s*<([0-9a-f]{4})>/gi)) {
      map.set(glyph.toLowerCase(), String.fromCharCode(parseInt(unicode, 16)));
    }
    const source = page.node.Contents();
    const streams = source instanceof PDFArray ? source.asArray() : [source!];
    return streams
      .flatMap((ref) => {
        const operators = text(doc.context.lookup(ref));
        return Array.from(
          operators.matchAll(/<([0-9a-f]+)>\s*Tj/gi),
          ([, encoded]) =>
            encoded
              .match(/.{4}/g)
              ?.map((g) => map.get(g.toLowerCase()) ?? '')
              .join('') ?? '',
        );
      })
      .join('\n');
  });
  return pages.join('\n');
}

test('회차별 응시·오답·제출 재확인과 공개 결정이 발행판·재시도·권한 경계를 보존한다', async (t) => {
  const app = await buildServer();
  await app.init();
  const web: FastifyInstance = app.getHttpAdapter().getInstance();
  const owner = new Pool({ connectionString: process.env.STAFF_TEST_OWNER_URL }),
    origin = process.env.STAFF_ORIGIN!;
  t.after(async () => {
    await app.close();
    await owner.end();
  });
  async function login(email: string, password: string) {
    const auth = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(auth.statusCode, 200);
    const cookie = auth.cookies.map((c) => c.name + '=' + c.value).join('; ');
    return async (
      method: HTTPMethods,
      path: string,
      payload?: object,
      status: number | number[] = 200,
    ) => {
      const r = await web.inject({
        method,
        url: '/api/school/' + path,
        headers: { cookie, origin },
        payload,
      });
      assert.ok(
        (Array.isArray(status) ? status : [status]).includes(r.statusCode),
        method + ' ' + path + ' ' + r.statusCode + ' ' + (r.statusCode >= 400 ? r.body : ''),
      );
      return r;
    };
  }
  const manager = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  const reg = async (name: string) =>
    (
      await manager('PUT', 'A/registrations/' + randomUUID(), {
        name,
        campus: '동관',
        guardian: { id: 'G1' },
        learning: true,
        billing: false,
        guardianSince: '2026-09-01',
        classIds: ['C1'],
        startsOn: '2026-09-01',
      })
    ).json().id;
  const absent = await reg('가명결시'),
    missing = await reg('가명미입력');
  const base = 'A/learning',
    exam = randomUUID(),
    task = randomUUID(),
    mark = base + '/items/' + exam + '/marks/S1',
    assignment = base + '/items/' + task + '/marks/S1';
  await teacher('PUT', base + '/lessons/L1/items/' + exam, {
    title: '가명 문항 시험',
    kind: 'assessment',
    maximum: 20,
  });
  await teacher('PUT', base + '/lessons/L1/items/' + task, {
    title: '가명 과제',
    kind: 'assignment',
    maximum: null,
  });
  const evidence: LearningEvidence = {
    questions: [{ question: '1번', unit: '시제', answer: 'incorrect', revisit: true }],
    submission: 'unknown',
    check: 'pending',
    privateNote: '직원만 읽는 가명 판단',
    share: true,
  };
  const zero = {
    status: 'scored',
    score: 0,
    comment: '다음 과제 확인',
    expectedVersion: 0,
    commandId: randomUUID(),
    attempt: 1,
    evidence,
  };
  assert.equal((await teacher('PUT', mark, zero)).json().version, 1);
  assert.equal((await teacher('PUT', mark, zero)).json().version, 1);
  await teacher('PUT', mark, { ...zero, evidence: { ...evidence, privateNote: '다른 내용' } }, 409);
  await teacher('PUT', base + '/items/' + exam + '/marks/S2', {
    ...zero,
    commandId: randomUUID(),
    evidence: null,
  });
  await teacher('PUT', base + '/items/' + exam + '/marks/' + absent, {
    ...zero,
    status: 'absent',
    score: null,
    commandId: randomUUID(),
    evidence: null,
  });
  const compare = async (which: string) =>
    (
      await teacher('GET', base + '/items/' + exam + '/comparison?attempts=' + which)
    ).json<MarkComparison>();
  const first = await compare('first');
  assert.deepEqual(
    [first.roster, first.scored, first.absent, first.unrecorded, first.mean],
    [4, 2, 1, 1, 0],
  );
  assert.equal(first.rows.find((r) => r.student === missing)?.percentile, null);
  assert.deepEqual(
    first.rows.filter((r) => r.score === 0).map((r) => r.percentile),
    [100, 100],
  );
  assert.deepEqual(first.questions, [
    { question: '1번', unit: '시제', answered: 1, incorrect: 1, blank: 0 },
  ]);
  const hw = {
    ...zero,
    status: 'partial',
    score: null,
    commandId: randomUUID(),
    evidence: { ...evidence, questions: [], submission: 'missing', check: 'pending', share: false },
  };
  await teacher('PUT', assignment, hw);
  const reports = base + '/students/S1/reports',
    preview = async () =>
      (await manager('GET', reports + '/preview?period=week&day=2026-11-09')).json<ReportPreview>();
  async function publish() {
    const draft = await preview();
    return (
      await manager(
        'POST',
        reports,
        {
          commandId: randomUUID(),
          period: 'week',
          day: '2026-11-09',
          expectedVersion: draft.latestVersion,
          digest: draft.digest,
        },
        201,
      )
    ).json<PublishedReport>();
  }
  const v1 = await publish(),
    old = v1.snapshot.items.find((r) => r.id === exam)!;
  assert.equal(old.evidence?.questions[0].answer, 'incorrect');
  assert.equal(v1.snapshot.items.find((r) => r.id === task)?.evidence, undefined);
  assert.ok(!JSON.stringify(v1.snapshot).includes('직원만'));
  await teacher(
    'PUT',
    mark,
    { ...zero, attempt: 3, expectedVersion: 1, commandId: randomUUID() },
    400,
  );
  const retry = {
    ...zero,
    attempt: 2,
    expectedVersion: 1,
    commandId: randomUUID(),
    score: 20,
    evidence: {
      ...evidence,
      questions: [{ ...evidence.questions[0], answer: 'correct', revisit: false }],
    },
  };
  await Promise.all([teacher('PUT', mark, retry), teacher('PUT', mark, retry)]);
  const latest = await compare('latest');
  assert.deepEqual(
    [latest.mean, latest.scored, latest.rows.find((r) => r.student === 'S2')?.percentile],
    [10, 2, 50],
  );
  assert.deepEqual(await compare('first'), first);
  // Older callers edit a comment without sending the new evidence or attempt fields.
  await teacher('PUT', mark, {
    status: 'scored',
    score: 20,
    comment: '재평가 확인',
    expectedVersion: 2,
    commandId: randomUUID(),
  });
  await teacher('PUT', assignment, {
    ...hw,
    expectedVersion: 1,
    commandId: randomUUID(),
    evidence: { ...hw.evidence, submission: 'submitted', check: 'requested', share: true },
  });
  await teacher('PUT', assignment, {
    ...hw,
    expectedVersion: 2,
    commandId: randomUUID(),
    status: 'complete',
    evidence: { ...hw.evidence, submission: 'submitted', check: 'verified', share: true },
  });
  const v2 = await publish();
  assert.equal(v2.version, 2);
  const fresh = v2.snapshot.items.find((r) => r.id === exam)!;
  assert.equal(fresh.attempt, 2);
  assert.equal(fresh.evidence?.questions[0].answer, 'correct');
  assert.equal(v2.snapshot.items.find((r) => r.id === task)?.evidence?.check, 'verified');
  assert.deepEqual((await manager('GET', reports + '/' + v1.id)).json().snapshot, v1.snapshot);
  assert.ok(!JSON.stringify(v2.snapshot).includes('직원만'));
  assert.match(
    (
      await PDFDocument.load((await manager('GET', reports + '/' + v2.id + '/pdf')).rawPayload)
    ).getTitle()!,
    /2판/,
  );
  const originalPdf = await reportText(
    (await manager('GET', reports + '/' + v1.id + '/pdf')).rawPayload,
  );
  const revisedPdf = await reportText(
    (await manager('GET', reports + '/' + v2.id + '/pdf')).rawPayload,
  );
  assert.match(originalPdf, /시제 · 오답 · 재학습 단원/);
  assert.match(revisedPdf, /시제 · 정답/);
  assert.match(revisedPdf, /재확인 완료/);
  assert.doesNotMatch(originalPdf + revisedPdf, /직원만/);
  const comparison = base + '/items/' + exam + '/comparison?attempts=latest';
  async function comparisonHead(get: typeof manager, path: string, status: number) {
    const response = await get('HEAD', path, undefined, status);
    assert.equal(response.rawPayload.length, 0);
    assert.match(String(response.headers['cache-control']), /no-store/);
  }
  await comparisonHead(manager, comparison, 200);
  await comparisonHead(teacher, comparison, 200);
  await comparisonHead(manager, comparison.replace(/^A/, 'B'), 404);
  await comparisonHead(teacher, comparison.replace(/^A/, 'B'), 403);
  await manager('GET', 'B/learning/items/' + exam + '/comparison?attempts=first', undefined, 404);
  await teacher('GET', 'B/learning/items/' + exam + '/comparison?attempts=first', undefined, 403);
  await owner.query(
    "UPDATE school.assignments SET active=false WHERE org='A' AND actor='T1' AND class_id='C1'",
  );
  try {
    await teacher('GET', base + '/items/' + exam + '/comparison?attempts=latest', undefined, 404);
    await comparisonHead(teacher, comparison, 404);
    await teacher('PUT', mark, retry, 404);
  } finally {
    await owner.query(
      "UPDATE school.assignments SET active=true WHERE org='A' AND actor='T1' AND class_id='C1'",
    );
  }
});
