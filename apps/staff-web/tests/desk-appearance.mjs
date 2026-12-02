import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCalendarAlignment, checkFormControlAlignment, checkTableCheckboxes, waitForSplitLayout } from './controls.mjs';
import { chromium } from 'playwright';
import { buildServer } from '../dist/server/api.js';
import { seoulDay } from '../shared/school.ts';

const origin = process.env.STAFF_ORIGIN;
const app = await buildServer();
app.useStaticAssets({ root: fileURLToPath(new URL('../out/', import.meta.url)), index: ['index.html'] });
await app.listen(Number(new URL(origin).port), '127.0.0.1');
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR' });
page.setDefaultTimeout(10000);
const button = (name) => page.getByRole('button', { name, exact: true });
async function fixture() {
  const headers = { origin };
  const login = await page.request.post(origin + '/api/auth/sign-in/email', {
    headers, data: { email: 'desk@academy.example', password: process.env.STAFF_DESK_PASSWORD },
  });
  assert.equal(login.status(), 200);
  for (let index = 0; index < 16; index++) {
    const student = index % 2 ? 'S2' : 'S3';
    const path = origin + '/api/school/A/students/' + student;
    const title = ['수업 일정 조정', '학습 진도 확인', '교재 풀이 점검', '보강 수업 안내'][index % 4];
    const consult = await page.request.put(path + '/consultations/' + randomUUID(), {
      headers, data: {
        commandId: randomUUID(), expectedVersion: 0, day: seoulDay(), counselor: 'M1', title,
        category: index % 2 ? 'learning' : 'attendance',
        body: '다음 수업의 진행 범위를 보호자와 확인했습니다.\n담당자가 다음 상담에서 과제 분량과 수업 일정을 다시 확인합니다.',
        followups: [{ kind: 'contact', owner: 'M1', due: '', done: index % 3 === 0 }],
      },
    });
    assert.equal(consult.status(), 200);
    const invoice = await page.request.put(path + '/billing/' + randomUUID(), {
      headers, data: { title: index % 3 === 0 ? '심화반 교재비' : '정규반 수강료', amount: index % 3 === 0 ? 15000 : 100000, guardian: student === 'S2' ? 'G1' : 'G3' },
    });
    assert.equal(invoice.status(), 200);
  }
}
async function theme(mode) {
  await button('내 프로필').click();
  await page.getByRole('radio', { name: mode === 'light' ? '밝게' : '야간' }).check();
  await button('내 프로필 닫기').click();
  await page.waitForFunction((value) => document.documentElement.dataset.theme === value, mode);
}
function luminance(hex) {
  const channels = hex.trim().slice(1).match(/../g).map((byte) => {
    const channel = parseInt(byte, 16) / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
}
async function checkContrast(mode) {
  const pairs = [];
  for (const surface of ['canvas', 'navigation', 'surface', 'raised', 'inset', 'hover', 'selected']) {
    for (const ink of ['text', 'secondary', 'muted', 'primary']) pairs.push([ink, surface, 4.5]);
    for (const mark of ['control', 'focus', 'selection-mark']) pairs.push([mark, surface, 3]);
  }
  for (const state of ['info', 'success', 'warning', 'danger']) {
    pairs.push([state, state + '-fill', 4.5], [state, 'surface', 4.5], [state, 'selected', 4.5]);
  }
  for (const action of ['primary', 'primary-hover', 'primary-pressed']) pairs.push(['on-primary', action, 4.5]);
  const tokens = await page.evaluate((names) => {
    const styles = getComputedStyle(document.documentElement);
    return Object.fromEntries(names.map((name) => [name, styles.getPropertyValue('--' + name).trim()]));
  }, [...new Set(pairs.flatMap(([a, b]) => [a, b]))]);
  for (const [ink, surface, minimum] of pairs) {
    const [dark, light] = [tokens[ink], tokens[surface]].map(luminance).sort((a, b) => a - b);
    const ratio = (light + .05) / (dark + .05);
    assert.ok(ratio >= minimum, [mode, ink, surface, ratio].join(' '));
  }
  console.log(mode, pairs.length, 'color pairs passed');
}
async function checkResizeStability() {
  await page.goto(origin + '/s/A/billing/?report=' + seoulDay().slice(0, 7));
  const heading = page.getByRole('heading', { name: '월간 수납 리포트', level: 1 });
  await heading.waitFor();
  await page.locator('.finance-report-table tbody tr td').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const narrowTops = [];
  for (const width of [760, 680, 600, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const box = await heading.boundingBox();
    narrowTops.push(Math.round(box.top));
  }
  assert.equal(new Set(narrowTops).size, 1, '월간 수납 리포트 제목 Y 좌표 고정: ' + JSON.stringify(narrowTops));
  const tableBorders = await page.locator('.finance-report-table').evaluate((table) => {
    const bodyLastTd = table.querySelector('tbody tr:last-child td');
    const footLastTh = table.querySelector('tfoot tr:last-child th');
    return {
      bodyBottom: bodyLastTd ? getComputedStyle(bodyLastTd).borderBottomWidth : null,
      footBottom: footLastTh ? getComputedStyle(footLastTh).borderBottomWidth : null,
    };
  });
  assert.equal(tableBorders.bodyBottom, '1px');
  assert.equal(tableBorders.footBottom, '0px');

  await page.goto(origin + '/s/A/billing/');
  const primary = page.locator('.work-header-actions .primary');
  await primary.waitFor();
  for (const width of [1440, 768, 680, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const height = await primary.evaluate((el) => Math.round(el.getBoundingClientRect().height));
    assert.equal(height, 28, '데스크톱 창 축소 시 주요 버튼 높이 유지 (' + width + 'px)');
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
async function checkReturn() {
  // Cross-area jump from Student Billing History to a specific billing record offers X (close) and 돌아가기 (return).
  await page.goto(origin + '/s/A/students/?student=S2');
  await page.getByRole('tab', { name: /^청구/ }).click();
  const firstInvoice = page.getByRole('region', { name: '청구 이력' }).locator('.record-link').first();
  await firstInvoice.waitFor();
  await firstInvoice.click();
  await page.getByRole('dialog', { name: '청구 상세' }).waitFor();
  await button('돌아가기').waitFor();
  await button('청구 상세 닫기').click();
  await page.getByRole('dialog', { name: '청구 상세' }).waitFor({ state: 'hidden' });
  assert.equal(new URL(page.url()).pathname.replace(/\/$/, ''), '/s/A/billing');
  assert.equal(new URL(page.url()).searchParams.has('record'), false);

  await page.goto(origin + '/s/A/students/?student=S2');
  await page.getByRole('tab', { name: /^청구/ }).click();
  await firstInvoice.waitFor();
  await firstInvoice.click();
  await page.getByRole('dialog', { name: '청구 상세' }).waitFor();
  await button('돌아가기').click();
  await page.waitForURL(
    (next) =>
      next.pathname.replace(/\/$/, '') === '/s/A/students' &&
      next.searchParams.get('student') === 'S2' &&
      next.searchParams.get('tab') === 'billing',
  );
  assert.equal(await page.getByRole('tab', { name: /^청구/ }).getAttribute('aria-selected'), 'true');

  await page.goto(origin + '/s/A/consultations/?follow=pending');
  const links = page.locator('.desk-summary .record-link');
  await links.first().click();
  await page.getByRole('dialog', { name: '상담 상세' }).getByText('상담 내용').waitFor();
  await links.nth(1).click();
  const from = page.locator('[data-focus="consult-billing"]');
  await from.waitFor();
  const url = page.url();
  const student = new URL(url).searchParams.get('student');
  await from.click();
  const chip = button('학생 ' + student + ' 조건 해제');
  await chip.waitFor();
  await page.locator('main tbody tr').nth(7).waitFor();
  assert.deepEqual(await page.locator('td.finance-student small').allTextContents(), Array(8).fill(student));
  assert.equal(await button('전체 8').getAttribute('aria-pressed'), 'true');
  const scopedUrl = page.url();
  await page.goBack();
  await page.waitForURL(url);
  await page.waitForFunction(() => document.activeElement?.dataset.focus === 'consult-billing');
  await button('상담 상세 닫기').click();
  await page.waitForFunction((target) => document.activeElement?.dataset.focus === target, 'consult-' + new URL(url).searchParams.get('record'));
  assert.equal(new URL(page.url()).searchParams.get('follow'), 'pending');
  await page.goto(scopedUrl);
  await page.reload();
  await page.waitForURL(scopedUrl);
  await chip.click();
  await page.locator('main tbody tr').nth(15).waitFor();
  assert.ok(await page.getByRole('searchbox').evaluate((el) => el === document.activeElement));
}
async function checkToolbar(area) {
  const search = page.locator('.work-list .staff-search').first();
  const input = search.getByRole('searchbox');
  const auxiliary = page.locator('.work-header-actions .button');
  const primary = page.locator('.work-header-actions .primary');
  const read = (control) => control.evaluate((el) => {
    const s = getComputedStyle(el);
    return { color: s.borderTopColor, width: s.borderTopWidth, fill: s.backgroundColor, shadow: s.boxShadow };
  });
  await page.mouse.move(2, 2);
  const idle = await read(search);
  assert.equal(idle.width, '1px');
  assert.equal(idle.color, (await read(page.locator('.global-trigger'))).color);
  assert.equal(idle.color, (await read(page.locator('.work-list'))).color);
  const searchBox = await search.boundingBox();
  await input.hover();
  const hover = await read(search);
  assert.notEqual(hover.color, idle.color);
  await input.focus();
  const focus = await read(search);
  assert.notEqual(focus.color, hover.color);
  assert.equal(focus.width, idle.width);
  assert.deepEqual(await search.boundingBox(), searchBox);

  // Local PG fixtures have no merchant settings. The consultation header always has its export action.
  if (area === 'consultations' || await auxiliary.count()) {
    const bounds = await auxiliary.boundingBox();
    const resting = await read(auxiliary);
    assert.equal(resting.color, idle.color);
    await auxiliary.hover();
    assert.equal((await read(auxiliary)).color, hover.color);
    await primary.focus();
    await page.keyboard.press('Shift+Tab');
    assert.ok(await auxiliary.evaluate((el) => el.matches(':focus-visible')));
    const focused = await read(auxiliary);
    assert.equal(focused.color, focus.color);
    assert.equal(focused.width, resting.width);
    assert.equal(focused.shadow, 'none');
    assert.deepEqual(await auxiliary.boundingBox(), bounds);
    const main = await read(primary);
    await page.keyboard.press('Tab');
    assert.ok(await primary.evaluate((el) => el.matches(':focus-visible')));
    const active = await read(primary);
    assert.equal(active.width, main.width);
    assert.equal(active.shadow, 'none');
    assert.notEqual(active.fill, main.fill);
  }
  await page.getByRole('heading', { level: 1 }).focus();
  await page.mouse.move(2, 2);
}
async function checkControlEdges(controls) {
  const border = (locator) => locator.evaluate((el) => {
    const css = getComputedStyle(el);
    return [css.borderTopColor, css.borderTopWidth, css.borderRadius, css.boxShadow];
  });
  const global = page.locator('.global-trigger');
  await page.mouse.move(1, 1);
  await page.getByRole('heading', { level: 1 }).focus();
  const idle = await border(global);
  await global.hover();
  const hover = await border(global);
  await page.keyboard.press('Tab');
  await global.focus();
  const focus = await border(global);
  assert.equal(idle[1], '1px');
  assert.equal(new Set([idle[0], hover[0], focus[0]]).size, 3);
  for (const control of await controls.all()) {
    await page.mouse.move(1, 1);
    await page.getByRole('heading', { level: 1 }).focus();
    const bounds = await control.boundingBox();
    assert.deepEqual(await border(control), idle);
    await control.hover();
    assert.deepEqual(await border(control), hover);
    await control.focus();
    assert.deepEqual(await border(control), focus);
    assert.deepEqual(await control.boundingBox(), bounds);
  }
  await page.mouse.move(1, 1);
  await page.getByRole('heading', { level: 1 }).focus();
}
async function checkPaletteReplacement() {
  const search = page.locator('.work-list .staff-search').first();
  const idleBorder = () => search.evaluate((el) => getComputedStyle(el).borderTopColor);
  const original = await idleBorder();
  const override = await page.addStyleTag({ content:
    ':root[data-theme] { --divider: var(--warning); --focus: var(--danger); }' });
  try {
    assert.notEqual(await idleBorder(), original);
    await checkToolbar('consultations');
    await search.getByRole('searchbox').focus();
    const focused = await idleBorder();
    const box = page.locator('.work-list thead input[type=checkbox]');
    await page.locator('.work-list tbody input[type=checkbox]').first().focus();
    await page.keyboard.press('Shift+Tab');
    assert.equal(await box.evaluate((el) => getComputedStyle(el).borderTopColor), focused);
    const newFocus = await box.evaluate((el) => getComputedStyle(el).getPropertyValue('--danger').trim());
    const rgb = newFocus.slice(1).match(/../g).map((part) => parseInt(part, 16)).join(', ');
    assert.equal(focused, 'rgb(' + rgb + ')');
  } finally {
    await override.evaluate((el) => el.remove());
  }
}
async function checkPanels() {
  for (const [area, entry] of [
    ['students', '.student-link'], ['attendance', '.register-link'],
    ['consultations', '.desk-summary .record-link'], ['billing', '.record-link'],
  ]) {
    await page.goto(origin + '/s/A/' + area + '/');
    const list = page.locator('[data-split-pane="list"]');
    const row = list.locator(entry).first();
    await row.waitFor();
    const before = await list.boundingBox();
    await row.click();
    const panel = page.locator('[data-split-pane="detail"]');
    await panel.waitFor();
    await waitForSplitLayout(page);
    const left = await list.boundingBox();
    const right = await panel.boundingBox();
    const panelEdges = (surface) => surface.evaluate((node) => {
      const s = getComputedStyle(node);
      return [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth, s.borderRadius];
    });
    const sheetEdges = await panelEdges(page.locator('.desk-list .sheet-surface, .school-list.sheet-surface').first());
    assert.ok(left.width < before.width && left.x + left.width <= right.x, area + ' keeps both columns available');
    assert.ok(Math.abs(right.width - 440) <= 1, area + ' unified 440px default panel width: ' + right.width);
    assert.deepEqual(sheetEdges, ['0px', '0px', '0px', '0px', '0px']);
    for (const mode of ['light', 'night']) {
      await theme(mode);
      assert.deepEqual(await panelEdges(panel), ['0px', '0px', '0px', '1px', '0px']);
      if (area === 'billing') await capture('billing-panel-' + mode);
      if (area === 'students' && mode === 'light') await capture('students-panel-light');
    }
    const content = page.locator('main');
    const gutter = await content.evaluate((el) => parseFloat(getComputedStyle(el).paddingRight));
    const main = await content.boundingBox();
    assert.ok(Math.abs(main.x + main.width - right.x - right.width - gutter) <= 1, area + ' keeps its page gutter');
    assert.equal(await page.locator(':modal').count(), 0);
    for (const name of ['notices', 'profile']) {
      const trigger = page.locator('[data-focus="' + name + '"]');
      await trigger.click();
      await page.locator('dialog:modal.drawer').waitFor();
      assert.equal((await list.boundingBox()).width, left.width, area + ' keeps its width under ' + name);
      await page.keyboard.press('Escape');
      await page.waitForFunction((opener) => document.activeElement?.dataset.focus === opener, name);
      assert.ok(await panel.isVisible());
    }
    if (area === 'billing') await capture('billing-push');
    await page.setViewportSize({ width: 390, height: 900 });
    assert.ok(await list.isHidden() && await panel.isVisible(), area + ' uses one mobile surface');
    const frame = panel.locator('.desk-frame');
    assert.deepEqual(await panelEdges(await frame.count() ? frame : panel), sheetEdges);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.setViewportSize({ width: 1440, height: 900 });
    console.log(area + ' 목록/패널 ' + Math.round(left.width) + '/' + Math.round(right.width) + 'px · 두 오버레이 복귀');
  }
}
async function capture(name) {
  const dir = process.env.STAFF_APPEARANCE_IMAGES;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' });
}
async function metricGeometry(group) {
  return group.evaluate((grid) => {
    const cards = [...grid.children];
    const bounds = cards.map((card) => card.getBoundingClientRect());
    const values = cards.map((card) => card.querySelector('strong, dd'));
    return {
      width: Math.round(grid.getBoundingClientRect().width),
      gutter: bounds[1].left - bounds[0].right,
      values: values.map((value, i) => {
        const range = document.createRange();
        range.selectNodeContents(value.firstChild);
        const number = range.getBoundingClientRect();
        const unit = value.querySelector('small')?.getBoundingClientRect();
        return {
          inset: number.left - bounds[i].left,
          bottom: bounds[i].bottom - number.bottom,
          unitGap: unit ? unit.left - number.right : null,
        };
      }),
    };
  });
}
async function checkMetricSpacing() {
  await page.setViewportSize({ width: 1710, height: 980 });
  for (const [area, groupClass] of [['billing', '.finance-metrics'], ['consultations', '.desk-metrics']]) {
    await page.goto(origin + '/s/A/' + area + '/');
    const group = page.locator(groupClass);
    const row = page.locator('.work-list tbody .record-link').first();
    await row.waitFor();
    await group.getByText(/\d/).first().waitFor();
    if (area === 'consultations') await theme('night');
    await page.evaluate(() => document.fonts.ready);
    const before = await metricGeometry(group);
    await row.click();
    const detail = page.locator('[data-split-pane="detail"]');
    await detail.waitFor();
    await waitForSplitLayout(page);
    const open = await metricGeometry(group);
    if (area === 'consultations') await capture('consultation-metrics-panel');
    await detail.getByRole('button', { name: /닫기$/ }).first().click();
    await detail.waitFor({ state: 'hidden' });
    await waitForSplitLayout(page);
    const closed = await metricGeometry(group);
    console.log(area, '지표 목록/상세', JSON.stringify([before, open]));
    assert.ok(open.width < before.width);
    assert.equal(open.gutter, before.gutter, area + ' 카드 사이 간격');
    assert.deepEqual(open.values, before.values, area + ' 카드 기준 숫자·단위 좌표');
    assert.deepEqual(closed, before, area + ' 목록 복귀');
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const group = page.locator('.desk-metrics');
    const metrics = await metricGeometry(group);
    const first = metrics.values[0];
    for (const value of metrics.values) {
      assert.equal(value.bottom, first.bottom, '다른 길이의 제목 아래 숫자 정렬 ' + width);
      assert.ok(Math.abs(value.unitGap - 4) <= 1, '숫자와 단위의 간격 ' + width);
    }
    const missing = group.getByRole('button', { name: /이번 달 미상담 학생/ });
    await missing.click();
    await page.waitForURL((url) => url.searchParams.get('view') === 'missing');
    assert.deepEqual(await metricGeometry(group), metrics, '미상담 학생 선택 ' + width);
    await missing.click();
    await page.waitForURL((url) => !url.search);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
async function checkEditorAlignment() {
  await page.setViewportSize({ width: 1710, height: 980 });
  await page.goto(origin + '/s/A/consultations/');
  await page.locator('.desk-summary .record-link').first().click();
  await button('편집').click();
  await page.getByLabel('상담 제목').waitFor();
  await waitForSplitLayout(page);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1710, 1280, 390, 320]) {
    await page.setViewportSize({ width, height: 980 });
    await checkFormControlAlignment(page.locator('.consult-form'));
    const geometry = await page.locator('.desk-frame').evaluate((frame) => {
      const bounds = (selector) => frame.querySelector(selector).getBoundingClientRect();
      const first = bounds('.consult-fields .consult-label');
      const next = bounds('.consult-fields .consult-label:nth-child(2)');
      return {
        columnGap: first.top === next.top ? next.left - first.right : null,
        startDelta: bounds('.consult-form').left - bounds('.desk-frame-head h2').left,
        endDelta: bounds('.consult-title-input').right - bounds('.desk-frame-head .desk-actions').right,
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    assert.deepEqual(geometry, { columnGap: null, startDelta: 0, endDelta: 0, overflow: 0 }, '상담 정정 ' + width);
  }
  await page.setViewportSize({ width: 1710, height: 980 });
  await waitForSplitLayout(page);
  const sep = page.getByRole('separator', { name: '상세 패널 너비 조절' });
  await sep.click();
  await sep.press('End');
  await page.waitForFunction(
    () => (document.querySelector('[data-split-pane="detail"]')?.getBoundingClientRect().width ?? 0) >= 640,
  );
  await checkFormControlAlignment(page.locator('.consult-form'));
  const expanded = await page.locator('.desk-frame').evaluate((frame) => {
    const bounds = (selector) => frame.querySelector(selector).getBoundingClientRect();
    const first = bounds('.consult-fields .consult-label');
    const next = bounds('.consult-fields .consult-label:nth-child(2)');
    return {
      columnGap: first.top === next.top ? next.left - first.right : null,
      startDelta: bounds('.consult-form').left - bounds('.desk-frame-head h2').left,
      endDelta: bounds('.consult-title-input').right - bounds('.desk-frame-head .desk-actions').right,
      overflow: document.documentElement.scrollWidth - innerWidth,
    };
  });
  assert.deepEqual(expanded, { columnGap: 32, startDelta: 0, endDelta: 0, overflow: 0 }, '상담 정정 확장 패널');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await capture('consultation-editor-alignment');
  await sep.press('Home');
  await page.waitForFunction(() => !document.querySelector('[data-panel-resized="true"]'));
  await page.setViewportSize({ width: 1440, height: 900 });
}
async function checkNavigationHierarchy() {
  await page.goto(origin + '/s/A/work/');
  await page.getByRole('heading', { name: '업무 목록' }).waitFor();
  await checkSidebarMotion();
  await page.locator('.sidebar [data-mode-tab="home"]').click();
  await page.getByRole('heading', { name: '학생', exact: true }).waitFor();
  assert.equal(await page.locator('.sidebar button[data-name="월간 수납 리포트"]').count(), 0);
  const bottomText = await page.locator('.sidebar-bottom').innerText();
  assert.equal(bottomText.includes('학원 A'), false, '사이드바 하단 중복 조직명 제거');
  assert.equal(await page.locator('.sidebar-top [data-focus="notices"]').count(), 1);
  await page.locator('.sidebar .nav-mode-switcher [data-mode-tab="settings"]').waitFor();
  assert.equal(await page.locator('.sidebar .nav-mode-switcher button').count(), 3);
  const tabLabels = () =>
    page.locator('.sidebar .nav-mode-switcher button').evaluateAll((els) =>
      els.map((el) => ({
        tab: el.dataset.modeTab,
        active: el.dataset.active,
        labelVisible: getComputedStyle(el.querySelector('span')).display !== 'none',
      })),
    );
  await page.goto(origin + '/s/A/students/?student=S2');
  await page.getByRole('heading', { name: '서나린', exact: true }).waitFor();
  const studentUrl = page.url();
  const studentHistory = await page.evaluate(() => history.length);
  const homeSwitcherY = (await page.locator('.sidebar .nav-mode-switcher').boundingBox()).y;
  assert.deepEqual(await tabLabels(), [
    { tab: 'home', active: 'true', labelVisible: true },
    { tab: 'chat', active: 'false', labelVisible: false },
    { tab: 'settings', active: 'false', labelVisible: false },
  ]);
  const mode = (name) => page.locator('.sidebar [data-mode-tab="' + name + '"]');
  await mode('home').press('Enter');
  assert.equal(page.url(), studentUrl);
  assert.equal(await page.evaluate(() => history.length), studentHistory);
  await mode('chat').click();
  await page.getByRole('heading', { name: '새 대화', level: 1 }).waitFor();
  await page.locator('.sidebar .chat-nav [aria-current="page"]').waitFor();
  assert.deepEqual(await tabLabels(), [
    { tab: 'home', active: 'false', labelVisible: false },
    { tab: 'chat', active: 'true', labelVisible: true },
    { tab: 'settings', active: 'false', labelVisible: false },
  ]);
  const chatHistory = await page.evaluate(() => history.length);
  await mode('chat').click();
  assert.equal(await page.evaluate(() => history.length), chatHistory);
  await mode('settings').click();
  await page.getByRole('heading', { name: '외부 서비스 연동', level: 1 }).waitFor();
  await page.goBack();
  await page.getByRole('heading', { name: '새 대화', level: 1 }).waitFor();
  await page.reload();
  await mode('home').click();
  await page.getByRole('heading', { name: '서나린', exact: true }).waitFor();
  assert.deepEqual([new URL(page.url()).pathname.replace(/\/$/, ''), new URL(page.url()).search], ['/s/A/students', '?student=S2']);
  await page.locator('.sidebar').getByRole('button', { name: '업무 목록', exact: true }).click();
  await page.getByRole('heading', { name: '업무 목록', exact: true }).waitFor();
  await mode('home').click();
  await page.getByRole('heading', { name: '서나린', exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('student'), 'S2');
  await mode('settings').click();
  await page.getByRole('heading', { name: '외부 서비스 연동', level: 1 }).waitFor();
  assert.equal(await page.locator('.sidebar .settings-back-button').count(), 0);
  assert.equal(await page.locator('.sidebar-top .org-button').isVisible(), true);
  assert.equal(await page.locator('.sidebar-top [data-focus="notices"]').isVisible(), true);
  assert.equal(await page.locator('.sidebar-search .global-trigger').isVisible(), true);
  const settingsSwitcherY = (await page.locator('.sidebar .nav-mode-switcher').boundingBox()).y;
  assert.ok(
    Math.abs(settingsSwitcherY - homeSwitcherY) <= 1,
    '설정 전환 후 모드 스위처 Y 위치 고정: ' + homeSwitcherY + ' vs ' + settingsSwitcherY,
  );
  await capture('settings-integrations');
  const providers = page.getByRole('region', { name: '다른 결제 서비스' });
  assert.equal(await providers.getByRole('link').count(), 0);
  for (const [name, guide, hostname] of [
    ['결제선생', '파트너 계약 안내', 'guide.payssam.kr'],
    ['NHN KCP', '가맹 신청 열기', 'developer.kcp.co.kr'],
    ['KG이니시스', '전자계약 안내', 'www.inicis.com'],
    ['포트원', '전자결제 신청 안내', 'developers.portone.io'],
    ['랠리즈', '수납 서비스 도입 안내', 'www.rallyz.co.kr'],
  ]) {
    const trigger = providers.getByRole('button', { name: `${name} 등록`, exact: true });
    await trigger.click();
    const panel = page.getByRole('dialog', { name: `${name} 등록`, exact: true });
    await panel.getByLabel('등록 이름').waitFor();
    assert.equal(await panel.locator('input').count(), 1);
    const link = panel.getByRole('link', { name: `${name} ${guide} (새 탭)`, exact: true });
    const url = new URL(await link.getAttribute('href'));
    assert.equal(url.protocol, 'https:');
    assert.equal(url.hostname, hostname);
    assert.equal(await link.getAttribute('target'), '_blank');
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    assert.ok(await trigger.evaluate((el) => el === document.activeElement));
  }
  assert.equal(await providers.getByRole('button').count(), 5);
  const providerLogos = providers.locator('img[alt=""]');
  assert.equal(await providerLogos.count(), 5);
  for (const image of await providerLogos.all()) {
    await image.evaluate((img) => img.decode());
    const box = await image.boundingBox();
    assert.deepEqual([box.width, box.height], [28, 28]);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await button('결제선생 등록').click();
  const demoEditor = page.getByRole('dialog', { name: '결제선생 등록', exact: true });
  const demoName = demoEditor.getByLabel('등록 이름');
  await demoName.fill('본원 시연');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await demoEditor.getByRole('button', { name: '등록', exact: true }).click();
  await providers.getByText('시연 등록됨 · 본원 시연').waitFor();
  assert.ok(await button('결제선생 관리').evaluate((el) => el === document.activeElement));
  await page.reload();
  await button('결제선생 관리').click();
  const manage = page.getByRole('dialog', { name: '결제선생 관리', exact: true });
  assert.equal(await manage.getByLabel('등록 이름').inputValue(), '본원 시연');
  await manage.getByLabel('등록 이름').fill('본원 수납 시연');
  await manage.getByRole('button', { name: '저장', exact: true }).click();
  await providers.getByText('시연 등록됨 · 본원 수납 시연').waitFor();
  await page.setViewportSize({ width: 320, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await page.setViewportSize({ width: 1440, height: 900 });
  const switchAcademy = async (from, to) => {
    await button(`${from} 학원 ${from}`).click();
    await page.getByRole('dialog', { name: '조직 전환' }).getByRole('button', { name: new RegExp(`학원 ${to}`) }).click();
    await button(`${to} 학원 ${to}`).waitFor();
    await page.locator('.sidebar .nav-mode-switcher [data-mode-tab="settings"]').click();
  };
  await switchAcademy('A', 'B');
  await button('결제선생 등록').waitFor();
  assert.equal(await providers.getByText('시연 등록됨 · 본원 수납 시연').count(), 0);
  await switchAcademy('B', 'A');
  await providers.getByText('시연 등록됨 · 본원 수납 시연').waitFor();
  console.log('PASS 결제 사업자 5개 등록 패널 · 새로고침/관리 · 학원 A/B 격리 · 1440/390/320px');
  assert.ok(await page.getByRole('region', { name: '메시지', exact: true }).getByRole('link', { name: /NHN Cloud 알림톡 안내/ }).isVisible());
  await button('상점 등록').click();
  const editor = page.getByRole('dialog', { name: '시험 상점 등록' });
  const merchantName = editor.getByLabel('상점 이름');
  await merchantName.fill('시험 상점 초안');
  assert.ok(await page.getByRole('region', { name: '온라인 결제' }).isVisible());
  const billingSettings = page.locator('.settings-nav button[data-name="결제·수납"]');
  await billingSettings.click();
  await button('계속 편집').click();
  assert.equal(await merchantName.inputValue(), '시험 상점 초안');
  assert.ok(await merchantName.evaluate(el => document.activeElement === el));
  await billingSettings.click();
  await button('입력 버리기').click();
  await page.getByRole('heading', { name: '결제·수납', level: 1 }).waitFor();
  await capture('settings-billing');
  await page.locator('.sidebar .nav-mode-switcher [data-mode-tab="home"]').click();
  await page.locator('.sidebar[data-mode="workspace"]').waitFor();
  await page.getByRole('heading', { name: '학생', level: 1 }).waitFor();
  await page.locator('.sidebar').getByRole('button', { name: '업무 목록', exact: true }).click();
  await page.getByRole('heading', { name: '업무 목록' }).waitFor();
}

async function checkSidebarMotion() {
  const shell = page.locator('.shell');
  const sidebar = page.locator('#workspace-sidebar');
  const collapse = button('사이드바 접기');
  const expand = button('사이드바 펼치기');
  const waitForWidth = (value) => page.waitForFunction((width) =>
    document.getElementById('workspace-sidebar').getBoundingClientRect().width === width, value);
  assert.equal(await sidebar.locator('.sidebar-top-actions').getByRole('button', { name: '사이드바 접기' }).count(), 1);
  await waitForWidth(220);
  await collapse.press('Enter');
  await expand.waitFor();
  await page.waitForFunction(() => {
    const width = document.getElementById('workspace-sidebar').getBoundingClientRect().width;
    return width > 48 && width < 220;
  });
  assert.deepEqual(await shell.evaluate((el) => [getComputedStyle(el).transitionDuration, getComputedStyle(el).transitionTimingFunction]), ['0.3s', 'ease']);
  await waitForWidth(48);
  assert.equal(await sidebar.getByRole('button', { name: '사이드바 펼치기' }).count(), 0);
  assert.ok(await expand.evaluate((el) => el === document.activeElement && !!el.closest('.list-heading-line')));
  assert.ok((await expand.boundingBox()).x < (await page.getByRole('heading', { name: '업무 목록' }).boundingBox()).x);
  await page.reload();
  await expand.waitFor();
  await waitForWidth(48);
  await expand.press('Enter');
  await collapse.waitFor();
  assert.ok(await collapse.evaluate((el) => el === document.activeElement));
  await waitForWidth(220);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await collapse.press('Enter');
  await expand.waitFor();
  assert.equal(await shell.evaluate((el) => getComputedStyle(el).transitionProperty), 'none');
  await waitForWidth(48);
  await page.setViewportSize({ width: 390, height: 844 });
  await button('업무 메뉴 열기').waitFor();
  assert.equal(await expand.count(), 0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expand.press('Enter');
  await waitForWidth(220);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => localStorage.removeItem('staff-web-rail-M1'));
  await page.reload();
  await collapse.waitFor();
  console.log('PASS 사이드바 220↔48px·300ms ease · 본문 제목 앞 펼치기 · 포커스·저장·모바일·동작 축소');
}
async function checkSheetGeometry() {
  for (const [label, path] of [
    ['students', '/s/A/students/'],
    ['attendance', '/s/A/attendance/'],
    ['consultations', '/s/A/consultations/'],
    ['billing', '/s/A/billing/'],
    ['files', '/w/A/files/'],
  ]) {
    await page.goto(origin + path);
    await page.locator('.sheet-scroll > table.sheet-table tbody:not(.list-skeleton) tr').first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    const fillerCount = await page.locator('table.sheet-table col.sheet-col-filler').count();
    assert.equal(fillerCount, 1, label + ' filler col');
    for (const width of [1440, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const info = await page.evaluate(() => ({
        docWidth: document.documentElement.scrollWidth,
        heights: [...document.querySelectorAll('table.sheet-table tbody tr')].map((tr) =>
          Math.round(tr.getBoundingClientRect().height),
        ),
      }));
      assert.equal(info.docWidth, width, label + ' overflow @ ' + width);
      assert.ok(info.heights.length > 0 && info.heights.every((h) => h === 34), label + ' 34px row @ ' + width + ': ' + JSON.stringify(info.heights));
    }
  }
  const verifyCheckCol = async (areaLabel, stage) => {
    const geom = await page.evaluate(() => {
      const th = document.querySelector('th.sheet-check-col');
      const td = document.querySelector('tbody td.sheet-check-col');
      const label = td?.querySelector('label.sheet-check-label');
      const input = label?.querySelector('input[type="checkbox"]');
      if (!th || !td || !label || !input) return null;
      const tb = th.getBoundingClientRect();
      const db = td.getBoundingClientRect();
      const lb = label.getBoundingClientRect();
      const ib = input.getBoundingClientRect();
      return {
        thWidth: tb.width,
        tdWidth: db.width,
        labelWidth: lb.width,
        leftGap: ib.left - lb.left,
        rightGap: lb.right - ib.right,
      };
    });
    assert.ok(geom, areaLabel + ' check col present @ ' + stage);
    assert.ok(Math.abs(geom.thWidth - 33) <= 0.5, areaLabel + ' th width @ ' + stage + ': ' + geom.thWidth);
    assert.ok(Math.abs(geom.tdWidth - 33) <= 0.5, areaLabel + ' td width @ ' + stage + ': ' + geom.tdWidth);
    assert.ok(Math.abs(geom.labelWidth - 32) <= 0.5, areaLabel + ' label width @ ' + stage + ': ' + geom.labelWidth);
    assert.ok(Math.abs(geom.leftGap - geom.rightGap) <= 1, areaLabel + ' center @ ' + stage + ': ' + JSON.stringify(geom));
  };
  for (const area of ['consultations', 'billing']) {
    await page.goto(origin + '/s/A/' + area + '/');
    await page.locator('.sheet-scroll > table.sheet-table tbody:not(.list-skeleton) tr').first().waitFor();
    for (const width of [1440, 1200, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await verifyCheckCol(area, width + 'px');
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('.sheet-scroll table tbody .record-link').first().click();
    await page.locator('[data-split-pane="detail"]').waitFor();
    await waitForSplitLayout(page);
    await verifyCheckCol(area, 'split-open');
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + '/s/A/billing/');
  await page.locator('table.sheet-table tbody tr').nth(15).waitFor();
  const checkBottomAnchor = async (tag) => {
    const metrics = await page.evaluate(() => {
      const scroller = document.querySelector('.sheet-scroll');
      scroller.scrollTop = scroller.scrollHeight;
      const sBox = scroller.getBoundingClientRect();
      const fBox = document.querySelector('.sheet-footer').getBoundingClientRect();
      const rows = [...scroller.querySelectorAll('tbody tr')];
      const last = rows.at(-1).getBoundingClientRect();
      return {
        footerGap: Math.abs(fBox.top - sBox.bottom),
        lastRowClearance: sBox.bottom - last.bottom,
        rowCount: rows.length,
      };
    });
    assert.ok(metrics.footerGap <= 1, tag + ' footer gap: ' + JSON.stringify(metrics));
    assert.ok(metrics.lastRowClearance >= 16, tag + ' last row clearance: ' + JSON.stringify(metrics));
  };
  await checkBottomAnchor('billing-full');
  await page.getByRole('searchbox').fill('도여울');
  await page.locator('table.sheet-table tbody tr').first().waitFor();
  await page.waitForFunction(() => document.querySelectorAll('table.sheet-table tbody tr').length < 16);
  await checkBottomAnchor('billing-filtered');
}
async function checkHeaderAlignment() {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const area of ['consultations', 'billing']) {
    await page.goto(origin + '/s/A/' + area + '/');
    const row = page.locator('.work-list tbody .record-link').first();
    await row.waitFor();
    await row.click();
    await page.locator('[data-split-pane="detail"]').waitFor();
    await waitForSplitLayout(page);
    await page.evaluate(() => document.fonts.ready);
    const bars = await page.evaluate(() =>
      ['.sidebar-top', '.page-heading', '.desk-frame-head'].map((sel) => {
        const box = document.querySelector(sel).getBoundingClientRect();
        return { sel, height: Math.round(box.height), bottom: Math.round(box.bottom) };
      }),
    );
    const bottoms = bars.map((b) => b.bottom);
    assert.ok(
      Math.max(...bottoms) - Math.min(...bottoms) <= 1,
      area + ' 3-bar header bottom alignment: ' + JSON.stringify(bars),
    );
  }
}
async function checkPanelResize() {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + '/s/A/billing/');
  const row = page.locator('.work-list tbody .record-link').first();
  await row.waitFor();
  await row.click();
  const list = page.locator('[data-split-pane="list"]');
  const panel = page.locator('[data-split-pane="detail"]');
  await panel.waitFor();
  await waitForSplitLayout(page);
  const sep = page.getByRole('separator', { name: '상세 패널 너비 조절' });
  await sep.waitFor();
  const initialBox = await panel.boundingBox();
  assert.ok(Math.abs(initialBox.width - 440) <= 1, 'initial unified panel width 440: ' + initialBox.width);
  const sepBox = await sep.boundingBox();
  await page.mouse.move(sepBox.x + sepBox.width / 2, sepBox.y + 120);
  await page.mouse.down();
  const grip = await sep.evaluate((el) => {
    const style = getComputedStyle(el, '::after');
    return [el.getBoundingClientRect().width, style.width, style.height];
  });
  assert.deepEqual(grip, [9, '3px', '32px'], '드래그 영역과 보이는 손잡이 크기');
  await page.mouse.move(sepBox.x - 100, sepBox.y + 120, { steps: 6 });
  await page.mouse.up();
  const resizedBox = await panel.boundingBox();
  const leftBox = await list.boundingBox();
  assert.ok(
    resizedBox.width >= initialBox.width + 60 && resizedBox.width <= 680,
    `drag resized panel from ${initialBox.width} to ${resizedBox.width}`,
  );
  assert.ok(Math.abs(leftBox.x + leftBox.width - resizedBox.x) <= 1, '0px gap after drag resize');
  await page.reload();
  await panel.locator('.invoice').waitFor();
  await page.locator('[data-panel-resized="true"]').waitFor();
  await waitForSplitLayout(page);
  const persistedBox = await panel.boundingBox();
  assert.ok(
    Math.abs(persistedBox.width - resizedBox.width) <= 1,
    `custom panel width persisted after reload: ${resizedBox.width} -> ${persistedBox.width}`,
  );
  await page.goto(origin + '/s/A/students/');
  await page.locator('.student-link').first().click();
  await page.locator('[data-panel-resized="true"]').waitFor();
  await waitForSplitLayout(page);
  const studentsBox = await page.locator('[data-split-pane="detail"]').boundingBox();
  assert.ok(
    Math.abs(studentsBox.width - resizedBox.width) <= 1,
    `unified panel width persisted across modules: billing ${resizedBox.width} -> students ${studentsBox.width}`,
  );
  const studentSep = page.getByRole('separator', { name: '상세 패널 너비 조절' });
  await studentSep.click();
  await studentSep.press('ArrowRight');
  await page.waitForFunction(
    (target) => {
      const w = document.querySelector('[data-split-pane="detail"]')?.getBoundingClientRect().width ?? 0;
      return Math.abs(w - target) <= 2;
    },
    resizedBox.width - 20,
  );
  await studentSep.press('Home');
  await page.waitForFunction(() => !document.querySelector('[data-panel-resized="true"]'));
  await page.waitForFunction(
    (w) => Math.abs((document.querySelector('[data-split-pane="detail"]')?.getBoundingClientRect().width ?? 0) - w) <= 1,
    initialBox.width,
  );
  assert.equal(await page.evaluate(() => localStorage.getItem('staff-panel-width')), null);
}
async function checkCoarseSheetGeometry() {
  const touchContext = await browser.newContext({
    storageState: await page.context().storageState(),
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: 'ko-KR',
  });
  try {
    const tp = await touchContext.newPage();
    tp.setDefaultTimeout(10000);
    await tp.goto(origin + '/s/A/billing/');
    const coarse = await tp.evaluate(() => matchMedia('(pointer: coarse)').matches);
    assert.equal(coarse, true, 'touch context enables pointer: coarse');
    for (const path of ['/s/A/billing/', '/s/A/consultations/']) {
      await tp.goto(origin + path);
      await tp.locator('.sheet-scroll > table.sheet-table tbody:not(.list-skeleton) tr').first().waitFor();
      await tp.evaluate(() => document.fonts.ready);
      const geom = await tp.evaluate(() => {
        const th = document.querySelector('th.sheet-check-col');
        const td = document.querySelector('tbody td.sheet-check-col');
        const label = td?.querySelector('label.sheet-check-label');
        const input = label?.querySelector('input[type="checkbox"]');
        const tr = document.querySelector('table.sheet-table tbody tr');
        const tb = th.getBoundingClientRect();
        const db = td.getBoundingClientRect();
        const lb = label.getBoundingClientRect();
        const ib = input.getBoundingClientRect();
        return {
          thWidth: tb.width,
          tdWidth: db.width,
          labelWidth: lb.width,
          labelHeight: lb.height,
          rowHeight: Math.round(tr.getBoundingClientRect().height),
          leftGap: ib.left - lb.left,
          rightGap: lb.right - ib.right,
          docWidth: document.documentElement.scrollWidth,
        };
      });
      assert.ok(Math.abs(geom.thWidth - 45) <= 0.5, path + ' coarse th width: ' + geom.thWidth);
      assert.ok(Math.abs(geom.tdWidth - 45) <= 0.5, path + ' coarse td width: ' + geom.tdWidth);
      assert.ok(geom.labelWidth >= 44 && geom.labelHeight >= 44, path + ' coarse check hit: ' + JSON.stringify(geom));
      assert.ok(Math.abs(geom.leftGap - geom.rightGap) <= 1, path + ' coarse check centered: ' + JSON.stringify(geom));
      assert.ok(Math.abs(geom.rowHeight - 45) <= 1, path + ' coarse row height: ' + geom.rowHeight);
      assert.equal(geom.docWidth, 390, path + ' coarse scrollWidth');
    }
    await tp.goto(origin + '/s/A/settings/?section=billing');
    await tp.getByRole('switch', { name: '전달받은 사람의 한 건 대납 허용' }).waitFor();
    const switchHit = await tp.locator('.staff-switch').first().boundingBox();
    assert.ok(switchHit.height >= 44, 'coarse switch height >= 44: ' + switchHit.height);
    console.log('PASS pointer: coarse 45px 체크박스·45px 시트 행·44px+ Switch · 3단 헤더 정렬 · 패널 드래그/키보드 리사이즈');
  } finally {
    await touchContext.close();
  }
}
try {
  await fixture();
  await checkMetricSpacing();
  await checkEditorAlignment();
  await checkResizeStability();
  await checkNavigationHierarchy();
  await checkSheetGeometry();
  await checkHeaderAlignment();
  await checkPanelResize();
  await checkCoarseSheetGeometry();
  for (const area of ['consultations', 'billing']) {
    await page.goto(origin + '/s/A/' + area + '/');
    const rows = page.locator('main tbody tr');
    await rows.nth(15).waitFor();
    await page.evaluate(() => document.fonts.ready);
    for (const mode of ['light', 'night']) {
      await theme(mode);
      await checkToolbar(area);
      if (area === 'consultations') {
        const buttons = page.locator('.desk-facets .select-trigger, .desk-facets > button');
        assert.equal(await buttons.count(), 4);
        await checkControlEdges(buttons);
      }
      if (area === 'consultations' && mode === 'night') await checkPaletteReplacement();
      const table = page.locator('.work-list table');
      await checkTableCheckboxes(page, table);
      if (area === 'billing' && mode === 'light') {
        await page.emulateMedia({ forcedColors: 'active' });
        await checkTableCheckboxes(page, table);
        await page.emulateMedia({ forcedColors: 'none' });
      }
      if (area === 'billing') await checkContrast(mode);
      for (const width of [1440, 1024, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const geometry = await rows.evaluateAll((items) => {
          const boxes = items.map((el) => el.getBoundingClientRect());
          const footer = document.querySelector('.sheet-footer')?.getBoundingClientRect().height ?? 0;
          return {
            top: boxes[0].top,
            rowHeight: boxes[0].height,
            visible: boxes.filter((b) => b.top >= 0 && b.bottom <= innerHeight - footer).length,
            capacity: Math.floor((innerHeight - boxes[0].top - footer) / boxes[0].height),
            width: document.documentElement.scrollWidth,
          };
        });
        assert.equal(geometry.width, width);
        if (width === 1440) {
          assert.ok(geometry.top <= (area === 'billing' ? 120 : 160), JSON.stringify(geometry));
          assert.ok(geometry.capacity >= 18, JSON.stringify(geometry));
        }
        console.log(area, mode, width, JSON.stringify(geometry));
        if (width === 1440) await capture(area + '-' + mode);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      const first = rows.first();
      const check = first.getByRole('checkbox');
      await check.check();
      await first.locator('.record-link').first().focus();
      await page.keyboard.press('Tab');
      await check.focus();
      assert.ok(await check.evaluate((el) => el.matches(':focus-visible') && el.checked));
      assert.equal(await first.getAttribute('data-selected'), 'true');
      await capture(area + '-' + mode + '-selection');
      if (area === 'billing' && process.env.STAFF_APPEARANCE_IMAGES) {
        await table.locator('thead input').focus();
        const header = await table.locator('thead').boundingBox();
        const second = await rows.nth(1).boundingBox();
        const clip = { x: header.x, y: header.y, width: 340, height: second.y + second.height - header.y };
        await page.screenshot({ path: join(process.env.STAFF_APPEARANCE_IMAGES, 'checkbox-states-' + mode + '.png'), clip });
      }
      await theme(mode === 'light' ? 'night' : 'light');
      assert.ok(await check.isChecked());
      await theme(mode);
      await check.uncheck();
    }
  }
  await page.goto(origin + '/s/A/attendance/');
  await page.locator('.register-link').first().waitFor();
  for (const mode of ['light', 'night']) {
    await theme(mode);
    const calendar = page.locator('.page-heading .calendar-trigger');
    await checkCalendarAlignment(calendar);
    await checkControlEdges(calendar);
    await calendar.press('Enter');
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Escape');
    await capture('attendance-date-' + mode);
  }
  await checkPanels();
  await checkReturn();
  const teacher = await browser.newPage();
  try {
    const auth = await teacher.request.post(origin + '/api/auth/sign-in/email', {
      headers: { origin }, data: { email: 'teacher@academy.example', password: process.env.STAFF_TEACHER_PASSWORD },
    });
    assert.equal(auth.status(), 200);
    await teacher.goto(origin + '/s/A/consultations/');
    await teacher.locator('.desk-summary .record-link').first().click();
    await teacher.getByRole('dialog', { name: '상담 상세' }).getByText('상담 내용').waitFor();
    assert.equal(await teacher.locator('[data-focus="consult-billing"]').count(), 0);
    assert.equal((await teacher.request.get(origin + '/api/school/A/billing?student=S2')).status(), 403);
  } finally {
    await teacher.close();
  }
  console.log('PASS 선택·테마 전환, 상담 연속 조회·학생 원장·원래 행 복귀, 강사 재무 권한');
} finally {
  await browser.close();
  await app.close();
}
