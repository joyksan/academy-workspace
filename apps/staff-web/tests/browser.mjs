import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildServer } from '../dist/server/api.js';
const origin = process.env.STAFF_ORIGIN || 'http://127.0.0.1:4327';
const app = process.env.STAFF_TEST_OWNER_URL ? await buildServer() : null;
if (app) {
  app.useStaticAssets({ root: fileURLToPath(new URL('../out/', import.meta.url)), index: ['index.html'] });
  await app.listen(Number(new URL(origin).port), '127.0.0.1');
}
const browser = await chromium.launch({ channel: process.env.STAFF_BROWSER || 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'ko-KR' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.setDefaultTimeout(9000);
const click = (name, root = page) => root.getByRole('button', { name, exact: true }).click();
const dialog = (name) => page.getByRole('dialog', { name, exact: true });
const ready = () => page.getByRole('heading', { name: '업무 목록', exact: true }).waitFor();
const focused = async (key) =>
  page.waitForFunction((k) => document.activeElement?.getAttribute('data-focus') === k, key);
const widthCheck = async (width) =>
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
const profiles = () => click('내 프로필');
const art = process.env.STAFF_QA_IMAGES;
try {
  await page.goto(origin + '/w/A/work/');
  await page.getByRole('heading', { name: '업무 목록', exact: true }).waitFor({ timeout: 45000 });
  await page.evaluate(() => document.fonts.ready);
  if (art) {
    mkdirSync(art, { recursive: true });
    await page.screenshot({ path: art + '/work.png' });
  }
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 860 });
    await widthCheck(width);
    if (width < 768) {
      await click('업무 메뉴 열기');
      await dialog('업무 메뉴').waitFor();
      await page.keyboard.press('Escape');
      await focused('menu');
    } else if (width < 1200) {
      await click('사이드바 펼치기');
      await ready();
      await widthCheck(width);
      await click('사이드바 접기');
    }
  }
  await click('업무 찾기');
  await dialog('업무 찾기').getByRole('combobox').fill('독해');
  await page.getByText('검색 결과가 없습니다', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await focused('work-search');
  await page.keyboard.press('Control+k');
  const palette = dialog('전체 검색');
  await palette.getByRole('combobox').fill('공유');
  await page.getByRole('option', { name: '공유폴더', exact: true }).waitFor();
  await palette.getByRole('combobox').dispatchEvent('compositionstart');
  await palette.getByRole('combobox').press('Enter');
  assert(await palette.isVisible());
  await palette.getByRole('combobox').dispatchEvent('compositionend');
  await palette.getByRole('combobox').press('Enter');
  await page.getByRole('heading', { level: 1, name: '공유폴더' }).waitFor();
  const search = page.getByRole('searchbox', { name: '파일명 검색' });
  await search.fill('독해');
  assert.equal(await page.locator('.files-table tbody tr').count(), 2);
  await click('필터');
  await dialog('파일 필터').getByLabel('PDF', { exact: true }).check();
  await dialog('파일 필터').getByLabel('수업 자료 / 폴더 나', { exact: true }).check();
  await click('필터 적용');
  const target = page.getByRole('link', { name: '독해.pdf 수업 자료 / 폴더 나' });
  await target.waitFor();
  assert.equal(await page.locator('.files-table tbody tr').count(), 1);
  await target.click();
  await page.getByRole('heading', { name: 'Reading 02 / Mapping a River' }).waitFor();
  assert(await page.locator('.files-list').isVisible());
  await page.goBack();
  await focused('row-A02');
  assert.equal(await search.inputValue(), '독해');
  await page.getByRole('button', { name: '폴더 나 조건 제거' }).waitFor();
  await target.click();
  await page.getByRole('heading', { name: 'Reading 02 / Mapping a River' }).waitFor();
  const deep = page.url();
  const entry = await context.newPage();
  entry.setDefaultTimeout(9000);
  try {
    for (const width of [1440, 390]) {
      await entry.setViewportSize({ width, height: 860 });
      let release;
      const hold = new Promise((resolve) => { release = resolve; });
      await entry.route('**/api/w/A/space', async (route) => {
        await hold;
        await route.continue();
      }, { times: 1 });
      const reader = entry.locator('[data-split-pane="detail"]');
      let pending;
      try {
        await entry.goto(deep);
        await reader.locator('.record-skeleton').waitFor();
        pending = await reader.boundingBox();
      } finally {
        release();
      }
      await entry.getByRole('heading', { name: 'Reading 02 / Mapping a River' }).waitFor();
      const loaded = await reader.boundingBox();
      assert.deepEqual([pending.x, pending.width], [loaded.x, loaded.width]);
    }
  } finally {
    await entry.close();
  }
  await profiles();
  await page.getByRole('radio', { name: '밝게' }).check();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 820 });
    await widthCheck(width);
    assert.equal(await page.locator('.files-list').isVisible(), width >= 1024);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await page.getByRole('banner').count(), 1);
  assert.equal(await page.getByRole('main').count(), 1);
  if (art) await page.screenshot({ path: art + '/reader-mobile.png', animations: 'disabled' });
  await click('원문 닫기');
  await focused('row-A02');
  assert.equal(await search.inputValue(), '독해');
  const filteredList = page.url();
  await click('업무 메뉴 열기');
  await click('홈', dialog('업무 메뉴'));
  await focused('menu');
  assert.equal(page.url(), filteredList);
  assert.equal(await search.inputValue(), '독해');
  await click('업무 메뉴 열기');
  await click('업무 목록', dialog('업무 메뉴'));
  await ready();
  await focused('heading');
  await click('전체 검색');
  await dialog('전체 검색').getByRole('combobox').fill('독해');
  await page.getByRole('option', { name: /독해.pdf.*폴더 가/ }).click();
  await page.getByRole('heading', { name: 'Reading 01 / The Library Garden' }).waitFor();
  await click('돌아가기');
  await ready();
  await focused('global');
  await click('알림, 읽지 않음 3건');
  await dialog('알림').getByRole('button', { name: '읽음 처리', exact: true }).first().click();
  await dialog('알림').getByRole('button', { name: '읽음 처리', exact: true }).nth(1).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '알림, 읽지 않음 2건' }).waitFor();
  await profiles();
  await click('변경 이력');
  await page.getByText('알림 읽음 · n1').waitFor();
  await page.keyboard.press('Escape');
  let releaseResponse;
  const gate = new Promise((resolve) => {
    releaseResponse = resolve;
  });
  const delayed = async (intercepted) => {
    const response = await intercepted.fetch();
    await gate;
    // The palette cancels its request when the user leaves the organization.
    await intercepted.fulfill({ response }).catch(() => {});
  };
  const oldSearch = (url) => url.pathname === '/api/w/A/search' && url.searchParams.get('q') === '독해.pdf';
  await page.route(oldSearch, delayed);
  await click('전체 검색');
  await Promise.all([
    page.waitForRequest((request) => oldSearch(new URL(request.url()))),
    dialog('전체 검색').getByRole('combobox').fill('독해.pdf'),
  ]);
  await page.keyboard.press('Escape');
  await click('A 학원 A');
  await dialog('조직 전환')
    .getByRole('button', { name: /학원 B/ })
    .click();
  await ready();
  await page.getByRole('button', { name: 'B 학원 B' }).waitFor();
  releaseResponse();
  await page.unroute(oldSearch, delayed);
  await click('전체 검색');
  await dialog('전체 검색').getByRole('combobox').fill('독해.pdf');
  await page.getByRole('option', { name: /독해.pdf.*폴더 가/ }).click();
  await page.getByRole('heading', { name: 'Reading 03 / After the Rain' }).waitFor();
  assert(!(await page.locator('main').innerText()).includes('Library Garden'));
  await page.goto(deep);
  await page.getByText('현재 조직에서 열 수 없는 주소입니다').waitFor();
  await click('학원 A 열기');
  await page.getByRole('heading', { name: 'Reading 02 / Mapping a River' }).waitFor();
  await click('원문 닫기');
  await page.getByRole('heading', { name: '공유폴더', level: 1 }).waitFor();
  await search.fill('없는파일');
  await page.getByText('검색 결과가 없습니다', { exact: true }).waitFor();
  await click('검색 조건 수정');
  await page.getByRole('link', { name: '보관함 공유폴더' }).click();
  await page.getByText('비어 있는 폴더입니다').waitFor();
  await click('상위 폴더로');
  await search.fill('열람 안내');
  await page.getByRole('link', { name: /자료 열람 안내.txt/ }).click();
  await click('다시 시도');
  await page.getByRole('heading', { name: '자료 열람 안내', exact: true }).waitFor();
  await click('원문 닫기');
  await profiles();
  await page.getByText('가명 시나리오', { exact: true }).click();
  await click('다음 목록 조회 실패');
  await click('다시 시도');
  await search.waitFor();
  await search.fill('독해');
  await page.getByRole('link', { name: '독해.pdf 수업 자료 / 폴더 가' }).click();
  await page.getByRole('heading', { name: 'Reading 01 / The Library Garden' }).waitFor();
  const liveFile = page.url();
  await profiles();
  await page.getByText('가명 시나리오', { exact: true }).click();
  await click('현재 직원의 해당 독해 자료 공유 해제');
  await page.getByText('자료를 볼 수 없습니다', { exact: true }).waitFor();
  await page.reload();
  await page.getByText('자료를 볼 수 없습니다', { exact: true }).waitFor();
  await profiles();
  await page.getByText('가명 시나리오', { exact: true }).click();
  await page.getByLabel('시안 계정').selectOption('T1');
  await ready();
  assert.equal(await page.getByRole('button', { name: 'A 학원 A' }).count(), 0);
  await page.goto(liveFile);
  await page.getByRole('heading', { name: 'Reading 01 / The Library Garden' }).waitFor();
  const touch = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: 'ko-KR',
  });
  try {
    const mobile = await touch.newPage();
    mobile.setDefaultTimeout(9000);
    await mobile.goto(origin + '/w/A/work/');
    await mobile.getByRole('heading', { name: '업무 목록', exact: true }).waitFor({ timeout: 45000 });
    await mobile.getByRole('button', { name: '공유폴더 열기' }).tap();
    await mobile.getByRole('link', { name: '수업 자료 공유폴더' }).tap();
    await mobile.getByRole('link', { name: '폴더 가 수업 자료' }).tap();
    await mobile.getByRole('link', { name: '독해.pdf 수업 자료 / 폴더 가' }).tap();
    await mobile.getByRole('heading', { name: 'Reading 01 / The Library Garden' }).waitFor();
    await mobile.getByRole('button', { name: '원문 닫기' }).tap();
    await mobile.waitForFunction(() => document.activeElement?.getAttribute('data-focus') === 'row-F1');
  } finally {
    await touch.close();
  }
  await page.setViewportSize({ width: 1440, height: 420 });
  await page.goto(origin + '/w/A/files?q=.');
  const last = page.locator('.files-table tbody tr a').last();
  await last.scrollIntoViewIfNeeded();
  const scroll = await page.locator('.table-scroll').evaluate((el) => el.scrollTop);
  assert(scroll > 0);
  const row = await last.getAttribute('data-focus');
  await last.click();
  await page.getByRole('button', { name: '원문 닫기' }).click();
  await focused(row);
  assert.equal(await page.locator('.table-scroll').evaluate((el) => el.scrollTop), scroll);
  assert.deepEqual(errors, []);
  console.log(
    'PASS desktop/mobile, two themes, scoped search, facets, original, return focus, notices, audit, tenancy, retry and revocation',
  );
} catch (error) {
  console.error(
    await page.evaluate(() => ({
      route: location.pathname + location.search,
      width: innerWidth,
      modal: document.querySelector('dialog[open]')?.getAttribute('aria-label'),
      heading: document.querySelector('h1')?.textContent,
      active: document.activeElement?.outerHTML.slice(0, 160),
      search: document.querySelector('[data-focus="file-search"]')?.getBoundingClientRect().toJSON(),
      main: document.querySelector('main')?.innerText.slice(0, 400),
    })),
  );
  throw error;
} finally {
  await browser.close();
  await app?.close();
}
