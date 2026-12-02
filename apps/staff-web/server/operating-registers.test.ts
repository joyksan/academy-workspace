import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './api.ts';
import { authPool, staffAuth } from './identity.ts';
import type { OperatingPreview } from '../shared/operating-registers.ts';

test('점검 장부의 누락·별도 판매·대체전표, 퇴사자·정정판 및 기존 직접 접근 회수', async (t) => {
  const prior = process.env.STAFF_PG_MODE;
  process.env.STAFF_PG_MODE = 'manual';
  t.after(() => {
    if (prior) process.env.STAFF_PG_MODE = prior;
    else delete process.env.STAFF_PG_MODE;
  });
  const app = await buildServer();
  await app.init();
  const db = authPool(process.env.STAFF_TEST_OWNER_URL!),
    web: FastifyInstance = app.getHttpAdapter().getInstance(),
    origin = process.env.STAFF_ORIGIN!;
  t.after(async () => {
    await app.close();
    await db.end();
  });
  async function login(email: string, password: string) {
    const r = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(r.statusCode, 200);
    return r.cookies.map((c) => c.name + '=' + c.value).join('; ');
  }
  const desk = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!),
    teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  const password = randomUUID(),
    email = 'register-peer@academy.example',
    { user } = await staffAuth(db, true).api.signUpEmail({
      body: { email, password, name: '점검 운영' },
    });
  await db.query(
    "INSERT INTO school.employees(actor,auth_id,name) VALUES('register-peer',$1,'점검 운영')",
    [user.id],
  );
  await db.query(
    "INSERT INTO school.memberships(org,actor,role) VALUES('A','register-peer','operator')",
  );
  const peer = await login(email, password),
    base = '/api/school/A/operating-registers',
    day = '2023-11-15',
    from = '2023-11-01',
    to = '2023-11-30',
    period = { from, to };
  async function call(url: string, body?: object, cookie = desk, expected = 200) {
    const res = await web.inject({
      method: body ? 'PUT' : 'GET',
      url,
      headers: { origin, cookie },
      payload: body,
    });
    assert.equal(res.statusCode, expected, url + ' ' + res.body.slice(0, 250));
    return res;
  }
  const preview = async (kind: string, until = to): Promise<OperatingPreview> =>
    (await call(base + '/' + kind + '/preview?from=' + from + '&to=' + until)).json();
  const save = (kind: string, source: string, data: object, expected = 0, code = 200) =>
    call(
      base + '/sources/' + kind + '/' + randomUUID(),
      { source, data, expected, reason: '가명 확인' },
      desk,
      code,
    );
  const issue = async (kind: string, p: OperatingPreview, cmd = randomUUID(), code = 200) =>
    (
      await call(
        base + '/' + kind + '/issues/' + cmd,
        { ...period, expected: p.issues[0]?.version ?? 0, digest: p.digest, reason: '점검용 발급' },
        desk,
        code,
      )
    ).json();
  for (const [source, location] of [
    ['rules', '운영실 A'],
    ['registration', '데스크 B'],
  ])
    await save('location', source, { location, day });
  assert.equal((await call(base + '/options')).json().locations.length, 2);
  const book = '/api/school/A/students/S2/billing/',
    id = randomUUID(),
    other = randomUUID(),
    voucher = randomUUID();
  const methods = (await call('/api/school/A/billing/methods')).json();
  await call('/api/school/A/billing/methods', { ...methods, methods: ['bank'] });
  for (const [invoice, title, amount] of [
    [id, '수강료와 부대비', 100000],
    [other, '별도 서점 교재', 10000],
    [voucher, '카드 전표 확인 수강료', 30000],
  ] as const) {
    await call(book + invoice, { title, amount, guardian: 'G1' });
    await call(book + invoice + '/operations/' + randomUUID(), {
      kind: 'receipt',
      amount,
      businessDay: day,
      method: 'bank',
    });
  }
  await call(book + id + '/operations/' + randomUUID(), {
    kind: 'refund',
    amount: 1000,
    businessDay: day,
    method: 'bank',
    reason: '부분 환불',
  });
  const raw = await preview('receipts');
  assert.equal(raw.snapshot.rows.filter((r) => !r.correction).length, 3);
  assert.equal(raw.snapshot.rows.filter((r) => r.correction === '환불').length, 1);
  await issue('receipts', raw, randomUUID(), 409);
  const src = (invoice: string) =>
    raw.snapshot.rows.find((r) => !r.correction && JSON.parse(r.source)[0] === invoice)!.source;
  const form = {
    serial: 'R-001',
    registration: '가-24',
    payer: '가명 납부자',
    birth: '1985-11-01',
    subject: '독해',
    start: from,
    end: to,
    issuer: '학원 A',
    tuition: '90000',
    other: '10000',
    external: '0',
  };
  await save('receipts', src(id), { ...form, tuition: '99999' }, 0, 400);
  await save('receipts', src(id), form);
  await save('receipts', src(other), { external: '10000', merchant: '가명 서점' });
  const sub = {
    serial: 'R-002',
    subject: '독해',
    start: from,
    end: to,
    issuer: '학원 A',
    tuition: '30000',
    substitute: 'cash',
    voucher: '가명-전표',
    learner: '서나린',
    voucherSubject: '독해',
    voucherStart: from,
    voucherEnd: '',
  };
  await save('receipts', src(voucher), sub);
  assert.ok(
    (await preview('receipts')).snapshot.rows
      .find((r) => r.source === src(voucher))
      ?.missing.some((m) => m.includes('대체 전표')),
  );
  await save('receipts', src(voucher), { ...sub, voucherEnd: to }, 1);
  const good = await preview('receipts');
  assert.equal(good.snapshot.rows.filter((r) => r.excluded && !r.correction).length, 1);
  const command = randomUUID(),
    first = await issue('receipts', good, command),
    same = await issue('receipts', good, command);
  assert.deepEqual(first, same);
  const uri = base + '/receipts/issues/' + first.id;
  const pdf = (await call(uri + '/pdf')).rawPayload;
  assert.equal((await PDFDocument.load(pdf)).getPageCount(), 3);
  await save('receipts', src(id), { ...form, payer: '가명 정정' }, 1);
  const second = await issue('receipts', await preview('receipts'));
  assert.equal(second.version, 2);
  assert.deepEqual((await call(uri + '/pdf')).rawPayload, pdf);
  const cash = await preview('cash');
  assert.ok(cash.snapshot.summary.includes('140000원'));
  assert.ok(cash.snapshot.summary.includes('1000원'));
  await issue('cash', cash);
  const allocationInvoice = randomUUID(),
    deposit = randomUUID(),
    bank = '/api/school/A/bank-reconciliation',
    allocatedDate = '2023-12-03';
  const bankCmd = (body: object, cmd: string = randomUUID()) => call(bank + '/commands/' + cmd, body);
  await call(book + allocationInvoice, { title: '배분 취소 원본', amount: 20000, guardian: 'G1' });
  await bankCmd(
    {
      kind: 'receipt',
      account: '가명 계좌',
      reference: '배분취소 R-1',
      amount: 20000,
      day: allocatedDate,
      payer: '가명',
    },
    deposit,
  );
  await bankCmd({
    kind: 'allocate',
    receipt: deposit,
    items: [{ invoice: allocationInvoice, amount: 20000 }],
    day: allocatedDate,
    reason: '가명 배분',
  });
  const allocation = (await call(bank))
    .json()
    .allocations.find((v: { receipt: string }) => v.receipt === deposit);
  await bankCmd({
    kind: 'reverse',
    receipt: deposit,
    allocation: allocation.id,
    day: '2024-01-02',
    reason: '가명 원배분 정정',
  });
  const january = (
    await call(base + '/receipts/preview?from=2024-01-01&to=2024-01-31')
  ).json() as OperatingPreview;
  assert.equal(january.snapshot.rows.length, 1);
  assert.equal(january.snapshot.rows[0].correction, '배분 정정');
  assert.deepEqual(january.snapshot.rows[0].missing, []);
  assert.ok(january.snapshot.rows[0].cells[7].includes(allocation.id));
  await call(base + '/receipts/issues/' + randomUUID(), {
    from: '2024-01-01',
    to: '2024-01-31',
    expected: 0,
    digest: january.digest,
    reason: '정정 내역',
  });
  const cross = (
    await call(base + '/receipts/preview?from=2023-12-01&to=2024-01-31')
  ).json() as OperatingPreview;
  assert.ok(cross.snapshot.rows.some((r) => r.cancelledAllocation));
  assert.ok(cross.snapshot.rows.every((r) => r.excluded && !r.missing.length));
  for (const row of (await preview('staff')).snapshot.rows) {
    await save('staff', row.source, {
      employee: row.data.employee,
      name: row.name,
      serial: row.data.employee,
      position: '직원',
      birth: '1990-01-01',
      address: '가명 주소',
      phone: '가명 전화',
      school: '가명 학교',
      duty: '가명 업무',
      hired: from,
      left: row.data.employee === 'T1' ? day : '',
    });
  }
  await db.query("UPDATE school.memberships SET active=false WHERE (org,actor)=('A','T1')");
  const staff = await preview('staff');
  const t1 = staff.snapshot.rows.find((r) => r.data.employee === 'T1')!;
  assert.equal(t1.data.left, day);
  assert.equal(
    (await preview('staff', '2023-11-10')).snapshot.rows.find((r) => r.data.employee === 'T1')?.data
      .left,
    '',
  );
  await issue('staff', staff);
  // A point-in-time staff transfer and cash opening balances follow the selected branch.
  const branchPreview = async (kind: string, campus: string, begin = from, end = to, cookie = desk) =>
    (
      await call(
        base + '/' + kind + '/preview?' + new URLSearchParams({ from: begin, to: end, campus }),
        undefined,
        cookie,
      )
    ).json() as OperatingPreview;
  const branchIssue = async (p: OperatingPreview, cmd = randomUUID(), code = 200) =>
    (
      await call(
        base + '/' + p.snapshot.kind + '/issues/' + cmd,
        {
          campus: p.snapshot.campus,
          from: p.snapshot.from,
          to: p.snapshot.to,
          expected: p.issues[0]?.version ?? 0,
          digest: p.digest,
          reason: '지점 점검',
        },
        desk,
        code,
      )
    ).json();
  const employee = staff.snapshot.rows.find((r) => r.data.employee === 'M1')!;
  await save(
    'staff',
    employee.source,
    { ...employee.data, campus: '동관', campusEffective: from },
    employee.version,
  );
  await save(
    'staff',
    employee.source,
    { ...employee.data, campus: '서관', campusEffective: day },
    employee.version + 1,
  );
  const beforeTransfer = await branchPreview('staff', '동관', from, '2023-11-10');
  assert.deepEqual(
    beforeTransfer.snapshot.rows.map((r) => r.source),
    [employee.source],
  );
  assert.equal((await branchPreview('staff', '동관')).snapshot.rows.length, 0);
  assert.deepEqual(
    (await branchPreview('staff', '서관')).snapshot.rows.map((r) => r.source),
    [employee.source],
  );
  assert.ok(
    (await branchPreview('staff', ':unassigned')).snapshot.rows.every(
      (r) => r.source !== employee.source,
    ),
  );
  for (const [campus, amount, expenseDay] of [
    ['동관', 1100, '2023-10-31'],
    ['동관', 200, day],
    ['서관', 300, day],
    ['', 400, day],
  ] as const)
    await call('/api/school/A/finance-ledger/expenses/' + randomUUID(), {
      label: '지점 점검',
      day: expenseDay,
      evidence: '가명-' + amount,
      campus,
      subject: '수학',
      amount,
    });
  const east = await branchPreview('cash', '동관'),
    west = await branchPreview('cash', '서관');
  assert.ok(east.snapshot.summary.includes('기초 -1100원 · 수입 0원 · 지출 200원'));
  assert.ok(west.snapshot.summary.includes('기초 0원 · 수입 0원 · 지출 300원'));
  assert.ok(
    (await branchPreview('cash', ':unassigned')).snapshot.rows.some((r) => r.cells[6] === '400'),
  );
  const eastCmd = randomUUID(),
    ei = await branchIssue(east, eastCmd),
    wi = await branchIssue(west);
  assert.equal(ei.version, 1);
  assert.equal(wi.version, 1);
  assert.notEqual(ei.id, wi.id);
  assert.deepEqual(await branchIssue(east, eastCmd), ei);
  await branchIssue(west, eastCmd, 409);
  const eDetail = base + '/cash/issues/' + ei.id,
    eQuery = '?' + new URLSearchParams({ campus: '동관' }),
    wQuery = '?' + new URLSearchParams({ campus: '서관' });
  await call(eDetail + eQuery);
  await call(eDetail + '/pdf' + eQuery);
  await call(eDetail + wQuery, undefined, desk, 404);
  await call(eDetail + '/pdf' + wQuery, undefined, desk, 404);
  for (const kind of ['cash', 'students'])
    await call(base + '/permissions/' + kind + '/register-peer', {
      campus: '서관',
      expected: 0,
      readable: false,
      printable: false,
      reason: '지점 업무 배정',
    });
  await call(eDetail + eQuery, undefined, peer);
  await call(eDetail + wQuery, undefined, peer, 403);
  await call(base + '/cash/preview?from=' + from + '&to=' + to, undefined, peer, 403);
  const classes = (await call('/api/school/A/student-register/options', undefined, peer)).json().classes;
  assert.ok(classes.length && classes.every((c: { campus: string }) => c.campus === '동관'));
  await call(
    '/api/school/A/student-register/preview?classId=C2&day=' + day + '&subject=',
    undefined,
    peer,
    403,
  );
  await call(
    '/api/school/A/student-register/preview?classId=C1&day=' + day + '&subject=',
    undefined,
    peer,
  );
  await call('/api/school/A/student-register/students/S1', undefined, peer, 403);
  const peerBranchOptions = (await call(base + '/options' + eQuery, undefined, peer)).json();
  assert.ok(
    peerBranchOptions.classes.length &&
      peerBranchOptions.classes.every((c: { campus: string }) => c.campus === '동관'),
  );
  // One deposit pays for students at different branches. Show each actual allocation once.
  const bankDay = '2026-11-18',
    familyDeposit = randomUUID(),
    sibling1 = randomUUID(),
    sibling2 = randomUUID();
  for (const [student, invoice, guardian, amount] of [
    ['S2', sibling1, 'G1', 12000],
    ['S3', sibling2, 'G3', 13000],
  ] as const)
    await call('/api/school/A/students/' + student + '/billing/' + invoice, {
      title: '지점 수납',
      guardian,
      amount,
    });
  await bankCmd(
    {
      kind: 'receipt',
      account: '가명 지점 계좌',
      reference: '가족 원입금',
      amount: 25000,
      day: bankDay,
      payer: '가명 납부자',
    },
    familyDeposit,
  );
  await bankCmd({
    kind: 'allocate',
    receipt: familyDeposit,
    day: bankDay,
    reason: '지점별 원수강',
    items: [
      { invoice: sibling1, amount: 12000 },
      { invoice: sibling2, amount: 13000 },
    ],
  });
  const er = (await branchPreview('receipts', '동관', bankDay, bankDay)).snapshot.rows;
  const wr = (await branchPreview('receipts', '서관', bankDay, bankDay)).snapshot.rows;
  assert.deepEqual(
    er.filter((r) => r.invoice === sibling1 || r.invoice === sibling2).map((r) => [r.student, r.amount]),
    [['S2', 12000]],
  );
  assert.deepEqual(
    wr.filter((r) => r.invoice === sibling1 || r.invoice === sibling2).map((r) => [r.student, r.amount]),
    [['S3', 13000]],
  );
  assert.ok(
    (await branchPreview('receipts', ':unassigned', bankDay, bankDay)).snapshot.rows.every(
      (r) => r.invoice !== sibling1 && r.invoice !== sibling2,
    ),
  );
  const wrongBranchSource = wr.find((r) => r.invoice === sibling2)!;
  await call(
    base + '/sources/receipts/' + randomUUID(),
    {
      campus: '동관',
      source: wrongBranchSource.source,
      expected: 0,
      data: { ...form, tuition: '13000', other: '0' },
      reason: '범위 대조',
    },
    desk,
    404,
  );
  // Two course items of a single receipt have separate original classes and amounts.
  const itemEast = randomUUID(),
    itemWest = randomUUID(),
    group = randomUUID(),
    contract = randomUUID();
  await db.query(
    "INSERT INTO school.enrollments(org,student,class_id,starts_on) VALUES('A','S2','C2',$1)",
    [bankDay],
  );
  await db.query(
    `INSERT INTO billing.settlement_contracts(org,id,teacher,starts_on,ends_on,base_day,base_amount,rate_bp,reason,actor,request_id)
    VALUES ('A',$1,'T1','2026-01-01','2026-12-31',1,0,1000,'가명 원본','M1',$2)`,
    [contract, randomUUID()],
  );
  for (const [invoice, cls, amount, start] of [
    [itemEast, 'C1', 3000, '2026-09-01'],
    [itemWest, 'C2', 4000, bankDay],
  ] as const) {
    await call(book + invoice, { guardian: 'G1', title: '복합 수강료 ' + cls, amount });
    await db.query(
      `INSERT INTO billing.settlement_allocations(org,id,invoice,version,student,class_id,enrollment_start,service_from,service_to,contract,face_amount,reason,actor,request_id)
      VALUES ('A',$1,$2,1,'S2',$3,$4,$5,$5,$6,$7,'가명 귀속','M1',$8)`,
      [randomUUID(), invoice, cls, start, bankDay, contract, amount, randomUUID()],
    );
  }
  await call('/api/school/A/billing/groups/' + group, {
    mode: 'combined',
    ids: [itemEast, itemWest],
    title: '지점별 수강료 묶음',
    withLinks: false,
    dueDay: null,
    reason: '',
  });
  const groupDay = '2026-11-19';
  await call(book + group + '/operations/' + randomUUID(), {
    kind: 'receipt',
    amount: 7000,
    method: 'bank',
    businessDay: groupDay,
  });
  for (const [branch, amount, item] of [
    ['동관', 3000, itemEast],
    ['서관', 4000, itemWest],
  ] as const) {
    const p = await branchPreview('receipts', branch, groupDay, groupDay),
      rows = p.snapshot.rows.filter((r) => r.invoice === group);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].amount, amount);
    assert.equal(JSON.parse(rows[0].source)[2], item);
    const req = {
      campus: branch,
      source: rows[0].source,
      expected: 0,
      reason: '지점별 원항목 확인',
      data: { ...form, serial: 'BR-01', tuition: String(amount), other: '0' },
    };
    const path = base + '/sources/receipts/' + randomUUID();
    await call(path, req);
    await call(path, req);
    const verified = await branchPreview('receipts', branch, groupDay, groupDay);
    const saved = await branchIssue(verified);
    const record = base + '/receipts/issues/' + saved.id;
    const scopeQuery = '?' + new URLSearchParams({ campus: branch });
    const detail = (await call(record + scopeQuery)).json();
    assert.deepEqual(
      detail.snapshot.rows.map((r: { amount: number }) => r.amount),
      [amount],
    );
    assert.equal(
      (await PDFDocument.load((await call(record + '/pdf' + scopeQuery)).rawPayload)).getPageCount(),
      1,
    );
  }
  const oldRegister = '/api/school/A/student-register';
  await call(oldRegister + '/students/S3/commands/' + randomUUID(), {
    expected: 0,
    reason: '가명 교적 확인',
    profile: {
      registrationNumber: '서관-31',
      address: '가명시 서관',
      phone: '가명-전화',
      periods: [{ admittedOn: '2026-09-01', leftOn: null }],
      subjects: [{ classId: 'C2', startsOn: '2026-09-01', subjects: ['국어'] }],
    },
  });
  const classScope = { classId: 'C2', day: '2026-11-10', subject: '국어' };
  const classPreview = (await call(oldRegister + '/preview?' + new URLSearchParams(classScope))).json();
  const classEdition = (
    await call(oldRegister + '/issues/commands/' + randomUUID(), {
      ...classScope,
      expected: 0,
      digest: classPreview.digest,
      reason: '지점별 교적',
    })
  ).json();
  const classHref = oldRegister + '/issues/' + classEdition.id;
  assert.equal((await call(classHref)).json().snapshot.campus, '서관');
  await call(classHref + '/pdf');
  await call(classHref, undefined, peer, 403);
  await call(classHref + '/pdf', undefined, peer, 403);
  async function permission(kind: string, readable: boolean, printable: boolean, expected: number) {
    return call(base + '/permissions/' + kind + '/register-peer', {
      expected,
      readable,
      printable,
      reason: '점검 범위',
    });
  }
  // The operator has reviewed this exact unissued period. Hold the same tenant lock, start the
  // actual issue request, then commit revocation before the waiting request reads its rights.
  const mid = await preview('receipts', day);
  const lock = await db.connect();
  const requestKey = randomUUID();
  let attempted: Promise<unknown> | undefined;
  try {
    await lock.query('BEGIN');
    await lock.query("SELECT pg_advisory_xact_lock(hashtextextended('A',72))");
    attempted = call(
      base + '/receipts/issues/' + requestKey,
      { from, to: day, expected: 0, digest: mid.digest, reason: '권한 갱신 동시 발급' },
      peer,
      403,
    );
    let waiting = false;
    for (let attempt = 0; attempt < 150 && !waiting; attempt++) {
      waiting = (
        await db.query(
          `SELECT EXISTS(SELECT FROM pg_locks l JOIN pg_locks mine ON
        (l.database,l.classid,l.objid,l.objsubid)=(mine.database,mine.classid,mine.objid,mine.objsubid)
        WHERE mine.pid=$1 AND mine.locktype='advisory' AND l.locktype='advisory' AND NOT l.granted) AS waiting`,
          [(await lock.query('SELECT pg_backend_pid() AS pid')).rows[0].pid],
        )
      ).rows[0].waiting;
      if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(waiting, true, '발급이 권한 검수 직전 잠금에서 대기');
    await lock.query(
      "INSERT INTO school.operating_register_permissions(org,employee,kind,version,readable,printable,actor,reason) VALUES('A','register-peer','receipts',1,true,false,'M1','발급 중 회수')",
    );
    await lock.query('COMMIT');
  } finally {
    await lock.query('ROLLBACK');
    lock.release();
  }
  await attempted;
  assert.equal(
    (await db.query('SELECT FROM school.operating_register_issues WHERE command=$1', [requestKey]))
      .rowCount,
    0,
  );
  const head = async (url: string, cookie: string, status: number) => {
    const res = await web.inject({ method: 'HEAD', url, headers: { origin, cookie } });
    assert.equal(res.statusCode, status, url);
    assert.equal(res.rawPayload.length, 0, url);
    assert.match(String(res.headers['cache-control']), /no-store/);
    if (status !== 200) assert.equal(res.headers['content-disposition'], undefined);
    return res;
  };
  const rows = base + '/receipts/preview?' + new URLSearchParams(period);
  for (const url of [base + '/options', rows, uri, uri + '/pdf']) {
    await call(url);
    await head(url, desk, 200);
    await head(url, teacher, 403);
    await head(url, '', 401);
  }
  assert.match(String((await head(uri + '/pdf', desk, 200)).headers['content-disposition']), /^attachment;/);
  await head(uri.replace('/A/', '/B/') + '/pdf', desk, 404);
  await call(uri, undefined, peer);
  await head(uri, peer, 200);
  await call(uri + '/pdf', undefined, peer, 403);
  await head(uri + '/pdf', peer, 403);
  await permission('receipts', false, false, 1);
  await call(uri, undefined, peer, 403);
  await head(uri, peer, 403);
  await permission('students', false, false, 0);
  await call('/api/school/A/student-register/options', undefined, peer, 403);
  await call('/api/school/A/student-register/students/S2', undefined, peer, 403);
  await call('/api/school/A/student-register/issues/' + randomUUID() + '/pdf', undefined, peer, 403);
  await call(base + '/options', undefined, teacher, 403);
  await call('/api/school/B/operating-registers/receipts/issues/' + first.id, undefined, desk, 404);
  const otherSchool = (
    await call('/api/school/B/operating-registers/cash/preview?from=' + from + '&to=' + to)
  ).json();
  assert.equal(otherSchool.snapshot.rows.length, 0);
  assert.equal(otherSchool.snapshot.organization, '학원 B');
  await db.query("UPDATE school.organizations SET active=false WHERE id='A'");
  await call(uri + '/pdf', undefined, desk, 403);
  await call('/api/school/A/student-register/options', undefined, desk, 403);
});
