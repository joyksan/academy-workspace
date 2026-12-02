import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const button = (page, name) => page.getByRole('button', { name, exact: true });

async function select(page, form, label, value, optionName) {
  const control = form.getByRole('combobox', { name: label, exact: true });
  if (await control.evaluate((node) => node.tagName === 'SELECT'))
    await control.selectOption(value);
  else {
    await control.click();
    await page.getByRole('option', { name: optionName }).click();
  }
}

async function expectReturnedRow(page, name) {
  try {
    await button(page, name).and(page.locator(':focus')).waitFor();
  } catch (error) {
    const state = await page.evaluate(() => ({
      path: location.pathname + location.search,
      focus: document.activeElement?.getAttribute('data-focus') || document.activeElement?.tagName,
      dialogs: [...document.querySelectorAll('[role="dialog"]')].map((el) => el.getAttribute('aria-label')),
      messages: [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent),
    }));
    throw new Error('보강 저장 뒤 행 복귀 ' + JSON.stringify(state), { cause: error });
  }
}

export async function checkMakeup({ manager: page, teacher, origin }) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const area = origin + '/s/A/attendance/';
  const api = origin + '/api/school/A';
  const source = 'C1-20261125';
  const day = '2027-01-30';
  const put = async (url, data) => {
    const response = await page.request.put(url, { headers: { origin }, data });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  for (const id of ['S2', 'S5'])
    await put(api + '/lessons/' + source + '/attendance/' + id, {
      status: 'absent',
      expectedVersion: 0,
      commandId: randomUUID(),
    });
  await page.goto(area + '?section=schedule&day=' + day);
  await button(page, '수업 추가').click();
  const form = page.getByRole('dialog');
  await select(page, form, '수업 구분', 'makeup', '개별 보강');
  await form.getByLabel('보강 정원').fill('1');
  await select(page, form, '수업 반', 'C1', /독해 기초/);
  await select(page, form, '담당 강사', 'T1', /한도윤/);
  await form.getByLabel('시작 시각').fill('10:00');
  await form.getByLabel('종료 시각').fill('10:50');
  await form.getByLabel('강의실').fill('가명 보강실');
  await form.getByLabel('편성 사유').fill('가명 개인 보강');
  const [created] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === 'PUT' && r.url().includes('/lesson-schedule/commands/'),
    ),
    button(form, '시간표 저장').click(),
  ]);
  assert.equal(created.status(), 200);
  const { id: target } = await created.json();
  await page.goto(area + '?lesson=' + source);
  await button(page, '결석 보강').click();
  await button(page, '서나린 · S2').click();
  const detail = page.getByRole('dialog', { name: '학생 보강' });
  await select(page, detail, '보강 방식', 'session', '대면 보강');
  await select(page, detail, '보강 회차', target, /가명 보강실/);
  await detail.getByLabel('처리 메모').fill('대면 수업 신청');
  await button(detail, '전체 보기').click();
  assert.ok(await page.locator('[data-split-pane="list"]').isHidden());
  assert.equal(await detail.getByLabel('처리 메모').inputValue(), '대면 수업 신청');
  await button(detail, '보강 저장').click();
  await expectReturnedRow(page, '서나린 · S2');
  await button(page, '서가람 · S5').click();
  await page.setViewportSize({ width: 320, height: 844 });
  await select(page, detail, '보강 방식', 'materials', '자료 제공');
  await select(page, detail, '처리 상태', 'completed', '완료');
  await detail.getByLabel('처리 메모').fill('자료 수령 확인');
  await button(detail, '보강 저장').click();
  await expectReturnedRow(page, '서가람 · S5');
  await button(page, '서가람 · S5').click();
  await button(detail, '보강 이력').click();
  await detail.getByText('자료 수령 확인', { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    true,
  );
  await teacher.goto(area + '?lesson=' + target);
  const roster = teacher.getByRole('article', { name: '수업 명부' });
  await roster.getByText('서나린', { exact: true }).waitFor();
  assert.ok(await roster.getByText('서가람', { exact: true }).isHidden());
  assert.ok(await button(roster, '결석 보강').isHidden());
  const checked = await teacher.request.get(api + '/lessons/' + source);
  assert.ok(
    (await checked.json()).rows
      .filter((r) => r.id === 'S2' || r.id === 'S5')
      .every((r) => r.status === 'absent'),
  );
}
