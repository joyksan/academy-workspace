import assert from 'node:assert/strict';
import { keepScheduleDraft } from './schedule-draft-controls.mjs';
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function select(page, form, label, value, name) {
  const control = form.getByRole('combobox', { name: label, exact: true });
  if (await control.evaluate((node) => node.tagName === 'SELECT'))
    await control.selectOption(value);
  else {
    await control.click();
    await page.getByRole('option', { name }).click();
  }
}
async function date(page, form, label, value) {
  await form.getByRole('button', { name: new RegExp('^' + label) }).click();
  const direct = page.getByRole('textbox', { name: label + ' 직접 입력' });
  await direct.fill(value);
  await direct.press('Enter');
}
export async function checkScheduleSeries({ manager: page, origin }) {
  const from = '2027-03-09',
    end = '2027-03-23';
  await page.goto(origin + '/s/A/attendance/?section=schedule&day=' + from);
  await button(page, '학기·특강 편성').click();
  const form = page.getByRole('dialog').first();
  const days=form.getByRole('group',{name:'수업 요일'});
  await days.waitFor();
  for (const width of [1440,320]) {
    await page.setViewportSize({width,height:900});
    const geometry=await days.locator('.schedule-weekday-face').evaluateAll((els)=>els.map(el=>{
      const b=el.getBoundingClientRect();
      return {left:b.left,right:b.right,top:b.top,width:b.width,height:b.height};
    }));
    assert.equal(geometry.length,7);
    for (const [i,box] of geometry.entries()) {
      assert.ok(box.height>=44 && box.width>=24 && Math.abs(box.top-geometry[0].top)<1 && box.right<=width+1);
      if (i) assert.ok(box.left>=geometry[i-1].right+2);
    }
    const dates = await form.locator('.schedule-period-field').evaluateAll((fields) =>
      fields.map((field) => {
        const label = field.querySelector('label');
        const control = field.querySelector('button');
        const l = label.getBoundingClientRect();
        const c = control.getBoundingClientRect();
        return {
          gap: c.top - l.bottom, start: c.left - l.left,
          top: l.top, left: l.left, width: c.width, right: c.right, linked: label.control === control,
        };
      }),
    );
    assert.equal(dates.length, 2);
    assert.ok(dates.every((d) => d.linked && Math.abs(d.gap - 6) < 1 && Math.abs(d.start) < 1 && d.right <= width));
    assert.ok(Math.abs(dates[0].width - dates[1].width) < 1);
    if (width === 1440) assert.ok(dates[0].top === dates[1].top && dates[0].right < dates[1].left);
    else assert.ok(dates[0].top < dates[1].top && dates[0].left === dates[1].left);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  }
  const monday=days.getByRole('checkbox',{name:'월요일',exact:true});
  const tuesday=days.getByRole('checkbox',{name:'화요일',exact:true});
  assert.ok(await tuesday.isChecked());
  await monday.focus();
  await page.keyboard.press('Space');
  assert.ok(await monday.isChecked());
  assert.ok(await tuesday.isChecked());
  await page.keyboard.press('Space');
  assert.ok(!(await monday.isChecked()));
  await page.setViewportSize({width:1440,height:900});
  const draftName = form.getByLabel('학기·특강 이름');
  const discard = page.getByRole('dialog', { name: '저장하지 않은 변경사항' });
  await draftName.fill('가명 편성 초안');
  await page.setViewportSize({width:320,height:900});
  await page.keyboard.press('Escape');
  await discard.waitFor();
  const keep = button(discard, '계속 작성');
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === '계속 작성');
  const bounds = await discard.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320);
  await page.mouse.click(4, 4);
  assert.ok(await discard.isVisible());
  await keep.click();
  await discard.waitFor({state:'hidden'});
  await page.waitForFunction(() => document.activeElement?.value === '가명 편성 초안');
  await page.keyboard.press('Escape');
  await discard.waitFor();
  await page.keyboard.press('Escape');
  await discard.waitFor({state:'hidden'});
  await page.waitForFunction(() => document.activeElement?.value === '가명 편성 초안');
  await page.keyboard.press('Escape');
  await button(discard, '버리고 나가기').click();
  await form.waitFor({state:'hidden'});
  const openSeries = button(page, '학기·특강 편성');
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === '학기·특강 편성');
  await openSeries.click();
  assert.equal(await draftName.inputValue(), '');
  await page.setViewportSize({width:1440,height:900});
  await form.getByLabel('학기·특강 이름').fill('가명 봄 특강');
  await select(page, form, '편성 구분', 'special', '특강');
  await select(page, form, '수업 반', 'C1', /독해 기초/);
  await select(page, form, '담당 강사', 'T1', /한도윤/);
  await form.getByLabel('시작 시각').fill('08:00');
  await form.getByLabel('종료 시각').fill('08:45');
  await form.getByLabel('강의실').fill('가명 특강실');
  const startControl = form.getByRole('button', { name: /^개강일,/ });
  await form.locator('.schedule-period-field label').filter({ hasText: '개강일' }).click();
  const startCalendar = page.getByRole('dialog', { name: '개강일 달력' });
  await startCalendar.waitFor();
  await page.keyboard.press('Escape');
  await startCalendar.waitFor({ state: 'hidden' });
  await page.waitForFunction((id) => document.activeElement?.id === id, await startControl.getAttribute('id'));
  await date(page, form, '종강일', end);
  const endControl = form.getByRole('button', { name: /^종강일,/ });
  await page.waitForFunction((id) => document.activeElement?.id === id, await endControl.getAttribute('id'));
  await days.getByRole('checkbox', {name:'목요일',exact:true}).check();
  await form.getByLabel('편성 사유').fill('봄 학기 개설');
  await button(form, '날짜별 편성 검토').click();
  await form.getByRole('checkbox', { name: '2027-03-16 편성' }).uncheck();
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes('/series/commands/') && r.request().method() === 'PUT',
    ),
    button(form, '일괄 편성 저장').click(),
  ]);
  assert.equal(response.status(), 200);
  const { lessons } = await response.json();
  assert.deepEqual(
    lessons.map((l) => l.day),
    [from, '2027-03-11', '2027-03-18', end],
  );
  await page.locator('[data-focus="schedule-row-' + lessons[0].id + '"]').click();
  await button(form, '휴강·대체 처리').click();
  await select(page, form, '회차 처리', 'replace', '대체 회차 편성');
  await form.getByLabel('강의실').fill('대체 특강실');
  await keepScheduleDraft(page, '휴강·대체 처리', form.getByLabel('처리 사유'), '강의실 변경');
  const [replacement] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes('/dispositions/') && r.request().method() === 'PUT',
    ),
    button(form, '대체 편성 저장').click(),
  ]);
  assert.equal(replacement.status(), 200);
  const result = await replacement.json();
  await page.locator('[data-focus="schedule-row-' + lessons[0].id + '"]').click();
  assert.match(await form.getByLabel('휴강 기록').innerText(), /강의실 변경/);
  await form.getByRole('button', { name: /대체 회차 열기/ }).click();
  await form.getByRole('button', { name: /원 회차 열기/ }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('record'), result.replacement.id);
}
