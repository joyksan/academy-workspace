import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { buildServer } from '../dist/server/api.js';
import { SchoolStore } from '../dist/server/school.js';
import { prepareAdmissionsRestore, readAdmissionsRestore } from './admissions-restore.mjs';
import { portalRestore } from './portal-restore.mjs';
import { learningRestore } from './learning-restore.mjs';
import { settlementRestore } from './settlement-restore.mjs';
import { enrollmentOperationsRestore } from './enrollment-operations-restore.mjs';
import { academicRequestsRestore } from './academic-requests-restore.mjs';
import { phase3ChainRestore } from './phase3-chain-restore.mjs';
import { makeupRestore } from './makeup-restore.mjs';
import { restoreStudentRegister } from './student-register-restore.mjs';
import { restoreScheduleSeries } from './schedule-series-restore.mjs';
import { restoreRatePolicy } from './rate-policy-restore.mjs';
import { restoreBankReconciliation } from './bank-reconciliation-restore.mjs';
import { personnelRestore } from './personnel-restore.mjs';
import { supplierRestore } from './supplier-restore.mjs';
import { operatingRegistersRestore } from './operating-registers-restore.mjs';
import { restorePhase4Month } from './phase4-month-restore.mjs';
import { phase5FieldRestore } from './phase5-field-restore.mjs';
import { lessonScheduleRestore } from './lesson-schedule-restore.mjs';
import { Store } from '../dist/server/store.js';

// The parent provisions fresh accounts and sets both URLs to a disposable database.
const ownerUrl = new URL(process.env.STAFF_TEST_OWNER_URL);
const appUrl = new URL(process.env.STAFF_DATABASE_URL);
const source = ownerUrl.pathname.slice(1);
assert.match(source, /^staff_check_[0-9a-f]{16}$/);
assert.equal(appUrl.pathname, ownerUrl.pathname);
assert.equal(ownerUrl.hostname, '127.0.0.1');
assert.equal(process.env.STAFF_PG_MODE, 'local');
assert.equal(process.env.STAFF_ALIM_MODE, 'local');
const replica = 'staff_restore_' + randomBytes(8).toString('hex');
const admin = new Pool({ connectionString: new URL('/postgres', ownerUrl).href });
const invoice = randomUUID(),
  consultation = randomUUID();
const intake = randomUUID(),
  followup = randomUUID(),
  registration = randomUUID(),
  refundId = randomUUID();
const tuition = {
  startsOn: '2026-10-01',
  endsOn: '2026-10-31',
  totalMinutes: 600,
  baseAmount: 120000,
  discount: 20000,
  discountReason: '가명 개별 감액',
};
const withdrawal = { started: true, causeDay: '2026-10-10', elapsedMinutes: 200, previousRefunded: 0 };
const refund = { kind: 'refund', amount: 30000, reason: '가명 수강 변경', withdrawal };

async function staffSession(web, email, password) {
  const origin = process.env.STAFF_ORIGIN;
  const res = await web.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers: { origin },
    payload: { email, password },
  });
  assert.equal(res.statusCode, 200);
  const cookie = res.cookies.map((c) => c.name + '=' + c.value).join('; ');
  return async (method, url, payload, expected = 200) => {
    const r = await web.inject({ method, url, headers: { origin, cookie }, payload });
    assert.equal(r.statusCode, expected, method + ' ' + url);
    if (r.headers['content-type']?.startsWith('application/pdf')) return r.rawPayload;
    return r.json();
  };
}

