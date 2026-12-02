import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { seoulDay } from '../shared/school.ts';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { selectField } from './consultation-desk.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const documentY = (locator) => locator.evaluate((el) => el.getBoundingClientRect().top + scrollY);
function toolbarGeometry(page) {
  return page.locator('.desk-list .list-tools').evaluate((toolbar) => {
    const bounds = toolbar.getBoundingClientRect();
    const edges = (el) => {
      const { left, right, top } = el.getBoundingClientRect();
      return [left, right, top - bounds.top];
    };
    return {
      toolbar: [bounds.left, bounds.right, bounds.height],
      search: edges(toolbar.querySelector('.school-search')),
      input: edges(toolbar.querySelector('input[type="search"]')),
      filters: Array.from(
        toolbar.querySelectorAll('.desk-facets .select-trigger, .desk-facets > .button'),
        edges,
      ),
    };
  });
}
async function checkQuickFilters(page, initial) {
  // The narrow layout intentionally hides the table header when there are no results.
  const settled = page.locator('.desk-table[aria-busy="false"]:visible, .desk-results .sheet-body-state:visible').first();
  const mine = button(page, '내 후속 조치');
  async function checkMineAlignment() {
    const centered = await mine.evaluate((el) => {
      const icon = el.querySelector('svg');
      const range = document.createRange();
      range.selectNodeContents(el.lastChild);
      const bounds = el.getBoundingClientRect();
      const left = icon.getBoundingClientRect().left - bounds.left;
      const right = bounds.right - range.getBoundingClientRect().right;
      return getComputedStyle(icon).visibility === 'visible' && Math.abs(left - right) <= 1;
    });
    assert.ok(centered, '내 후속 조치 아이콘과 글자 가운데 정렬');
  }
  await checkMineAlignment();
  for (const [field, value, label] of [
    ['상담 유형 필터', 'learning', '학습'],
    ['후속 조치 필터', 'done', '조치 완료'],
    ['후속 조치 필터', 'share', '원장 공유 필요'],
    ['후속 조치 필터', 'none', '후속 기록 없음'],
  ]) {
    await selectField(page, page, field, value, label);
    await settled.waitFor();
    assert.deepEqual(await toolbarGeometry(page), initial, label);
  }
  await button(page, '유형 학습 해제').click();
  await settled.waitFor();
  assert.deepEqual(await toolbarGeometry(page), initial, '칩 한 개 해제');
  await mine.click();
  await settled.waitFor();
  await checkMineAlignment();
  assert.deepEqual(await toolbarGeometry(page), initial, '내 후속 조치');
  await button(page, '초기화').click();
  const pending = page.getByRole('button', { name: /후속 조치 대기/ });
  await pending.click();
  await button(page, '후속 대기 해제').waitFor();
  await settled.waitFor();
  assert.deepEqual(await toolbarGeometry(page), initial, '후속 조치 대기 지표');
  if (page.viewportSize().width === 1440) await capture(page, 'metric-selected');
  await pending.click();
  await settled.waitFor();
  assert.deepEqual(await toolbarGeometry(page), initial, '지표 다시 눌러 초기화');
}
async function checkScrollbar(page, origin) {
  // Fill a screen with actual records so the long-list/empty-list scrollbar comparison is meaningful.
  const longTitle = '상담 일정을 다시 확인할 학생과 보호자의 요청 사항 '.repeat(4).trim();
  for (let i = 0; i < 6; i++) {
    const result = await page.request.put(origin + '/api/school/A/students/S2/consultations/' + randomUUID(), {
      headers: { origin }, data: { commandId: randomUUID(), expectedVersion: 0, day: seoulDay(),
        counselor: 'M1', title: longTitle, category: 'general', body: '가명 상담 기록', followups: [] },
    });
    assert.equal(result.status(), 200);
  }
  await page.setViewportSize({ width: 1440, height: 360 });
  await page.goto(origin + '/s/A/consultations/');
  const first = page.locator('.desk-summary a').first();
  await first.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({ content: '.sheet-scroll::-webkit-scrollbar { width: 16px; height: 16px }' });
  const scroller = page.locator('.sheet-scroll');
  const metrics = () => scroller.evaluate((el) => ({
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    scrollTop: el.scrollTop,
    scrollbarWidth: el.offsetWidth - el.clientWidth,
    docOverflow: document.documentElement.scrollHeight - window.innerHeight,
  }));
  const longLink = page.getByRole('link', { name: new RegExp(longTitle) }).first();
  assert.ok(await longLink.evaluate((el) =>
    el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis'));
  assert.equal(await longLink.locator('xpath=ancestor::tr').evaluate((el) => el.getBoundingClientRect().height), 34);
  const full = await metrics();
  assert.equal(full.docOverflow, 0);
  assert.ok(full.scrollHeight > full.clientHeight, JSON.stringify(full));
  await page.getByRole('searchbox').fill('일치하지 않는 검증용 검색어');
  await page.getByText('조건에 맞는 상담이 없습니다', { exact: true }).waitFor();
  const empty = await metrics();
  assert.ok(full.scrollHeight > empty.scrollHeight + 1, JSON.stringify({ full, empty }));
  const initial = await toolbarGeometry(page);
  const type = page.getByRole('combobox', { name: '상담 유형 필터' });
  if (await type.evaluate((el) => el.tagName === 'BUTTON')) {
    await type.click();
    const menu = page.getByRole('listbox');
    await menu.waitFor();
    assert.deepEqual(await toolbarGeometry(page), initial, '선택기 스크롤 잠금');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
  }
  await button(page, '초기화').click();
  await first.waitFor();
  const restored = await metrics();
  assert.ok(restored.scrollHeight > restored.clientHeight, JSON.stringify(restored));
  if (page.context().browser().browserType().name() === 'chromium') {
    assert.equal(restored.scrollbarWidth, 16, '공통 시트 16px 스크롤바');
  }
  assert.deepEqual(await toolbarGeometry(page), initial, '빈 결과에서 긴 목록으로 복귀');
  if (await type.evaluate((el) => el.tagName === 'BUTTON')) {
    await type.click();
    await page.getByRole('listbox').waitFor();
    const top = (await metrics()).scrollTop;
    const box = await scroller.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 240);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    assert.equal((await metrics()).scrollTop, top, '열린 선택기 바깥의 스크롤 차단');
    await page.keyboard.press('Escape');
  }
}
async function capture(page, name) {
  if (!process.env.STAFF_DESK_IMAGES) return;
  mkdirSync(process.env.STAFF_DESK_IMAGES, { recursive: true });
  await page.screenshot({ path: join(process.env.STAFF_DESK_IMAGES, name + '.png'), animations: 'disabled' });
}
export async function checkFilterLayout(context, origin) {
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const width of [1440, 1200, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(origin + '/s/A/consultations/');
      const table = page.locator('.desk-table'),
        first = page.locator('.desk-summary a').first();
      await first.waitFor();
      await page.evaluate(() => document.fonts.ready);
      const start = await documentY(table),
        trigger = button(page, '상세 필터');
      const initial = await toolbarGeometry(page);
      const gap = await page.locator('.work-query').evaluate((el) =>
        el.children[1].getBoundingClientRect().left - el.children[0].getBoundingClientRect().right);
      assert.ok(Math.abs(gap - 12) < 1, '검색창과 건수 간격 ' + gap);
      if (width === 1440) assert.equal(initial.search[2], initial.filters[0][2], '검색과 필터가 같은 줄');
      await checkQuickFilters(page, initial);
      assert.equal(await documentY(table), start);
      if (width === 1440 || width === 1024) {
        await first.click();
        const detail = page.getByRole('dialog', { name: '상담 상세', exact: true });
        await detail.waitFor();
        const split = await toolbarGeometry(page);
        assert.deepEqual(split.search.slice(0, 2), initial.search.slice(0, 2), '우측 상세와 검색창 테두리');
        assert.deepEqual(split.input.slice(0, 2), initial.input.slice(0, 2), '우측 상세와 검색 입력');
        await selectField(page, page, '후속 조치 필터', 'pending', '후속 대기');
        await detail.waitFor({ state: 'hidden' });
        await button(page, '후속 대기 해제').click();
        await first.waitFor();
        assert.deepEqual(await toolbarGeometry(page), initial);
      }
      const popup = page.getByRole('dialog', { name: '상세 필터', exact: true });
      await trigger.press('Enter');
      await popup.waitFor();
      assert.equal(await documentY(table), start);
      const box = await popup.boundingBox(),
        anchor = await trigger.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width + 1 && box.y >= 0 && box.y + box.height <= 901);
      assert.ok(
        Math.abs(box.y - anchor.y - anchor.height - 6) < 2 || Math.abs(anchor.y - box.y - box.height - 6) < 2,
      );
      const aligned = await popup.locator('.filter-field').evaluateAll((fields) =>
        fields.every((field) => {
          const [label, value] = Array.from(field.children).map((x) => x.getBoundingClientRect());
          return (
            label.right <= value.left &&
            Math.abs(label.y + label.height / 2 - (value.y + value.height / 2)) < 2
          );
        }),
      );
      assert.ok(aligned);
      await selectField(page, popup, '상담 기간', 'month', '이번 달');
      assert.equal(new URL(page.url()).search, '');
      await page.keyboard.press('Escape');
      await popup.waitFor({ state: 'hidden' });
      assert.ok(await trigger.evaluate((el) => el === document.activeElement));
      assert.equal(new URL(page.url()).search, '');
      await trigger.click();
      await selectField(page, popup, '상담 기간', 'last', '지난달');
      await page.getByRole('searchbox').click();
      await popup.waitFor({ state: 'hidden' });
      assert.equal(new URL(page.url()).search, '');
      await trigger.click();
      await selectField(page, popup, '상담 기간', 'last', '지난달');
      await button(popup, '취소').click();
      await popup.waitFor({ state: 'hidden' });
      assert.equal(new URL(page.url()).search, '');
      await trigger.click();
      await selectField(page, popup, '상담 기간', 'month', '이번 달');
      if (width === 1440 || width === 390) await capture(page, 'filters-open-' + width);
      const results = page.locator('.desk-results');
      const tableBefore = await results.boundingBox();
      let release;
      const held = new Promise((resolve) => {
        release = resolve;
      });
      await page.route(
        /\/consultations\?period=month$/,
        async (route) => {
          await held;
          await route.continue();
        },
        { times: 1 },
      );
      try {
        await button(popup, '필터 적용').click();
        await page.getByRole('status').filter({ hasText: /^불러오는 중$/ }).waitFor();
        await results.locator('.list-skeleton[aria-hidden="true"]').waitFor();
        assert.deepEqual(await results.boundingBox(), tableBefore);
        assert.deepEqual(await toolbarGeometry(page), initial);
        assert.equal(await table.locator('.desk-summary a').count(), 0);
      } finally {
        release();
      }
      await first.waitFor();
      assert.equal(new URL(page.url()).search, '?period=month');
      assert.equal(await documentY(table), start);
      assert.deepEqual(await toolbarGeometry(page), initial);
      await button(page, '기간 이번 달 해제').waitFor();
      await page.reload();
      await first.waitFor();
      if (width === 1440) await capture(page, 'filters-applied');
      const check = page.getByRole('checkbox', { name: '이 페이지 전체 선택' });
      const rowBounds = () =>
        table
          .locator('tbody tr')
          .evaluateAll((rows) =>
            rows.map((row) => [
              row.getBoundingClientRect().top + scrollY,
              row.getBoundingClientRect().height,
            ]),
          );
      const beforeRows = await rowBounds();
      await check.check();
      const batch = page.getByRole('group', { name: '선택한 상담 작업' });
      const bar = await batch.boundingBox();
      assert.ok(bar.height < 60, '선택 작업은 한 줄에 맞는다');
      assert.ok(await batch.getByRole('button').evaluateAll((els) => els.every(el => {
        const r = el.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth;
      })));
      assert.ok(Math.abs(bar.x + bar.width / 2 - width / 2) <= 1);
      assert.ok(Math.abs(bar.y + bar.height - (page.viewportSize().height - 18)) <= 1);
      assert.deepEqual(await rowBounds(), beforeRows);
      assert.ok(await button(page, '기간 이번 달 해제').isVisible());
      const download = button(page, '엑셀 다운로드');
      await download.click();
      const options = page.getByRole('dialog', { name: '상담 엑셀 다운로드' });
      assert.ok(await options.getByRole('radio', { name: '이번 달' }).isChecked());
      await options.getByText('지난달', { exact: true }).click();
      await button(options, '취소').click();
      await options.waitFor({ state: 'hidden' });
      assert.ok(await check.isChecked());
      assert.deepEqual(await toolbarGeometry(page), initial);
      await button(batch, '선택 해제').press('Enter');
      assert.ok(await check.evaluate((el) => el === document.activeElement));
      await button(page, '기간 이번 달 해제').click();
      await first.waitFor();
      assert.equal(new URL(page.url()).search, '');
      assert.equal(await documentY(table), start);
      await page.getByRole('checkbox', { name: '이 페이지 전체 선택' }).check();
      assert.equal(await documentY(table), start);
      assert.deepEqual(await toolbarGeometry(page), initial);
      await button(page, '선택 해제').click();
      assert.equal(await documentY(table), start);
      assert.equal(await page.locator('.desk-tags button svg').count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await page.goto(origin + '/w/A/files/?q=' + encodeURIComponent('독해'));
      const files = page.locator('.files-table');
      await files.waitFor();
      await page.evaluate(() => document.fonts.ready);
      const fileY = await documentY(files);
      const fileButton = page.locator('[data-focus="filters"]');
      const fileAnchor = await fileButton.boundingBox();
      await fileButton.click();
      const filePopup = page.getByRole('dialog', { name: '파일 필터' });
      await filePopup.waitFor();
      assert.equal(await documentY(files), fileY);
      await page.getByRole('checkbox', { name: 'PDF', exact: true }).check();
      await filePopup.getByLabel('수업 자료 / 폴더 가', { exact: true }).check();
      await button(filePopup, '필터 적용').click();
      await button(page, 'PDF 조건 제거').waitFor();
      assert.deepEqual(await fileButton.boundingBox(), fileAnchor);
      assert.equal(await documentY(files), fileY);
      await button(page, 'PDF 조건 제거').click();
      await button(page, '폴더 가 조건 제거').waitFor();
      await button(page, '조건 모두 해제').click();
      assert.equal(await documentY(files), fileY);
      await page.goto(origin + '/s/A/attendance/');
      await page.locator('.attendance-lesson-link').first().click();
      const cell = page.locator('.mark-cell-button').first();
      await cell.waitFor();
      await page.evaluate(() => document.fonts.ready);
      const rows = page.locator('.mark-row'),
        bounds = () => rows.evaluateAll((items) => items.map((el) => [el.offsetTop, el.offsetHeight]));
      const original = await bounds();
      await cell.click();
      const edit = page.getByRole('dialog', { name: /출결 편집/ });
      await edit.waitFor();
      assert.deepEqual(await bounds(), original);
      await page.keyboard.press('Escape');
      await edit.waitFor({ state: 'hidden' });
      assert.deepEqual(await bounds(), original);
      assert.ok(await cell.evaluate((el) => el === document.activeElement));
      console.log(
        width +
          'px 상담 필터·칩·행 선택·파일 필터·출결 편집 위치 변화 0px · 검색창 좌우 ' +
          initial.search
            .slice(0, 2)
            .map((value) => value.toFixed(2))
            .join(' / '),
      );
    }
    await checkScrollbar(page, origin);
    await page.setViewportSize({ width: 740, height: 320 });
    await page.goto(origin + '/s/A/consultations/');
    const shortView = button(page, '상세 필터');
    await shortView.click();
    const box = await page.getByRole('dialog', { name: '상세 필터' }).boundingBox();
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 741 && box.y + box.height <= 321);
    await button(page, '필터 적용').click();
  } finally {
    await page.close();
  }
}
