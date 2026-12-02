import assert from 'node:assert/strict';
import { assertFieldFocus, controlImage } from './controls.mjs';

const day = (dialog, key) => dialog.locator('button[data-day="' + key + '"]');
const focusedDay = (page, key) =>
  page.waitForFunction((expected) => document.activeElement?.getAttribute('data-day') === expected, key);
const activate = (page, target) => (page.viewportSize().width < 600 ? target.tap() : target.click());
const seoulToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());

async function withinScreen(page, dialog, trigger, image) {
  await dialog.evaluate((el) => Promise.allSettled(el.getAnimations().map((a) => a.finished)));
  const box = await dialog.boundingBox(),
    button = await trigger.boundingBox();
  const { width, height } = page.viewportSize();
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  if (image) {
    const x = Math.max(0, Math.floor(Math.min(box.x, button.x) - 10));
    const y = Math.max(0, Math.floor(Math.min(box.y, button.y) - 10));
    await controlImage(page, image, {
      x,
      y,
      width: Math.ceil(Math.min(width, Math.max(box.x + box.width, button.x + button.width) + 10) - x),
      height: Math.ceil(Math.min(height, Math.max(box.y + box.height, button.y + button.height) + 10) - y),
    });
  }
}

export async function checkLessonCalendar(page, theme, operator) {
  const field = page.getByRole('button', { name: /^수업일,/ }).and(page.locator(':enabled'));
  const dialog = page.getByRole('dialog', { name: '수업일 달력' });
  await field.waitFor();
  if (!(await field.getAttribute('aria-label')).includes('2026년 11월 25일'))
    await page.goto(new URL('/s/A/attendance/?day=2026-11-25', page.url()).href);
  const before = page.url();
  await field.press('Space');
  await dialog.getByRole('grid', { name: '2026년 11월' }).waitFor();
  await focusedDay(page, '2026-11-25');
  assert.equal(await dialog.locator('button[data-day][tabindex="0"]').count(), 1);
  assert.ok(
    (await day(dialog, '2026-11-25').getAttribute('aria-label')).includes(operator ? '수업 3회' : '수업 2회'),
  );
  assert.equal(await day(dialog, '2026-11-20').isEnabled(), operator);
  assert.equal(await day(dialog, '2026-11-22').isEnabled(), false);
  await withinScreen(page, dialog, field, 'calendar-attendance-' + theme);
  if (page.viewportSize().width < 600) {
    const target = await day(dialog, '2026-11-09').boundingBox();
    assert.ok(target.width >= 44 && target.height >= 44);
  }
  await page.keyboard.press('ArrowLeft');
  await focusedDay(page, '2026-11-24');
  await page.keyboard.press('Enter');
  assert.equal(await dialog.isVisible(), true);
  assert.equal(page.url(), before);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await field.evaluate((el) => el === document.activeElement), true);
  await assertFieldFocus(field);

  await activate(page, field);
  await activate(page, day(dialog, '2026-11-09'));
  await page.waitForFunction(() => new URL(location.href).searchParams.get('day') === '2026-11-09');
  assert.equal(new URL(page.url()).searchParams.get('lesson'), null);
  await page.getByRole('button', { name: /16:00.*독해 기초/ }).waitFor();
  await activate(page, field);
  await activate(page, day(dialog, '2026-11-25'));
  await page.waitForFunction(() => new URL(location.href).searchParams.get('day') === '2026-11-25');
  assert.equal(await field.evaluate((el) => el === document.activeElement), true);
}

