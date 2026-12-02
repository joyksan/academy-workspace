import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

export const waitForSplitLayout = (page) =>
  page.waitForFunction(() => !document.querySelector('[data-split-motion],[data-split-fallback]'));

export async function checkCalendarAlignment(calendar) {
  const geometry = await calendar.evaluate((button) => {
    const icon = button.querySelector('svg').getBoundingClientRect();
    const label = button.querySelector('span');
    const value = label.getBoundingClientRect();
    const arrow = button.querySelector('.calendar-chevron').getBoundingClientRect();
    return {
      valueGap: value.left - icon.right,
      arrowInset: button.getBoundingClientRect().right - arrow.right,
      centerDelta: (icon.top + icon.bottom - value.top - value.bottom) / 2,
      textFits: label.scrollWidth <= value.width + 1,
    };
  });
  assert.equal(geometry.valueGap, 8, '날짜 아이콘과 값 사이');
  assert.ok(geometry.arrowInset >= 12 && geometry.arrowInset <= 13);
  assert.ok(Math.abs(geometry.centerDelta) <= 1 && geometry.textFits, '날짜 값과 아이콘 중앙 정렬');
}

export async function checkFormControlAlignment(form) {
  const geometry = await form.evaluate((node) => {
    const bounds = (selector) => node.querySelector(selector).getBoundingClientRect();
    const title = bounds('input:not([type="hidden"])');
    const select = bounds('.select-trigger');
    const date = bounds('.calendar-trigger');
    return {
      heights: [title.height, select.height, date.height],
      starts: [title.left, date.left],
      touchSize: matchMedia('(pointer: coarse)').matches,
    };
  });
  const height = geometry.touchSize ? 44 : 32;
  assert.deepEqual(geometry.heights, [height, height, height], '한 줄 입력·선택·날짜 높이');
  assert.equal(geometry.starts[0], geometry.starts[1], '한 열의 입력 시작선');
  const select = form.locator('.staff-select').first();
  await select.scrollIntoViewIfNeeded();
  const hit = await select.evaluate((el) => {
    const trigger = el.querySelector('.select-trigger');
    const box = trigger.getBoundingClientRect();
    const icon = el.querySelector('.select-chevron').getBoundingClientRect();
    const target = document.elementFromPoint(icon.left + icon.width / 2, icon.top + icon.height / 2);
    return icon.left >= box.left && icon.right <= box.right && trigger.contains(target);
  });
  assert.ok(hit, '선택기 꺾쇠가 클릭 가능한 테두리 안에 있어야 한다');
  await checkCalendarAlignment(form.locator('.calendar-trigger').first());
}

export async function useCompatibilitySelect(context) {
  if (process.env.STAFF_TEST_SELECT !== 'fallback') return;
  await context.addInitScript(() => {
    const supports = CSS.supports.bind(CSS);
    CSS.supports = (...args) =>
      args.some((arg) => String(arg).includes('base-select')) ? false : supports(...args);
  });
}

export async function controlImage(page, name, clip) {
  if (!process.env.STAFF_CONTROL_IMAGES) return;
  mkdirSync(process.env.STAFF_CONTROL_IMAGES, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((item) => item.effect?.getTiming().iterations !== Infinity)
        .map((item) => item.finished),
    );
    await new Promise(requestAnimationFrame);
  });
  await page.screenshot({ path: process.env.STAFF_CONTROL_IMAGES + '/' + name + '.png', clip });
}

// Safari's default macOS keyboard setting uses Option-Tab to visit every control.
export function allControlsTab(page) {
  const macWebKit = process.platform === 'darwin' && page.context().browser().browserType().name() === 'webkit';
  return macWebKit ? 'Alt+Tab' : 'Tab';
}

