import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { buildServer } from './api.ts';
import { Store } from './store.ts';
import type { AuditEntry, Original, Space } from '../shared/contracts.ts';
import type { FastifyInstance } from 'fastify';

test('직원 웹 · 독립 PostgreSQL 조직 경계와 원문, 변경 이력', async (t) => {
  const app = await buildServer();
  await app.init();
  const server: FastifyInstance = app.getHttpAdapter().getInstance();
  const db = app.get(Store);
  t.after(() => app.close());
  const anonymousHead = await server.inject({ method: 'HEAD', url: '/api/session' });
  assert.equal(anonymousHead.statusCode, 401);
  assert.equal(anonymousHead.rawPayload.length, 0);
  assert.equal(anonymousHead.headers['cache-control'], 'private, no-store');
  assert.equal(anonymousHead.headers['set-cookie'], undefined);
  const session = await server.inject({ url: '/api/session' });
  assert.equal(session.statusCode, 200, session.body);
  const cookie = (session.headers['set-cookie'] as string).split(';')[0];
  const req = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, identity = cookie) =>
    server.inject({ method, url, headers: { cookie: identity }, payload });
  const get = (url: string) => req('GET', url);
  const A = '/api/w/A',
    B = '/api/w/B';
  const act = (action: string) => req('POST', A + '/demo/case', { action });
  const audit = async () => (await get(A + '/audit')).json<AuditEntry[]>();

  await t.test('시안 HEAD는 세션을 만들지 않고 기존 세션과 조직 범위를 따른다', async () => {
    for (const [url, status] of [['/api/session', 200], [A + '/space', 200], [B + '/space', 403]] as const) {
      assert.equal((await get(url)).statusCode, status);
      const head = await server.inject({ method: 'HEAD', url, headers: { cookie } });
      assert.equal(head.statusCode, status);
      assert.equal(head.rawPayload.length, 0);
      assert.equal(head.headers['cache-control'], 'private, no-store');
      assert.equal(head.headers['set-cookie'], undefined);
    }
  });

  await t.test('목록·전역검색·직접 원본에 조직과 파일 공유가 적용된다', async () => {
    const list = (await get(A + '/space')).json<Space>();
    assert.equal(list.files.length, 7);
    assert.equal(list.folders.length, 5);
    const hits = (await get(A + '/search?q=' + encodeURIComponent('독해'))).json();
    assert.deepEqual(hits.map((f: { id: string }) => f.id).sort(), ['A02', 'F1']);
    const originals = await Promise.all(
      ['F1', 'A02'].map(async (id) => (await get(A + '/files/' + id + '/reader')).json<Original>()),
    );
    assert.notEqual(originals[0].title, originals[1].title);
    const pdf = await get(A + '/files/F1/original');
    assert.equal(pdf.statusCode, 200, pdf.body.slice(0, 80));
    assert.equal((await PDFDocument.load(pdf.rawPayload)).getTitle(), originals[0].title);
    const csv = await get(A + '/files/A03/original');
    assert.match(csv.body, /Reading 01,12,15000/);
    assert.equal((await get(B + '/space')).statusCode, 403);
    assert.equal((await get(A + '/files/F2/reader')).statusCode, 404);
    const separate = await server.inject({ url: '/api/session' });
    const other = (separate.headers['set-cookie'] as string).split(';')[0];
    assert.notEqual(other, cookie);
    await act('move');
    assert.equal((await req('GET', A + '/files/F1/reader', undefined, other)).json().file.name, '독해.pdf');
  });
  await t.test('같은 ID의 이동과 한 직원의 해제, 다른 직원의 열람', async () => {
    const doc = (await get(A + '/files/F1/reader')).json<Original>();
    assert.equal(doc.file.parent, 'A-office');
    assert.match(doc.title, /Library Garden/);
    await act('move');
    await act('revoke');
    for (const suffix of ['reader', 'original'])
      assert.equal((await get(A + '/files/F1/' + suffix)).statusCode, 404);
    assert(!(await get(A + '/space')).json<Space>().files.some((f) => f.id === 'F1'));
    assert.equal((await get(A + '/search?q=' + encodeURIComponent('개정'))).json().length, 0);
    const history = await audit();
    assert.deepEqual(
      history
        .filter((x) => x.entity !== 'originals')
        .map((x) => x.entity)
        .sort(),
      ['files', 'grants'],
    );
    assert.deepEqual(
      history
        .filter((x) => x.operation === 'REQUEST')
        .map((x) => x.target)
        .sort(),
      ['A03', 'F1'],
    );
    assert.deepEqual(history.find((x) => x.entity === 'files')!.before_value, {
      name: '독해.pdf',
      parent: 'A-ga',
    });
    assert.equal(history.find((x) => x.entity === 'grants')!.after_value?.active, false);
    assert(history.every((x) => x.actor === 'M1' && x.request_id.length === 36));
    await req('POST', '/api/demo/actor', { actor: 'T1' });
    assert.equal((await get(A + '/files/F1/reader')).statusCode, 200);
    assert.equal((await get(A + '/audit')).statusCode, 403);
    assert.equal((await req('POST', '/api/session/org', { org: 'B' })).statusCode, 403);
    await req('POST', '/api/demo/actor', { actor: 'M1' });
  });
  await t.test('동시 읽음 재시도·롤백·감사 행 변경 차단', async () => {
    const results = await Promise.all([0, 1, 2].map(() => req('PUT', A + '/notices/n1/read', {})));
    assert(results.every((r) => r.statusCode === 200));
    assert.equal((await audit()).filter((x) => x.entity === 'reads' && x.target === 'n1').length, 1);
    const id = cookie.slice(cookie.indexOf('=') + 1);
    const scope = { id, requestId: randomUUID() };
    const count = (await audit()).length;
    await assert.rejects(
      db.scoped(scope, 'A', async (c) => {
        await c.query("UPDATE staff.files SET name='취소할 변경' WHERE file_id='A02'");
        throw new Error('rollback case');
      }),
      /rollback case/,
    );
    assert.equal((await audit()).length, count);
    assert.equal((await get(A + '/files/A02/reader')).json<Original>().file.name, '독해.pdf');
    await assert.rejects(
      db.scoped(scope, 'A', async (c) => c.query("UPDATE staff.audit SET actor='fixture' WHERE false")),
      /permission denied/,
    );
    await db.scoped(scope, 'A', async (c) => {
      assert.equal((await c.query("SELECT * FROM staff.files WHERE org='B'")).rowCount, 0);
    });
    await act('reset');
    assert((await audit()).some((x) => x.entity === 'reads' && x.operation === 'DELETE'));
    assert.equal((await get(A + '/files/F1/reader')).json<Original>().file.parent, 'A-ga');
  });
  await t.test('불러오기 재시도·조직 전환·이력 재조회', async () => {
    await act('fail-list');
    assert.equal((await get(A + '/space')).statusCode, 503);
    assert.equal((await get(A + '/space')).statusCode, 200);
    assert.equal((await get(A + '/files/A06/reader')).statusCode, 503);
    assert.equal((await get(A + '/files/A06/reader')).statusCode, 200);
    await req('POST', '/api/session/org', { org: 'B' });
    assert.equal((await get(A + '/search?q=')).statusCode, 403);
    assert.equal((await get(A + '/files/A02/original')).statusCode, 403);
    assert((await get(B + '/space')).json<Space>().files.some((x) => x.id === 'F2'));
    assert.equal((await get(B + '/audit')).statusCode, 403);
    await req('POST', '/api/session/org', { org: 'A' });
    const second = await buildServer();
    try {
      await second.init();
      const fresh = await second
        .getHttpAdapter()
        .getInstance()
        .inject({ url: A + '/audit', headers: { cookie } });
      assert.equal(fresh.statusCode, 200);
      assert(fresh.json().length >= 5);
    } finally {
      await second.close();
    }
  });
});