export async function checkGuardianCalendar(context, origin) {
  const page = await context.newPage();
  try {
    await page.goto(origin + '/s/A/students/?student=S1');
    const field = page.getByRole('button', { name: /^보호자 기준일,/ });
    const dialog = page.getByRole('dialog', { name: '보호자 기준일 달력' });
    const input = dialog.getByRole('textbox', { name: '보호자 기준일 직접 입력' });
    const guardian = page.getByText('보호가람', { exact: true });
    await field.waitFor();
    const queries = [];
    page.on('request', (req) => {
      const url = new URL(req.url());
      if (url.pathname.endsWith('/students/S1')) queries.push(url.searchParams.get('asOf'));
    });
    await field.tap();
    await input.fill('2026-02-30');
    await input.press('Enter');
    await dialog.getByRole('alert').waitFor();
    assert.match(await dialog.getByRole('alert').innerText(), /20260228/);
    assert.equal(await input.getAttribute('aria-invalid'), 'true');
    assert.deepEqual(queries, []);
    await input.fill('20240229');
    await input.press('Enter');
    await page.getByText('이 날짜에 유효한 보호자 관계가 없습니다.').waitFor();
    assert.equal(await field.evaluate((el) => el === document.activeElement), true);
    await field.tap();
    await focusedDay(page, '2024-02-29');
    await page.keyboard.press('Shift+PageDown');
    await focusedDay(page, '2025-02-28');
    await page.keyboard.press('Home');
    await focusedDay(page, '2025-02-23');
    await page.keyboard.press('End');
    await focusedDay(page, '2025-03-01');
    await page.keyboard.press('Escape');
    assert.equal(await field.getAttribute('aria-label'), '보호자 기준일, 2024년 2월 29일 목요일');
    assert.deepEqual(queries, ['2024-02-29']);

    await field.tap();
    await input.fill('2026-11-14');
    await dialog.getByRole('button', { name: '적용', exact: true }).tap();
    await guardian.waitFor();
    await field.tap();
    await withinScreen(page, dialog, field, 'calendar-guardian-light');
    await day(dialog, '2026-11-15').tap();
    await page.getByText('보호나린', { exact: true }).waitFor();
    assert.equal(await guardian.count(), 0);
    await field.tap();
    await dialog.getByRole('button', { name: '오늘', exact: true }).tap();
    assert.match(await field.getAttribute('aria-label'), new RegExp(seoulToday().split('-')[0] + '년'));
    await field.tap();
    await focusedDay(page, seoulToday());
    await page.mouse.click(1, 1);
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await field.evaluate((el) => el === document.activeElement), true);
  } finally {
    await page.close();
  }
}

export async function checkCalendarBoundary(context, origin) {
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(origin + '/s/A/attendance/?day=2026-10-13');
    const field = page.getByRole('button', { name: /^수업일,/ });
    const dialog = page.getByRole('dialog', { name: '수업일 달력' });
    await page.getByText('이 날짜에 조회할 수업이 없습니다', { exact: true }).waitFor();
    await field.tap();
    await dialog.getByText('이달에 조회할 수업이 없습니다', { exact: true }).waitFor();
    await withinScreen(page, dialog, field);
    assert.equal(await dialog.evaluate((el) => getComputedStyle(el).animationName), 'none');
    const box = await day(dialog, '2026-10-13').boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44);
    await dialog.getByRole('button', { name: '다음 수업 월' }).tap();
    await day(dialog, '2026-11-09').tap();
    await page.getByRole('button', { name: /16:00.*독해 기초/ }).tap();
    await page.getByRole('heading', { name: '독해 기초' }).waitFor();
    const deep = new URL(page.url());
    await field.tap();
    await day(dialog, '2026-11-09').tap();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(page.url(), deep.href);
    deep.searchParams.set('day', '2026-11-12');
    await page.goto(deep.href);
    await page.waitForFunction(() => new URL(location.href).searchParams.get('day') === '2026-11-09');
    await page.getByRole('heading', { name: '독해 기초' }).waitFor();
    assert.match(await field.getAttribute('aria-label'), /11월 9일/);
    await page.route('**/api/school/A/lesson-days', (r) => r.fulfill({ status: 503, json: {} }), { times: 1 });
    await page.goto(origin + '/s/A/attendance/?day=2026-10-13');
    await page.getByText('수업 조회에 실패했습니다', { exact: true }).waitFor();
    assert.ok(await field.isVisible());
    assert.ok(await field.isDisabled());
    assert.equal(await page.getByText('이 날짜에 조회할 수업이 없습니다', { exact: true }).count(), 0);
    await page.getByRole('button', { name: '다시 시도', exact: true }).tap();
    await page.getByText('이 날짜에 조회할 수업이 없습니다', { exact: true }).waitFor();
    assert.ok(await field.isEnabled());
  } finally {
    await page.close();
  }
}
