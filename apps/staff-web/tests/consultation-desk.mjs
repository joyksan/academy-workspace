import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { seoulDay } from '../shared/school.ts';
import { assertFieldFocus, controlImage, waitForSplitLayout } from './controls.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const panel = (p, name = '상담 상세') => p.getByRole('dialog', { name, exact: true });
export async function selectField(page, scope, name, value, label) {
  const widget = scope.getByRole('combobox', { name, exact: true });
  const native = await page.evaluate(() =>
    CSS.supports('(appearance: base-select) and selector(::picker(select))'),
  );
  if (native) await widget.and(scope.locator('select')).selectOption(value);
  else {
    await widget.and(scope.locator('button')).click();
    await page.getByRole('option', { name: label, exact: true }).click();
  }
}
async function picture(p, file) {
  const directory = process.env.STAFF_DESK_IMAGES;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await p.locator('.save-toast[data-visible="true"]').waitFor({ state: 'hidden' });
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: join(directory, file + '.png'), animations: 'disabled' });
}
async function measure(p, selector, min) {
  const boxes = await p.locator(selector).evaluateAll((els) =>
    els
      .filter((el) => el.getClientRects().length)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, h: r.height, w: r.width };
      }),
  );
  assert.ok(boxes.length >= 2, selector);
  for (const [index, b] of boxes.entries()) {
    assert.ok(b.h >= min, JSON.stringify(boxes));
    assert.ok(Math.abs(b.y - boxes[0].y) <= 1, JSON.stringify(boxes));
    assert.equal(b.h, boxes[0].h);
    if (index)
      assert.ok(Math.abs(b.x - boxes[index - 1].x - boxes[index - 1].w - 8) < 1, JSON.stringify(boxes));
  }
  return boxes[0].h;
}

async function exportWorkbook(page, dialog) {
  const event = page.waitForEvent('download');
  await button(dialog, '다운로드').click();
  const download = await event;
  const entries = unzipSync(readFileSync(await download.path()));
  return {
    name: download.suggestedFilename().normalize('NFC'),
    sheet: strFromU8(entries['xl/worksheets/sheet1.xml']),
    cells: strFromU8(entries['xl/sharedStrings.xml']),
  };
}

