import assert from 'node:assert/strict';

export async function checkAdmissionBrowser({ manager: page, teacher, browser, origin }) {
  const board = origin + '/s/A/admissions/';
  await page.goto(board);
  const button = (root, name) => root.getByRole('button', { name, exact: true });
  const workspace = page.locator('[data-master-detail="admissions"]');
  const listPane = workspace.locator('[data-split-pane="list"]');
  const panel = workspace.getByRole('dialog');
  const focusedInquiry = (p, id) =>
    p.waitForFunction((id) => document.activeElement?.getAttribute('data-inquiry') === id, id);
  const student = '가명시안',
    contact = '010-0000-7788',
    course = '가명 과정';
  await button(page, '문의 접수').click();
  await panel.waitFor();
  const newName = panel.getByLabel('학생 이름', { exact: true });
  await newName.fill('가명 취소 사례');
  await button(panel, '문의 접수 닫기').click();
  await button(panel, '계속 작성').click();
  assert.equal(await newName.inputValue(), '가명 취소 사례');
  await page.keyboard.press('Escape');
  await button(panel, '입력 버리기').click();
  await focusedInquiry(page, 'new');
  async function intake(name, expectedCandidates, note, follow = false) {
    await button(page, '문의 접수').first().click();
    await panel.getByLabel('학생 이름', { exact: true }).fill(name);
    await panel.getByLabel('연락처', { exact: true }).fill(contact);
    await panel.getByLabel('희망 과정', { exact: true }).fill(course);
    await panel.getByLabel('연락 메모', { exact: true }).fill(note);
    if (note === '첫 연락') {
      const separator = workspace.getByRole('separator', { name: '상세 패널 너비 조절' });
      const width = async () => Math.round((await panel.boundingBox()).width);
      await separator.focus();
      const initialWidth = await width();
      await separator.press('ArrowLeft');
      assert.equal(await width(), initialWidth + 20);
      await separator.press('Home');
      await button(panel, '전체 보기').click();
      assert.equal(new URL(page.url()).searchParams.get('full'), '1');
      assert.equal(await listPane.isVisible(), false);
      assert.ok(Math.abs((await workspace.boundingBox()).width - (await panel.boundingBox()).width) <= 1);
      assert.equal(await panel.getByLabel('연락 메모', { exact: true }).inputValue(), note);
      await button(panel, '패널 보기').click();
      assert.equal(await listPane.isVisible(), true);
      await page.route(
        '**/admissions/candidates',
        (route) =>
          route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ message: '문의를 조회할 수 없습니다.' }),
          }),
        { times: 1 },
      );
      const nameInput = panel.getByLabel('학생 이름', { exact: true });
      await nameInput.focus();
      await nameInput.evaluate((el) => el.setSelectionRange(1, 2));
      await nameInput.press('Enter');
      await panel.getByRole('alert').getByText('문의를 조회할 수 없습니다.').waitFor();
      await page.waitForFunction(
        () => document.activeElement?.selectionStart === 1 && document.activeElement?.selectionEnd === 2,
      );
      assert.equal(await nameInput.inputValue(), name);
      assert.equal(await panel.getByLabel('연락 메모', { exact: true }).inputValue(), note);
    }
    await button(panel, '기존 문의 확인').click();
    await panel.getByRole('radio', { name: '별건으로 접수' }).waitFor();
    assert.equal(await panel.getByRole('radio').count(), expectedCandidates + 1);
    await panel
      .getByRole('radio', { name: follow ? new RegExp(student + '.*' + course) : '별건으로 접수' })
      .check();
    await button(panel, follow ? '기존 문의에 연락 추가' : '문의 접수').click();
    await panel.getByRole('heading', { name: name + ' · ' + course }).waitFor();
    await panel.getByText(note, { exact: true }).waitFor();
    return new URL(page.url()).searchParams.get('record');
  }
  const id = await intake(student, 0, '첫 연락');
  await button(panel, '문의 상세 닫기').click();
  assert.equal(await intake(student, 1, '다시 연락', true), id);
  await button(panel, '문의 상세 닫기').click();
  await intake('가명형제', 1, '별건');
  await button(panel, '문의 상세 닫기').click();
  const card = page.locator('[data-inquiry="' + id + '"]');
  const search = page.getByRole('searchbox', { name: '문의 검색' });
  const noResults = '일치할 문의가 없는 검색';
  await search.fill(noResults);
  await page.getByText('찾은 문의가 없습니다', { exact: true }).waitFor();
  assert.equal(await page.locator('.inquiry-board section').count(), 0);
  await button(page, '목록').click();
  assert.equal(await search.inputValue(), noResults);
  assert.equal(await page.locator('.inquiry-columns').isVisible(), true);
  await button(page, '검색 조건 지우기').click();
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-focus') === 'admission-search');
  await card.waitFor();

  await page.route('**/admissions?q=*', async (route) => {
    await route.fulfill({ status: 503, json: { message: '시험용 조회 실패' } });
  }, { times: 1 });
  await search.fill('가명시안');
  await page.getByRole('alert').getByText('입학 문의 조회에 실패했습니다', { exact: true }).waitFor();
  assert.equal(await page.getByText('찾은 문의가 없습니다', { exact: true }).count(), 0);
  await button(page, '다시 시도').click();
  await card.waitFor();
  await card.press('Enter');
  await button(panel, '문의 상세 닫기').click();
  await focusedInquiry(page, id);
  assert.equal(await search.inputValue(), '가명시안');
  assert.equal(new URL(page.url()).searchParams.get('section'), 'list');
  await search.fill('');
  await card.waitFor();
  await card.click();
  await button(panel, '전체 보기').click();
  await page.reload();
  await button(panel, '패널 보기').click();
  assert.equal(new URL(page.url()).searchParams.get('section'), 'list');
  assert.equal(await card.getAttribute('aria-current'), 'true');
  const memo = panel.getByLabel('상담 메모', { exact: true });
  await memo.fill('가명 상담 초안');
  for (const [width, label] of [[1440, '다음 연락일'], [320, '시험일']]) {
    await page.setViewportSize({ width, height: 900 });
    const trigger = panel.getByRole('button', { name: new RegExp('^' + label + ',') });
    await trigger.click();
    const calendar = page.getByRole('dialog', { name: label + ' 달력', exact: true });
    await calendar.waitFor();
    const box = await calendar.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1);
    await calendar.getByRole('textbox').fill('2026-12-07');
    await button(calendar, '적용').click();
    await calendar.waitFor({ state: 'hidden' });
    const chosen = await trigger.getAttribute('aria-label');
    assert.match(chosen, /12월 7일/);
    await trigger.press('Enter');
    await calendar.waitFor();
    await page.keyboard.press('Escape');
    await calendar.waitFor({ state: 'hidden' });
    await page.waitForFunction((label) => document.activeElement?.getAttribute('aria-label') === label, chosen);
    assert.equal(await trigger.getAttribute('aria-label'), chosen);
    assert.equal(await memo.inputValue(), '가명 상담 초안');
    await trigger.click();
    await button(calendar, '기한 지우기').click();
    await calendar.waitFor({ state: 'hidden' });
    assert.match(await trigger.getAttribute('aria-label'), /미정/);
  }
  await page.setViewportSize({ width: 1440, height: 960 });

  await page.getByRole('searchbox', { name: '문의 검색' }).fill('가명');
  await card.waitFor();
  await button(page, '보드').click();
  assert.equal(await memo.inputValue(), '가명 상담 초안');
  const discardDialog = page.getByRole('dialog', { name: '저장하지 않은 변경사항', exact: true });
  const keep = button(discardDialog, '계속 작성');
  await page.goBack();
  await discardDialog.waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === '계속 작성');
  await keep.click();
  await discardDialog.waitFor({ state: 'hidden' });
  assert.equal(await memo.inputValue(), '가명 상담 초안');
  await memo.focus();
  await page.keyboard.press('Escape');
  await discardDialog.waitFor();
  await page.keyboard.press('Escape');
  await discardDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '상담 메모');
  assert.equal(await memo.inputValue(), '가명 상담 초안');
  const desktop = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 720 });
  await page.keyboard.press('Escape');
  await discardDialog.waitFor();
  const bounds = await discardDialog.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320);
  await page.mouse.click(4, 4);
  assert.equal(await discardDialog.isVisible(), true);
  await button(discardDialog, '버리고 나가기').click();
  await page.setViewportSize(desktop);
  await focusedInquiry(page, id);
  assert.equal(new URL(page.url()).searchParams.get('q'), '가명');
  assert.equal(new URL(page.url()).searchParams.has('section'), false);
  await card.dragTo(page.locator('.inquiry-board section[aria-label="보류"]'));
  await page
    .locator('section[aria-label="보류"]')
    .getByRole('button', { name: new RegExp(student) })
    .waitFor();
  await page.waitForFunction((id) => document.activeElement?.getAttribute('data-inquiry') === id, id);
  await page.evaluate(() =>
    Object.defineProperty(document, 'startViewTransition', { value: undefined, configurable: true }),
  );
  await card.press('Enter');
  await panel.waitFor();
  await page.keyboard.press('Escape');
  await focusedInquiry(page, id);
  await card.dragTo(page.locator('.inquiry-board section[aria-label="상담"]'));
  await page
    .locator('section[aria-label="상담"]')
    .getByRole('button', { name: new RegExp(student) })
    .waitFor();
  await card.press('Enter');
  const select = panel.getByRole('combobox', { name: '문의 단계', exact: true });
  if (await select.evaluate((e) => e.tagName === 'SELECT')) await select.selectOption('pending');
  else {
    await select.press('Enter');
    await page.getByRole('option', { name: '등록 대기', exact: true }).click();
  }
  const saving = '**/admissions/*/handoff/*';
  let releaseSave;
  const pendingSave = new Promise((resolve) => {
    releaseSave = resolve;
  });
  await page.route(
    saving,
    async (route) => {
      await pendingSave;
      await route.continue();
    },
    { times: 1 },
  );
  const saveRequest = page.waitForRequest(saving);
  await button(panel, '인계 저장').click();
  await saveRequest;
  try {
    await button(listPane, '문의 접수').click();
    assert.equal(new URL(page.url()).searchParams.get('record'), id);
    assert.equal(await button(panel, '계속 작성').count(), 0);
  } finally {
    releaseSave();
  }
  await page.waitForFunction((id) => document.activeElement?.getAttribute('data-inquiry') === id, id);
  await page.reload();
  await page
    .locator('section[aria-label="등록 대기"]')
    .getByRole('button', { name: new RegExp(student) })
    .click();
  await button(panel, '학적 전환').click();
  const conversion = panel.getByRole('region', { name: '학적 전환', exact: true });
  const history = panel.getByRole('region', { name: '문의 이력', exact: true });
  await conversion.getByRole('searchbox', { name: '기존 학생 검색' }).waitFor();
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await conversion.evaluate((el) => el.getBoundingClientRect());
    const refs = await Promise.all([
      conversion.getByRole('heading').boundingBox(),
      conversion.locator('.staff-search').boundingBox(),
      conversion.getByText('등록할 학생', { exact: true }).boundingBox(),
      history.getByRole('heading').boundingBox(),
      history.locator('li strong').first().boundingBox(),
      conversion.getByRole('button', { name: '돌아가기' }).boundingBox(),
    ]);
    assert.ok(refs.every(Boolean));
    assert.ok(refs.slice(0, 5).every((box) => Math.abs(box.x - refs[0].x) <= 1),
      '학적 전환, 검색, 학생 선택, 이력의 시작선');
    assert.ok(refs[3].y > refs[5].y + refs[5].height + 10, '돌아가기와 이력은 분리');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  await page.setViewportSize(desktop);

  await panel.getByRole('radio', { name: '새 학생 · ' + student }).check();
  const campus = panel.getByRole('combobox', { name: '소속 캠퍼스', exact: true });
  if (await campus.evaluate((e) => e.tagName === 'SELECT')) await campus.selectOption('동관');
  else {
    await campus.click();
    await page.getByRole('option', { name: '동관', exact: true }).click();
  }
  await panel.getByRole('button', { name: /보호가람.*G1/ }).click();
  await panel.getByLabel('학습 열람', { exact: true }).check();
  await panel.getByLabel(/독해 기초.*C1/).check();
  await button(panel, '전체 보기').click();
  assert.equal(await panel.getByLabel(/독해 기초.*C1/).isChecked(), true);
  await button(panel, '패널 보기').click();
  await page.keyboard.press('Escape');
  await button(panel, '계속 작성').click();
  assert.equal(await panel.getByLabel('학습 열람', { exact: true }).isChecked(), true);
  await button(panel, '등록').click();
  await panel.getByRole('button', { name: /학생 이력 열기/ }).click();
  await page.getByRole('button', { name: /입학 문의 열기/ }).click();
  await panel.getByText('등록 확정', { exact: true }).waitFor();
  const mobile = await browser.newContext({
    storageState: await page.context().storageState(),
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    const m = await mobile.newPage();
    for (const [width, theme] of [
      [390, 'night'],
      [320, 'light'],
    ]) {
      await m.setViewportSize({ width, height: 844 });
      await m.goto(board);
      await m.evaluate((t) => {
        document.documentElement.dataset.theme = t;
      }, theme);
      const mobileSearch = m.getByRole('searchbox', { name: '문의 검색' });
      await mobileSearch.fill(noResults);
      await m.getByText('찾은 문의가 없습니다', { exact: true }).waitFor();
      assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await button(m, '검색 조건 지우기').tap();
      await m.locator('.inquiry-board').waitFor();
      await button(m, '목록').tap();
      await m.getByRole('button', { name: new RegExp('가명형제.*' + course) }).tap();
      await m
        .getByRole('dialog', { name: '문의 상세' })
        .getByRole('heading', { name: '가명형제 · ' + course })
        .waitFor();
      assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await button(m, '문의 상세 닫기').tap();
      await focusedInquiry(
        m,
        await m
          .locator('.inquiry-list .inquiry-card')
          .filter({ hasText: '가명형제' })
          .getAttribute('data-inquiry'),
      );
    }
  } finally {
    await mobile.close();
  }
  await teacher.goto(board);
  await teacher.getByText('이 업무를 열 수 없습니다', { exact: true }).waitFor();
}
