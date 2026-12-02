import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { PDFDocument } from 'pdf-lib';
import { supplierAmounts } from '../dist/shared/supplier-ledger.js';
import { seoulDay } from '../dist/shared/school.js';

const tenant = 'MONTH-A',
  root = '/api/school/' + tenant;
const today = seoulDay();
const periodEnd = new Date(today + 'T12:00:00Z');
if (Number(today.slice(8)) < 6) periodEnd.setUTCDate(0);
periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1, 0);
const end = periodEnd.toISOString().slice(0, 10),
  month = end.slice(0, 7),
  first = month + '-01';
const ids = Object.fromEntries(
  [
    'policy',
    'credit',
    'receipt',
    'line',
    'match',
    'refund',
    'contract',
    'attendance',
    'expense',
    'expensePaid',
    'supplier',
    'supplierPaid',
    'estimate',
  ].map((n) => [n, randomUUID()]),
);
const reason = '가명 월 마감 원본 대조';

async function seedRoster(ownerUrl) {
  const url = new URL(ownerUrl);
  assert.equal(url.hostname, '127.0.0.1');
  assert.match(url.pathname, /^\/staff_check_[0-9a-f]{16}$/);
  const db = new Pool({ connectionString: ownerUrl });
  try {
    await db.query('INSERT INTO school.organizations(id,name) VALUES($1,$2)', [
      tenant,
      '가명 학원 월 마감',
    ]);
    await db.query(
      "INSERT INTO school.memberships(org,actor,role) VALUES($1,'M1','operator'),($1,'T1','teacher')",
      [tenant],
    );
    await db.query(
      "INSERT INTO school.students(org,id,name,campus) VALUES($1,'S1','가명 다은','본관'),($1,'S2','가명 다윤','본관')",
      [tenant],
    );
    await db.query(
      "INSERT INTO school.guardians(org,id,name) VALUES($1,'G1','가명 보호자'),($1,'G2','가명 보호자')",
      [tenant],
    );
    await db.query(
      "INSERT INTO school.guardian_links(org,student,guardian,learning,billing,starts_on) VALUES($1,'S1','G1',false,true,'2020-01-01'),($1,'S2','G2',false,true,'2020-01-01')",
      [tenant],
    );
    await db.query(
      "INSERT INTO school.classes(org,id,name,campus) VALUES($1,'C1','영어 독해','본관'),($1,'C2','수학 연습','본관')",
      [tenant],
    );
    await db.query("INSERT INTO school.assignments(org,class_id,actor) VALUES($1,'C1','T1')", [tenant]);
    await db.query(
      "INSERT INTO school.enrollments(org,student,class_id,starts_on) VALUES($1,'S1','C1','2020-01-01'),($1,'S1','C2','2020-01-01'),($1,'S2','C1','2020-01-01')",
      [tenant],
    );
  } finally {
    await db.end();
  }
}
async function runMonth({ desk, teacher, prepare, ownerUrl }) {
  const read = (path) => desk('GET', root + path),
    write = (path, body) => desk('PUT', root + path, body);
  const rates = '/rate-policy',
    bank = '/bank-reconciliation',
    ledger = '/finance-ledger',
    people = '/personnel',
    settle = '/settlements';
  const feeList = () => read(rates + '?cycle=' + first + '&asOf=' + (end > today ? end : today));
  const period = settle + '/periods/' + month,
    bankCmd = (id, body) => write(bank + '/commands/' + id, body);
  if (prepare) {
    await seedRoster(ownerUrl);
    await write('/billing/methods', { version: 0, methods: ['terminal'] });
    await write('/student-register/students/S1/commands/' + randomUUID(), {
      expected: 0,
      reason,
      profile: {
        registrationNumber: '',
        address: '',
        phone: '',
        periods: [],
        subjects: [
          { classId: 'C1', startsOn: '2020-01-01', subjects: ['영어'] },
          { classId: 'C2', startsOn: '2020-01-01', subjects: ['수학'] },
        ],
      },
    });
    await write(rates + '/policies/' + ids.policy + '/' + randomUUID(), {
      expected: 0,
      classId: 'C1',
      item: '월 독해 원비',
      settings: {
        from: first,
        until: null,
        unit: 'month',
        amount: 120000,
        basisDay: 1,
        dueDay: 1,
        credit: true,
        scheduled: false,
        retroactive: false,
        rules: [
          {
            kind: 'multiple',
            amount: 10000,
            priority: 1,
            stack: true,
            from: first,
            until: null,
            policy: '',
          },
        ],
      },
    });
    await write(rates + '/credits/' + ids.credit, {
      student: 'S1',
      amount: 5000,
      source: '학원 확인 이월 원본-01',
      reason,
    });
    const candidates = await feeList();
    const selections = candidates.rows.map((r) => ({
      student: r.student,
      startsOn: r.startsOn,
      item: r.item,
      guardian: r.payers[0].id,
      digest: r.digest,
    }));
    const receipt = await write(rates + '/issues', { cycle: first, rows: selections });
    assert.deepEqual(await write(rates + '/issues', { cycle: first, rows: selections }), receipt);
    const invoice = (await feeList()).rows.find((r) => r.student === 'S1').invoice;
    const bill = '/students/S1/billing/' + invoice;
    const payment = {
      kind: 'receipt',
      amount: 105000,
      method: 'terminal',
      businessDay: month + '-02',
      evidence: '단말 전표-02',
    };
    await write(bill + '/operations/' + ids.receipt, payment);
    await bankCmd(ids.line, {
      kind: 'line',
      channel: 'terminal',
      merchant: '월 마감 가맹점',
      issuer: '가명 카드',
      reference: '전표-02',
      orderId: invoice,
      tradeDay: month + '-02',
      dueDay: month + '-03',
      gross: 105000,
      fee: 2000,
      net: 103000,
    });
    await bankCmd(ids.match, {
      kind: 'match',
      line: ids.line,
      invoice,
      entry: 'receipt',
      day: month + '-03',
      bankReference: '가명 입금-03',
      actual: 103000,
      reason,
    });
    await bankCmd(randomUUID(), { kind: 'policy', expected: 0, threshold: 1, approver: 'M1' });
    const refund = {
      kind: 'refund',
      amount: 30000,
      reason: '가명 수강 변경',
      method: 'terminal',
      businessDay: month + '-04',
      evidence: '단말 취소-04',
    };
    await bankCmd(ids.refund, { kind: 'request', invoice, approver: 'M1', payment: refund });
    await bankCmd(randomUUID(), { kind: 'decide', request: ids.refund, allowed: true, reason });
    await write(bank + '/refunds/' + ids.refund + '/execute', {});
    await write(bank + '/refunds/' + ids.refund + '/execute', {});
    const day = month + '-05',
      submit = (id, b) =>
        teacher('PUT', root + people + '/requests/' + id, { day, reviewer: 'M1', reason, ...b });
    const decide = (id, b) =>
      write(people + '/requests/' + id + '/decisions/' + randomUUID(), {
        version: 1,
        status: 'approved',
        reason,
        ...b,
      });
    const pdf = await PDFDocument.create();
    pdf.addPage([120, 120]);
    await submit(ids.expense, {
      kind: 'expense',
      category: '교구',
      items: [{ label: '교구', amount: 14000 }],
      file: { name: '교구 구매.pdf', data: Buffer.from(await pdf.save()).toString('base64') },
    });
    await decide(ids.expense, { accepted: [12000] });
    await write(ledger + '/expenses/' + ids.expensePaid, {
      claim: ids.expense,
      amount: 12000,
      day,
      label: '교구 실지급',
      evidence: '가명 이체-05',
      campus: '본관',
      subject: '영어',
    });
    const opened = await write(ledger + '/supplier-commands/' + ids.supplier, {
      kind: 'open',
      supplier: '가명 총판',
      reference: '교재 명세-05',
      day,
      due: end,
      campus: '본관',
      subject: '영어',
      terms: 'received',
      reason,
      items: [{ name: '독해 교재', ordered: 10, received: 10, billed: 10, price: 1000 }],
    });
    await write(ledger + '/supplier-commands/' + ids.supplierPaid, {
      kind: 'pay',
      bill: opened.id,
      day,
      reference: '총판 지급-05',
      expected: 1,
      reason,
      amount: 8000,
    });
    await submit(ids.attendance, { kind: 'attendance', start: '13:00', end: '17:00' });
    await decide(ids.attendance, { month, adjustment: 7000 });
    await write(settle + '/contracts/' + ids.contract, {
      teacher: 'T1',
      startsOn: first,
      endsOn: end,
      base: 50000,
      baseDay: 1,
      rate: 4000,
      perStudent: 300,
      classIds: ['C1'],
      reason,
    });
    await write(settle + '/sources/' + invoice + '/allocations/' + randomUUID(), {
      contract: ids.contract,
      classId: 'C1',
      enrollmentStart: '2020-01-01',
      serviceFrom: first,
      serviceTo: end,
      amount: 105000,
      version: 0,
      reason,
    });
    const draft = await read(period);
    await write(period + '/estimate', { digest: draft.digest });
    await write(period + '/close', { digest: draft.digest });
    await write(period + '/close', { digest: draft.digest });
  }
  const fees = await feeList(),
    byStudent = Object.fromEntries(fees.rows.map((r) => [r.student, r]));
  assert.deepEqual(
    [byStudent.S1.gross, byStudent.S1.discount, byStudent.S1.credit, byStudent.S1.net],
    [120000, 10000, 5000, 105000],
  );
  const invoice = byStudent.S1.invoice,
    feeOrigin = await read(rates + '/origin/' + invoice);
  const unpaid = fees.arrears.find((a) => a.invoice === byStudent.S2.invoice);
  assert.equal(unpaid.remaining, 120000);
  assert.ok(!fees.arrears.some((a) => a.invoice === invoice));
  const bankBoard = await read(bank),
    line = bankBoard.lines.find((l) => l.id === ids.line),
    refund = bankBoard.requests.find((r) => r.id === ids.refund);
  assert.deepEqual(
    [line.invoice, line.gross, line.fee, line.actual, line.confirmed],
    [invoice, 105000, 2000, 103000, true],
  );
  assert.deepEqual([refund.invoice, refund.allowed, refund.payment.amount], [invoice, true, 30000]);
  const bill = (await read('/students/S1/billing')).invoices.find((i) => i.id === invoice);
  assert.deepEqual([bill.received, bill.refunded, bill.net], [105000, 30000, 75000]);
  const cash = await read(ledger + '/periods/' + month),
    supplier = (await read(ledger + '/suppliers')).find((b) => b.document === '교재 명세-05');
  assert.equal(supplierAmounts(supplier.state, supplier.terms).balance, 2000);
  assert.equal(cash.income, 105000);
  assert.equal(cash.expense, 52000);
  assert.equal(cash.closing - cash.opening, 53000);
  assert.ok(cash.rows.some((r) => r.invoice === invoice && r.expense === 30000));
  assert.ok(cash.rows.some((r) => r.bill === supplier.id && r.expense === 8000));
  assert.ok(cash.rows.some((r) => r.id === 'expense/' + ids.expensePaid && r.expense === 12000));
  const claim = await read(people + '/requests/' + ids.expense),
    attendance = await read(people + '/requests/' + ids.attendance);
  assert.deepEqual(claim.decision.accepted, [12000]);
  const closed = await read(period),
    mine = await teacher('GET', root + settle + '/mine/' + month);
  assert.equal(closed.closed, true);
  assert.equal(closed.report.ledger, 75000);
  assert.equal(closed.report.attributed, 75000);
  assert.equal(closed.report.extras.filter((e) => e.personnelRequest === ids.attendance).length, 1);
  assert.equal(mine.statement.total, 87600);
  assert.equal(mine.estimate.statement.total, 87600);
  assert.equal(mine.statement.lines.filter((l) => l.kind === 'refund').length, 1);
  assert.ok(!JSON.stringify(mine).includes(invoice));
  const received = cash.rows.find(r=>r.invoice===invoice && r.kind==='수납');
  assert.ok(received);
  await desk('PUT',root+ledger+'/vouchers/commands/'+randomUUID(),{source:received.id,kind:'현금영수증',provider:'toss-test',
    requestRef:'다른 수납 경로',state:'requested',reason:'단말 전표 확인',expected:0},400);
  await desk('PUT',root+ledger+'/expenses/'+randomUUID(),{day:month+'-05',label:'마감 후 지출',amount:1000,evidence:'마감일 경과'},409);
  assert.equal((await desk('GET', '/api/school/B' + rates + '/origin/' + invoice)).id, null);
  await teacher('GET', root + ledger + '/periods/' + month, undefined, 403);
  return { feeOrigin, unpaid, line, refund, cash, supplier, claim, attendance, closed, mine };
}
export async function restorePhase4Month(args) {
  const prior = process.env.STAFF_PG_MODE;
  try {
    process.env.STAFF_PG_MODE = 'manual';
    return await runMonth(args);
  } finally {
    if (prior === undefined) delete process.env.STAFF_PG_MODE;
    else process.env.STAFF_PG_MODE = prior;
  }
}
