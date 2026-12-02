import assert from 'node:assert/strict';
import { checkFormControlAlignment, waitForSplitLayout } from './controls.mjs';

export async function checkRegistrationPanel({ manager: page, teacher, origin }) {
  const fullUrl = origin + '/s/A/students/?record=new&full=1';
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(origin + '/s/A/students/');
  const create = page.getByRole('button', { name: '학생 등록', exact: true });
  await create.click();
  const panel = page.getByRole('dialog', { name: '학생 등록', exact: true });
  const name = panel.getByRole('textbox', { name: '학생 이름', exact: true });
  await name.fill('가명전폭');
  await waitForSplitLayout(page);
  await panel.getByRole('button', { name: '전체 보기' }).click();
  for (const [index, width] of [1440, 1440, 1024, 390, 320].entries()) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForFunction(() =>
      document.querySelector('.shell').dataset.railCollapsed === String(matchMedia('(max-width: 1199px)').matches));
    if (index === 1) {
      await page.getByRole('button', { name: '내 프로필', exact: true }).click();
      await page.getByRole('radio', { name: '밝게' }).check();
      await page.getByRole('button', { name: '내 프로필 닫기', exact: true }).click();
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    }
    const geometry = await panel.evaluate((frame) => {
      const rect = (node) => {
        const { left, width } = node.getBoundingClientRect();
        return { left, width };
      };
      const host = frame.closest('[data-master-detail]');
      const body = frame.querySelector('.desk-frame-body');
      const label = frame.querySelector('#registration-classes-label');
      const lines = document.createRange();
      lines.selectNodeContents(label);
      return {
        host: rect(host), panel: rect(frame), body: rect(body), head: rect(frame.querySelector('header')),
        overflow: body.scrollWidth - body.clientWidth,
        documentWidth: document.documentElement.scrollWidth,
        columns: getComputedStyle(host).gridTemplateColumns,
        theme: document.documentElement.dataset.theme,
        guardianLeft: rect(frame.querySelector('.guardian-options')).left,
        inputLeft: rect(frame.querySelector('[name="studentName"]')).left,
        labelLines: lines.getClientRects().length,
      };
    });
    console.log('학생 등록 전체 보기', width, JSON.stringify(geometry));
    if (process.env.STAFF_PANEL_SCREENSHOT && index === 0) await page.screenshot({ path: process.env.STAFF_PANEL_SCREENSHOT });
    assert.equal(await page.getByRole('region', { name: '학생 목록' }).isVisible(), false);
    assert.equal(await page.getByRole('separator', { name: '상세 패널 너비 조절' }).count(), 0);
    assert.ok(Math.abs(geometry.panel.left - geometry.host.left) <= 1, '전체 보기 왼쪽 경계');
    assert.ok(Math.abs(geometry.panel.width - geometry.host.width) <= 2, '전체 보기 오른쪽 경계');
    assert.ok(Math.abs(geometry.head.width - geometry.panel.width) <= 2, '전체 보기 제목 폭');
    assert.ok(Math.abs(geometry.body.width - Math.min(geometry.panel.width, 820)) <= 2, '양식 폭');
    assert.ok(Math.abs(geometry.body.left - geometry.panel.left - (geometry.panel.width - geometry.body.width) / 2) <= 1, '양식 중앙 정렬');
    assert.ok(geometry.overflow <= 1 && geometry.documentWidth <= width, '양식 가로 넘침');
    assert.ok(Math.abs(geometry.inputLeft - geometry.guardianLeft) <= 1, '보호자 검색 시작선');
    assert.equal(geometry.labelLines, 1, '수강 반 선택 조건 한 줄');
    const guardianSearch = panel.getByRole('searchbox', { name: '보호자 이름 또는 번호' });
    await guardianSearch.fill('일치할 보호자가 없는 검색');
    await panel.getByText('찾은 보호자가 없습니다', { exact: true }).waitFor();
    await panel.locator('.guardian-results').getByRole('button', { name: '검색어 지우기' }).press('Enter');
    await guardianSearch.evaluate((el) => {
      if (document.activeElement !== el) throw Error('보호자 검색어 해제 후 초점');
    });
    await guardianSearch.fill('보호가람');
    await panel.getByRole('button', { name: /보호가람.*G1/ }).press('Enter');
    await page.waitForFunction(() => document.activeElement?.textContent === '보호자 변경');
    const selected = await panel.locator('.guardian-field > .guardian-choice').boundingBox();
    assert.ok(Math.abs(selected.x - geometry.inputLeft) <= 1, '선택한 보호자 시작선');
    await panel.getByRole('button', { name: '보호자 변경' }).press('Enter');
    await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'guardianSearch');
    assert.equal(await guardianSearch.inputValue(), '보호가람');
    assert.equal(await name.inputValue(), '가명전폭');
  }
  await page.setViewportSize({ width: 1440, height: 960 });
  await panel.getByRole('button', { name: '패널 보기' }).click();
  assert.equal(await name.inputValue(), '가명전폭');
  await panel.getByRole('button', { name: '학생 등록 닫기', exact: true }).click();
  await panel.getByRole('button', { name: '입력 버리기' }).click();
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-focus') === 'register-student');
  await teacher.goto(fullUrl);
  await teacher.getByRole('table', { name: '학생 명부' }).waitFor();
  assert.equal(await teacher.getByRole('dialog', { name: '학생 등록' }).count(), 0);
}

