import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { authPool, staffAuth } from '../dist/server/identity.js';
import { chooseStaffSelect, exerciseOpenStaffSelect, useCompatibilitySelect } from './controls.mjs';
const button = (panel, name) => panel.getByRole('button', { name, exact: true });
async function chooseEvidenceOption(page, panel, field, value, display) {
  await chooseStaffSelect(page, panel.getByRole('combobox', { name: field, exact: true }), value, display);
}

export async function checkAdmissionsEvidence({ manager, teacher, origin, browser, ownerUrl }) {
  const db = new URL(ownerUrl);
  assert.match(db.pathname, /^\/staff_check_[a-f0-9]{16}$/);
  await manager.setViewportSize({ width: 1440, height: 900 });
  await teacher.setViewportSize({ width: 1440, height: 900 });
  await useCompatibilitySelect(manager.context());
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
  });
  const portal = await context.newPage(),
    errors = [];
  portal.setDefaultTimeout(12000);
  portal.on('pageerror', (e) => errors.push(e.message));
  const email = 'application-' + randomUUID() + '@academy.example',
    password = randomBytes(24).toString('hex');
  const pool = authPool(ownerUrl);
  try {
    await staffAuth(pool, true).api.signUpEmail({ body: { email, password, name: '가명 지원자' } });
  } finally {
    await pool.end();
  }
  try {
    const name = '가명 증빙 지원자 ' + randomUUID().slice(0, 5),
      title = '성적표 ' + name;
    const put = async (path, data) => {
      const res = await manager.request.put(origin + '/api/school/A' + path, {
        headers: { origin },
        data,
      });
      assert.equal(res.status(), 200, (await res.text()).slice(0, 200));
      return res.json();
    };
    const inquiry = await put('/admissions/intake/' + randomUUID(), {
      name,
      source: '방문',
      contact: '가명 번호',
      course: '기본반',
      owner: 'M1',
    });
    await manager.goto(origin + '/s/A/admissions/?section=evidence');
    await button(manager, '서류 요청').click();
    const panel = manager.getByRole('dialog');
    const native = await manager.evaluate(() =>
      CSS.supports('(appearance: base-select) and selector(::picker(select))'));
    const triggerType = native ? 'select' : 'button';
    await panel.locator(triggerType + '.select-trigger[aria-label="증빙 구분"]').waitFor();
    const selectNames = ['증빙 구분', '대상 구분', '신청 대상', '접수 방식', '확인 담당'];
    for (const width of [1440, 320]) {
      await manager.setViewportSize({ width, height: 900 });
      for (const label of selectNames) {
        const field = panel.getByRole('combobox', { name: label, exact: true });
        assert.equal(await field.evaluate((node) => node.matches('.staff-select > .select-trigger')), true, label);
        const box = await field.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, label + ' at ' + width);
      }
      assert.equal(await button(panel, '서류 요청 등록').isEnabled(), false);
      const kind = panel.getByRole('combobox', { name: '증빙 구분', exact: true });
      await kind.click();
      if (native) await manager.waitForFunction(() => document.querySelector('select[name=evidence-kind]')?.matches(':open'));
      else await manager.getByRole('listbox').waitFor();
      await manager.keyboard.press('Escape');
      await panel.waitFor();
      if (native) await manager.waitForFunction(() => !document.querySelector('select[name=evidence-kind]')?.matches(':open'));
      else await manager.getByRole('listbox').waitFor({ state: 'hidden' });
      await manager.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '증빙 구분');
    }
    await manager.setViewportSize({ width: 1440, height: 900 });
    await panel.getByLabel('대상 이름 검색').fill(name);
    await button(panel, '대상 검색').click();
    await chooseEvidenceOption(manager, panel, '신청 대상', inquiry.id, name + ' · ' + inquiry.id);
    await panel.getByLabel('요청 서류', { exact: true }).fill(title);
    await panel.getByLabel('인정 형태').fill('공식 발행 성적표');
    const reviewer = (await (await manager.request.get(origin + '/api/school/A/evidence/options?q=' + encodeURIComponent(name))).json()).reviewers
      .find((entry) => entry.id === 'M1');
    assert.ok(reviewer);
    await chooseEvidenceOption(manager, panel, '확인 담당', reviewer.id, reviewer.name);
    await button(panel, '서류 요청 등록').click();
    await panel.getByText('서류별 제출·열람 권한', { exact: true }).click();
    await panel.getByLabel('허용할 계정 이메일').fill(email);
    await button(panel, '이 서류 권한 부여').click();
    await button(panel, '권한 회수').waitFor();
    await button(panel, '전체 보기').click();
    await manager.locator('[data-split-pane="list"]').waitFor({ state: 'hidden' });
    await button(panel, '패널 보기').click();
    await portal.goto(origin + '/portal/?as=candidate');
    await portal.getByLabel('계정 이메일').fill(email);
    await portal.getByLabel('비밀번호').fill(password);
    await button(portal, '로그인').click();
    await portal.getByText(new RegExp(title + ' · ' + name)).waitFor();
    await button(portal, '제출·보완 열기').click();
    const pdf = await PDFDocument.create();
    pdf.addPage().drawText('synthetic');
    const bytes = Buffer.from(await pdf.save());
    await portal
      .locator('input[type=file]')
      .setInputFiles({ name: '성적표.pdf', mimeType: 'application/pdf', buffer: bytes });
    await button(portal, '파일 제출').click();
    await portal.getByText(/확인 대기 · 기한 미지정/).waitFor();
    await manager.reload();
    await chooseEvidenceOption(manager, panel, '처리 방법', 'supplement', '보완 요청');
    await panel.getByLabel('보완 사유').fill('날짜가 보이는 판');
    await button(panel, '보완 요청').click();
    await panel.getByText(/공식 발행 성적표 · 보완 요청 · 2판/).waitFor();
    await portal.reload();
    await button(portal, '제출·보완 열기').click();
    await portal.getByText('날짜가 보이는 판', { exact: true }).filter({ visible: true }).waitFor();
    await portal
      .locator('input[type=file]')
      .setInputFiles({ name: '보완.pdf', mimeType: 'application/pdf', buffer: bytes });
    await button(portal, '파일 교체').click();
    await portal.getByText(/확인 대기 · 기한 미지정/).waitFor();
    await manager.reload();
    await chooseEvidenceOption(manager, panel, '처리 방법', 'verify', '제출판 확인');
    await button(panel, '제출판 확인').click();
    await panel.getByText(/공식 발행 성적표 · 확인 완료 · 4판/).waitFor();
    await panel.getByText('입학 조건 확인', { exact: true }).click();
    await panel.getByLabel('적용 정책판').fill('가명 모집 1판');
    await panel.getByLabel('적용 시작일').fill('2026-11-01');
    await panel.getByLabel('적용 종료일').fill('2026-11-30');
    await panel.getByLabel('결정 또는 철회 사유').fill('담당자 확인');
    await button(panel, '결정 확정').click();
    await panel.getByText(/결정 완료 · 근거 4판/).waitFor({ state: 'attached' });
    const session = randomUUID();
    const examTitle = '가명 지정채점 ' + session.slice(0, 5);
    await put('/level-tests/sessions/' + session, {
      name: examTitle,
      day: '2026-11-20',
      time: '09:00',
      capacity: 2,
      sections: [
        { name: '독해', max: 20 },
        { name: '사전', max: 10 },
      ],
    });
    const booking = '/level-tests/sessions/' + session + '/inquiries/' + inquiry.id;
    await put(booking + '/' + randomUUID(), { action: 'reserve', expected: 0 });
    await manager.goto(origin + '/s/A/admissions/?section=tests&record=' + session);
    await panel.getByText('시험 담당·결과 공개', { exact: true }).click();
    const staffRows = await (
      await manager.request.get(origin + '/api/school/A/exam-access/' + session + '/assignees')
    ).json();
    const who = staffRows.find((s) => s.actor === 'T1');
    assert.ok(who);
    const examinerBox=panel.getByRole('checkbox',{name:who.name,exact:true});
    const [assignment]=await Promise.all([manager.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/assignees/T1')),examinerBox.click()]);
    assert.equal(assignment.status(),200,await assignment.text());
    await panel.locator('input[type=checkbox]:checked').first().waitFor();
    await teacher.goto(origin + '/s/A/learning/?section=exams');
    await teacher.getByRole('button', { name: new RegExp(examTitle) }).click();
    const teacherPanel = teacher.getByRole('dialog');
    await button(teacherPanel, '채점 · ' + name).click();
    const status = teacherPanel.getByRole('combobox', { name: '응시 상태' });
    if (await status.evaluate((e) => e.tagName === 'SELECT')) await status.selectOption('graded');
    else {
      await status.click();
      await teacher.getByRole('option', { name: '채점 완료', exact: true }).click();
    }
    await teacherPanel.getByLabel('독해 점수').fill('0');
    await teacherPanel.getByLabel('사전 점수').fill('5');
    await button(teacherPanel, '결과 저장').click();
    await teacherPanel.getByText('채점 완료', { exact: true }).first().waitFor();
    await manager.reload();
    await panel.getByText('시험 담당·결과 공개', { exact: true }).click();
    await exerciseOpenStaffSelect(manager, panel.getByRole('combobox', { name: '공개할 응시자' }), inquiry.id, name);
    await manager.setViewportSize({ width: 320, height: 850 });
    const relation = panel.getByRole('combobox', { name: '수신자 관계' });
    assert.ok(await relation.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth + 1;
    }));
    await exerciseOpenStaffSelect(manager, relation, 'guardian', '보호자');
    await exerciseOpenStaffSelect(manager, relation, 'candidate', '등록 전 지원자');
    await manager.setViewportSize({ width: 1440, height: 900 });
    await panel.getByLabel('수신 계정 이메일').fill(email);
    await panel.getByRole('checkbox', { name: '독해 · 0점' }).check();
    await button(panel, '선택한 결과 공개').click();
    await button(panel, '공개 회수').waitFor();
    await portal.reload();
    await portal.getByText('독해 · 0점', { exact: true }).waitFor();
    assert.equal(await portal.getByText('사전 · 5점', { exact: true }).count(), 0);
    for (const width of [390, 320]) {
      await portal.setViewportSize({ width, height: 800 });
      await portal.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' });
      assert.ok(
        await portal.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        '지원자 포털 ' + width,
      );
    }
    await button(panel, '공개 회수').click();
    await button(panel, '공개 회수').waitFor({ state: 'detached' });
    await portal.reload();
    await portal.getByText('공개된 시험 결과가 없습니다.', { exact: true }).waitFor();
    const child1 = 'a-' + randomUUID(),
      child2 = 'b-' + randomUUID(),
      guardian = 'g-' + randomUUID();
    const siblingName = name + ' 동생';
    const secondInquiry = await put('/admissions/intake/' + randomUUID(), {
      name: siblingName,
      source: '방문',
      contact: '가명 동생',
      course: '다른 과정',
      owner: 'M1',
    });
    await put(
      '/level-tests/sessions/' + session + '/inquiries/' + secondInquiry.id + '/' + randomUUID(),
      { action: 'reserve', expected: 0 },
    );
    await put(
      '/level-tests/sessions/' + session + '/inquiries/' + secondInquiry.id + '/' + randomUUID(),
      { action: 'record', expected: 1, status: 'graded', scores: { 독해: 12, 사전: 3 } },
    );
    const family = authPool(ownerUrl);
    try {
      await family.query(
        "INSERT INTO school.students VALUES('A',$1,$2,'본관'),('A',$3,$4,'본관')",
        [child1, name, child2, siblingName],
      );
      await family.query("INSERT INTO school.guardians VALUES('A',$1,'가명 보호자')", [guardian]);
      for (const [child, application] of [
        [child1, inquiry.id],
        [child2, secondInquiry.id],
      ]) {
        await family.query(
          "INSERT INTO school.guardian_links VALUES('A',$1,$2,true,false,'2020-01-01',NULL)",
          [child, guardian],
        );
        await family.query(
          "UPDATE school.inquiries SET stage='registered',student=$1,conversion='{}' WHERE org='A' AND id=$2",
          [child, application],
        );
      }
    } finally {
      await family.end();
    }
    await put('/portal-accounts/' + guardian, { email, expected: null });
    const titleBoth = '형제 공통 성적표',
      ids = [];
    for (const [child, application] of [
      [child1, inquiry.id],
      [child2, secondInquiry.id],
    ]) {
      const cid = randomUUID();
      ids.push(cid);
      await put('/evidence/cases/' + cid, {
        kind: 'scholarship',
        student: child,
        title: titleBoth,
        requiredForm: '학원 발행본',
        channel: 'either',
        reviewer: 'M1',
      });
      await put('/evidence/cases/' + cid + '/account', {
        email,
        role: 'guardian',
        expected: 0,
        allowed: true,
      });
      await put('/exam-access/' + session + '/releases/' + application + '/' + randomUUID(), {
        email,
        role: 'guardian',
        source: 2,
        expected: 0,
        sections: ['독해'],
        allowed: true,
      });
    }
    await portal.goto(
      origin + '/portal/?' + new URLSearchParams({ as: 'guardian', org: 'A', student: child1 }),
    );
    const selector = portal.getByLabel('신청할 자녀 선택');
    const firstDoc = portal.getByText(new RegExp(titleBoth + ' · ' + name + ' ·'));
    await firstDoc.waitFor();
    assert.equal(
      await portal.getByText(new RegExp(titleBoth + ' · ' + siblingName + ' ·')).count(),
      0,
    );
    await portal.getByText('독해 · 0점', { exact: true }).waitFor();
    assert.equal(await portal.getByText('독해 · 12점', { exact: true }).count(), 0);
    await button(portal, '제출·보완 열기').click();
    await portal.getByLabel('제출·정정 사유').fill('첫 자녀의 미전송 초안');
    await portal
      .locator('input[type=file]')
      .setInputFiles({ name: '첫자녀.pdf', mimeType: 'application/pdf', buffer: bytes });
    await selector.selectOption(
      '/portal/?' + new URLSearchParams({ as: 'guardian', org: 'A', student: child2 }),
    );
    await portal.getByText(new RegExp(titleBoth + ' · ' + siblingName + ' ·')).waitFor();
    assert.equal(await firstDoc.count(), 0);
    await portal.getByText('독해 · 12점', { exact: true }).waitFor();
    assert.equal(await portal.getByText('독해 · 0점', { exact: true }).count(), 0);
    assert.equal(await portal.locator('input[type=file]').count(), 0);
    await button(portal, '제출·보완 열기').click();
    assert.equal(await portal.getByLabel('제출·정정 사유').inputValue(), '');
    assert.equal(await portal.locator('input[type=file]').inputValue(), '');
    const wrong = await portal.request.get(
      origin + '/api/portal/evidence/guardian/A/' + ids[0] + '?student=' + child2,
    );
    assert.equal(wrong.status(), 404);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
