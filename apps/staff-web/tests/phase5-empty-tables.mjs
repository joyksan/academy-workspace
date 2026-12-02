import assert from 'node:assert/strict';
import { chooseStaffSelect, useCompatibilitySelect } from './controls.mjs';

export async function checkPhase5EmptyTables({ manager: page, origin }) {
  await useCompatibilitySelect(page.context());
  const original = page.viewportSize();
  const billing = origin + '/s/A/billing/';
  const empty = page.locator('.sheet-scroll[data-body-state]');
  const search = (name) => page.getByRole('searchbox', { name, exact: true });

  async function checkEmpty(title, width) {
    await empty.getByText(title, { exact: true }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    const widthState = await empty.evaluate((el) => ({
      gap: el.scrollWidth - el.clientWidth,
      table: getComputedStyle(el.querySelector('table')).display,
      documentGap: document.documentElement.scrollWidth - innerWidth,
      bodyHeight: el.querySelector('.sheet-body-state').getBoundingClientRect().height,
    }));
    assert.equal(widthState.table, width <= 767 ? 'none' : 'table');
    assert.ok(widthState.documentGap <= 1 && widthState.gap <= 1, JSON.stringify(widthState));
    assert.ok(widthState.bodyHeight >= 176, JSON.stringify(widthState));
    const offsets = await empty.evaluate((el) => {
      const body = el.querySelector('.sheet-body-state').getBoundingClientRect();
      const state = el.querySelector('.sheet-body-state .state').getBoundingClientRect();
      return [state.top + state.height / 2 - body.top - body.height / 2];
    });
    assert.ok(Math.abs(offsets[0]) <= 1, '빈 본문의 수직 중앙: ' + offsets[0]);
  }

  try {
    for (const [width, theme] of [[1440, 'light'], [320, 'dark']]) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(billing + '?section=registers&q=cash');
      const conditions = page.getByRole('button', { name: '점검 조건', exact: true });
      const conditionsDialog = page.getByRole('dialog', { name: '점검 조건', exact: true });
      const firstDay = conditionsDialog.getByRole('button', { name: /^점검 시작일,/ });
      await conditions.click();
      await firstDay.click();
      await page.getByRole('dialog', { name: '점검 시작일 달력', exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await firstDay.waitFor();
      assert.ok(await firstDay.evaluate((el) => document.activeElement === el));
      await page.keyboard.press('Escape');
      await conditionsDialog.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-focus') === 'register-conditions');
      await conditions.click();
      for (const [label, day] of [['점검 시작일', '2041-06-01'], ['점검 종료일', '2041-06-30']]) {
        await conditionsDialog.getByRole('button', { name: new RegExp('^' + label + ',') }).click();
        const calendar = page.getByRole('dialog', { name: label + ' 달력', exact: true });
        const input = calendar.getByRole('textbox', { name: label + ' 직접 입력', exact: true });
        await input.fill(day);
        await input.press('Enter');
        await calendar.waitFor({ state: 'hidden' });
      }
      await conditionsDialog.getByRole('button', { name: '적용', exact: true }).click();
      await checkEmpty('해당 기간에 기록이 없습니다', width);
      assert.match(await empty.locator('.state p').innerText(), /학원 전체.+2041-06-01 ~ 2041-06-30/);
      await page.getByRole('button', { name: '점검 기간 해제' }).click();
      await chooseStaffSelect(page, page.getByRole('combobox', { name: '장부 선택', exact: true }), 'staff', '직원 명부');
      await page.getByRole('link', { name: '한도윤', exact: true }).first().waitFor();
      assert.equal(await empty.count(), 0);
      await page.getByRole('region', { name: /가로 스크롤/ }).waitFor();

      await page.goto(origin + '/s/A/students/?q=' + encodeURIComponent('가명검색결과없음'));
      await checkEmpty('찾은 학생이 없습니다', width);
      await empty.getByRole('button', { name: '검색 조건 지우기' }).click();
      const studentSearch = search('학생 이름 또는 학번');
      assert.equal(await studentSearch.inputValue(), '');
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-focus') === 'student-list-search');
      await page.getByRole('table', { name: '학생 명부' }).getByRole('row').nth(1).waitFor();

      await page.goto(origin + '/s/A/consultations/?q=' + encodeURIComponent('가명검색결과없음'));
      await checkEmpty('조건에 맞는 상담이 없습니다', width);
      await empty.getByRole('button', { name: '검색 조건 지우기' }).click();
      const consultationSearch = search('학생·상담자·내용 검색');
      assert.equal(await consultationSearch.inputValue(), '');
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-focus') === 'consultation-search');

      await page.goto(billing + '?q=' + encodeURIComponent('가명검색결과없음'));
      await checkEmpty('조건에 맞는 청구가 없습니다', width);
      await empty.getByRole('button', { name: '검색 조건 지우기' }).click();
      const invoiceSearch = search('학생·학번·청구 항목 검색');
      assert.equal(await invoiceSearch.inputValue(), '');
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-focus') === 'billing-search');

      await page.goto(billing + '?section=ledger&period=2041-06');
      await checkEmpty('이 달에 기록된 현금 이동이 없습니다', width);

      await page.goto(origin + '/s/A/attendance/?day=2041-06-01');
      await checkEmpty('이 날짜에 조회할 수업이 없습니다', width);
      assert.equal(new URL(page.url()).searchParams.get('day'), '2041-06-01');
      await empty.getByRole('button', { name: /수업 보기$/ }).press('Enter');
      await page.locator('.attendance-lesson-link').first().waitFor();
      assert.notEqual(new URL(page.url()).searchParams.get('day'), '2041-06-01');
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-focus') === 'attendance-day');
      await page.goBack();
      await checkEmpty('이 날짜에 조회할 수업이 없습니다', width);

      await page.goto(billing + '?section=suppliers&q=' + encodeURIComponent('가명검색결과없음'));
      await checkEmpty('검색 조건에 맞는 명세가 없습니다', width);
      await empty.getByRole('button', { name: '검색 조건 지우기' }).click();
      const supplierSearch = search('거래처 명세 검색');
      assert.equal(await supplierSearch.inputValue(), '');
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-focus') === 'finance-supplier-search');
    }

    const cashPreview = '**/api/school/A/operating-registers/cash/preview?**';
    await page.route(
      cashPreview,
      (route) => route.fulfill({ status: 503, json: { message: '가명 장부 조회 실패' } }),
      { times: 1 },
    );
    await page.goto(billing + '?section=registers&q=cash');
    const alert = page.getByRole('alert').filter({ hasText: '가명 장부 조회 실패' });
    await alert.waitFor();
    assert.equal(await empty.count(), 0);
    const retry = page.waitForResponse((r) => r.ok() && r.url().includes('/operating-registers/cash/preview?'));
    await alert.getByRole('button', { name: '다시 조회' }).click();
    await retry;
    await alert.waitFor({ state: 'hidden' });

    await page.route(
      cashPreview,
      (route) => route.fulfill({ status: 403, json: { message: '가명 접근 제한' } }),
      { times: 1 },
    );
    await page.goto(billing + '?section=registers&q=cash');
    await page.getByText('이 장부의 열람 권한이 필요합니다', { exact: true }).waitFor();
    assert.equal(await empty.count(), 0);
    assert.equal(await page.getByRole('link', { name: '발급·정정' }).count(), 0);
  } finally {
    if (original) await page.setViewportSize(original);
    await page.emulateMedia({ colorScheme: null });
  }
}
