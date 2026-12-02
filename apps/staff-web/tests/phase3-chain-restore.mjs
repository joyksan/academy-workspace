import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { evidenceRestore } from './evidence-restore.mjs';
import { authPool, staffAuth } from '../dist/server/identity.js';

const api = '/api/school/A',
  admissions = api + '/admissions',
  name = '가명 연결 수강생',
  first = 'chain-reading',
  next = 'chain-advanced';
const ids = new Map();
function key(label) {
  if (!ids.has(label)) ids.set(label, randomUUID());
  return ids.get(label);
}
const account = {
  email: 'phase3-chain-' + randomUUID() + '@academy.example',
  password: randomBytes(24).toString('hex'),
};
const state = {};
const period = '2026-11-01',
  pause = '2026-11-04',
  resume = '2026-11-06',
  transfer = '2026-11-09';
async function prepareClasses(ownerUrl) {
  const db = authPool(ownerUrl);
  try {
    await staffAuth(db, true).api.signUpEmail({ body: { ...account, name: '가명 연결 보호자' } });
    await db.query(
      "INSERT INTO school.classes(org,id,name,campus,capacity) VALUES('A',$1,'가명 연결 독해','연결관',1),('A',$2,'가명 연결 심화','연결관',1)",
      [first, next],
    );
    await db.query(
      "INSERT INTO school.assignments(org,class_id,actor) VALUES ('A',$1,'T1'),('A',$2,'T1')",
      [first, next],
    );
  } finally {
    await db.end();
  }
}
async function guardianSession(web) {
  const origin = process.env.STAFF_ORIGIN;
  const sign = await web.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers: { origin },
    payload: account,
  });
  assert.equal(sign.statusCode, 200);
  const cookie = sign.cookies.map((c) => c.name + '=' + c.value).join('; ');
  return async (method, url, payload, expected = 200) => {
    const r = await web.inject({ method, url, payload, headers: { cookie, origin } });
    assert.equal(r.statusCode, expected, method + ' ' + url + ' ' + r.statusCode);
    return String(r.headers['content-type']).includes('application/pdf')
      ? r.rawPayload.subarray(0, 4).toString()
      : r.json();
  };
}
async function prepareAdmission(desk) {
  const lead = await desk('PUT', admissions + '/intake/' + key('inquiry'), {
    name,
    contact: '가명 연락처 연결',
    course: '연결 독해',
    source: '방문',
    owner: 'M1',
    note: '가명 최종 검수 문의',
  });
  const exam = await desk('PUT', api + '/level-tests/sessions/' + key('exam-session'), {
    name: '가명 연결 입학 시험',
    day: '2026-10-25',
    time: '10:00',
    capacity: 1,
    sections: [{ name: '독해', max: 20 }],
  });
  state.inquiry = lead.id;
  state.session = exam.id;
  const examPath = api + '/level-tests/sessions/' + exam.id + '/inquiries/' + lead.id + '/';
  const seat = { action: 'reserve', expected: 0 };
  await desk('PUT', examPath + key('seat'), seat);
  await desk('PUT', examPath + key('seat'), seat);
  await desk('PUT', examPath + key('grade'), {
    action: 'record',
    status: 'graded',
    scores: { 독해: 16 },
    expected: 1,
  });
  await desk(
    'PUT',
    admissions + '/waitlist/classes/' + first + '/inquiries/' + lead.id + '/' + key('wait'),
    { action: 'join', expected: null },
  );
}
async function getRegistration(desk) {
  const body = {
    expected: 1,
    input: {
      name,
      campus: '연결관',
      guardian: { name: '가명 연결 보호자' },
      learning: true,
      billing: true,
      guardianSince: '2026-09-01',
      startsOn: period,
      classIds: [first],
    },
  };
  const url = admissions + '/' + state.inquiry + '/registration/' + key('converted');
  const student = (await desk('PUT', url, body)).student;
  assert.equal((await desk('PUT', url, body)).student, student);
  return student;
}
async function prepareLessons(desk) {
  const fixtures = [
    ['absence', first, '2026-11-02'],
    ['makeup', first, '2026-11-03'],
    ['onLeave', first, pause],
    ['returned', first, resume],
    ['oldClass', first, transfer],
    ['nextClass', next, '2026-11-10'],
  ];
  for (const [label, classId, day] of fixtures) {
    const input = {
      lessonId: null,
      classId,
      day,
      startsAt: '08:00',
      endsAt: '08:45',
      teacherId: 'T1',
      room: '가명 연결 전용실',
      reason: '수동으로 편성한 연결 수업',
      expected: 0,
    };
    if (label === 'makeup') input.makeupCapacity = 1;
    state[label] = (
      await desk('PUT', api + '/lesson-schedule/commands/' + key('schedule-' + label), input)
    ).id;
  }
}
async function attendance(teacher, student, lesson, status) {
  return teacher('PUT', api + '/lessons/' + lesson + '/attendance/' + student, {
    status,
    expectedVersion: 0,
    commandId: key('attend-' + lesson),
  });
}
async function prepareAttendance(desk, teacher, student) {
  await attendance(teacher, student, state.absence, 'absent');
  const makeup = api + '/makeups/' + state.absence + '/students/' + student + '/commands/';
  const assignment = {
    mode: 'session',
    status: 'planned',
    targetLesson: state.makeup,
    note: '데스크에서 선택한 대면 보강',
    expected: 0,
  };
  await desk('PUT', makeup + key('reserved'), assignment);
  await attendance(teacher, student, state.makeup, 'present');
  await desk('PUT', makeup + key('completed'), {
    ...assignment,
    expected: 1,
    status: 'completed',
    note: '개인 출석 확인',
  });
}
async function prepareCourse(desk, student) {
  const base = api + '/enrollment-operations/' + student + '/changes/';
  const source = {
    classId: first,
    startsOn: period,
    expected: 0,
    plannedReturn: null,
    targetClass: null,
  };
  await desk('PUT', base + key('paused'), {
    ...source,
    action: 'pause',
    effective: pause,
    plannedReturn: resume,
    reason: '한 과정만 휴원',
  });
  await desk('PUT', base + key('resumed'), {
    ...source,
    action: 'resume',
    expected: 1,
    effective: resume,
    reason: '확인 후 복귀',
  });
  const move = {
    ...source,
    startsOn: resume,
    action: 'transfer',
    targetClass: next,
    effective: transfer,
    reason: '다음 반 계속 수강',
  };
  await desk('PUT', base + key('transferred'), move);
  await desk('PUT', base + key('transferred'), move);
}
async function prepareMarks(desk, teacher, student) {
  const learning = api + '/learning',
    exam = key('weekly-exam'),
    hw = key('weekly-work');
  await teacher('PUT', learning + '/lessons/' + state.nextClass + '/items/' + exam, {
    kind: 'assessment',
    title: '가명 연결 독해 평가',
    maximum: 20,
  });
  await teacher('PUT', learning + '/lessons/' + state.makeup + '/items/' + hw, {
    kind: 'assignment',
    title: '가명 연결 보강 과제',
    maximum: null,
  });
  const work = learning + '/items/' + hw + '/marks/' + student,
    mark = learning + '/items/' + exam + '/marks/' + student;
  const examData = {
    status: 'scored',
    score: 0,
    comment: '담당 강사 확인',
    expectedVersion: 0,
    commandId: key('zero'),
    attempt: 1,
    evidence: {
      questions: [{ question: '1번', unit: '가명 연결 단원', answer: 'incorrect', revisit: true }],
      submission: 'unknown',
      check: 'pending',
      share: true,
      privateNote: '내부 연결 판단',
    },
  };
  await teacher('PUT', mark, examData);
  await teacher('PUT', mark, examData);
  const homework = {
    status: 'partial',
    score: null,
    comment: '다시 볼 문장',
    commandId: key('hw1'),
    expectedVersion: 0,
    evidence: {
      questions: [],
      submission: 'submitted',
      check: 'requested',
      share: true,
      privateNote: '내부 연결 판단',
    },
  };
  await teacher('PUT', work, homework);
  const publications = learning + '/students/' + student + '/reports';
  async function publish(label) {
    const draft = await desk('GET', publications + '/preview?period=month&day=2026-11-10');
    const body = {
      commandId: key(label),
      period: 'month',
      day: '2026-11-10',
      digest: draft.digest,
      expectedVersion: draft.latestVersion,
    };
    const report = await desk('POST', publications, body, 201);
    assert.equal((await desk('POST', publications, body, 201)).id, report.id);
    return report.id;
  }
  state.old = await publish('release-1');
  await teacher('PUT', mark, {
    ...examData,
    score: 20,
    attempt: 2,
    commandId: key('second-attempt'),
    expectedVersion: 1,
    evidence: {
      ...examData.evidence,
      questions: [{ ...examData.evidence.questions[0], answer: 'correct', revisit: false }],
    },
  });
  await teacher('PUT', work, {
    ...homework,
    status: 'complete',
    expectedVersion: 1,
    commandId: key('hw2'),
    evidence: { ...homework.evidence, check: 'verified' },
  });
  state.live = await publish('release-2');
  await desk('POST', publications + '/' + state.old + '/withdraw', {}, 201);
}
async function requestFromHome(desk, guardian, student, prepare) {
  const path = '/api/portal/academic/guardian/A/' + student + '/requests',
    request = key('parent-request');
  const body = {
    action: 'submit',
    expected: 0,
    kind: 'consultation',
    day: '2026-11-11',
    reason: '공개한 수업 결과 상담',
    command: key('requested'),
  };
  await guardian('PUT', path + '/' + request, body);
  if (prepare)
    await desk('PUT', api + '/academic-requests/students/' + student + '/requests/' + request, {
      action: 'process',
      expected: 1,
      state: 'completed',
      result: '담당자가 결과를 함께 확인했습니다.',
      command: key('processed'),
    });
  const requests = await guardian('GET', path);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].state, 'completed');
  await guardian('GET', path.replace('/A/', '/B/'), undefined, 404);
  return requests;
}
async function officialRegister(desk, teacher, guardian, student, prepare) {
  const register = api + '/student-register',
    person = register + '/students/' + student,
    subject = '영어';
  const scope = { classId: first, subject, day: '2026-11-10' };
  const inspect = (classId, day) =>
    desk('GET', register + '/preview?' + new URLSearchParams({ classId, subject, day }));
  if (prepare) {
    const original = await desk('GET', person);
    const profile = {
      registrationNumber: '가명-연결-001',
      address: '가명 연결로 1',
      phone: '010-0000-0000',
      periods: [{ admittedOn: period, leftOn: '2026-11-12' }],
      subjects: original.enrollments.map((e) => ({
        classId: e.classId,
        startsOn: e.startsOn,
        subjects: [subject],
      })),
    };
    await desk('PUT', person + '/commands/' + key('official-source'), {
      expected: 0,
      reason: '실제 입원일과 퇴원일·교습과목 확인',
      profile,
    });
    async function issue(label, expected) {
      const preview = await inspect(scope.classId, scope.day);
      assert.deepEqual(
        preview.snapshot.rows.map((r) => [r.student, r.leftOn, r.missing]),
        [[student, null, []]],
      );
      const body = { ...scope, digest: preview.digest, expected, reason: label };
      const id = key('issue-' + label);
      const result = await desk('PUT', register + '/issues/commands/' + id, body);
      assert.deepEqual(await desk('PUT', register + '/issues/commands/' + id, body), result);
      return result.id;
    }
    state.issue1 = await issue('원 수강 확인', 0);
    await desk('PUT', person + '/commands/' + key('official-correction'), {
      expected: 1,
      reason: '가명 주소 번지 정정',
      profile: { ...profile, address: '가명 연결로 2' },
    });
    state.issue2 = await issue('주소 정정 후 재발급', 1);
  }
  const v1 = await desk('GET', register + '/issues/' + state.issue1),
    v2 = await desk('GET', register + '/issues/' + state.issue2);
  assert.deepEqual(
    [v1.version, v2.version, v1.snapshot.rows[0].address, v2.snapshot.rows[0].address],
    [1, 2, '가명 연결로 1', '가명 연결로 2'],
  );
  const shifted = (await inspect(next, transfer)).snapshot,
    exited = (await inspect(next, '2026-11-12')).snapshot;
  assert.deepEqual(
    shifted.rows.map((r) => [r.student, r.admittedOn, r.leftOn]),
    [[student, period, null]],
  );
  assert.deepEqual(
    exited.rows.map((r) => [r.student, r.leftOn]),
    [[student, '2026-11-12']],
  );
  await teacher('GET', register + '/issues/' + state.issue2 + '/pdf', undefined, 403);
  await guardian('GET', register + '/issues/' + state.issue2 + '/pdf', undefined, 403);
  await desk('GET', register.replace('/A/', '/B/') + '/issues/' + state.issue2, undefined, 404);
  return { v1, v2, shifted, exited };
}
export async function phase3ChainRestore({ desk, teacher, web, ownerUrl, prepare }) {
  assert.match(
    new URL(ownerUrl).pathname,
    prepare ? /^\/staff_check_[a-f0-9]{16}$/ : /^\/staff_restore_[a-f0-9]{16}$/,
  );
  if (prepare) {
    await prepareClasses(ownerUrl);
    await prepareAdmission(desk);
  }
  const student = await getRegistration(desk),
    finance = api + '/students/' + student + '/billing/' + key('invoice');
  if (prepare) {
    const info = await desk('GET', api + '/students/' + student);
    state.guardian = info.guardians[0].id;
    await desk('PUT', api + '/portal-accounts/' + state.guardian, {
      email: account.email,
      expected: null,
    });
    await desk(
      'PUT',
      api + '/academic-requests/students/' + student + '/grants/' + state.guardian,
      { startsOn: '2026-09-01', expected: 0, allowed: true },
    );
    await desk('PUT', finance, {
      guardian: state.guardian,
      title: '가명 연결 원 수강료',
      amount: 40000,
    });
    await prepareLessons(desk);
    await prepareAttendance(desk, teacher, student);
    await prepareCourse(desk, student);
    await attendance(teacher, student, state.nextClass, 'present');
    await prepareMarks(desk, teacher, student);
    await desk('PUT', api + '/enrollment-operations/' + student + '/changes/' + key('ended'), {
      classId: next,
      startsOn: transfer,
      action: 'withdraw',
      effective: '2026-11-12',
      plannedReturn: null,
      targetClass: null,
      expected: 0,
      reason: '마지막 과정 종료 확인',
    });
  }
  const guardian = await guardianSession(web),
    requests = await requestFromHome(desk, guardian, student, prepare);
  const lead = await desk('GET', admissions + '/' + state.inquiry);
  const level = await desk(
    'GET',
    api + '/level-tests/sessions/' + state.session + '/inquiries/' + state.inquiry + '/history',
  );
  const queue = await desk(
    'GET',
    admissions + '/waitlist/classes/' + first + '?on=' + period + '&inquiry=' + state.inquiry,
  );
  assert.equal(lead.student, student);
  assert.equal(lead.events.filter((e) => e.kind === 'registration').length, 1);
  assert.deepEqual(
    level.map((e) => [e.status, e.scores.독해 ?? null]),
    [
      ['graded', 16],
      ['reserved', null],
    ],
  );
  assert.ok(queue.history.some((e) => e.student === student && e.status === 'promoted'));
  const roster = {};
  for (const label of ['absence', 'makeup', 'onLeave', 'returned', 'oldClass', 'nextClass']) {
    roster[label] = (await teacher('GET', api + '/lessons/' + state[label])).rows;
  }
  assert.deepEqual(
    Object.values(roster).map((rows) => rows.map((r) => [r.id, r.status])),
    [
      [[student, 'absent']],
      [[student, 'present']],
      [],
      [[student, null]],
      [],
      [[student, 'present']],
    ],
  );
  const makeups = await desk(
    'GET',
    api + '/makeups/' + state.absence + '/students/' + student + '/history',
  );
  const course = await desk('GET', api + '/enrollment-operations/' + student + '?day=2026-11-10');
  assert.deepEqual(
    makeups.map((r) => r.status),
    ['completed', 'planned'],
  );
  assert.deepEqual(
    course.billingCandidates.map((c) => [c.classId, c.sourceClass, c.startsOn]),
    [[next, first, transfer]],
  );
  assert.equal(course.periods.find((p) => p.classId === next).originStart, period);
  const releases = api + '/learning/students/' + student + '/reports';
  const original = await desk('GET', releases + '/' + state.old),
    live = await desk('GET', releases + '/' + state.live);
  const child = '/api/portal/A/children/' + student + '/reports/';
  assert.deepEqual((await guardian('GET', child + state.live)).snapshot, live.snapshot);
  assert.equal(await guardian('GET', child + state.live + '/pdf'), '%PDF');
  await guardian('GET', child + state.old, undefined, 404);
  await guardian('GET', child + state.old + '/pdf', undefined, 404);
  assert.equal(original.snapshot.items.find((i) => i.id === key('weekly-exam')).score, 0);
  assert.equal(live.snapshot.items.find((i) => i.id === key('weekly-exam')).score, 20);
  assert.equal(
    live.snapshot.items.find((i) => i.id === key('weekly-work')).evidence.check,
    'verified',
  );
  assert.ok(!JSON.stringify(live.snapshot).includes('내부 연결 판단'));
  const invoices = (await desk('GET', api + '/students/' + student + '/billing')).invoices;
  assert.deepEqual(
    invoices.map((i) => [i.id, i.amount]),
    [[key('invoice'), 40000]],
  );
  await desk('GET', '/api/school/B/level-tests/sessions/' + state.session, undefined, 404);
  await desk(
    'GET',
    '/api/school/B/enrollment-operations/' + student + '?day=' + transfer,
    undefined,
    404,
  );
  await teacher('GET', '/api/school/B/lessons/' + state.makeup, undefined, 403);
  const evidence = await evidenceRestore({
    desk,
    teacher,
    web,
    ownerUrl,
    prepare,
    inquiry: state.inquiry,
    examSession: state.session,
    student,
    invoice: key('invoice'),
    guardianId: state.guardian,
  });
  const register = await officialRegister(desk, teacher, guardian, student, prepare);
  return {
    register,
    evidence,
    student,
    lead,
    level,
    queue,
    roster,
    makeups,
    periods: course.periods,
    changes: course.history,
    candidates: course.billingCandidates,
    original,
    live,
    invoices,
    requests,
  };
}
