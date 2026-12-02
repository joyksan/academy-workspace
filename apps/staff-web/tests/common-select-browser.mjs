import assert from 'node:assert/strict';
import { controlImage, useCompatibilitySelect } from './controls.mjs';

async function center(select) {
  return select.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const arrow = el.parentElement.querySelector('.select-chevron').getBoundingClientRect();
    const rendered = el.matches('button') ? el.querySelector('span')?.getBoundingClientRect() : null;
    return {
      delta: (box.top + box.bottom - arrow.top - arrow.bottom) / 2,
      labelDelta: rendered ? (box.top + box.bottom - rendered.top - rendered.bottom) / 2 : 0,
      center: getComputedStyle(el).alignItems,
      font: getComputedStyle(el).fontSize,
      padding: parseFloat(getComputedStyle(el).paddingInlineStart),
      tag: el.tagName,
    };
  });
}

export async function checkCommonSelectAlignment({ manager: page, origin }) {
  await useCompatibilitySelect(page.context());
  await page.goto(origin + '/s/A/consultations/');
  await page.getByRole('heading', { name: '상담', exact: true }).waitFor();
  const controls = ['상담 업무 선택', '상담 유형 필터', '후속 조치 필터'].map((name) =>
    page.getByRole('combobox', { name, exact: true }));
  const tag = process.env.STAFF_TEST_SELECT === 'fallback' ? 'BUTTON' : 'SELECT';
  for (const c of controls) {
    await c.waitFor();
    await page.waitForFunction(({ label, tag }) =>
      [...document.querySelectorAll('.staff-select .select-trigger')].some((el) => el.getAttribute('aria-label') === label && el.tagName === tag),
      { label: await c.getAttribute('aria-label'), tag });
    const values = await center(c);
    assert.equal(values.tag, tag);
    assert.equal(values.center, 'center');
    assert.ok(Math.abs(values.delta) <= 1);
    assert.ok(Math.abs(values.labelDelta) <= 1);
    assert.ok(values.padding > 0 && values.padding <= 14);
  }
  const work = await controls[0].boundingBox();
  const follow = await controls[2].boundingBox();
  if (work && follow && follow.x + follow.width > work.x) await controlImage(page,
    'consult-shared-select-' + (process.env.STAFF_TEST_SELECT || 'native'),
    { x: Math.floor(work.x), y: Math.floor(Math.min(work.y, follow.y)), width: Math.ceil(follow.x + follow.width - work.x),
      height: Math.ceil(Math.max(work.y + work.height, follow.y + follow.height) - Math.min(work.y, follow.y)) });
  await page.goto(origin + '/s/A/inventory/');
  const stock = page.getByRole('combobox', { name: '재고 보관 위치', exact: true });
  await stock.waitFor();
  const values = await center(stock);
  assert.equal(values.center, 'center');
  assert.ok(Math.abs(values.delta) <= 1 && values.padding <= 14);
}