export async function checkTableCheckboxes(page, table) {
  await waitForSplitLayout(page);
  const tab = allControlsTab(page);
  const all = table.locator('thead').getByRole('checkbox');
  const first = table.locator('tbody').getByRole('checkbox').first();
  const header = table.locator('thead');
  const controls = await header.locator('button,[role="separator"]').count();
  const tabToCheckbox = async (key, target) => {
    for (let step = 0; step <= controls; step++) {
      await page.keyboard.press(key);
      if (await target.evaluate((el) => el === document.activeElement)) return;
      assert.ok(await header.evaluate((el) => el.contains(document.activeElement)),
        'Only column header controls may be between the header and first row checkboxes');
    }
    assert.fail('Checkbox was not reached in the table keyboard order');
  };
  const read = (checkbox) => checkbox.evaluate((el) => {
    const style = getComputedStyle(el);
    const mark = getComputedStyle(el, '::before');
    return { border: style.borderTopColor, width: style.borderTopWidth, outline: style.outlineStyle,
      shadow: style.boxShadow, fill: style.backgroundColor, foreground: style.color,
      mark: mark.content, markWidth: mark.width, mixed: el.indeterminate, checked: el.checked };
  });
  await first.focus();
  const idle = await read(all);
  const bounds = await all.boundingBox();
  const hit = await all.locator('..').boundingBox();
  const minHit = await page.evaluate(() =>
    matchMedia('(pointer: coarse)').matches ? 44 : 31,
  );
  assert.ok(hit.width >= minHit && hit.height >= minHit, JSON.stringify(hit));
  await tabToCheckbox('Shift+' + tab, all);
  assert.ok(await all.evaluate((el) => el.matches(':focus-visible')));
  const focused = await read(all);
  assert.notEqual(focused.border, idle.border);
  assert.equal(focused.mark, 'none');
  assert.equal(focused.width, '1px');
  assert.equal(focused.outline, 'none');
  assert.equal(focused.shadow, 'none');
  assert.deepEqual(await all.boundingBox(), bounds);
  await tabToCheckbox(tab, first);
  assert.ok(await first.evaluate((el) => el.matches(':focus-visible')));
  await page.keyboard.press('Space');
  const selected = await read(first);
  assert.ok(selected.checked && selected.mark !== 'none' && selected.fill !== selected.foreground);
  assert.equal(selected.fill, focused.border);
  await tabToCheckbox('Shift+' + tab, all);
  const mixed = await read(all);
  assert.ok(mixed.mixed && mixed.mark !== 'none' && mixed.markWidth !== selected.markWidth);
  assert.equal(mixed.fill, focused.border);
  await page.keyboard.press('Space');
  assert.ok(await all.isChecked());
  assert.equal(await table.locator('tbody input:not(:checked)').count(), 0);
  await page.keyboard.press('Space');
  assert.equal(await table.locator('input:checked, input:indeterminate').count(), 0);
  assert.deepEqual(await all.boundingBox(), bounds);
}

export function rowBounds(page) {
  return page.locator('.mark-row').evaluateAll((rows) =>
    rows.map((row) => {
      const { top, height } = row.getBoundingClientRect();
      return [top - row.parentElement.getBoundingClientRect().top, height];
    }),
  );
}

