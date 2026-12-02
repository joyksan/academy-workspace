import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import type { FastifyInstance } from 'fastify';
import type { ConsultationCommand } from '../shared/consultations.ts';
import { buildServer } from './api.ts';
import { SchoolStore } from './school.ts';
import { saveConsultation } from './consultations.ts';

test('학생 상담의 인계와 버전별 열람 범위', async (t) => {
  const app = await buildServer();
  await app.init();
  const web: FastifyInstance = app.getHttpAdapter().getInstance();
  const owner = new Pool({ connectionString: process.env.STAFF_TEST_OWNER_URL });
  const scope = app.get(SchoolStore);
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
    return res.cookies.map((c) => c.name + '=' + c.value).join('; ');
  }
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  const manager = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const actorId = (await owner.query("SELECT auth_id FROM school.employees WHERE actor='T1'")).rows[0]
    .auth_id;
  const base = '/api/school/A/students/S2/consultations';
  const id = randomUUID(),
    target = base + '/' + id;
  const get = (cookie: string, url = base) => web.inject({ url, headers: { cookie } });
  const put = (cookie: string, payload: ConsultationCommand, url = target) =>
    web.inject({ method: 'PUT', url, headers: { origin, cookie }, payload });
  const initial = {
    day: '2026-11-24',
    counselor: 'M1',
    body: '가명 학생과 읽기 연습을 상의했다.',
    expectedVersion: 0,
    commandId: randomUUID(),
  };

  await t.test('교차 입력, 동일 요청 동시 재시도와 원자적인 감사', async () => {
    assert.equal((await get('', base)).statusCode, 401);
    assert.equal((await get(teacher)).json().records.length, 0);
    for (const res of await Promise.all([put(teacher, initial), put(teacher, initial)])) {
      assert.equal(res.statusCode, 200, res.body);
      assert.equal(res.json().version, 1);
    }
    const state = (await get(manager)).json();
    assert.equal(state.canReadHistory, true);
    assert.deepEqual(
      [state.records[0].enteredBy, state.records[0].counselorName, state.records[0].body],
      ['한도윤', '윤서진', initial.body],
    );
    const audit = await owner.query('SELECT * FROM school.consultation_audit WHERE consultation=$1', [id]);
    assert.equal(audit.rowCount, 1);
    assert.equal(audit.rows[0].actor, 'T1');
    assert.equal(audit.rows[0].command_id, initial.commandId);
    assert.match(audit.rows[0].request_id, /^[\da-f-]{36}$/);
    assert.ok(!JSON.stringify(audit.rows).includes(initial.body));
    assert.equal((await put(teacher, { ...initial, body: '다른 내용' })).statusCode, 409);
  });

  await t.test('다른 직원 정정, 과거 본문은 운영 담당만 열람, 무변경과 동시 수정', async () => {
    const edit = {
      ...initial,
      counselor: 'T1',
      body: '이번 주 독해 과제 범위를 정정했다.',
      expectedVersion: 1,
      commandId: randomUUID(),
    };
    assert.equal((await put(manager, edit)).json().version, 2);
    const view = await get(teacher);
    assert.equal(view.json().canReadHistory, false);
    assert.equal(view.json().records[0].editor, '윤서진');
    assert.ok(!view.body.includes(initial.body));
    assert.equal((await get(teacher, target + '/history')).statusCode, 403);
    const history = (await get(manager, target + '/history')).json();
    assert.deepEqual(
      history.map((v: { version: number; body: string }) => [v.version, v.body]),
      [
        [2, edit.body],
        [1, initial.body],
      ],
    );
    assert.equal((await put(teacher, initial)).json().version, 1);
    assert.equal(
      (await put(teacher, { ...edit, expectedVersion: 2, commandId: randomUUID() })).json().version,
      2,
    );
    await scope.scope(actorId, 'A', async (db) => {
      assert.deepEqual(
        (await db.query('SELECT version FROM school.consultation_versions WHERE consultation=$1', [id])).rows,
        [{ version: 2 }],
      );
      assert.equal((await db.query('SELECT FROM school.consultation_audit')).rowCount, 0);
    });
    const results = await Promise.all(
      [teacher, manager].map((cookie, index) =>
        put(cookie, {
          ...edit,
          body: '가명 후속 상담 ' + index,
          expectedVersion: 2,
          commandId: randomUUID(),
        }),
      ),
    );
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
    assert.equal((await get(manager, target + '/history')).json().length, 3);
    assert.equal(
      (await owner.query('SELECT FROM school.consultation_audit WHERE consultation=$1', [id])).rowCount,
      3,
    );
  });

  await t.test('조직·학생·조교와 담당권 회수 뒤에는 현재 세션과 재시도도 차단', async () => {
    const work = '/api/school/A/consultations';
    const reads = [base, target + '/history', work, work + '/overview'] as const;
    const readContract = async (cookie: string, url: string, status: number) => {
      assert.equal((await get(cookie, url)).statusCode, status, url);
      const head = await web.inject({ method: 'HEAD', url, headers: { cookie } });
      assert.equal(head.statusCode, status, url);
      assert.equal(head.rawPayload.length, 0, url);
      assert.equal(head.headers['cache-control'], 'private, no-store', url);
    };
    for (const url of reads) {
      await readContract(manager, url, 200);
      await readContract('', url, 401);
      await readContract(teacher, url, url.endsWith('/history') ? 403 : 200);
      await readContract(teacher, url.replace('/A/', '/B/'), 403);
    }
    assert.equal((await get(teacher, work + '?q=S2')).json().rows[0].id, id);
    assert.equal((await get(manager, work.replace('/A/', '/B/'))).json().rows.length, 0);
    for (const path of [base.replace('S2', 'S1'), base.replace('S2', 'S4')]) {
      assert.equal((await get(teacher, path)).statusCode, 404);
      assert.equal((await put(teacher, initial, path + '/' + id)).statusCode, 404);
    }
    assert.equal((await get(manager, target.replace('S2', 'S5') + '/history')).statusCode, 404);
    assert.equal((await get(teacher, base.replace('/A/', '/B/'))).statusCode, 403);
    assert.equal(
      (await get(manager, base.replace('/A/students/S2', '/B/students/S4'))).json().records.length,
      0,
    );
    try {
      await owner.query("UPDATE school.memberships SET role='assistant' WHERE org='A' AND actor='T1'");
      for (const url of reads) await readContract(teacher, url, url === base ? 404 : 403);
      assert.equal((await put(teacher, initial)).statusCode, 404);
      assert.equal((await get(teacher, target + '/history')).statusCode, 403);
      await owner.query("UPDATE school.memberships SET role='teacher' WHERE org='A' AND actor='T1'");
      await owner.query(
        "UPDATE school.assignments SET active=false WHERE org='A' AND actor='T1' AND class_id='C1'",
      );
      assert.equal((await get(teacher)).statusCode, 200);
      await owner.query(
        "UPDATE school.assignments SET active=false WHERE org='A' AND actor='T1' AND class_id='C4'",
      );
      assert.equal((await get(teacher)).statusCode, 404);
      assert.equal((await put(teacher, initial)).statusCode, 404);
      assert.equal((await get(teacher, work)).json().rows.length, 0);
      assert.equal((await get(manager)).json().records.length, 1);
    } finally {
      await owner.query("UPDATE school.memberships SET role='teacher' WHERE org='A' AND actor='T1'");
      await owner.query("UPDATE school.assignments SET active=true WHERE org='A' AND actor='T1'");
    }
  });

  await t.test('기존 상담 제목·유형과 독립 후속 조치를 버전별로 유지한다', async () => {
    const id = randomUUID(),
      where = base + '/' + id;
    const create = { ...initial, commandId: randomUUID() };
    assert.equal((await put(teacher, create, where)).statusCode, 200);
    const read = async () => (await get(teacher)).json().records.find((r: { id: string }) => r.id === id);
    assert.equal((await read()).category, 'unclassified');
    const tasks = [
      { kind: 'contact' as const, owner: 'T1', due: '', done: false },
      { kind: 'share' as const, owner: 'M1', due: '2026-12-01', done: false },
    ];
    const edit = {
      ...create,
      title: '읽기 과제',
      category: 'learning' as const,
      followups: tasks,
      expectedVersion: 1,
      commandId: randomUUID(),
    };
    assert.equal((await put(teacher, edit, where)).json().version, 2);
    tasks[0].done = true;
    const done = { ...edit, expectedVersion: 2, commandId: randomUUID() };
    assert.equal((await put(teacher, done, where)).json().version, 3);
    assert.equal((await put(teacher, done, where)).json().version, 3);
    assert.deepEqual((await read()).followups, tasks);
    assert.equal(
      (await put(teacher, { ...create, expectedVersion: 3, commandId: randomUUID() }, where)).json().version,
      3,
    );
    assert.equal((await read()).title, '읽기 과제');
    assert.equal(
      (
        await put(
          teacher,
          {
            ...done,
            expectedVersion: 3,
            commandId: randomUUID(),
            followups: [{ ...tasks[0], owner: 'outside' }],
          },
          where,
        )
      ).statusCode,
      400,
    );
    const versions = (await get(manager, where + '/history')).json();
    assert.deepEqual(
      versions.map((v: { version: number }) => v.version),
      [3, 2, 1],
    );
    assert.equal(versions[1].followups[0].done, false);
  });
  await t.test('입력 검증과 롤백, 업무 버전과 감사의 변경 제한', async () => {
    for (const fields of [
      { day: '2026-02-30' },
      { day: '0000-01-01' },
      { body: '   ' },
      { body: '가'.repeat(4001) },
      { counselor: 'unknown' },
    ]) {
      const res = await put(
        teacher,
        { ...initial, ...fields, commandId: randomUUID() },
        base + '/' + randomUUID(),
      );
      assert.equal(res.statusCode, 400, res.body);
    }
    const rollbackId = randomUUID(),
      commandId = randomUUID();
    await assert.rejects(
      scope.scope(actorId, 'A', async (db, member) => {
        await saveConsultation(db, member, 'A', 'S2', rollbackId, { ...initial, commandId });
        throw Error('rollback');
      }),
      /rollback/,
    );
    for (const [table, column] of [
      ['consultations', 'id'],
      ['consultation_versions', 'consultation'],
      ['consultation_audit', 'consultation'],
      ['consultation_commands', 'consultation'],
    ]) {
      assert.equal(
        (await owner.query('SELECT FROM school.' + table + ' WHERE ' + column + '=$1', [rollbackId]))
          .rowCount,
        0,
      );
    }
    for (const table of ['consultation_audit', 'consultation_versions']) {
      await assert.rejects(
        scope.scope(actorId, 'A', (db) => db.query('DELETE FROM school.' + table + ' WHERE false')),
        /permission denied/,
      );
    }
  });
});
