import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chooseStaffSelect, useCompatibilitySelect } from './controls.mjs';

export async function checkSettlementBrowser({ manager, teacher, origin, browser }) {
  await useCompatibilitySelect(manager.context());
  await useCompatibilitySelect(teacher.context());
  const month = '2031-08',
    path = origin + '/api/school/A/settlements';
  const headers = { origin };
  async function put(url, data) {
    const response = await manager.request.put(url, { headers, data });
    assert.equal(response.status(), 200, url + ' ' + (await response.text()));
  }
  const monthButton = (page) => page.getByRole('button', { name: /^정산 월 ·/ });
  async function pickMonth(page, value) {
    await monthButton(page).click();
    const dialog = page.getByRole('dialog', { name: '정산 월 선택', exact: true });
    const [year, mon] = value.split('-');
    await dialog.getByRole('textbox', { name: '연도', exact: true }).fill(year);
    await chooseStaffSelect(page, dialog.getByRole('combobox', { name: '월', exact: true }), mon, Number(mon) + '월');
    await dialog.getByRole('button', { name: '적용', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
  }
  const view = async (page, area) => {
    await page.goto(origin + '/s/A/' + area + '/');
    await pickMonth(page, month);
    await page
      .getByRole('heading', {
        name: area === 'settlements' ? month + ' 정산 초안' : '내 정산 명세',
        exact: true,
      })
      .waitFor();
  };
  await put(path + '/contracts/' + randomUUID(), {
    teacher: 'T1',
    startsOn: month + '-01',
    endsOn: month + '-31',
    base: 50000,
    baseDay: 31,
    rate: 4000,
    reason: '브라우저 검수 월 계약',
  });
  const billing = origin + '/api/school/A';
  const methods = await (await manager.request.get(billing + '/billing/methods')).json();
  if (!methods.methods.includes('bank')) {
    await put(billing + '/billing/methods', { ...methods, methods: [...methods.methods, 'bank'] });
  }
  const previousMode = process.env.STAFF_PG_MODE;
  process.env.STAFF_PG_MODE = 'manual';
  try {
    const itemUrl = billing + '/students/S2/billing/' + randomUUID();
    await put(itemUrl, {
      title: '가명 정산 검수 · 긴 수강 내역 제목으로 원 거래를 찾는 경우',
      amount: 15000,
      guardian: 'G1',
    });
    await put(itemUrl + '/operations/' + randomUUID(), {
      kind: 'receipt',
      amount: 15000,
      businessDay: '2026-10-05',
      method: 'bank',
    });
  } finally {
    if (previousMode === undefined) delete process.env.STAFF_PG_MODE;
    else process.env.STAFF_PG_MODE = previousMode;
  }
  await manager.goto(origin + '/s/A/settlements/');
  await pickMonth(manager, '2026-10');
  await manager.getByRole('heading', { name: '2026-10 정산 초안', exact: true }).waitFor();
  const fixture = await manager.request.get(path + '/periods/2026-10');
  assert.equal(fixture.status(), 200, await fixture.text());
  assert.ok((await fixture.json()).report.movements.some((m) =>
    m.title.startsWith('가명 정산 검수') && m.net === 15000), '시험 수납이 정산 원 거래에 있어야 한다.');

  const movement = manager.locator('.settlement-movement').first();
  const disclosure = movement.locator('summary');
  await disclosure.waitFor();
  for (const width of [1440, 320]) {
    await manager.setViewportSize({ width, height: 844 });
    for (const part of [disclosure.locator('strong'), disclosure.locator('time')]) {
      const box = await part.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1);
    }
    await disclosure.press('Enter');
    await movement.getByText(/^원 거래 /).waitFor();
    await disclosure.press('Space');
    await movement.getByText(/^원 거래 /).waitFor({ state: 'hidden' });
  }
  await manager.setViewportSize({ width: 1440, height: 960 });
  await view(manager, 'settlements');
  await monthButton(manager).click();
  const monthDialog = manager.getByRole('dialog', { name: '정산 월 선택', exact: true });
  const year = monthDialog.getByRole('textbox', { name: '연도', exact: true });
  await year.fill('20');
  assert.ok(await monthDialog.getByRole('button', { name: '적용', exact: true }).isDisabled());
  await manager.keyboard.press('Escape');
  await monthDialog.waitFor({ state: 'hidden' });
  await manager.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '정산 월 · 2031년 8월');
  const monthInput = monthButton(manager),
    trigger = manager.getByRole('button', { name: '월 정산 마감', exact: true });
  const managerSize = manager.viewportSize(),
    teacherSize = teacher.viewportSize();
  async function checkLayout(page, width) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      '가로 페이지 넘침 ' + width,
    );
    const title = page.getByRole('heading', { level: 1 });
    assert.ok((await title.boundingBox())?.width > 10);
  }
  for (const width of [1280, 390, 320]) await checkLayout(manager, width);
  await monthInput.focus();
  const beforeFocus = await trigger.boundingBox();
  await trigger.focus();
  await trigger.scrollIntoViewIfNeeded();
  const position = await trigger.boundingBox();
  await manager.keyboard.press('Enter');
  const dialog = manager.getByRole('dialog', { name: '월 정산 마감', exact: true });
  await dialog.waitFor();
  await manager.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await trigger.evaluate((el) => el === document.activeElement), '마감 취소 후 버튼 복귀');
  const restored = await trigger.boundingBox();
  assert.ok(
    Math.abs(position.x - restored.x) <= 1 && Math.abs(position.y - restored.y) <= 1,
    '마감 취소 후 기준 버튼 좌표 ' +
      JSON.stringify({ beforeFocus, position, restored, scrollY: await manager.evaluate(() => scrollY) }),
  );
  console.log('정산 마감 취소 기준 버튼 좌표', JSON.stringify({ beforeFocus, position, restored }));
  await trigger.click();
  await put(path + '/periods/' + month + '/extras/' + randomUUID(), {
    teacher: 'T1',
    label: '보강 수당',
    amount: 10000,
    reason: '대조 중 보강 등록',
  });
  await dialog.getByRole('button', { name: '마감하고 명세 발행' }).click();
  await dialog.getByText(/다시 계산한 금액/).waitFor();
  await dialog.getByRole('button', { name: '근거 다시 조회' }).click();
  await manager.getByText(/한도윤 · 60,000원/).waitFor();
  await trigger.click();
  await dialog.getByRole('button', { name: '마감하고 명세 발행' }).click();
  await manager.getByRole('heading', { name: month + ' 마감 명세', exact: true }).waitFor();
  await view(teacher, 'statements');
  const filter = manager.getByRole('combobox', { name: '명세 강사', exact: true });
  const issued = teacher.getByRole('combobox', { name: '발행된 명세 선택', exact: true });
  async function pickAndDismiss(page, field, value, label) {
    await field.locator('xpath=ancestor::*[contains(@class,"staff-select")]').waitFor();
    const fallback = process.env.STAFF_TEST_SELECT === 'fallback';
    if (fallback) await field.and(page.locator('button')).waitFor();
    const opened = fallback ? page.getByRole('listbox') : field.and(page.locator('select:open'));
    await field.click();
    await opened.waitFor();
    await page.getByRole('option', { name: label, exact: true }).click();
    await opened.waitFor({ state: 'hidden' });
    const selected = () => field.evaluate((el) => el.tagName === 'SELECT' ? el.value : el.textContent.trim());
    assert.equal(await selected(), fallback ? label : value);
    await field.press('Space');
    await opened.waitFor();
    await page.keyboard.press('Escape');
    await opened.waitFor({ state: 'hidden' });
    assert.ok(await field.evaluate((el) => document.activeElement === el));
    assert.equal(await selected(), fallback ? label : value);
  }
  await pickAndDismiss(manager, filter, 'T1', '한도윤');
  await manager.getByText(/한도윤 · 60,000원/).waitFor();
  await pickAndDismiss(manager, filter, 'all', '전체 강사');
  await teacher.getByRole('button', { name: '다음 달', exact: true }).click();
  await pickAndDismiss(teacher, issued, month, month);
  await teacher.getByText('60,000원', { exact: true }).waitFor();
  for (const width of [390, 320]) {
    await checkLayout(teacher, width);
    for (const scheme of ['dark', 'light']) {
      await teacher.emulateMedia({ colorScheme: scheme });
      await teacher.getByText('보강 수당', { exact: true }).waitFor();
    }
  }
  await teacher.getByRole('button', { name: '다음 달', exact: true }).click();
  assert.match(await monthButton(teacher).getAttribute('aria-label'), /2031년 9월/);
  await teacher.getByText('이 달에 발행된 내 명세가 없습니다.').waitFor();
  assert.equal(await teacher.getByText('60,000원', { exact: true }).count(), 0);
  await pickMonth(teacher, '2031-12');
  await teacher.getByRole('button', { name: '다음 달', exact: true }).click();
  assert.match(await monthButton(teacher).getAttribute('aria-label'), /2032년 1월/);
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    locale: 'ko-KR',
    storageState: {
      cookies: await teacher.context().cookies(),
      origins: [{ origin, localStorage: [{ name: 'staff-web-theme-T1', value: 'system' }] }],
    },
    colorScheme: 'dark',
  });
  try {
    await useCompatibilitySelect(phone);
    const page = await phone.newPage();
    await view(page, 'statements');
    for (const [w, scheme] of [
      [390, 'dark'],
      [320, 'light'],
    ]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForFunction(
        (t) => document.documentElement.dataset.theme === t,
        scheme === 'dark' ? 'night' : 'light',
      );
      await checkLayout(page, w);
      await page.getByText('60,000원', { exact: true }).waitFor();
    }
    await page.getByLabel('발행된 명세 선택').tap();
    await page.keyboard.press('Escape');
  } finally {
    await phone.close();
  }
  if (managerSize) await manager.setViewportSize(managerSize);
  if (teacherSize) await teacher.setViewportSize(teacherSize);
  return '월 마감 취소·초안 충돌·다시 계산·발행·본인 명세와 빈 월, 1280·390·320px';
}