export async function assertFieldFocus(field, surface = field) {
  assert.ok(await field.evaluate((el) => el === document.activeElement && el.matches(':focus-visible')));
  const ring = await surface.evaluate((el) => {
    const css = getComputedStyle(el);
    function luminance(color) {
      const [r, g, b] = color
        .match(/[\d.]+/g)
        .slice(0, 3)
        .map((c) => {
          const v = Number(c) / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const outline = !['none', 'hidden'].includes(css.outlineStyle) && parseFloat(css.outlineWidth) > 0;
    const insetSpread = css.boxShadow.includes('inset')
      ? Number([...css.boxShadow.matchAll(/(-?[\d.]+)px/g)].at(-1)?.[1] ?? 0)
      : 0;
    const a = luminance(outline ? css.outlineColor : css.borderTopColor),
      b = luminance(css.backgroundColor);
    return {
      stroke: outline ? parseFloat(css.outlineWidth) : parseFloat(css.borderTopWidth) + insetSpread,
      protrusion: outline ? parseFloat(css.outlineWidth) + parseFloat(css.outlineOffset) : 0,
      contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
    };
  });
  assert.ok(ring.stroke === 1 && ring.protrusion === 0, JSON.stringify(ring));
  assert.ok(ring.contrast >= 3, JSON.stringify(ring));
}

export const toast = (page) => page.locator('.toast-region [data-visible="true"]');

export async function checkRepeatedSaves(page) {
  const first = page.locator('.mark-row').filter({ hasText: 'S5' });
  const original = await rowBounds(page);
  async function setMark(label, loseResponse = false) {
    await first.getByRole('button', { name: /출결 (입력|.+ 정정)/ }).click();
    await first.getByRole('radio', { name: label, exact: true }).check();
    const save = first.getByRole('button', { name: /출결 저장/ });
    if (loseResponse) {
      let submitted;
      await page.route(
        '**/attendance/S5',
        async (route) => {
          submitted = route.request().postDataJSON();
          assert.equal((await route.fetch()).status(), 200);
          await route.abort('failed');
        },
        { times: 1 },
      );
      await save.click();
      await page.getByText(/저장 결과를 확인하지 못했습니다/).waitFor();
      await page.getByRole('heading', { name: '독해 기초', exact: true }).click();
      await save.waitFor({ state: 'hidden' });
      await first.locator('.mark-cell-button').click();
      assert.equal(await first.getByRole('radio', { name: label, exact: true }).isChecked(), true);
      const replay = page.waitForRequest(
        (req) => req.method() === 'PUT' && req.url().endsWith('/attendance/S5'),
      );
      await save.click();
      assert.deepEqual((await replay).postDataJSON(), submitted);
    } else {
      await save.click();
    }
    await toast(page)
      .filter({ hasText: '서가람(S5) · ' + label + ' 기록을 저장했습니다.' })
      .waitFor();
    assert.deepEqual(await rowBounds(page), original);
  }
  await setMark('출석', true);
  // At the first receipt's deadline, the second receipt should still be visible.
  await setMark('지각');
  await new Promise((resolve) => setTimeout(resolve, 2400));
  await setMark('결석');
  const lastSaveTime = performance.now();
  await new Promise((resolve) => setTimeout(resolve, 2400));
  assert.ok(await toast(page).isVisible());
  assert.equal(await toast(page).count(), 1);
  assert.deepEqual(await rowBounds(page), original);
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, 3700 - (performance.now() - lastSaveTime))));
  assert.ok(await toast(page).isVisible());
  await page.locator('.save-toast').waitFor({ state: 'hidden', timeout: 1500 });
  const visibleMs = Math.round(performance.now() - lastSaveTime);
  assert.ok(visibleMs >= 3800 && visibleMs < 5200, `Last attendance receipt closed after ${visibleMs}ms`);
  assert.equal(
    await page.locator('[data-student-cell="S5"]').evaluate((e) => e === document.activeElement),
    true,
  );
  assert.deepEqual(await rowBounds(page), original);
}

export async function checkDialogMotion(page, title, open) {
  await open();
  const dialog = page.getByRole('dialog', { name: title, exact: true });
  const drawer = await dialog.evaluate((d) => d.classList.contains('drawer'));
  await dialog.evaluate(async (d) => {
    await Promise.allSettled(d.getAnimations().map((animation) => animation.finished));
  });
  const enter = await dialog.evaluate((d, slides) => {
    const style = getComputedStyle(d);
    return slides ? style.transitionDuration : style.animationDuration;
  }, drawer);
  assert.equal(enter, drawer ? '0.24s' : '0.15s');
  await dialog.evaluate((d, slides) => {
    window.staffTestExit = null;
    const type = slides ? 'transitionend' : 'animationend';
    const record = (event) => {
      if (event.target !== d) return;
      if (slides ? event.propertyName !== 'transform' : event.animationName !== 'staff-layer-out') return;
      window.staffTestExit = { seconds: event.elapsedTime, modal: d.open, inert: d.inert };
      d.removeEventListener(type, record);
    };
    d.addEventListener(type, record);
  }, drawer);
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    () => window.staffTestExit && !document.querySelector('dialog[open],dialog[data-state=exiting]'),
  );
  const exit = await page.evaluate(() => window.staffTestExit);
  assert.ok(Math.abs(exit.seconds - (drawer ? 0.15 : 0.11)) < 0.002);
  assert.equal(exit.modal, false);
  assert.equal(exit.inert, true);
}