export async function checkRegistration(browser, manager, teacher, origin) {
  const desktop = await browser.newContext({
    storageState: await manager.context().storageState(),
    viewport: { width: 1440, height: 960 },
    locale: 'ko-KR',
  });
  const page = await desktop.newPage();
  const instructor = await teacher.context().newPage();
  const button = (root, name) => root.getByRole('button', { name, exact: true });
  async function choose(root, label, value, text) {
    const trigger = root.getByRole('combobox', { name: label, exact: true });
    if (await trigger.evaluate((el) => el.tagName === 'SELECT')) await trigger.selectOption(value);
    else {
      await trigger.click();
      await page.getByRole('option', { name: text, exact: true }).click();
    }
  }
  try {
    await page.goto(origin + '/s/A/students/');
    await page.getByLabel('학생 이름 또는 학번').fill('서');
    const list = page.getByRole('region', { name: '학생 목록' });
    const create = button(page, '학생 등록');
    await create.click();
    const panel = page.getByRole('dialog', { name: '학생 등록', exact: true });
    const name = panel.getByRole('textbox', { name: '학생 이름', exact: true });
    await name.waitFor();
    await waitForSplitLayout(page);
    await checkFormControlAlignment(panel.locator('form'));
    assert.equal(await list.isVisible(), true);
    const submit = button(panel, '등록');
    const writes = [];
    page.on('request', (req) => {
      if (req.method() === 'PUT' && req.url().includes('/registrations/')) writes.push(req.url());
    });
    await submit.click();
    assert(await name.evaluate((el) => el === document.activeElement));
    await name.fill('가명한솔');
    await button(panel, '전체 보기').click();
    assert.equal(await list.isVisible(), false);
    await button(panel, '패널 보기').click();
    assert.equal(await name.inputValue(), '가명한솔');
    await submit.click();
    assert(await panel.getByRole('combobox', { name: '소속 캠퍼스' }).evaluate((el) => el === document.activeElement));
    await choose(panel, '소속 캠퍼스', '동관', '동관');
    await submit.click();
    assert(await panel.getByRole('searchbox', { name: '보호자 이름 또는 번호' }).evaluate((el) => el === document.activeElement));
    await panel.getByRole('button', { name: /보호가람.*G1/ }).click();
    await panel.getByLabel('학습 열람', { exact: true }).check();
    await panel.getByLabel('청구 수신', { exact: true }).check();
    await panel.getByText('수강할 반을 1개 이상 선택하세요.', { exact: true }).waitFor();
    await submit.click();
    const firstClass = panel.getByLabel(/독해 기초.*C1/);
    assert(await firstClass.evaluate((el) => el === document.activeElement));
    assert.equal(writes.length, 0);
    await firstClass.press('Space');
    await panel.getByLabel(/문장 연습.*C4/).check();
    await panel.getByRole('button', { name: /^수강 시작일,/ }).click();
    const calendar = page.getByRole('dialog', { name: '수강 시작일 달력' });
    await calendar.getByLabel('수강 시작일 직접 입력').fill('2026-11-25');
    await button(calendar, '적용').click();
    await button(panel, '취소').click();
    await button(panel, '계속 작성').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await checkFormControlAlignment(panel.locator('form'));
    assert.equal(await list.isVisible(), false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.route(
      '**/registrations/*',
      async (r) => {
        assert.equal((await r.fetch()).status(), 200);
        await r.abort('failed');
      },
      { times: 1 },
    );
    await button(panel, '등록').click();
    await button(panel, '등록 결과 확인').click();
    await page.getByRole('heading', { name: '가명한솔', exact: true }).waitFor();
    assert.equal(writes.length, 2);
    assert.equal(writes[0], writes[1]);
    const id = new URL(page.url()).searchParams.get('student');
    assert.match(id, /^S-\d+$/);
    await instructor.goto(origin + '/s/A/students/');
    await instructor.getByRole('table', { name: '학생 명부' }).waitFor();
    assert.equal(await button(instructor, '학생 등록').count(), 0);
    await instructor.goto(origin + '/s/A/attendance/?lesson=C1-20261125');
    const row = instructor.locator('.mark-row').filter({ hasText: id });
    await row.getByRole('button', { name: /출결 입력/ }).click();
    await row.getByRole('radio', { name: '출석', exact: true }).check();
    await row.getByRole('button', { name: /출결 저장/ }).click();
    await row.locator('.att-status').getByText('출석', { exact: true }).waitFor();
    await button(page, '학생 상세 새로고침').click();
    await page.getByRole('tab', { name: /^이력/ }).click();
    const timeline = page.locator('.audit-timeline');
    await timeline.getByText('한도윤', { exact: true }).waitFor();
    await timeline.getByText('학생 등록', { exact: true }).waitFor();
    await timeline.getByText('수강 반 배정', { exact: true }).first().waitFor();
    assert.equal(await timeline.getByText('수강 반 배정', { exact: true }).count(), 2);
    const timelineFilters = page.getByRole('group', { name: '이력 분류 필터' });
    await button(timelineFilters, /^출결\s+1$/).click();
    assert.equal(await timeline.locator('li').count(), 1);
    await button(timelineFilters, /^학적·보호자\s+4$/).click();
    await timeline.getByText('학생 등록', { exact: true }).waitFor();
    await button(timelineFilters, /^전체/).click();
    await page.getByRole('tab', { name: /^개요/ }).click();
    await button(page, '보호가람 관계 종료일 설정').click();
    const end = page.getByRole('dialog', { name: '보호자 관계 종료', exact: true });
    const studentUrl = page.url();
    await button(end, '취소').click();
    await end.waitFor({ state: 'hidden' });
    assert.equal(page.url(), studentUrl);
    await button(page, '보호가람 관계 종료일 설정').click();
    await button(end, '종료일 저장').click();
    await page.getByText('이 날짜에 유효한 보호자 관계가 없습니다.').waitFor();
    assert.equal(page.url(), studentUrl);
    await button(page, '학생 상세 닫기').click();
    await create.waitFor();
    assert.equal(await page.getByLabel('학생 이름 또는 학번').inputValue(), '서');
  } finally {
    await instructor.close();
    await desktop.close();
  }
}