async function snapshot(database, prepare) {
  appUrl.pathname = '/' + database;
  process.env.STAFF_DATABASE_URL = appUrl.href;
  const app = await buildServer();
  try {
    await app.init();
    const web = app.getHttpAdapter().getInstance();
    const desk = await staffSession(web, 'desk@academy.example', process.env.STAFF_DESK_PASSWORD);
    const teacher = await staffSession(web, 'teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD);
    const session = await desk('GET', '/api/school/session');
    const intakeBody = {
      name: '복원가람',
      contact: '가명 연락처 A',
      course: '독해',
      source: '방문',
      owner: 'M1',
      note: '복원 시험 문의',
    };
    const intakePath = '/api/school/A/admissions/intake/';
    const inquiry = await desk('PUT', intakePath + intake, intakeBody);
    await desk('PUT', intakePath + followup, {
      ...intakeBody,
      target: inquiry.id,
      expected: 1,
      source: '전화',
      note: '입학 상담 재문의',
    });
    if (prepare) await prepareAdmissionsRestore(desk, inquiry.id);
    const converted = await desk(
      'PUT',
      '/api/school/A/admissions/' + inquiry.id + '/registration/' + registration,
      {
        expected: 2,
        input: {
          name: '복원가람',
          campus: '동관',
          guardian: { id: 'G1' },
          learning: true,
          billing: true,
          guardianSince: '2026-09-01',
          classIds: ['C1', 'C4'],
          startsOn: '2026-09-01',
        },
      },
    );
    const id = converted.student;
    assert.deepEqual(
      converted.events.map((e) => e.kind),
      ['registration', 'contact', 'intake'],
    );
    const student = '/api/school/A/students/' + id;
    const finance = student + '/billing/' + invoice;
    const refundPath = finance + '/operations/' + refundId;
    const log = student + '/consultations/' + consultation;
    const mark = '/api/school/A/lessons/L1/attendance/' + id;
    if (prepare) {
      await teacher('PUT', mark, { status: 'present', expectedVersion: 0, commandId: randomUUID() });
      await desk('PUT', mark, { status: 'late', expectedVersion: 1, commandId: randomUUID() });
      const note = {
        day: '2026-11-25',
        counselor: 'T1',
        body: '가명 상담 기록',
        title: '독해 과제 점검',
        category: 'learning',
        followups: [{ kind: 'contact', owner: 'T1', due: '2026-11-28', done: false }],
        expectedVersion: 0,
        commandId: randomUUID(),
      };
      await teacher('PUT', log, note);
      await desk('PUT', log, {
        ...note,
        body: '가명 상담 정정',
        expectedVersion: 1,
        commandId: randomUUID(),
      });
      await desk('PUT', finance, { guardian: 'G1', title: '복원 검수 수강료', amount: 100000, tuition });
      await desk('PUT', finance + '/notice');
      await desk('POST', finance + '/notice/result');
      await desk('PUT', finance + '/operations/' + randomUUID(), { kind: 'receipt', amount: 100000 });
      await desk('PUT', refundPath, refund);
    }
    const deskStudent = await desk('GET', student);
    const teacherStudent = await teacher('GET', student);
    const notes = await desk('GET', log + '/history');
    const notice = await desk('GET', finance + '/notice');
    const {
      invoices: [bill],
    } = await desk('GET', student + '/billing');
    const comparison = await desk('POST', finance + '/reconcile');
    const visible = (await teacher('GET', '/api/school/A/consultations')).rows;
    const otherOrg = (await desk('GET', '/api/school/B/billing')).rows;
    await teacher('GET', student + '/billing', undefined, 403);
    await teacher('GET', log + '/history', undefined, 403);
    await teacher('GET', '/api/school/A/students/S3', undefined, 404);
    await teacher('GET', '/api/school/B/space', undefined, 403);
    assert.deepEqual(
      teacherStudent.attendance.map((a) => [a.status, a.version]),
      [['late', 2]],
    );
    assert.equal(teacherStudent.history, null);
    assert.deepEqual(
      deskStudent.history.map((h) => h.after),
      ['late', 'present'],
    );
    assert.deepEqual(
      deskStudent.guardians.map((g) => [g.id, g.billing]),
      [['G1', true]],
    );
    assert.deepEqual(
      teacherStudent.guardians.map((g) => g.billing),
      [null],
    );
    assert.deepEqual(
      notes.map((n) => n.version),
      [2, 1],
    );
    assert.deepEqual(
      visible.map((n) => n.id),
      [consultation],
    );
    if (prepare) assert.deepEqual(otherOrg, []);
    assert.ok(!otherOrg.some((row) => row.id === invoice || row.student === id));
    assert.deepEqual(bill.tuition, tuition);
    assert.deepEqual(bill.entries.find((entry) => entry.kind === 'refund').refundBasis, {
      ...withdrawal,
      paid: 100000,
      numerator: 1,
      denominator: 2,
      rule: 'classroom-withdrawal-v1',
    });
    assert.deepEqual(
      [bill.received, bill.refunded, bill.net, bill.entries.length],
      [100000, 30000, 70000, 3],
    );
    assert.deepEqual([comparison.state, comparison.providerBalance], ['matched', 70000]);
    if (!prepare) {
      await desk('PUT', refundPath, refund);
      await desk('PUT', finance + '/notice');
      await desk('POST', finance + '/notice/result');
      const {
        invoices: [afterReplay],
      } = await desk('GET', student + '/billing');
      assert.deepEqual(afterReplay, bill);
    }
    assert.deepEqual(
      notice.history.map((n) => n.state),
      ['requested', 'accepted', 'delivered'],
    );

    // Read audit identifiers and row visibility under the real limited application role.
    const db = app.get(SchoolStore);
    const {
      rows: [operator],
    } = await app
      .get(Store)
      .pool.query('SELECT auth_id FROM school.employees WHERE actor=$1', [session.session.actor]);
    const audit = await db.scope(operator.auth_id, 'A', async (c) => {
      const consult = await c.query(
        'SELECT * FROM school.consultation_audit WHERE consultation=$1 ORDER BY version',
        [consultation],
      );
      const attendance = await c.query(
        'SELECT * FROM school.attendance_audit WHERE student=$1 ORDER BY version',
        [id],
      );
      const billing = await c.query('SELECT * FROM billing.audit WHERE invoice=$1 ORDER BY reference', [
        invoice,
      ]);
      const notices = await c.query('SELECT * FROM billing.notice_audit WHERE invoice=$1 ORDER BY at,state', [
        invoice,
      ]);
      const academic = await c.query('SELECT * FROM school.registration_audit WHERE subject=$1 ORDER BY id', [
        id,
      ]);
      return [attendance.rows, consult.rows, billing.rows, notices.rows, academic.rows];
    });
    assert.deepEqual(
      audit.map((rows) => rows.length),
      [2, 2, 3, 3, 4],
    );
    const args = { desk, teacher, student: id, invoice, prepare };
    const admissions = await readAdmissionsRestore(desk, teacher, inquiry.id);
    const learning = await learningRestore(args);
    if (prepare) await settlementRestore(args);
    const schedule = await lessonScheduleRestore(args);
    const makeups = await makeupRestore(args);
    const series = await restoreScheduleSeries(args);
    const enrollment = await enrollmentOperationsRestore(args);
    const portalArgs = { ...args, web, ownerUrl: new URL('/' + database, ownerUrl).href };
    const requests = await academicRequestsRestore(portalArgs);
    const portal = await portalRestore(portalArgs);
    const register = await restoreStudentRegister(args);
    const academicChain = await phase3ChainRestore(portalArgs);
    const feePolicy = await restoreRatePolicy(args);
    const bank = await restoreBankReconciliation(args);
    const personnel = await personnelRestore(args);
    const suppliers = await supplierRestore(args);
    const phase4Month = await restorePhase4Month(portalArgs);
    const operatingRegisters = await operatingRegistersRestore(args);
    const phase5Field = await phase5FieldRestore(portalArgs);
    // The teacher's month selector includes later closings prepared by the personnel scenario.
    const settlement = await settlementRestore({ ...args, prepare: false });
    return {
      deskStudent,
      teacherStudent,
      notes,
      visible,
      bill,
      notice,
      audit,
      converted,
      admissions,
      learning,
      settlement,
      schedule,
      makeups,
      series,
      register,
      academicChain,
      feePolicy,
      bank,
      personnel,
      suppliers,
      phase4Month,
      operatingRegisters,
      phase5Field,
      enrollment,
      requests,
      portal,
    };
  } finally {
    await app.close();
  }
}

function compose(args, input) {
  return execFileSync('docker', ['compose', '--env-file', '.db-owner.env', 'exec', '-T', 'db', ...args], {
    input,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}
try {
  const before = await snapshot(source, true);
  const dump = compose(['pg_dump', '-U', 'staff_owner', '--format=custom', '-d', source]);
  await admin.query('CREATE DATABASE ' + replica + ' TEMPLATE template0');
  try {
    compose(
      ['pg_restore', '-U', 'staff_owner', '--single-transaction', '--exit-on-error', '-d', replica],
      dump,
    );
    assert.deepEqual(await snapshot(replica, false), before);
    const version = compose(['pg_restore', '--version']).toString().trim();
    console.log(
      'PASS ' +
        version +
        ' · 운영 담당·강사·보호자 재로그인 · 학생의 학사·가정 이력 · 기존 순수납 70,000원 및 감사 2+2+3+3+4건' +
        ' · P4 현금 원장 순증가 ' + (before.phase4Month.cash.closing - before.phase4Month.cash.opening).toLocaleString('ko-KR') + '원' +
        ' · 강사 확정 명세 ' + before.phase4Month.mine.statement.total.toLocaleString('ko-KR') + '원 · 거래처 원장·납입증명서·운영 장부 발급판 일치 · P5 같은 학생의 교재·좌석·가명 단말 출결·셔틀 명단/승차 일치',
    );
  } finally {
    await admin.query('DROP DATABASE ' + replica);
  }
} finally {
  await admin.end();
}
