import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import type {
  LessonScheduleBoard,
  LessonScheduleChange,
  LessonScheduleInput,
} from '../shared/lesson-schedule.ts';
import { buildServer } from './api.ts';
import { authPool, staffAuth } from './identity.ts';

test('회차 편성의 충돌·정정 이력·원본 잠금과 학원 경계', async (t) => {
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
    const result = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(result.statusCode, 200);
    return result.cookies.map((entry) => entry.name + '=' + entry.value).join('; ');
  }
  const desk = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  const auth = staffAuth(owner, true);
  const { user } = await auth.api.signUpEmail({
    body: { email: 'timetable-two@academy.example', password: randomUUID(), name: '가명 강사' },
  });
  await owner.query("INSERT INTO school.employees VALUES('TT2',$1,'가명 강사')", [user.id]);
  await owner.query(
    "INSERT INTO school.memberships VALUES('A','TT2','teacher',true),('B','T1','teacher',true)",
  );
  await owner.query(
    "INSERT INTO school.assignments(org,class_id,actor) VALUES('A','C1','TT2'),('A','C4','TT2'),('A','C2','TT2'),('B','C3','T1')",
  );
  const assistantEmail = randomUUID() + '@academy.example', assistantPassword = randomUUID();
  const { user: assistantUser } = await auth.api.signUpEmail({
    body: { email: assistantEmail, password: assistantPassword, name: '가명 시설 조교' },
  });
  await owner.query("INSERT INTO school.employees VALUES('schedule-assistant',$1,'가명 시설 조교')", [assistantUser.id]);
  await owner.query("INSERT INTO school.memberships VALUES('A','schedule-assistant','assistant',true)");
  const assistant = await login(assistantEmail, assistantPassword);
  async function call(
    method: HTTPMethods,
    path: string,
    payload?: object,
    status: number | number[] = 200,
    cookie = desk,
  ) {
    const result = await web.inject({
      method,
      url: '/api/school/' + path,
      payload,
      headers: { origin, cookie },
    });
    assert.ok(
      (Array.isArray(status) ? status : [status]).includes(result.statusCode),
      method + ' ' + path + ' ' + result.statusCode + ' ' + result.body,
    );
    return result;
  }
  async function readHead(path: string, cookie: string, status: number) {
    const result = await call('HEAD', path, undefined, status, cookie);
    assert.equal(result.rawPayload.length, 0, path);
    assert.match(String(result.headers['cache-control']), /no-store/, path);
  }
  const day = '2098-03-10';
  const board = async (org: string, date: string): Promise<LessonScheduleBoard> =>
    (await call('GET', org + '/lesson-schedule?day=' + date)).json();
  const history = async (id: string): Promise<LessonScheduleChange[]> =>
    (await call('GET', 'A/lesson-schedule/' + id + '/history')).json();
  const registry = 'A/lesson-schedule/rooms/commands/', firstRoom = randomUUID();
  const room = { campus: '동관', name: 'ROOM  3', kind: 'study', capacity: 26 };
  const roomList = 'A/lesson-schedule?day=' + day + '&resources=rooms';
  const readRooms = async () => (await call('GET', roomList)).json().roomRegistry;
  const beforeRoom = await readRooms();
  await call('PUT', registry + firstRoom, room, 403, assistant);
  assert.deepEqual(await readRooms(), beforeRoom);
  const [registered, replayed] = await Promise.all([call('PUT', registry + firstRoom, room),call('PUT', registry + firstRoom, room)]);
  assert.deepEqual(registered.json(), replayed.json());
  await call('PUT', registry + randomUUID(), { ...room, name: 'room 3' }, 409);
  await call('PUT', registry + firstRoom, { ...room, capacity: 27 }, 409);
  await call('PUT', registry + randomUUID(), { ...room, capacity: 0 }, 400);
  await call('PUT', registry + randomUUID(), { ...room, campus: '가명 없는 지점' }, 404);
  await call('PUT', registry + randomUUID(), room, 403, teacher);
  const query = '/lesson-schedule?day=' + day + '&resources=rooms';
  assert.deepEqual((await call('GET', 'A' + query)).json().roomRegistry, {
    rooms: [{ id:firstRoom, campus:'동관', name:'ROOM 3', kind:'study', capacity:26, displayName:null, labelVersion:0, labelNote:null }], more:false,
  });
  assert.deepEqual((await call('GET', 'B' + query)).json().roomRegistry, { rooms:[], more:false });
  assert.equal((await board('A',day)).roomRegistry, undefined);
  await owner.query("INSERT INTO school.students(org,id,name,campus) VALUES ('A','SEAT-A','가명 좌석 가','동관'),('A','SEAT-B','가명 좌석 나','동관')");
  const labelPath='A/lesson-schedule/rooms/'+firstRoom+'/label/';
  const labelId=randomUUID(),label={name:'가명 읽기실',note:'등록명 표기 정정',expected:0};
  await call('PUT',labelPath+randomUUID(),label,403,teacher);
  await call('PUT',labelPath.replace(/^A/,'B')+randomUUID(),label,404);
  const beforeLabel = await readRooms();
  await call('PUT', labelPath + labelId, label, 403, assistant);
  assert.deepEqual(await readRooms(), beforeLabel);
  await call('PUT',labelPath+labelId,label,200);
  await call('PUT',labelPath+labelId,label,200);
  await call('PUT',labelPath+randomUUID(),{...label,name:'다른 새 이름'},409);
  await call('PUT',registry+randomUUID(),{...room,name:label.name},409);
  const changedRoom=(await call('GET','A'+query)).json().roomRegistry.rooms[0];
  assert.equal(changedRoom.name,'ROOM 3');
  assert.equal(changedRoom.displayName,label.name);
  assert.equal(changedRoom.capacity,26);
  const seats = 'A/lesson-schedule/rooms/' + firstRoom + '/seats';
  const aSeat = { day, student:'SEAT-A', seat:26, startsAt:'08:00', endsAt:'09:00', note:'가명 자습 배정' };
  const oneSeat = randomUUID(), otherSeat = randomUUID();
  const result = await Promise.all([call('PUT',seats+'/'+oneSeat,aSeat,[200,409]),
    call('PUT',seats+'/'+otherSeat,{...aSeat,student:'SEAT-B'},[200,409])]);
  assert.deepEqual(result.map((v) => v.statusCode).sort(),[200,409]);
  const winner = result[0].statusCode === 200 ? oneSeat : otherSeat;
  const wonStudent = result[0].statusCode === 200 ? 'SEAT-A' : 'SEAT-B';
  await call('PUT',seats+'/'+winner,{...aSeat,student:wonStudent});
  await call('PUT',seats+'/'+randomUUID(),{...aSeat,student:wonStudent,seat:25},409);
  await call('PUT',seats+'/'+randomUUID(),{...aSeat,seat:27},400);
  await call('PUT',seats+'/'+randomUUID(),{...aSeat,startsAt:'09:00',endsAt:'10:00'});
  await call('PUT',seats+'/'+randomUUID(),aSeat,403,teacher);
  await call('GET',seats.replace(/^A/,'B')+'?day='+day,undefined,404);
  await call('PUT','A/lesson-schedule/commands/'+randomUUID(),{
    lessonId:null, classId:'C1', day, startsAt:'08:00', endsAt:'09:00', teacherId:'T1',
    room:'room 3', reason:'자습 공간의 충돌 확인', expected:0,
  },409);
  const cancel = seats+'/'+winner+'/cancel/'+randomUUID();
  const beforeCancel = (await call('GET', seats + '?day=' + day)).json();
  await call('PUT', cancel, {note:'가명 배정 취소'}, 403, assistant);
  assert.deepEqual((await call('GET', seats + '?day=' + day)).json(), beforeCancel);
  await call('PUT',cancel,{note:'가명 배정 취소'});
  await call('PUT',cancel,{note:'가명 배정 취소'});
  await call('PUT',seats+'/'+randomUUID(),aSeat);
  const registeredSeats = (await call('GET',seats+'?day='+day)).json().rows;
  assert.equal(registeredSeats.length,3);
  assert.equal(registeredSeats.find((v: { id:string }) => v.id===winner).cancelNote,'가명 배정 취소');
  const roomPath = 'A/lesson-schedule/rooms/' + firstRoom;
  const periods = roomPath + '/seat-periods/';
  const periodKey = randomUUID(), startsOn = '2098-03-11', endsOn = '2098-03-12';
  const { day: _singleDay, ...seatIntent } = aSeat;
  const period = { ...seatIntent, startsOn, endsOn, seat: 25 };
  const readSeats = async (date: string) => (await call('GET', seats + '?day=' + date)).json();
  const beforeAssistantSeat = await readSeats(startsOn);
  const directKey = randomUUID();
  const directSeat = { ...aSeat, day: startsOn, startsAt: '12:00', endsAt: '13:00' };
  await call('PUT', seats + '/' + directKey, directSeat, 403, assistant);
  assert.deepEqual(await readSeats(startsOn), beforeAssistantSeat);
  await call('PUT', seats + '/' + directKey, directSeat);
  const beforePeriod = await Promise.all([readSeats(startsOn), readSeats(endsOn)]);
  await call('PUT', periods + periodKey, period, 403, assistant);
  assert.deepEqual(await Promise.all([readSeats(startsOn), readSeats(endsOn)]), beforePeriod);
  await call('PUT', periods + periodKey, period);
  const beforePeriodCancel = await Promise.all([readSeats(startsOn), readSeats(endsOn)]);
  const cancelPeriodPath = periods + periodKey + '/cancel/' + randomUUID();
  const cancelPeriod = { startsOn, note: '가명 기간 배정 정리' };
  await call('PUT', cancelPeriodPath, cancelPeriod, 403, assistant);
  assert.deepEqual(await Promise.all([readSeats(startsOn), readSeats(endsOn)]), beforePeriodCancel);
  assert.equal((await call('PUT', cancelPeriodPath, cancelPeriod)).json().affected, 2);
  const effectiveOn = '2098-03-13', capPath = roomPath + '/capacity', capKey = randomUUID();
  const changeCapacity = { effectiveOn, capacity: 27, note: '가명 정원 변경' };
  const capBeforeChange = (await call('GET', capPath + '?day=' + effectiveOn)).json();
  await call('PUT', capPath + '/' + capKey, changeCapacity, 403, assistant);
  assert.deepEqual((await call('GET', capPath + '?day=' + effectiveOn)).json(), capBeforeChange);
  await call('PUT', capPath + '/' + capKey, changeCapacity);
  const readCapacity = async () => (await call('GET', capPath + '?day=' + effectiveOn)).json();
  const beforeCapacity = await readCapacity();
  const amendPath = capPath + '/' + capKey + '/amendments/' + randomUUID();
  const amend = { capacity: 28, expected: 0, note: '가명 정원 정정' };
  await call('PUT', amendPath, amend, 403, assistant);
  assert.deepEqual(await readCapacity(), beforeCapacity);
  await call('PUT', amendPath, amend);
  assert.equal((await readCapacity()).room.capacity, 28);
  const blocks = 'A/lesson-schedule/rooms/' + firstRoom + '/blocks';
  const maintenance = { day, startsAt:'11:00', endsAt:'12:00', note:'가명 시설 점검' };
  await call('PUT',blocks+'/'+randomUUID(),{...maintenance,startsAt:'08:30',endsAt:'09:20'},409);
  const block = randomUUID(), blockPath = blocks+'/'+block;
  const beforeBlock = (await call('GET', blocks + '?day=' + day)).json();
  await call('PUT', blockPath, maintenance, 403, assistant);
  assert.deepEqual((await call('GET', blocks + '?day=' + day)).json(), beforeBlock);
  const blockSaved = await call('PUT',blockPath,maintenance);
  assert.deepEqual((await call('PUT',blockPath,maintenance)).json(),blockSaved.json());
  await call('PUT',blocks+'/'+randomUUID(),maintenance,409);
  await call('PUT',blocks+'/'+randomUUID(),maintenance,403,teacher);
  await call('GET',blocks.replace(/^A/,'B')+'?day='+day,undefined,404);
  const blockedSeat = {...aSeat,startsAt:'11:00',endsAt:'11:30'};
  assert.match((await call('PUT',seats+'/'+randomUUID(),blockedSeat,409)).json().message,/휴실/);
  const classDuringBlock = { lessonId:null,classId:'C1',day,startsAt:'11:00',endsAt:'12:00',
    teacherId:'T1',room:'room 3',reason:'가명 휴실 충돌 확인',expected:0 };
  assert.match((await call('PUT','A/lesson-schedule/commands/'+randomUUID(),classDuringBlock,409)).json().message,/휴실/);
  const summary = (await call('GET','A'+query)).json().roomBlocks;
  assert.deepEqual(summary.map((b: {id:string})=>b.id),[block]);
  const releaseBlock = blockPath+'/release/'+randomUUID();
  const blockQuery = blocks + '?day=' + day;
  const beforeRelease = (await call('GET', blockQuery)).json();
  await call('PUT', releaseBlock, {note:'가명 점검 완료'}, 403, assistant);
  assert.deepEqual((await call('GET', blockQuery)).json(), beforeRelease);
  for (const url of [blockQuery, capPath + '?day=' + effectiveOn, seats + '?day=' + day]) {
    for (const [cookie, status] of [[desk, 200], [assistant, 403], [teacher, 403], ['', 401]] as const) {
      const head = await call('HEAD', url, undefined, status, cookie);
      assert.equal(head.rawPayload.length, 0, url);
      assert.match(String(head.headers['cache-control']), /no-store/, url);
    }
  }
  await call('PUT',releaseBlock,{note:'가명 점검 완료'});
  await call('PUT',releaseBlock,{note:'가명 점검 완료'});
  assert.equal((await call('GET','A'+query)).json().roomBlocks.length,0);
  await call('PUT',seats+'/'+randomUUID(),blockedSeat);
  assert.equal((await call('GET',blocks+'?day='+day)).json().rows[0].releaseNote,'가명 점검 완료');
  const seatStudents = 'A/lesson-schedule/rooms/seat-students?q=SEAT';
  for (const [cookie, status] of [[desk, 200], [teacher, 403], [assistant, 403], ['', 401]] as const) {
    await call('GET', seatStudents, undefined, status, cookie);
    await readHead(seatStudents, cookie, status);
  }
  const input: LessonScheduleInput = {
    lessonId: null,
    classId: 'C1',
    day,
    startsAt: '10:00',
    endsAt: '11:00',
    teacherId: 'T1',
    room: '기초  1실',
    reason: '교실 편성',
    expected: 0,
  };
  const save = (
    values: Partial<LessonScheduleInput>,
    status: number | number[] = 200,
    key: string = randomUUID(),
    org = 'A',
    cookie = desk,
  ) => call('PUT', org + '/lesson-schedule/commands/' + key, { ...input, ...values }, status, cookie);

  await t.test('서로 다른 자원과 학원·캠퍼스, 동시 충돌과 인접 시각', async () => {
    const baseKey = randomUUID();
    const beforeSchedule = await board('A', day);
    await save({}, 403, baseKey, 'A', assistant);
    assert.deepEqual(await board('A', day), beforeSchedule);
    const pair = await Promise.all([save({}, 200, baseKey), save({}, 200, baseKey)]);
    const first = pair[0].json();
    const historyPath = 'A/lesson-schedule/' + first.id + '/history';
    for (const [cookie, status] of [[desk, 200], [teacher, 403], [assistant, 403], ['', 401]] as const) {
      await call('GET', historyPath, undefined, status, cookie);
      await readHead(historyPath, cookie, status);
    }
    assert.deepEqual(first, pair[1].json());
    await save({ reason: '별개 변경' }, 409, baseKey);
    const lessons = (await board('A', day)).lessons;
    assert.deepEqual(
      lessons.map((row) => [row.id, row.room, row.endsAt, row.version]),
      [[first.id, '기초 1실', '11:00', 1]],
    );
    const changes = await history(first.id);
    assert.equal(changes.length, 1);
    assert.equal(changes[0].before, null);
    assert.equal(changes[0].after.teacherName, '한도윤');
    assert.equal(changes[0].actorName, '윤서진');
    await save({ teacherId: 'TT2', room: '다른 실' }, 409);
    await save({ classId: 'C4', room: '별관' }, 409);
    await save({ classId: 'C4', teacherId: 'TT2', room: '기초 1실' }, 409);
    await save({ classId: 'C2', teacherId: 'TT2' }); // same room label, different campus
    await save({ classId: 'C3' }, 200, randomUUID(), 'B');
    await save({ startsAt: '11:00', endsAt: '11:50' });
    await save({ startsAt: '12:00', endsAt: '12:00' }, 400);
    await save({ startsAt: '25:00' }, 400);
    await save({ day: '2098-02-31' }, 400);
    await save({ teacherId: 'M1' }, 409);
    await save({ classId: 'C2' }, 409);
    await save({ classId: 'C3' }, 404);
    await call('GET', 'B/lesson-schedule/' + first.id + '/history', undefined, 404);
    await call('GET', 'A/lesson-schedule?day=' + day, undefined, 403, teacher);
    await call('GET', 'A/lesson-schedule/' + first.id + '/history', undefined, 403, teacher);
    await save({}, 403, randomUUID(), 'A', teacher);

    const races = await Promise.all([
      save({ day: '2098-03-11', room: '강사 경합 1' }, [200, 409]),
      save({ day: '2098-03-11', classId: 'C4', room: '강사 경합 2' }, [200, 409]),
    ]);
    assert.deepEqual(races.map((r) => r.statusCode).sort(), [200, 409]);
    const roomRace = await Promise.all([
      save({ day: '2098-03-12' }, [200, 409]),
      save({ day: '2098-03-12', classId: 'C4', teacherId: 'TT2' }, [200, 409]),
    ]);
    assert.deepEqual(roomRace.map((r) => r.statusCode).sort(), [200, 409]);
    await save({ day: '2098-03-13', lessonId: first.id, expected: 1, reason: '날짜 변경' });
    await save({ day: '2098-03-14', lessonId: first.id, expected: 1 }, 409);
    assert.deepEqual(
      (await history(first.id)).map(({ version, before, after, reason }) => [
        version,
        before?.day,
        after.day,
        reason,
      ]),
      [
        [2, day, '2098-03-13', '날짜 변경'],
        [1, undefined, day, '교실 편성'],
      ],
    );
    assert.deepEqual((await save({}, 200, baseKey)).json(), first);
    assert.equal((await board('A', '2098-03-13')).lessons[0].id, first.id);
    assert.equal(
      (await call('GET', 'A/lessons/' + first.id, undefined, 200, teacher)).json().lesson.day,
      '2098-03-13',
    );
  });

  await t.test('기존 시작 시각·수강 효력과 이미 연결된 업무 원본 보존', async () => {
    const date = '2098-04-05',
      id = 'schedule-legacy';
    await owner.query(
      "INSERT INTO school.lessons(org,id,class_id,day,starts_at,kind) VALUES('A',$1,'C1',$2,'10:10','정규')",
      [id, date],
    );
    assert.equal((await board('A', date)).lessons[0].endsAt, null);
    await save({ day: date }, 409);
    await save({ day: date, startsAt: '09:00', endsAt: '10:10' });
    await save({ day: date, lessonId: id, startsAt: '10:10' });
    const assigned = (await history(id))[0];
    assert.equal(assigned.before?.startsAt, '10:10');
    assert.equal(assigned.before?.endsAt, null);
    const roster = (await call('GET', 'A/lessons/' + id, undefined, 200, teacher)).json();
    assert.deepEqual(roster.rows.map((r: { id: string }) => r.id).sort(), ['S2', 'S5']);
    await call(
      'PUT',
      'A/lessons/' + id + '/attendance/S2',
      { status: 'present', commandId: randomUUID(), expectedVersion: 0 },
      200,
      teacher,
    );
    await save({ lessonId: id, expected: 1, day: '2098-04-06' }, 409);
    assert.equal((await board('A', date)).lessons.find((l) => l.id === id)?.locked, true);
    assert.equal((await history(id)).length, 1);

    const itemLesson = (await save({ day: '2098-04-07' })).json().id;
    await call(
      'PUT',
      'A/learning/lessons/' + itemLesson + '/items/' + randomUUID(),
      { kind: 'assessment', title: '가명 확인', maximum: 10 },
      200,
      teacher,
    );
    await save({ lessonId: itemLesson, expected: 1, day: '2098-04-08' }, 409);
    const publishedDay = '2098-05-07';
    const reportLesson = (await save({ day: publishedDay })).json().id;
    const reports = 'A/learning/students/S2/reports';
    const preview = (await call('GET', reports + '/preview?period=week&day=' + publishedDay)).json();
    assert.ok(preview.snapshot.lessons.some((l: { lesson: string }) => l.lesson === reportLesson));
    await call(
      'POST',
      reports,
      {
        day: publishedDay,
        period: 'week',
        commandId: randomUUID(),
        expectedVersion: 0,
        digest: preview.digest,
      },
      201,
    );
    await save({ lessonId: reportLesson, expected: 1, day: '2098-05-09' }, 409);
    assert.equal((await board('A', publishedDay)).lessons[0].locked, true);

    const contestedDay = '2098-07-10';
    const contested = (await save({ day: contestedDay })).json().id;
    const draft = (await call('GET', reports + '/preview?period=week&day=' + contestedDay)).json();
    const [publication, move] = await Promise.all([
      call(
        'POST',
        reports,
        {
          day: contestedDay,
          period: 'week',
          commandId: randomUUID(),
          expectedVersion: 0,
          digest: draft.digest,
        },
        [201, 409],
      ),
      save({ lessonId: contested, expected: 1, day: '2098-08-12' }, [200, 409]),
    ]);
    assert.deepEqual(
      [publication.statusCode, move.statusCode],
      publication.statusCode === 201 ? [201, 409] : [409, 200],
    );
    const finalDay = move.statusCode === 200 ? '2098-08-12' : contestedDay;
    assert.equal((await board('A', finalDay)).lessons[0].locked, publication.statusCode === 201);
  });

  await t.test('동일한 호실 이름과 ID의 등록·표기 변경은 학원별로 독립된다', async () => {
    const aBefore = await readRooms();
    const roomListB = roomList.replace(/^A/, 'B');
    const labelPathB = labelPath.replace(/^A/, 'B');
    await call('PUT', registry.replace(/^A/, 'B') + firstRoom, { ...room, capacity: 38 });
    const bBefore = (await call('GET', roomListB)).json().roomRegistry;
    assert.deepEqual(bBefore.rooms.map((entry: { id: string; name: string; capacity: number }) =>
      [entry.id, entry.name, entry.capacity]), [[firstRoom, 'ROOM 3', 38]]);
    await call('PUT', labelPathB + labelId, { ...label, name: '가명 학원 B 호실' });
    const bAfter = (await call('GET', roomListB)).json().roomRegistry;
    assert.deepEqual(bAfter.rooms.map((entry: { id: string; displayName: string; labelVersion: number }) =>
      [entry.id, entry.displayName, entry.labelVersion]), [[firstRoom, '가명 학원 B 호실', 1]]);
    assert.deepEqual(await readRooms(), aBefore);
    await call('GET', roomListB, undefined, 403, assistant);
  });

  await t.test('담당·소속을 회수하면 기존 세션의 편성을 차단한다', async () => {
    await owner.query(
      "UPDATE school.assignments SET active=false WHERE org='A' AND class_id='C1' AND actor='T1'",
    );
    assert.ok(
      !(await board('A', day)).classes.find((c) => c.id === 'C1')!.teachers.some((p) => p.id === 'T1'),
    );
    await save({ day: '2098-06-01' }, 409);
    await owner.query("UPDATE school.memberships SET active=false WHERE org='A' AND actor='M1'");
    await save({ day: '2098-06-01', teacherId: 'TT2' }, 403);
    await call('GET', 'A/lesson-schedule?day=' + day, undefined, 403);
    assert.equal((await board('B', day)).lessons.length, 1);
  });
});
