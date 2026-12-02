import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './api.ts';
import { SchoolStore } from './school.ts';

test('격리한 가명 학원에서 로그인, 학적, 출결 인계를 검증한다', async (t) => {
  const app = await buildServer();
  await app.init();
  const web: FastifyInstance = app.getHttpAdapter().getInstance();
  const owner = new Pool({ connectionString: process.env.STAFF_TEST_OWNER_URL });
  t.after(async () => {
    await app.close();
    await owner.end();
  });
  const origin = process.env.STAFF_ORIGIN!;
  const login = async (email: string, password: string) => {
    const r = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(r.statusCode, 200, r.body);
    return r.cookies.map((c) => c.name + '=' + c.value).join('; ');
  };
  const manager = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  const get = (cookie: string, url: string) => web.inject({ url: '/api/school/' + url, headers: { cookie } });
  const lesson = 'C1-20261125',
    target = 'A/lessons/' + lesson + '/attendance/S2';
  const put = (
    cookie: string,
    url: string,
    status: string,
    expectedVersion: number,
    commandId = randomUUID(),
  ) =>
    web.inject({
      method: 'PUT',
      url: '/api/school/' + url,
      headers: { origin, cookie },
      payload: { status, expectedVersion, commandId },
    });
  await t.test('직원 세션 확인과 보호된 학적 읽기는 HEAD에서도 서로 다른 계약을 따른다', async () => {
    const cases = [
      ['', 'session', 200],
      [teacher, 'session', 200],
      ['', 'A/students', 401],
      [teacher, 'A/students', 200],
      [teacher, 'B/students', 403],
      [manager, 'B/students', 200],
      ['', 'A/student-count', 401],
      [teacher, 'A/student-count', 200],
      [teacher, 'B/student-count', 403],
      [manager, 'B/student-count', 200],
      ['', 'A/students/S2', 401],
      [teacher, 'A/students/S2', 200],
      [teacher, 'A/students/S1', 404],
      [teacher, 'B/students/S4', 403],
      [manager, 'B/students/S4', 200],
      [teacher, 'A/lesson-days', 200],
      [teacher, 'A/lessons', 200],
      [teacher, 'A/lessons/' + lesson, 200],
      [teacher, 'A/lessons/C2-20261125', 404],
      [teacher, 'B/lesson-days', 403],
      [teacher, 'B/lessons', 403],
      ['', 'A/lesson-days', 401],
      ['', 'A/lessons', 401],
      ['', 'A/lessons/' + lesson, 401],
    ] as const;
    for (const [cookie, path, status] of cases) {
      assert.equal((await get(cookie, path)).statusCode, status, path);
      const head = await web.inject({ method: 'HEAD', url: '/api/school/' + path, headers: { cookie } });
      assert.equal(head.statusCode, status, path);
      assert.equal(head.rawPayload.length, 0);
      assert.equal(head.headers['cache-control'], 'private, no-store');
    }
  });
  await t.test('선택일 출결 목록은 날짜와 담당 범위에 속한 회차를 모두 반환한다', async () => {
    const day = '2000-03-06';
    await owner.query(
      `INSERT INTO school.lessons(org,id,class_id,day,starts_at,kind)
       SELECT 'A','daily-list-'||n,'C1',$1,time '09:00' + n * interval '1 minute','정규'
       FROM generate_series(1,201) n`,
      [day],
    );
    const url = 'A/lessons?day=' + day;
    const selected = (await get(teacher, url)).json();
    assert.equal(selected.length, 201);
    assert.ok(selected.every((row: { day: string }) => row.day === day));
    assert.equal((await get(teacher, url + '&limit=10')).json().length, 10);
    assert.equal((await get(teacher, 'A/lessons')).json().length, 100);
    const dates = (await get(teacher, 'A/lesson-days')).json();
    assert.equal(dates.find((row: { day: string }) => row.day === day)?.total, 201);
    assert.equal(dates.find((row: { day: string }) => row.day === '2026-11-25')?.total, 2);
    const operatorDates = (await get(manager, 'A/lesson-days')).json();
    assert.equal(operatorDates.find((row: { day: string }) => row.day === '2026-11-25')?.total, 3);
    assert.equal((await get(teacher, 'B/lesson-days')).statusCode, 403);
    assert.deepEqual((await get(manager, 'B/lessons?day=' + day)).json(), []);
    assert.equal((await get(teacher, 'A/lessons?day=2000-02-31')).statusCode, 400);
    await owner.query("DELETE FROM school.lessons WHERE org='A' AND day=$1 AND id LIKE 'daily-list-%'", [day]);
  });
  await t.test('독립 로그인, 조직과 담당, 가명 폴더 세션 격리', async () => {
    const anonymous = await get('', 'session');
    assert.equal(anonymous.statusCode, 200);
    assert.deepEqual(anonymous.json(), { session: null, showFilePreview: true });
    assert.equal((await get('', 'A/students')).statusCode, 401);
    assert.equal((await get(teacher, 'session')).json().session.actor, 'T1');
    assert.equal((await get(manager, 'session')).json().session.actor, 'M1');
    assert.equal((await get(teacher, 'B/lessons')).statusCode, 403);
    assert.equal((await get(manager, 'A/students/S4')).statusCode, 404);
    assert.deepEqual(
      (await get(manager, 'A/students?q=' + encodeURIComponent('서가람')))
        .json()
        .map((x: { id: string }) => x.id),
      ['S1', 'S5'],
    );
    assert.deepEqual(
      (await get(teacher, 'A/students')).json().map((x: { id: string }) => x.id),
      ['S5', 'S2'],
    );
    assert.equal((await get(teacher, 'A/students/S1')).statusCode, 404);
    assert.equal((await get(teacher, 'A/lessons/C2-20261125')).statusCode, 404);
    assert.equal((await get(manager, 'B/students/S4')).json().name, '서가람');
    const demo = await web.inject({ url: '/api/session' });
    const cookie = demo.cookies.map((c) => c.name + '=' + c.value).join('; ');
    assert.equal((await get(cookie, 'A/students')).statusCode, 401);
    assert.equal(
      (
        await web.inject({
          method: 'POST',
          url: '/api/demo/actor',
          headers: { cookie: teacher },
          payload: { actor: 'M1' },
        })
      ).statusCode,
      401,
    );
    assert.equal(
      (await web.inject({ method: 'POST', url: '/api/auth/sign-up/email', payload: {} })).statusCode,
      404,
    );
  });
  await t.test('보호자 효력일과 형제, 수업일별 명부와 복수 수강', async () => {
    assert.equal((await get(manager, 'A/students/S1?asOf=2026-11-14')).json().guardians.length, 2);
    const guardians = (await get(manager, 'A/students/S1?asOf=2026-11-15')).json().guardians;
    assert.deepEqual(
      guardians.map((g: { id: string; billing: boolean }) => [g.id, g.billing]),
      [['G2', false]],
    );
    assert.equal((await get(manager, 'A/students/S2?asOf=2026-11-15')).json().guardians[0].id, 'G1');
    assert.deepEqual((await get(teacher, 'A/students/S2')).json().classes, ['독해 기초', '문장 연습']);
    assert.equal((await get(teacher, 'A/students/S2')).json().guardians[0].billing, null);
    const ids = async (id: string) =>
      (await get(teacher, 'A/lessons/' + id))
        .json()
        .rows.map((r: { id: string }) => r.id)
        .sort();
    assert.deepEqual(await ids('L1'), ['S1', 'S2']);
    assert.deepEqual(await ids(lesson), ['S2', 'S5']);
    assert.equal(
      (await put(teacher, 'A/lessons/' + lesson + '/attendance/S1', 'present', 0)).statusCode,
      404,
    );
    assert.equal((await put(teacher, target, 'unknown', 0)).statusCode, 400);
  });
  await t.test('동시 재전송, 오래된 정정, 분리된 세션의 원장과 변경자', async () => {
    const first = randomUUID();
    const retries = await Promise.all([1, 2, 3].map(() => put(teacher, target, 'present', 0, first)));
    for (const r of retries) {
      assert.equal(r.statusCode, 200, r.body);
      assert.equal(r.json().version, 1);
    }
    const firstEvent = await owner.query(
      `SELECT actor,version,before_status,after_status,request_id,at FROM school.attendance_audit
       WHERE org='A' AND lesson=$1 AND student='S2' AND command_id=$2`,
      [lesson, first],
    );
    assert.equal(firstEvent.rowCount, 1);
    const event = firstEvent.rows[0];
    assert.deepEqual(
      [event.actor, event.version, event.before_status, event.after_status],
      ['T1', 1, null, 'present'],
    );
    assert.match(event.request_id, /^[\da-f-]{36}$/);
    assert.ok(event.at instanceof Date);
    assert.equal((await put(teacher, target, 'absent', 0, first)).statusCode, 409);
    const edits = await Promise.all([put(manager, target, 'late', 1), put(teacher, target, 'absent', 1)]);
    assert.deepEqual(edits.map((x) => x.statusCode).sort(), [200, 409]);
    const successful = edits[0].statusCode === 200;
    const detail = (await get(manager, 'A/students/S2')).json();
    assert.equal(detail.history.length, 2);
    assert.equal(detail.history[1].actor, '한도윤');
    assert.equal(detail.history[0].actor, successful ? '윤서진' : '한도윤');
    assert.equal(detail.history[0].before, 'present');
    assert.equal(detail.attendance[0].status, detail.history[0].after);
    const repeat = await put(teacher, target, 'present', 0, first);
    assert.equal(repeat.json().version, 1);
    const noop = await put(teacher, target, detail.history[0].after, 2);
    assert.equal(noop.json().version, 2);
    assert.equal((await get(manager, 'A/students/S2')).json().history.length, 2);
    assert.equal((await get(teacher, 'A/students/S2')).json().history, null);
    const roster = (await get(manager, 'A/lessons/' + lesson)).json();
    assert.equal(roster.rows.find((r: { id: string }) => r.id === 'S2').version, 2);
  });
  await t.test('운영 담당의 등록, 재전송, 보호자 관계 종료와 강사의 회차별 출결', async () => {
    const key = randomUUID();
    const path = 'A/registrations/' + key;
    const save = (cookie: string, endpoint: string, payload: object) =>
      web.inject({ method: 'PUT', url: '/api/school/' + endpoint, headers: { cookie,origin }, payload });
    const form = {
      name: '서가람', campus: '동관', guardian: { id: 'G1' }, learning: true, billing: true,
      guardianSince: '2026-11-15', startsOn: '2026-11-25', classIds: ['C1','C4'],
    };
    for (const resource of ['options', 'guardians?q=G4']) {
      const url = 'A/registrations/' + resource;
      for (const [cookie, status] of [[manager, 200], [teacher, 403], ['', 401]] as const) {
        assert.equal((await get(cookie, url)).statusCode, status, url);
        const head = await web.inject({ method: 'HEAD', url: '/api/school/' + url, headers: { cookie } });
        assert.equal(head.statusCode, status, url);
        assert.equal(head.rawPayload.length, 0, url);
        assert.equal(head.headers['cache-control'], 'private, no-store');
      }
    }
    assert.equal((await save(teacher,path,form)).statusCode,403);
    assert.equal((await save('',path,form)).statusCode,401);
    assert.equal((await get(manager,'A/registrations/guardians?q=G4')).json().rows.length,0);
    const audit = (id: string) => owner.query('SELECT * FROM school.registration_audit WHERE command_id=$1 ORDER BY id', [id]);
    await owner.query("UPDATE school.memberships SET role='assistant' WHERE org='A' AND actor='T1'");
    try {
      assert.equal((await save(teacher,path,form)).statusCode,403);
      assert.equal((await audit(key)).rowCount,0);
      assert.equal((await owner.query('SELECT FROM school.registration_commands WHERE key=$1',[key])).rowCount,0);
    } finally {
      await owner.query("UPDATE school.memberships SET role='teacher' WHERE org='A' AND actor='T1'");
    }
    for (const fields of [{classIds:['C1','C3']}, {guardian:{id:'G4'}}, {startsOn:'2026-11-31'}, {campus:'없는 캠퍼스'}, {classIds:['C1','C1']}]) {
      const fail = randomUUID();
      assert.equal((await save(manager,'A/registrations/' + fail,{...form,guardian:{name:'롤백 시험'},...fields})).statusCode,400);
      assert.equal((await audit(fail)).rowCount,0);
      assert.equal((await owner.query('SELECT FROM school.registration_commands WHERE key=$1',[fail])).rowCount,0);
    }
    assert.equal((await owner.query("SELECT FROM school.guardians WHERE name='롤백 시험'")).rowCount,0);
    const saved = await Promise.all([1,2,3].map(() => save(manager,path,form)));
    const id = saved[0].json().id;
    for (const r of saved) { assert.equal(r.statusCode,200,r.body); assert.deepEqual(r.json(),{id}); }
    assert.match(id,/^S-\d+$/);
    assert.equal((await save(manager,path,{...form,classIds:['C4','C1']})).json().id,id);
    assert.equal((await save(manager,path,{...form,learning:false})).statusCode,409);
    assert.equal((await get(manager,'B/students/' + id)).statusCode,404);
    assert.equal((await get(teacher,'A/students/' + id)).json().guardians[0].billing,null);
    const inRoster = async (lessonId: string) =>
      (await get(teacher,'A/lessons/' + lessonId)).json().rows.some((s: {id:string}) => s.id === id);
    assert.equal(await inRoster('L2'),false);
    assert.equal(await inRoster(lesson),true);
    assert.equal(await inRoster('C4-20261125'),true);
    assert.equal((await put(teacher,'A/lessons/' + lesson + '/attendance/' + id,'present',0)).statusCode,200);
    const writes = (await audit(key)).rows;
    assert.deepEqual(writes.map((w) => w.entity),['students','guardian_links','enrollments','enrollments']);
    assert.equal(new Set(writes.map((w) => w.request_id)).size,1);
    assert.ok(writes.every((w) => w.actor === 'M1' && w.subject === id && w.at));
    const endKey = randomUUID();
    const relation = 'A/students/' + id + '/guardians/G1/end';
    const end = {since:form.guardianSince,endsOn:'2026-11-25',expectedEnd:null,commandId:endKey};
    assert.equal((await save(teacher,relation,end)).statusCode,403);
    const beforeEnd = (await get(manager,'A/students/' + id + '?asOf=2026-11-25')).json().guardians;
    await owner.query("UPDATE school.memberships SET role='assistant' WHERE org='A' AND actor='T1'");
    try {
      assert.equal((await save(teacher,relation,end)).statusCode,403);
      assert.deepEqual((await get(manager,'A/students/' + id + '?asOf=2026-11-25')).json().guardians,beforeEnd);
      assert.equal((await audit(endKey)).rowCount,0);
    } finally {
      await owner.query("UPDATE school.memberships SET role='teacher' WHERE org='A' AND actor='T1'");
    }
    for (const response of await Promise.all([save(manager,relation,end),save(manager,relation,end)]))
      assert.equal(response.statusCode,200,response.body);
    assert.equal((await save(manager,relation,{...end,commandId:randomUUID(),endsOn:'2026-11-26'})).statusCode,409);
    assert.equal((await get(manager,'A/students/' + id + '?asOf=2026-11-24')).json().guardians.length,1);
    assert.equal((await get(manager,'A/students/' + id + '?asOf=2026-11-25')).json().guardians.length,0);
    assert.equal((await get(manager,'A/students/S2')).json().guardians[0].id,'G1');
    assert.equal((await get(manager,'A/students/' + id)).json().attendance[0].status,'present');
    const ended = (await audit(endKey)).rows;
    assert.equal(ended.length,1);
    assert.equal(ended[0].before_record.ends_on,null);
    assert.equal(ended[0].after_record.ends_on,end.endsOn);
    const fresh = randomUUID();
    const other = await save(manager,'A/registrations/' + fresh,{...form,guardian:{name:'보호가람'},learning:false});
    assert.equal(other.statusCode,200,other.body);
    const [g] = (await get(manager,'A/students/' + other.json().id)).json().guardians;
    assert.match(g.id,/^G-\d+$/);
    assert.equal(g.billing,true);
    assert.equal((await get(teacher,'A/students/' + other.json().id)).json().guardians.length,0);
    assert.equal((await audit(fresh)).rowCount,5);
    assert.equal((await save(manager,'A/students/' + other.json().id + '/guardians/' + g.id + '/end',
      {...end,endsOn:form.guardianSince,commandId:randomUUID()})).statusCode,200);
    const school = app.get(SchoolStore);
    const user = (await owner.query("SELECT auth_id FROM school.employees WHERE actor='T1'")).rows[0].auth_id;
    await school.scope(user,'A',async (c) => {
      assert.equal((await c.query('SELECT FROM school.registration_audit')).rowCount,0);
    });
    await assert.rejects(school.scope(user,'A', (c) => c.query("INSERT INTO school.students VALUES ('A','test','가명','동관')")),/row-level security/);
  });
  await t.test('통합 학생 활동 타임라인과 역할별 감사 격리', async (sub) => {
    const postPut = (cookie: string, endpoint: string, payload: object) =>
      web.inject({ method: 'PUT', url: '/api/school/' + endpoint, headers: { cookie, origin }, payload });
    const regKey = randomUUID();
    const reg = await postPut(manager, 'A/registrations/' + regKey, {
      name: '타임라인검증',
      campus: '동관',
      guardian: { id: 'G1' },
      learning: true,
      billing: true,
      guardianSince: '2026-11-20',
      startsOn: '2026-11-25',
      classIds: ['C1'],
    });
    assert.equal(reg.statusCode, 200, reg.body);
    const sid = reg.json().id as string;
    assert.equal((await put(teacher, 'A/lessons/' + lesson + '/attendance/' + sid, 'present', 0)).statusCode, 200);
    const cid = randomUUID();
    assert.equal(
      (
        await postPut(manager, `A/students/${sid}/consultations/${cid}`, {
          commandId: randomUUID(),
          expectedVersion: 0,
          day: '2026-11-25',
          counselor: 'M1',
          title: '초기 학습 진단',
          category: 'learning',
          body: '독해 속도 확인',
          followups: [],
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await postPut(manager, `A/students/${sid}/consultations/${cid}`, {
          commandId: randomUUID(),
          expectedVersion: 1,
          day: '2026-11-25',
          counselor: 'M1',
          title: '초기 학습 진단',
          category: 'learning',
          body: '독해 속도 및 과제 확인',
          followups: [],
        })
      ).statusCode,
      200,
    );
    const invId = randomUUID();
    const prevMethods = (await get(manager, 'A/billing/methods')).json();
    if (prevMethods.merchant) {
      assert.equal(
        (await postPut(manager, 'A/billing/methods', { ...prevMethods, merchant: null })).statusCode,
        200,
      );
      sub.after(async () => {
        const latest = (await get(manager, 'A/billing/methods')).json();
        await postPut(manager, 'A/billing/methods', { ...latest, merchant: prevMethods.merchant });
      });
    }
    const issued = await postPut(manager, `A/students/${sid}/billing/${invId}`, {
      title: '11월 수강료',
      amount: 120000,
      guardian: 'G1',
    });
    assert.equal(issued.statusCode, 200, issued.body);
    const noticed = await postPut(manager, `A/students/${sid}/billing/${invId}/notice`, {});
    assert.equal(noticed.statusCode, 200, noticed.body);
    const paid = await postPut(manager, `A/students/${sid}/billing/${invId}/operations/${randomUUID()}`, {
      kind: 'receipt',
      amount: 120000,
    });
    assert.equal(paid.statusCode, 200, paid.body);

    const opView = (await get(manager, 'A/students/' + sid)).json();
    assert.ok(Array.isArray(opView.timeline), '운영 담당은 통합 timeline을 조회할 수 있다');
    const kinds = new Set(opView.timeline.map((e: { kind: string }) => e.kind));
    assert.deepEqual([...kinds].sort(), ['attendance', 'billing', 'consultation', 'notice', 'registration']);
    assert.ok(opView.timeline.some((e: { summary: string }) => e.summary === '학생 등록'));
    assert.ok(opView.timeline.some((e: { summary: string }) => e.summary === '수강 반 배정'));
    assert.ok(opView.timeline.some((e: { summary: string }) => e.summary === '미기록 → 출석'));
    assert.ok(opView.timeline.some((e: { summary: string }) => e.summary === '상담 정정 (v2)'));
    assert.ok(opView.timeline.some((e: { summary: string; detail: string }) => e.summary === '수납 완료' && e.detail.includes('120,000원')));
    assert.ok(opView.timeline.some((e: { kind: string; summary: string }) => e.kind === 'notice' && e.summary.startsWith('청구 안내')));
    for (let i = 1; i < opView.timeline.length; i++) {
      assert.ok(Date.parse(opView.timeline[i - 1].at) >= Date.parse(opView.timeline[i].at), 'timeline 시간 역순');
    }

    const teacherView = (await get(teacher, 'A/students/' + sid)).json();
    assert.equal(teacherView.history, null);
    assert.equal(teacherView.timeline, null, '강사는 통합 감사 타임라인에 접근할 수 없다');
    const orgB = (await get(manager, 'B/students/S4')).json();
    assert.ok(Array.isArray(orgB.timeline));
    assert.ok(orgB.timeline.every((e: { detail: string }) => !e.detail.includes('120,000원') && !e.detail.includes('초기 학습 진단')));
    assert.equal((await get(manager, 'B/students/' + sid)).statusCode, 404);
  });
  await t.test('롤백과 담당권 회수, 로그아웃·재로그인', async () => {
    const school = app.get(SchoolStore);
    const user = (await owner.query("SELECT auth_id FROM school.employees WHERE actor='T1'")).rows[0].auth_id;
    const commandId = randomUUID();
    await assert.rejects(
      school.scope(user, 'A', async (c, m) => {
        await school.mark(c, m, 'A', lesson, 'S5', { status: 'absent', expectedVersion: 0, commandId });
        throw Error('rollback');
      }),
      /rollback/,
    );
    assert.equal((await owner.query('SELECT FROM school.commands WHERE key=$1', [commandId])).rowCount, 0);
    assert.equal((await get(manager, 'A/students/S5')).json().history.length, 0);
    const roster = (await get(manager, 'A/lessons/' + lesson)).json();
    assert.equal(roster.rows.find((r: { id: string }) => r.id === 'S5').status, null);
    await assert.rejects(
      school.scope(user, 'A', (c) => c.query('UPDATE school.attendance_audit SET version=99 WHERE false')),
      /permission denied/,
    );
    await school.scope(user, 'A', async (c) => {
      assert.equal((await c.query("SELECT FROM school.students WHERE org='B'")).rowCount, 0);
      assert.equal((await c.query('SELECT FROM school.attendance_audit')).rowCount, 0);
    });
    await owner.query(
      "UPDATE school.assignments SET active=false WHERE org='A' AND class_id='C1' AND actor='T1'",
    );
    assert.equal((await get(teacher, 'A/lessons/' + lesson)).statusCode, 404);
    assert.equal((await put(teacher, target, 'present', 2)).statusCode, 404);
    assert.equal((await get(manager, 'A/lessons/' + lesson)).statusCode, 200);
    assert.equal(
      (
        await web.inject({
          method: 'POST',
          url: '/api/auth/sign-out',
          headers: { cookie: manager, origin },
          payload: {},
        })
      ).statusCode,
      200,
    );
    assert.equal((await get(manager, 'A/students/S2')).statusCode, 401);
    const again = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
    assert.equal((await get(again, 'A/students/S2')).json().history.length, 2);
  });
});