export async function checkSortAndAccount(browser, origin) {
  const context = await browser.newContext({ locale: 'ko-KR' });
  await useCompatibilitySelect(context);
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(origin + '/w/A/files/');
    const sort = page.getByRole('combobox', { name: '자료 정렬' });
    if (process.env.STAFF_TEST_SELECT === 'fallback')
      await page.waitForSelector('button[aria-label="자료 정렬"]');
    const clearance = await sort.evaluate((field) => {
      const arrow = field.parentElement.querySelector('.select-chevron').getBoundingClientRect();
      return [
        field.getBoundingClientRect().right - arrow.right,
        arrow.width,
        parseFloat(getComputedStyle(field).paddingInlineEnd),
      ];
    });
    assert.deepEqual(clearance, [12, 16, 36]);
    await sort.click();
    const menuColor = await page.locator('.select-trigger[aria-label="자료 정렬"]').evaluate((field) => {
      const popup = document.querySelector('.select-menu');
      const style = popup ? getComputedStyle(popup) : getComputedStyle(field, '::picker(select)');
      const rgb = getComputedStyle(field)
        .getPropertyValue('--raised')
        .trim()
        .match(/\w\w/g)
        .map((n) => parseInt(n, 16));
      return [style.backgroundColor, 'rgb(' + rgb.join(', ') + ')'];
    });
    assert.equal(menuColor[0], menuColor[1]);
    await page.getByRole('option', { name: '최근 수정순' }).click();
    await page.waitForFunction(() => new URL(location.href).searchParams.get('sort') === 'newest');
    await page.getByRole('button', { name: '내 프로필', exact: true }).click();
    const profile = page.getByRole('dialog', { name: '내 프로필' });
    await profile.getByText('가명 시나리오', { exact: true }).click();
    const account = profile.getByRole('combobox', { name: '시안 계정' });
    await account.click();
    await page.getByRole('option', { name: /한도윤/ }).waitFor();
    await page.keyboard.press('Escape');
    await account.waitFor();
    await account.press('Space');
    await page.getByRole('option', { name: /한도윤/ }).click();
    await page.getByRole('heading', { name: '업무 목록', exact: true }).waitFor();
    await page.getByRole('button', { name: '내 프로필', exact: true }).click();
    await profile.getByText('한도윤', { exact: true }).waitFor();
  } finally {
    await context.close();
  }
}

export async function chooseStaffSelect(page, trigger, value, label) {
  if (process.env.STAFF_TEST_SELECT === 'fallback') {
    await trigger.and(page.locator('button')).waitFor();
  }
  await trigger.waitFor();
  if (await trigger.evaluate((el) => el.tagName === 'SELECT')) {
    await trigger.selectOption(value);
  } else {
    await trigger.click();
    await page.getByRole('option', { name: label, exact: true }).click();
  }
}


export async function exerciseOpenStaffSelect(page, field, value, label) {
  const fallback = process.env.STAFF_TEST_SELECT === 'fallback';
  if (fallback) await field.and(page.locator('button')).waitFor();
  const opened = fallback ? page.getByRole('listbox') : field.and(page.locator('select:open'));
  const picked = () => field.evaluate((el) => el.tagName === 'SELECT' ? el.value : el.textContent.trim());
  await field.click();
  await opened.waitFor();
  await page.getByRole('option', { name: label, exact: true }).click();
  await opened.waitFor({ state: 'hidden' });
  assert.equal(await picked(), fallback ? label : value);
  await field.press('Space');
  await opened.waitFor();
  await page.keyboard.press('Escape');
  await opened.waitFor({ state: 'hidden' });
  assert.ok(await field.evaluate((el) => document.activeElement === el));
  assert.equal(await picked(), fallback ? label : value);
}
