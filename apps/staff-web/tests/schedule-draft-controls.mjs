import assert from 'node:assert/strict';

export async function keepScheduleDraft(page, subject, field, draft, leave) {
  await field.fill(draft);
  if (leave) await leave();
  else await page.keyboard.press('Escape');
  const prompt = page.getByRole('dialog', { name: '저장하지 않은 변경사항' });
  await prompt.waitFor();
  await prompt.getByText('나가면 ' + subject + ' 내용이 사라집니다.', { exact: true }).waitFor();
  const keep = prompt.getByRole('button', { name: '계속 작성', exact: true });
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === '계속 작성');
  const appearance = await keep.evaluate((el) => {
    const css = getComputedStyle(el);
    const sample = document.createElement('span');
    sample.style.backgroundColor = 'var(--primary)';
    el.parentElement.append(sample);
    const neutral = getComputedStyle(sample).backgroundColor;
    sample.remove();
    return {neutral, filled:css.backgroundColor, ring:css.outlineStyle, width:css.outlineWidth};
  });
  assert.equal(appearance.filled, appearance.neutral);
  assert.equal(appearance.ring, 'solid');
  assert.equal(appearance.width, '1px');
  const box = await prompt.boundingBox(), viewport = page.viewportSize();
  if (viewport) assert.ok(box && box.x >= 0 && box.x + box.width <= viewport.width);
  await keep.press('Enter');
  await prompt.waitFor({state:'hidden'});
  await page.waitForFunction((value) => document.activeElement?.value === value, draft);
  assert.equal(await field.inputValue(), draft);
}
