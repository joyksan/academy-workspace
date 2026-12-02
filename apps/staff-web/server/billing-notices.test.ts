import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './api.ts';
import { NhnNoticeGateway, NoticeGateway, type NoticeTarget } from './notice-gateway.ts';
import { SchoolStore } from './school.ts';
import type { InvoicePage } from '../shared/billing.ts';

test('청구 안내 수신 자격, 발송 요청과 공급자 결과', async (t) => {
  const app = await buildServer();
  await app.init();
  const web: FastifyInstance = app.getHttpAdapter().getInstance();
  const owner = new Pool({ connectionString: process.env.STAFF_TEST_OWNER_URL });
  t.after(async () => {
    await app.close();
    await owner.end();
  });
  const origin = process.env.STAFF_ORIGIN!;
  async function login(email: string, password: string) {
    const res = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(res.statusCode, 200);
    return res.cookies.map((k) => k.name + '=' + k.value).join('; ');
  }
  const desk = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  const req = (method: 'GET' | 'HEAD' | 'PUT' | 'POST', url: string, payload?: object, cookie = desk) =>
    web.inject({ method, url, headers: { origin, cookie }, payload });
  const base = '/api/school/A/students/S3/billing/';
  const id = randomUUID(),
    path = base + id + '/notice';
  const issue = async (id: string) =>
    assert.equal(
      (await req('PUT', base + id, { title: '가명 안내 검증', guardian: 'G3', amount: 100000 })).statusCode,
      200,
    );
  const states = async (url: string) =>
    (await req('GET', url)).json().history.map((row: { state: string }) => row.state);
  async function listed(invoice: string) {
    const response = await req('GET', '/api/school/A/billing');
    assert.equal(response.statusCode, 200);
    const row = response.json<InvoicePage>().rows.find((r) => r.id === invoice);
    assert.ok(row);
    return row.notice;
  }
  await issue(id);
  assert.equal(await listed(id), null);
  await t.test('현재 청구 수신권과 운영 권한을 발송 전에 다시 읽는다', async () => {
    for (const [method, where] of [
      ['GET', path],
      ['PUT', path],
      ['POST', path + '/result'],
    ] as const) {
      assert.equal((await req(method, where, undefined, teacher)).statusCode, 403);
      assert.equal((await req(method, where.replace('/A/', '/B/'))).statusCode, 404);
      assert.equal((await req(method, where.replace('/S3/', '/S2/'))).statusCode, 404);
    }
    for (const [url, cookie, status] of [
      [path, desk, 200], [path, teacher, 403], [path, '', 401],
      [path.replace('/A/', '/B/'), desk, 404],
    ] as const) {
      const response = await req('HEAD', url, undefined, cookie);
      assert.equal(response.statusCode, status);
      assert.equal(response.rawPayload.length, 0);
      assert.match(String(response.headers['cache-control']), /no-store/);
    }
    assert.deepEqual(await states(path), []);
    assert.equal((await owner.query('SELECT FROM billing.simulated_notices WHERE invoice=$1', [id])).rowCount, 0);
    await owner.query("UPDATE school.guardian_links SET billing=false WHERE guardian='G3'");
    try {
      assert.ok((await req('GET', path)).json().unavailable);
      assert.equal((await req('PUT', path, { guardian: 'G1' })).statusCode, 409);
      assert.deepEqual(await states(path), []);
    } finally {
      await owner.query("UPDATE school.guardian_links SET billing=true WHERE guardian='G3'");
    }
  });
  await t.test('동시 발송·지연·중복 결과가 하나의 발송과 이력으로 수렴한다', async () => {
    const results = await Promise.all([req('PUT', path), req('PUT', path)]);
    assert.deepEqual(
      results.map((r) => r.statusCode),
      [200, 200],
    );
    assert.deepEqual(await states(path), ['requested', 'accepted']);
    assert.deepEqual(await listed(id), { provider: 'local', state: 'accepted' });
    const otherOrg = await req('GET', '/api/school/B/billing');
    assert.equal(otherOrg.statusCode, 200);
    assert.ok(!otherOrg.json<InvoicePage>().rows.some((row) => row.id === id));
    assert.equal((await req('GET', '/api/school/A/billing', undefined, teacher)).statusCode, 403);
    assert.equal(
      (await owner.query('SELECT FROM billing.simulated_notices WHERE invoice=$1', [id])).rowCount,
      1,
    );
    await owner.query("UPDATE billing.simulated_notices SET outcome='accepted' WHERE invoice=$1", [id]);
    assert.equal((await req('POST', path + '/result')).statusCode, 200);
    assert.deepEqual(await states(path), ['requested', 'accepted']);
    await owner.query("UPDATE billing.simulated_notices SET outcome='delivered' WHERE invoice=$1", [id]);
    await Promise.all([req('POST', path + '/result'), req('POST', path + '/result')]);
    await owner.query("UPDATE billing.simulated_notices SET outcome='accepted' WHERE invoice=$1", [id]);
    await req('POST', path + '/result');
    await req('PUT', path);
    assert.deepEqual(await states(path), ['requested', 'accepted', 'delivered']);
    assert.deepEqual(await listed(id), { provider: 'local', state: 'delivered' });
    const school = app.get(SchoolStore);
    const user = (await owner.query("SELECT auth_id FROM school.employees WHERE actor='M1'")).rows[0].auth_id;
    await assert.rejects(
      school.scope(user, 'A', (c) => c.query('DELETE FROM billing.notice_audit WHERE false')),
      /permission denied/,
    );
  });
  await t.test('수납한 청구 제한과 공급자 응답 유실 후 원 요청 조회', async () => {
    const paid = randomUUID();
    await issue(paid);
    assert.equal(
      (await req('PUT', base + paid + '/operations/' + randomUUID(), { kind: 'receipt', amount: 100000 }))
        .statusCode,
      200,
    );
    assert.equal((await req('PUT', base + paid + '/notice')).statusCode, 409);
    const lost = randomUUID();
    await issue(lost);
    const endpoint = base + lost + '/notice',
      gateway = app.get(NoticeGateway),
      original = gateway.submit;
    let attempts = 0;
    gateway.submit = async () => {
      attempts++;
      throw Error('simulated timeout');
    };
    try {
      assert.equal((await req('PUT', endpoint)).statusCode, 500);
      assert.equal((await req('PUT', endpoint)).statusCode, 200);
      await req('POST', endpoint + '/result');
      assert.deepEqual(await states(endpoint), ['requested']);
      assert.deepEqual(await listed(lost), { provider: 'local', state: 'requested' });
      assert.equal(attempts, 1);
      await owner.query("INSERT INTO billing.simulated_notices(invoice,outcome) VALUES($1,'failed')", [lost]);
      await req('POST', endpoint + '/result');
      await req('POST', endpoint + '/result');
      assert.deepEqual(await states(endpoint), ['requested', 'accepted', 'failed']);
      assert.deepEqual(await listed(lost), { provider: 'local', state: 'failed' });
    } finally {
      gateway.submit = original;
    }
  });
  await t.test('중단된 안내의 시험 구분과 상태만 목록에 노출한다', async () => {
    const stopped = randomUUID();
    await issue(stopped);
    const client = await owner.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "SELECT set_config('school.actor','M1',true), set_config('school.request',$1,true)",
        [randomUUID()],
      );
      await client.query(
        "INSERT INTO billing.notices(invoice,org,provider,template) VALUES($1,'A','nhn-test','fixture')",
        [stopped],
      );
      await client.query("UPDATE billing.notices SET state='withdrawn' WHERE invoice=$1", [stopped]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    assert.deepEqual(await listed(stopped), { provider: 'nhn-test', state: 'withdrawn' });
    assert.deepEqual(await states(base + stopped + '/notice'), ['requested', 'withdrawn']);
  });
});