async function checkExportOptions(page, first, other) {
  const trigger = button(page, '엑셀 다운로드'),
    options = panel(page, '상담 엑셀 다운로드');
  const all = page.getByRole('checkbox', { name: '이 페이지 전체 선택' });
  await all.uncheck();
  const selected = page.getByRole('row').filter({ has: first }).getByRole('checkbox');
  await selected.check();
  const selectedEvent = page.waitForEvent('download');
  await button(page, '선택 항목 엑셀').click();
  const selectedFile = await selectedEvent;
  assert.equal(selectedFile.suggestedFilename().normalize('NFC'), '선택한 상담.xlsx');
  const workbook = unzipSync(readFileSync(await selectedFile.path()));
  const selectedCells = strFromU8(workbook['xl/sharedStrings.xml']);
  assert.match(selectedCells, /서가람/);
  assert.doesNotMatch(selectedCells, /서나린/);
  assert.equal((strFromU8(workbook['xl/worksheets/sheet1.xml']).match(/<row /g) ?? []).length, 2);
  const requests = [];
  const receive = (r) => {
    if (new URL(r.url()).pathname.endsWith('/consultations/export')) requests.push(new URL(r.url()));
  };
  page.on('request', receive);
  try {
    await picture(page, 'selection-desktop');
    await trigger.press('Enter');
    assert.ok(await options.getByRole('radio', { name: '전체 기간' }).isChecked());
    await page.keyboard.press('Escape');
    await options.waitFor({ state: 'hidden' });
    assert.ok(await trigger.evaluate((el) => el === document.activeElement));
    assert.equal(requests.length, 0);
    assert.ok(await selected.isChecked());
    await trigger.click();
    const whole = await exportWorkbook(page, options);
    assert.equal(whole.name, '상담 목록.xlsx');
    assert.match(whole.cells, /서가람/);
    assert.match(whole.cells, /서나린/);
    assert.ok(await selected.isChecked());
    await page.getByRole('searchbox').fill('두 번째');
    await first.waitFor();
    await trigger.click();
    await options.getByText('검색 ‘두 번째’').waitFor();
    await options.getByText('지난달', { exact: true }).click();
    assert.ok(await options.getByRole('radio', { name: '지난달' }).isChecked());
    const date = (label) => options.getByRole('button', { name: new RegExp('^' + label + ',') });
    await date('종료일').click();
    await page.keyboard.press('Escape');
    await panel(page, '종료일 달력').waitFor({ state: 'hidden' });
    assert.ok(await options.isVisible());
    assert.ok(await date('종료일').evaluate((el) => el === document.activeElement));
    const today = seoulDay();
    async function edit(label) {
      await date(label).click();
      const cal = panel(page, label + ' 달력');
      await cal.getByRole('textbox', { name: label + ' 직접 입력' }).fill(today);
      await button(cal, '적용').click();
      await cal.waitFor({ state: 'hidden' });
    }
    await edit('시작일');
    assert.ok(await options.getByRole('radio', { name: '직접 지정' }).isChecked());
    assert.ok(await button(options, '다운로드').isDisabled());
    assert.equal(requests.length, 1);
    await edit('종료일');
    await picture(page, 'export-period');
    await page.route(
      '**/consultations/export?**',
      (route) =>
        route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ message: '시험 응답' }),
        }),
      { times: 1 },
    );
    await button(options, '다운로드').click();
    await options.getByText('파일을 만들지 못했습니다. 다시 시도해 주세요.').waitFor();
    assert.ok(await options.getByRole('radio', { name: '직접 지정' }).isChecked());
    const filtered = await exportWorkbook(page, options);
    assert.ok(filtered.name.includes(today + '_' + today));
    assert.match(filtered.cells, /두 번째 학생의 가명 상담/);
    assert.doesNotMatch(filtered.cells, /서나린/);
    assert.equal((filtered.sheet.match(/<row\b/g) ?? []).length, 2);
    assert.equal(requests.at(-1).searchParams.get('q'), '두 번째');
    assert.equal(new URL(page.url()).searchParams.has('from'), false);
    assert.equal(await other.count(), 0);
  } finally {
    page.off('request', receive);
  }
}
export async function checkDeskControls(work, mobile, origin) {
  const search = work.getByRole('searchbox', { name: '학생·상담자·내용 검색' });
  const searchFrame = work.locator('.school-search').filter({ has: search });
  await button(work, '상담 작성').focus();
  const searchBefore = await searchFrame.boundingBox();
  const idleStroke = await searchFrame.evaluate((el) => getComputedStyle(el).borderTopColor);
  const glyph = searchFrame.locator('.search-glyph');
  const label = searchFrame.locator('label');
  const icon = await glyph.boundingBox();
  const hitArea = await label.boundingBox();
  await label.click({
    position: { x: icon.x + icon.width / 2 - hitArea.x, y: icon.y + icon.height / 2 - hitArea.y },
  });
  assert.ok(
    await search.evaluate((el) => el === document.activeElement),
    '돋보기를 누르면 검색 입력에 초점이 간다',
  );
  await work.keyboard.press('Tab');
  await work.keyboard.press('Shift+Tab');
  await assertFieldFocus(search, searchFrame);
  assert.notEqual(await searchFrame.evaluate((el) => getComputedStyle(el).borderTopColor), idleStroke);
  assert.deepEqual(await searchFrame.boundingBox(), searchBefore);
  assert.equal(await search.evaluate((el) => getComputedStyle(el).outlineStyle), 'none');
  if (work.context().browser().browserType().name() === 'chromium') {
    try {
      await work.emulateMedia({ forcedColors: 'active' });
      await assertFieldFocus(search, searchFrame);
      assert.deepEqual(await searchFrame.boundingBox(), searchBefore);
    } finally {
      await work.emulateMedia({ forcedColors: null });
    }
  }
  assert.equal(await glyph.evaluate((el) => getComputedStyle(el).transitionProperty), 'opacity');
  await work.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await glyph.evaluate((el) => getComputedStyle(el).transitionDuration), '0s');
  await work.emulateMedia({ reducedMotion: null });
  await search.fill('학습');
  await search.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  assert.equal(await search.inputValue(), '학습');
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
  await search.fill('독해');
  await button(searchFrame, '검색어 지우기').click();
  assert.equal(await search.inputValue(), '');
  assert.ok(await search.evaluate((el) => document.activeElement === el));
  assert.deepEqual(await searchFrame.boundingBox(), searchBefore);
  const first = work.getByRole('link', { name: /서가람.*상담 열기/ }),
    other = work.getByRole('link', { name: /서나린.*상담 열기/ });
  const metrics = work.getByRole('group', { name: '상담 지표' }),
    reset = () => button(work, '초기화').click();
  const metricButtons = metrics.getByRole('button');
  for (const [i, key, value] of [
    [0, 'period', 'month'],
    [1, 'follow', 'pending'],
    [2, 'view', 'missing'],
  ]) {
    const card = metricButtons.nth(i);
    await card.click();
    assert.equal(await card.getAttribute('aria-pressed'), 'true');
    assert.equal(new URL(work.url()).searchParams.get(key), value);
    if (key === 'follow') assert.equal(await button(work, '후속 대기 해제').innerText(), '후속 대기');
    if (i === 2) await work.getByRole('searchbox', { name: '학생 이름·학번 검색' }).fill('해당 없음');
    if (i === 0) await card.press('Enter');
    else if (i === 1) await card.press('Space');
    else await card.click();
    await other.waitFor();
    assert.equal(new URL(work.url()).search, '');
    assert.equal(await metrics.locator('[aria-pressed=true]').count(), 0);
    assert.ok(await card.evaluate((el) => el === document.activeElement));
  }
  await metricButtons.nth(0).click();
  await metricButtons.nth(1).click();
  assert.equal(await metrics.locator('[aria-pressed=true]').count(), 1);
  assert.equal(new URL(work.url()).search, '?follow=pending');
  await metricButtons.nth(1).click();
  await other.waitFor();
  await work.goto(origin + '/s/A/consultations/?follow=pending&page=2');
  await metrics.locator('[aria-pressed=true]').click();
  await other.waitFor();
  assert.equal(new URL(work.url()).search, '');
  for (const [value, label] of [
    ['pending', '후속 대기'],
    ['contact', '추가 연락 필요'],
    ['share', '원장 공유 필요'],
    ['done', '조치 완료'],
    ['none', '후속 기록 없음'],
  ]) {
    await selectField(work, work, '후속 조치 필터', value, label);
    const chip = button(work, label + ' 해제');
    assert.equal(await chip.innerText(), label);
    assert.equal(await chip.getAttribute('title'), label);
    await chip.click();
    assert.equal(new URL(work.url()).searchParams.has('follow'), false);
  }
  const unit = await measure(work, '.work-header-actions button', 28);
  await metrics.getByRole('button', { name: /후속 조치 대기/ }).click();
  await first.waitFor();
  assert.equal(await other.count(), 0);
  await work.getByRole('button', { name: '내 후속 조치', exact: true }).click();
  await first.waitFor();
  assert.equal(new URL(work.url()).searchParams.get('owner'), 'T1');
  await button(work, '상세 필터').click();
  const filters = panel(work, '상세 필터');
  await selectField(work, filters, '상담자 필터', 'T1', '한도윤');
  assert.equal(new URL(work.url()).searchParams.get('counselor'), null);
  await button(filters, '필터 적용').click();
  await selectField(work, work, '후속 조치 필터', 'share', '원장 공유 필요');
  await first.waitFor();
  await button(work, '상담자 한도윤 해제').click();
  await first.waitFor();
  const remaining = new URL(work.url()).searchParams;
  assert.equal(remaining.get('counselor'), null);
  assert.equal(remaining.get('follow'), 'share');
  assert.equal(remaining.get('owner'), 'T1');
  await work.waitForFunction(
    () => document.activeElement?.getAttribute('aria-label') === '후속 담당자 한도윤 해제',
  );
  await reset();
  await metrics.getByRole('button', { name: /이번 달 총 상담/ }).click();
  await first.waitFor();
  assert.equal(new URL(work.url()).searchParams.get('period'), 'month');
  await reset();
  // Selecting and tagging rows never opens the detail panel.
  await other.waitFor();
  await work.getByRole('checkbox', { name: '이 페이지 전체 선택' }).check();
  assert.equal(await panel(work).count(), 0);
  const heights = () =>
    work
      .locator('.desk-table tbody tr')
      .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
  const untaggedHeights = await heights();
  assert.deepEqual(untaggedHeights, [34, 34]);
  assert.deepEqual(
    await work.locator('.desk-table thead th').first().evaluate((el) => getComputedStyle(el).position),
    'sticky',
  );
  assert.deepEqual(
    await work.locator('.desk-table tbody .desk-student-col').first().evaluate((el) => getComputedStyle(el).position),
    'sticky',
  );
  assert.deepEqual(await work.locator('.desk-table th').allTextContents(),
    ['', '학생', '유형', '상담 제목', '후속 상태', '상담일', '상담자', '태그']);
  const firstRow = work.getByRole('row').filter({ has: first });
  const cells = firstRow.getByRole('cell');
  assert.equal(await cells.nth(2).innerText(), '일반');
  assert.equal(await cells.nth(3).innerText(), '독해 과제 중간 점검');
  assert.equal(await firstRow.locator('.desk-status-col').innerText(), '후속 대기');

  const batch = work.getByRole('group', { name: '선택한 상담 작업' });
  await button(batch, '유형 변경').click();
  const category = panel(work, '상담 유형 변경');
  await selectField(work, category, '변경할 유형', 'guidance', '진로');
  await button(category, '2건 유형 변경').click();
  await category.waitFor({ state: 'hidden' });
  await work.waitForFunction(() => {
    const cells = [...document.querySelectorAll('tbody .desk-type-col')];
    return cells.length === 2 && cells.every((cell) => cell.textContent === '진로');
  });
  const bulk = button(work, '일괄 태그 관리');
  await bulk.click();
  const tag = panel(work, '일괄 태그 관리');
  await tag.waitFor();
  assert.equal(await work.locator('.desk-panel').count(), 1);
  assert.equal(await work.locator('dialog[open]').count(), 0);
  await tag.getByLabel('태그 이름').fill('학습 점검');
  await button(tag, '2건에 추가').click();
  await tag.waitFor({ state: 'hidden' });
  await work.locator('.desk-table .desk-tags').first().getByText('학습 점검').waitFor();
  assert.equal(await work.locator('.desk-table .desk-tags').count(), 2);
  assert.deepEqual(await heights(), untaggedHeights);
  const single = panel(work, '태그 관리');
  await button(firstRow, '학습 점검 태그 관리').click();
  await single.waitFor();
  assert.equal(await work.locator('[data-staff-popover]').count(), 1);
  assert.equal(await work.locator('dialog[open]').count(), 0);
  assert.equal(await single.getByLabel('새 태그 이름').inputValue(), '학습 점검');
  const nameField = single.getByLabel('새 태그 이름');
  const source = single.getByRole('combobox', { name: '기존 태그' });
  const boxes = () =>
    Promise.all([single, source, nameField, button(single, '취소')].map((el) => el.boundingBox()));
  await single.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const geometry = await boxes();
  assert.equal(geometry[1].height, geometry[2].height);
  assert.equal(geometry[1].x, geometry[2].x);
  assert.equal(geometry[1].width, geometry[2].width);
  const theme = await work.locator('html').getAttribute('data-theme');
  try {
    for (const color of ['light', 'night']) {
      await work.evaluate((t) => {
        document.documentElement.dataset.theme = t;
      }, color);
      await source.focus();
      await source.press('Tab');
      await assertFieldFocus(nameField);
      assert.deepEqual(await boxes(), geometry);
      await controlImage(work, 'tag-name-focus-' + color, await single.boundingBox());
      await nameField.press('Shift+Tab');
      await assertFieldFocus(source);
      assert.deepEqual(await boxes(), geometry);
    }
    if (work.context().browser().browserType().name() === 'chromium') {
      await work.emulateMedia({ forcedColors: 'active' });
      await source.press('Tab');
      await assertFieldFocus(nameField);
      assert.deepEqual(await boxes(), geometry);
    }
  } finally {
    await work.emulateMedia({ forcedColors: null });
    await work.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
  }
  await nameField.fill('취소할 이름');
  await work.keyboard.press('Escape');
  await single.waitFor({ state: 'hidden' });
  await button(firstRow, '학습 점검 태그 관리').press('Enter');
  await single.getByLabel('새 태그 이름').fill('연락 확인');
  let savedRequest;
  await work.route(
    '**/consultations/tags',
    async (route) => {
      savedRequest = route.request().postDataJSON();
      const saved = await route.fetch();
      assert.equal(saved.status(), 200);
      await route.abort('failed');
    },
    { times: 1 },
  );
  await button(single, '1건에서 이름 변경').click();
  await single.getByRole('alert').waitFor();
  const replay = work.waitForRequest((request) => request.url().endsWith('/consultations/tags'));
  await button(single, '다시 시도').click();
  assert.deepEqual((await replay).postDataJSON(), savedRequest);
  await button(firstRow, '연락 확인 태그 관리').waitFor();
  assert.equal(await panel(work).count(), 0);
  await bulk.click();
  await button(tag, '제거').click();
  await selectField(work, tag, '기존 태그', '학습 점검', '학습 점검 · 1건');
  await button(tag, '1건에서 제거').click();
  await tag.waitFor({ state: 'hidden' });
  assert.equal(await button(work, '학습 점검 태그 관리').count(), 0);
  await bulk.click();
  await button(tag, '이름 변경').click();
  await tag.getByLabel('새 태그 이름').fill('재상담');
  await picture(work, 'tags-bulk');
  await button(tag, '1건에서 이름 변경').click();
  await button(firstRow, '재상담 태그 관리').waitFor();
  assert.equal(await work.getByRole('checkbox', { name: '이 페이지 전체 선택' }).isChecked(), true);
  await checkExportOptions(work, first, other);
  await reset();
  await work.locator('.save-toast[data-visible="true"]').waitFor({ state: 'hidden' });
  await picture(work, 'list-desktop');
  // The text cells also open the record. The focusable link, drawer and expanded view share one ID.
  await work.locator('.desk-table tr').filter({ has: first }).locator('.desk-student-col').click();
  const read = panel(work);
  await read.getByRole('heading', { name: '독해 과제 중간 점검' }).waitFor();
  await waitForSplitLayout(work);
  const l = await work.locator('.desk-list').boundingBox(),
    d = await read.boundingBox();
  assert.ok(l && d && Math.abs(l.x + l.width - d.x) <= 1);
  await measure(work, '.desk-frame-head .desk-actions button', 28);
  await picture(work, 'drawer-desktop');
  const direct = await work.context().newPage();
  try {
    await direct.goto(work.url());
    await panel(direct).getByRole('heading', { name: '독해 과제 중간 점검' }).waitFor();
  } finally {
    await direct.close();
  }
  await button(read, '편집').click();
  const edit = panel(work, '상담 정정');
  const splitUrl = work.url();
  await button(edit, '취소').click();
  await read.waitFor();
  assert.equal(work.url(), splitUrl);
  assert.ok(await button(read, '편집').evaluate((el) => el === document.activeElement));
  await button(read, '전체 보기').click();
  const fullUrl = work.url();
  await button(read, '편집').click();
  await edit.getByLabel('상담 제목').fill('취소할 제목');
  await button(edit, '취소').click();
  const discard = work.getByRole('dialog', { name: '저장하지 않은 변경사항' });
  await discard.getByRole('button', { name: '버리고 나가기' }).click();
  await read.getByRole('heading', { name: '독해 과제 중간 점검' }).waitFor();
  assert.equal(work.url(), fullUrl);
  await button(read, '패널 보기').click();
  await button(read, '편집').click();
  await edit.getByLabel('상담 제목').fill('보존할 초안');
  await button(edit, '전체 보기').click();
  assert.equal(await work.locator('.desk-list').isVisible(), false);
  assert.equal(await edit.getByLabel('상담 제목').inputValue(), '보존할 초안');
  assert.equal(new URL(work.url()).searchParams.get('full'), '1');
  await button(edit, '패널 보기').click();
  assert.equal(await work.locator('.desk-list').isVisible(), true);
  await other.click();
  await discard.waitFor();
  await work.waitForFunction(() => document.activeElement?.textContent?.trim() === '계속 작성');
  await discard.getByRole('button', { name: '계속 작성' }).click();
  await work.waitForFunction(() => document.activeElement?.value === '보존할 초안');
  await work.goBack();
  await discard.waitFor();
  const desktop = work.viewportSize();
  await work.setViewportSize({ width: 320, height: 850 });
  const bounds = await discard.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320);
  await work.mouse.click(3, 3);
  assert.ok(await discard.isVisible());
  await work.keyboard.press('Escape');
  await discard.waitFor({ state: 'hidden' });
  await work.waitForFunction(() => document.activeElement?.value === '보존할 초안');
  if (desktop) await work.setViewportSize(desktop);
  await edit.getByLabel('추가 연락 완료').check();
  await edit.getByLabel('상담 제목').fill('독해 과제 중간 점검');
  await button(edit, '저장').click();
  await edit.waitFor({ state: 'hidden' });
  await read.waitFor();
  assert.equal(work.url(), splitUrl);
  assert.ok(await button(read, '편집').evaluate((el) => el === document.activeElement));
  await button(read, '상담 상세 닫기').click();
  await first.waitFor();
  await firstRow.locator('.desk-state[title="원장 공유"]').waitFor();
  assert.equal(await firstRow.locator('.desk-state').innerText(), '후속 대기');
  const phone = await mobile.newPage();
  try {
    await phone.goto(origin + '/s/A/consultations/');
    await phone.getByRole('link', { name: /서가람.*상담 열기/ }).waitFor();
    for (const width of [320, 390, 768, 1280]) {
      await phone.setViewportSize({ width, height: 844 });
      assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth), width);
      const scroll = phone.getByRole('region', { name: '상담 내역' });
      const expectedRow = await phone.evaluate(() =>
        matchMedia('(pointer: coarse)').matches ? 45 : 34,
      );
      assert.deepEqual(await scroll.locator('tbody tr').evaluateAll((rows) =>
        rows.map((row) => row.getBoundingClientRect().height)), [expectedRow, expectedRow]);
      if (width <= 390) {
        const start = await scroll.boundingBox();
        const title = await scroll.getByRole('columnheader', { name: '상담 제목' }).boundingBox();
        assert.ok(start.x + start.width - title.x >= 44, '첫 화면에서 상담 제목의 시작이 보여야 한다');
        const counselor = scroll.getByRole('columnheader', { name: '상담자' });
        await counselor.scrollIntoViewIfNeeded();
        const end = await counselor.boundingBox();
        assert.ok(end.x >= start.x && end.x + end.width <= start.x + start.width + 1);
        await scroll.evaluate((el) => { el.scrollLeft = 0; });
      }
      const minHeaderBtn = await phone.evaluate(() =>
        matchMedia('(pointer: coarse)').matches ? 44 : 28,
      );
      const height = await measure(phone, '.work-header-actions button', minHeaderBtn);
      if (width <= 390) {
        const [type, status, advanced, mine] = await phone
          .locator('.desk-facets > .staff-select, .desk-facets > .button')
          .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
        for (const control of [type, status, advanced, mine]) assert.equal(control.height, 44);
        assert.equal(advanced.x, type.x);
        assert.equal(mine.x, status.x);
        assert.equal(type.y, status.y);
        assert.equal(advanced.y, mine.y);
        assert.ok(Math.abs(status.x - type.right - 8) < 1);
        assert.equal(advanced.y - type.bottom, 8);
      }
      if (width === 390) {
        await picture(phone, 'list-mobile');
        assert.equal(height, 44);
      }
      if (width === 1280 && process.env.STAFF_DESK_IMAGES) {
        await phone.getByRole('checkbox', { name: '이 페이지 전체 선택' }).check();
        await picture(phone, 'selection-light');
        await button(phone, '엑셀 다운로드').click();
        const options = panel(phone, '상담 엑셀 다운로드');
        await options.getByText('이번 달', { exact: true }).click();
        await picture(phone, 'export-light');
        await button(options, '취소').click();
        await button(phone, '선택 해제').click();
      }
    }
    await phone.setViewportSize({ width: 390, height: 844 });
    await phone.getByRole('link', { name: /서가람.*상담 열기/ }).tap();
    const mobileRead = panel(phone);
    await mobileRead.getByRole('heading', { name: '독해 과제 중간 점검' }).waitFor();
    assert.equal(await phone.locator('.desk-list').isVisible(), false);
    await measure(phone, '.desk-frame-head .desk-actions button', 44);
    await picture(phone, 'detail-mobile');
    await button(mobileRead, '태그 관리').tap();
    const phoneTags = panel(phone, '태그 관리');
    await button(phoneTags, '제거').tap();
    await picture(phone, 'tags-mobile');
    await button(phoneTags, '1건에서 제거').tap();
    await phoneTags.waitFor({ state: 'hidden' });
    await mobileRead.getByText('등록된 태그 없음').waitFor();
    await button(mobileRead, '태그 관리').tap();
    assert.equal(await button(phoneTags, '제거').isDisabled(), true);
    await phoneTags.getByLabel('태그 이름').fill('상담 후 확인');
    await button(phoneTags, '1건에 추가').tap();
    await phoneTags.waitFor({ state: 'hidden' });
    await button(mobileRead, '상담 후 확인 태그 관리').waitFor();
    await button(mobileRead, '상담 상세 닫기').tap();
    await phone.getByRole('button', { name: /이번 달 미상담 학생/ }).tap();
    const missing = phone.locator('.desk-missing');
    await missing.locator('li').first().waitFor();
    await phone.setViewportSize({ width: 320, height: 844 });
    await button(phone, '엑셀 다운로드').tap();
    const options = panel(phone, '상담 엑셀 다운로드');
    assert.ok(await options.getByRole('radio', { name: '이번 달' }).isChecked());
    assert.equal(await options.getByRole('radio', { name: '전체 기간' }).count(), 0);
    await options.getByText('지난달', { exact: true }).tap();
    const bounds = await options.boundingBox();
    assert.ok(
      bounds.x >= 0 && bounds.x + bounds.width <= 320 && bounds.y >= 0 && bounds.y + bounds.height <= 844,
    );
    await picture(phone, 'export-missing-mobile');
    const roster = await exportWorkbook(phone, options);
    assert.match(roster.name, /^미상담 학생_/);
    assert.match(roster.cells, /캠퍼스/);
    assert.doesNotMatch(roster.cells, /상담 내용/);
    assert.equal(new URL(phone.url()).search, '?view=missing');
    await phone.setViewportSize({ width: 390, height: 844 });
    await missing.locator('li').first().getByRole('link', { name: '상담 작성' }).tap();
    await panel(phone, '상담 작성').getByRole('button', { name: '취소', exact: true }).tap();
    await missing.waitFor();
  } finally {
    await phone.close();
  }
  console.log('상담 버튼 실측 간격 8px, 높이 데스크톱 ' + unit + 'px · 모바일 44px');
}
