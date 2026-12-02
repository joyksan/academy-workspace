import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Pool } from 'pg';
import type { FastifyInstance } from 'fastify';
import { unzipSync, strFromU8 } from 'fflate';
import { buildServer } from './api.ts';
import type { ConsultationCommand, DeskOverview, DeskPage } from '../shared/consultations.ts';
import { consultationMonthRange } from '../shared/consultations.ts';

test('상담 기간의 양 끝은 윤년과 연도가 바뀌는 달에도 서울 달력 날짜다', () => {
  assert.deepEqual(consultationMonthRange('2024-03', 'last'), { from: '2024-02-01', to: '2024-02-29' });
  assert.deepEqual(consultationMonthRange('2025-01', 'last'), { from: '2024-12-01', to: '2024-12-31' });
});

test('상담 데스크의 지표·선택·엑셀을 같은 권한과 상담 원본에서 처리한다', async (t) => {
  const app = await buildServer();
  await app.init();
  const web: FastifyInstance = app.getHttpAdapter().getInstance();
  const owner = new Pool({ connectionString: process.env.STAFF_TEST_OWNER_URL });
  t.after(async () => {
    await app.close();
    await owner.end();
  });
  const origin = process.env.STAFF_ORIGIN!,
    base = '/api/school/A/consultations';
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
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!),
    manager = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const get = (path: string, cookie = teacher) => web.inject({ url: base + path, headers: { cookie } });
  const post = (path: string, cookie = teacher, payload?: object) =>
    web.inject({
      method: 'POST',
      url: base + path,
      headers: { origin, cookie },
      ...(payload ? { payload } : {}),
    });
  async function list(path: string, cookie = teacher) {
    const r = await get(path, cookie);
    assert.equal(r.statusCode, 200, r.body);
    return r.json<DeskPage>();
  }
  async function counts(cookie = teacher) {
    const r = await get('/overview', cookie);
    assert.equal(r.statusCode, 200, r.body);
    return r.json<DeskOverview>();
  }
  const before = await counts();
  const current = before.month + '-01';
  const last = new Date(Date.parse(current) - 86400000).toISOString().slice(0, 10);
  async function create(student: string, extra: Partial<ConsultationCommand>, cookie = teacher) {
    const id = randomUUID();
    const res = await web.inject({
      method: 'PUT',
      url: '/api/school/A/students/' + student + '/consultations/' + id,
      headers: { origin, cookie },
      payload: {
        commandId: randomUUID(),
        expectedVersion: 0,
        day: current,
        counselor: 'T1',
        body: '가명 데스크 검증',
        ...extra,
      },
    });
    assert.equal(res.statusCode, 200, res.body);
    return id;
  }
  const marker = '리스트범위검수';
  const old = await create('S5', {
    title: marker + ' 지난달',
    day: last,
    category: 'learning',
    followups: [
      { kind: 'contact', owner: 'T1', due: '', done: true },
      { kind: 'share', owner: 'M1', due: '', done: false },
    ],
  });
  const fresh = await create('S5', {
    title: marker + ' 이번달',
    category: 'learning',
    followups: [
      { kind: 'contact', owner: 'T1', due: '', done: false },
      { kind: 'share', owner: 'M1', due: '', done: false },
    ],
  });
  const hidden = await create('S3', { title: marker + ' 권한밖' }, manager);
  await t.test('서울 월 경계·지난달 후속·담당자와 종류 결합·중복 수강 학생', async () => {
    const after = await counts(),
      roster = await list('?view=missing');
    assert.equal(after.monthly, before.monthly + 1);
    assert.equal(after.pending, before.pending + 2);
    assert.equal(after.missing, before.missing - 1);
    assert.equal(roster.students.length, after.missing);
    assert.equal(new Set(roster.students.map((s) => s.id)).size, roster.students.length);
    const q = '?q=' + encodeURIComponent(marker);
    assert.deepEqual(
      (await list(q + '&period=last&category=learning&follow=share&owner=M1')).rows.map((r) => r.id),
      [old],
    );
    assert.deepEqual((await list(q + '&period=last&follow=contact&owner=T1')).rows, []);
    assert.deepEqual((await list(q + '&follow=share&owner=T1')).rows, []);
    assert.deepEqual(
      (await list(q + '&period=month&counselor=T1&follow=pending&owner=T1')).rows.map((r) => r.id),
      [fresh],
    );
    assert.equal((await list(q, manager)).rows.length, 3);
    assert.equal((await get('?period=invalid')).statusCode, 400);
  });
  const batch = {
    tag: '다음 상담',
    commandId: randomUUID(),
    items: [
      { id: old, version: 1 },
      { id: fresh, version: 1 },
    ],
  };
  await t.test('일괄 태그 동시 재시도·감사·버전 충돌 전체 롤백', async () => {
    const results = await Promise.all([post('/tags', teacher, batch), post('/tags', teacher, batch)]);
    assert.deepEqual(
      results.map((r) => r.statusCode),
      [200, 200],
    );
    const records = (await list('?q=' + encodeURIComponent(batch.tag))).rows;
    assert.equal((await post('/tags', teacher, { ...batch, operation: 'add' })).statusCode, 200);
    assert.equal(records.length, 2);
    assert.ok(records.every((r) => r.version === 2 && r.tags.length === 1));
    const audit = await owner.query(
      'SELECT request_id FROM school.consultation_audit WHERE consultation=ANY($1::uuid[]) AND version=2',
      [[old, fresh]],
    );
    assert.equal(audit.rowCount, 2);
    assert.equal(new Set(audit.rows.map((r) => r.request_id)).size, 1);
    assert.equal((await post('/tags', teacher, { ...batch, tag: '다른 요청' })).statusCode, 409);
    // Force a stale version on the second record in lock order.
    const ordered = [old, fresh].sort();
    assert.equal(
      (
        await post('/tags', teacher, {
          tag: '원자성',
          commandId: randomUUID(),
          items: ordered.map((id, i) => ({ id, version: i === 0 ? 2 : 1 })),
        })
      ).statusCode,
      409,
    );
    assert.equal((await list('?q=' + encodeURIComponent('원자성'))).rows.length, 0);
    assert.equal(
      (
        await post('/tags', teacher, {
          ...batch,
          commandId: randomUUID(),
          items: [
            { id: fresh, version: 2 },
            { id: hidden, version: 1 },
          ],
        })
      ).statusCode,
      403,
    );
  });
  await t.test(
    '태그 이름 변경·제거는 선택 범위에서만 적용하고 재시도와 충돌에서도 이력을 보존한다',
    async () => {
      const previous = batch.tag,
        next = '연락 완료';
      const untouched = await create('S5', { title: '선택 밖 태그' });
      const mutate = (items: { id: string; version: number }[], fields: object) =>
        post('/tags', teacher, { commandId: randomUUID(), items, ...fields });
      const rows = async () => (await list('')).rows;
      const state = async (id: string) => (await rows()).find((r) => r.id === id)!;
      assert.equal((await mutate([{ id: untouched, version: 1 }], { tag: previous })).statusCode, 200);
      assert.equal((await mutate([{ id: fresh, version: 2 }], { tag: next })).statusCode, 200);
      const rename = { operation: 'rename', tag: previous, newTag: next, commandId: randomUUID() };
      const selected = [
        { id: old, version: 2 },
        { id: fresh, version: 3 },
      ];
      const repeated = await Promise.all([mutate(selected, rename), mutate(selected, rename)]);
      assert.deepEqual(
        repeated.map((r) => r.statusCode),
        [200, 200],
      );
      assert.deepEqual((await state(old)).tags, [next]);
      assert.deepEqual((await state(fresh)).tags, [next]);
      assert.deepEqual((await state(untouched)).tags, [previous]);
      assert.equal(
        (await mutate(selected, { ...rename, operation: 'remove', newTag: undefined })).statusCode,
        409,
      );
      assert.equal(
        (await mutate([{ id: old, version: 3 }], { operation: 'rename', tag: next, newTag: '  ' }))
          .statusCode,
        400,
      );
      assert.equal(
        (await mutate([{ id: old, version: 3 }], { operation: 'wrong', tag: next })).statusCode,
        400,
      );
      const partial = [
        { id: old, version: 3 },
        { id: untouched, version: 2 },
      ];
      const remove = { operation: 'remove', tag: next, commandId: randomUUID() };
      assert.equal((await mutate([...partial, { id: fresh, version: 3 }], remove)).statusCode, 409);
      assert.deepEqual((await state(old)).tags, [next]);
      assert.equal((await mutate(partial, remove)).statusCode, 200);
      assert.equal((await mutate(partial, remove)).statusCode, 200);
      assert.deepEqual((await state(old)).tags, []);
      assert.equal((await state(untouched)).version, 2);
      assert.equal((await state(fresh)).version, 4);
      const history = await owner.query(
        'SELECT version,tags FROM school.consultation_versions WHERE consultation=$1 ORDER BY version',
        [old],
      );
      assert.deepEqual(
        history.rows.map((r) => r.tags),
        [[], [previous], [next], []],
      );
      const audit = await owner.query(
        'SELECT version FROM school.consultation_audit WHERE consultation=$1 ORDER BY version',
        [old],
      );
      assert.deepEqual(
        audit.rows.map((r) => r.version),
        [1, 2, 3, 4],
      );
    },
  );
  await t.test('엑셀은 현재 조건 전체 페이지의 텍스트 셀이고 성공한 다운로드를 감사한다', async () => {
    const book = '엑셀범위';
    for (let i = 0; i < 31; i++)
      await create('S5', { title: book + ' ' + i, body: i === 30 ? '=1+1' : '가명 상담 ' + i });
    await create('S3', { title: book + ' 제외', body: '외부학생본문' }, manager);
    const filter = '?q=' + encodeURIComponent(book);
    assert.equal((await list(filter)).rows.length, 30);
    assert.equal((await list(filter + '&page=2')).rows.length, 1);
    const note = xml(await post('/export' + filter + '&page=2'));
    assert.match(note, /=1\+1/);
    assert.doesNotMatch(note, /<f(?:\s|>)|외부학생본문/);
    const roster = xml(await post('/export?view=missing&q=S3'));
    assert.doesNotMatch(roster, /도여울/);
    const audit = await owner.query(
      "SELECT view_name,row_count,actor FROM school.consultation_exports WHERE org='A' ORDER BY at DESC LIMIT 2",
    );
    assert.deepEqual(audit.rows, [
      { view_name: 'missing', row_count: 0, actor: 'T1' },
      { view_name: 'records', row_count: 31, actor: 'T1' },
    ]);
    const dated = xml(await post('/export' + filter + '&page=2&from=' + current + '&to=' + current));
    assert.match(dated, /가명 상담 0</);
    assert.match(dated, /=1\+1/);
    assert.doesNotMatch(dated, /외부학생본문/);
  });
  function xml(res: Awaited<ReturnType<typeof post>>) {
    assert.equal(res.statusCode, 200, res.statusCode === 200 ? '' : res.body);
    assert.match(String(res.headers['content-type']), /spreadsheetml/);
    const zip = unzipSync(res.rawPayload);
    assert.ok(zip['xl/workbook.xml']);
    return Object.entries(zip)
      .filter(([name]) => name.endsWith('.xml'))
      .map(([, contents]) => strFromU8(contents))
      .join('\n');
  }
  await t.test('상담일 양 끝·다른 검색 조건·미상담 재원생·권한과 실제 파일 기간을 대조한다', async () => {
    const day = (from: string, to = from) => '&from=' + from + '&to=' + to;
    const records = '/export?q=' + encodeURIComponent(marker) + '&category=learning';
    const filtered = await post(records + '&period=month' + day(last));
    assert.match(
      decodeURIComponent(String(filtered.headers['content-disposition'])),
      new RegExp(last + '_' + last),
    );
    assert.match(xml(filtered), /지난달/);
    assert.doesNotMatch(xml(filtered), /이번달|권한밖/);
    const both = xml(await post(records + day(last, current)));
    assert.match(both, /지난달/);
    assert.match(both, /이번달/);
    const roster = '/export?view=missing&q=S3';
    assert.match(xml(await post(roster + day(last), manager)), /도여울/);
    assert.doesNotMatch(xml(await post(roster + day(current), manager)), /도여울/);
    assert.doesNotMatch(xml(await post(roster + day(last), teacher)), /도여울/);
    const latest = () =>
      owner.query(
        `SELECT count(*)::int AS total,
      (SELECT consulted_days = daterange($1::date,$1::date,'[]') FROM school.consultation_exports ORDER BY at DESC LIMIT 1) AS matches
      FROM school.consultation_exports`,
        [last],
      );
    const audit = (await latest()).rows;
    assert.equal(audit[0].matches, true);
    for (const invalid of [
      '&from=' + current,
      '&to=' + last,
      day(current, last),
      day('2025-02-29'),
      day(''),
      day('2025-2-3'),
    ])
      assert.equal((await post(records + invalid)).statusCode, 400);
    assert.deepEqual((await latest()).rows, audit);
    assert.equal((await get('?' + day(last).slice(1))).statusCode, 400);
  });
  await t.test('선택 엑셀과 유형 변경은 지정한 상담과 현재 조직·담당 범위에만 적용한다', async () => {
    const title = '선택유형검수';
    const one = await create('S2', { title: title + ' 첫째', category: 'learning' });
    const two = await create('S5', { title: title + ' 둘째', category: 'general' });
    const items = [one, two].map((id) => ({ id, version: 1 }));
    const change = { commandId: randomUUID(), category: 'general', items };
    const selected = (ids: string[]) => post('/export/selected', teacher, { ids });
    const contents = xml(await selected([one]));
    assert.match(contents, /선택유형검수 첫째/);
    assert.doesNotMatch(contents, /선택유형검수 둘째/);
    for (const ids of [[], [one, one.toUpperCase()], ['invalid'], Array.from({ length: 31 }, () => randomUUID())])
      assert.equal((await selected(ids)).statusCode, 400);
    assert.equal((await selected([one, hidden])).statusCode, 403);
    for (const [path, payload] of [['category', change], ['export/selected', { ids: [one] }]] as const) {
      const denied = await web.inject({ method: 'POST', url: '/api/school/B/consultations/' + path,
        headers: { cookie: manager, origin }, payload });
      assert.equal(denied.statusCode, 403);
    }
    const ordered = [...items].sort((a, b) => a.id.localeCompare(b.id));
    assert.equal((await post('/category', teacher, { ...change, category: 'attendance',
      items: [ordered[0], { ...ordered[1], version: 2 }] })).statusCode, 409);
    assert.equal((await post('/category', teacher, { ...change, category: 'other' })).statusCode, 400);
    assert.equal((await post('/category', teacher, { ...change, items: [items[0], { id: hidden, version: 1 }] })).statusCode, 403);
    const read = async () => (await list('?q=' + encodeURIComponent(title))).rows;
    assert.ok((await read()).every((row) => row.version === 1));
    const retries = await Promise.all([post('/category', teacher, change), post('/category', teacher, change)]);
    assert.deepEqual(retries.map((r) => r.statusCode), [200, 200]);
    const rows = await read();
    assert.ok(rows.every((row) => row.category === 'general'));
    assert.equal(rows.find((row) => row.id === one)?.version, 2);
    assert.equal(rows.find((row) => row.id === two)?.version, 1);
    assert.equal((await post('/category', teacher, { ...change, category: 'learning' })).statusCode, 409);
  });
  await t.test('권한을 회수하면 기존 세션의 조회·태그 재전송·내보내기에 즉시 적용한다', async () => {
    const snapshot = async () => (await owner.query(`
      SELECT
        (SELECT jsonb_agg(to_jsonb(v) ORDER BY to_jsonb(v)::text)
          FROM school.consultation_versions v) AS versions,
        (SELECT jsonb_agg(to_jsonb(a) ORDER BY to_jsonb(a)::text)
          FROM school.consultation_audit a) AS audit,
        (SELECT jsonb_agg(to_jsonb(e) ORDER BY to_jsonb(e)::text)
          FROM school.consultation_exports e) AS exports
    `)).rows[0];
    const before = await snapshot();
    assert.ok(before.versions?.length && before.audit?.length && before.exports?.length);
    try {
      await owner.query("UPDATE school.assignments SET active=false WHERE actor='T1' AND org='A'");
      assert.deepEqual((await list('')).rows, []);
      assert.equal((await counts()).missing, 0);
      const staleSelection = await post('/export/selected', teacher, { ids: [fresh] });
      assert.equal(staleSelection.statusCode, 403);
      assert.doesNotMatch(String(staleSelection.headers['content-type']), /spreadsheetml/);
      assert.equal(staleSelection.headers['content-disposition'], undefined);
      assert.deepEqual(await snapshot(), before);
      assert.equal((await post('/tags', teacher, batch)).statusCode, 403);
      await owner.query("UPDATE school.memberships SET role='assistant' WHERE actor='T1' AND org='A'");
      for (const p of ['', '?view=missing', '/overview']) assert.equal((await get(p)).statusCode, 403);
      for (const path of ['/export', '/export?from=' + last + '&to=' + current]) {
        const denied = await post(path);
        assert.equal(denied.statusCode, 403);
        assert.doesNotMatch(String(denied.headers['content-type']), /spreadsheetml/);
        assert.equal(denied.headers['content-disposition'], undefined);
      }
      const selected = await post('/export/selected', teacher, { ids: [fresh] });
      assert.equal(selected.statusCode, 403);
      assert.doesNotMatch(String(selected.headers['content-type']), /spreadsheetml/);
      assert.equal(selected.headers['content-disposition'], undefined);
      assert.equal((await post('/tags', teacher, batch)).statusCode, 403);
      assert.deepEqual(await snapshot(), before);
    } finally {
      await owner.query("UPDATE school.memberships SET role='teacher' WHERE actor='T1' AND org='A'");
      await owner.query("UPDATE school.assignments SET active=true WHERE actor='T1' AND org='A'");
    }
  });
});