test('NHN 시험 어댑터는 지정 수신자, 원 청구와 확인된 공급자 결과만 연결한다', async (t) => {
  const env = {
    STAFF_ALIM_MODE: 'nhn-test',
    STAFF_ALIM_TEMPLATE: 'bill-test',
    STAFF_ALIM_APP_KEY: 'fixture-app',
    STAFF_ALIM_SECRET_KEY: 'fixture-secret',
    STAFF_ALIM_SENDER_KEY: 'fixture-channel',
    STAFF_ALIM_TEST_ORG: 'A',
    STAFF_ALIM_TEST_GUARDIAN: 'G3',
    STAFF_ALIM_TEST_PHONE: '01000000000',
  };
  const before = Object.keys(env).map((k) => process.env[k]);
  Object.assign(process.env, env);
  t.after(() =>
    Object.keys(env).forEach((k, i) => {
      if (before[i] === undefined) delete process.env[k];
      else process.env[k] = before[i];
    }),
  );
  const target: NoticeTarget = {
    invoice: randomUUID(),
    org: 'A',
    guardian: 'G3',
    title: '가명 항목',
    amount: 100000,
    provider: 'nhn-test',
    template: 'bill-test',
    created_at: new Date(),
    request_id: null,
    recipient_seq: null,
  };
  const row = {
    recipientNo: env.STAFF_ALIM_TEST_PHONE,
    recipientSeq: 0,
    recipientGroupingKey: target.invoice,
    senderGroupingKey: target.invoice,
    senderKey: env.STAFF_ALIM_SENDER_KEY,
    templateCode: target.template,
    requestId: 'provider-id',
    messageStatus: 'COMPLETED',
    resultCode: '1000',
  };
  const attempts: { url: URL; init?: RequestInit }[] = [];
  let body: object = {
    message: {
      requestId: 'provider-id',
      senderGroupingKey: target.invoice,
      sendResults: [{ ...row, resultCode: 0 }],
    },
  };
  const gateway = new NhnNoticeGateway(async (url, init) => {
    attempts.push({ url: new URL(String(url)), init });
    return Response.json({ header: { isSuccessful: true }, ...body });
  });
  await assert.rejects(gateway.submit({ ...target, guardian: 'G1' }), /지정 수신자/);
  assert.deepEqual(await gateway.submit(target), { state: 'accepted', requestId: 'provider-id', seq: 0 });
  assert.equal(attempts.length, 1);
  const send = attempts[0].init!;
  assert.equal(new Headers(send.headers).get('X-NC-API-IDEMPOTENCY-KEY'), target.invoice);
  const payload = JSON.parse(String(send.body));
  assert.equal(payload.senderGroupingKey, target.invoice);
  assert.deepEqual(payload.recipientList, [
    {
      recipientNo: row.recipientNo,
      recipientGroupingKey: target.invoice,
      resendParameter: { isResend: false },
      templateParameter: { 청구항목: '가명 항목', 청구금액: '100,000원' },
    },
  ]);
  body = { messageSearchResultResponse: { messages: [row], totalCount: 1 } };
  assert.equal((await gateway.read(target))?.state, 'delivered');
  assert.ok(attempts.at(-1)!.url.searchParams.get('startRequestDate'));
  await gateway.read({ ...target, request_id: row.requestId, recipient_seq: 0 });
  assert.equal(attempts.at(-1)!.url.searchParams.get('requestId'), row.requestId);
  for (const [messageStatus, resultCode, expected] of [
    ['COMPLETED', undefined, 'accepted'],
    ['COMPLETED', 'MRC01', 'accepted'],
    ['COMPLETED', '3005', 'accepted'],
    ['COMPLETED', '3006', 'failed'],
    ['COMPLETED', '3008', 'failed'],
    ['COMPLETED', 'unknown', 'accepted'],
    ['SENDING', '1000', 'accepted'],
    ['FAILED', '3008', 'failed'],
    ['CANCEL', undefined, 'failed'],
    ['COMPLETED', '1000', 'delivered'],
  ]) {
    body = { messageSearchResultResponse: { messages: [{ ...row, messageStatus, resultCode }], totalCount: 1 } };
    assert.equal((await gateway.read(target))?.state, expected);
  }
  assert.equal(attempts.filter((a) => a.init?.method === 'POST').length, 1);
  body = {
    messageSearchResultResponse: { messages: [{ ...row, recipientGroupingKey: 'other' }], totalCount: 1 },
  };
  await assert.rejects(gateway.read(target), /공급자 결과/);
  body = { messageSearchResultResponse: { messages: [], totalCount: 0 } };
  assert.equal(await gateway.read(target), null);
});
