import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { waitForSplitLayout } from './controls.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
async function choose(page, panel, name, value, label) {
  const input = panel.getByRole('combobox', { name, exact: true });
  if (await input.evaluate((node) => node.tagName === 'SELECT')) await input.selectOption(value);
  else {
    await input.click();
    await page.getByRole('option', { name: label, exact: true }).click();
  }
}
async function pickDate(page, panel, name, day) {
  await panel.getByRole('button', { name: new RegExp('^' + name + ',') }).click();
  const input = page.getByRole('textbox', { name: name + ' 직접 입력' });
  await input.fill(day);
  await input.press('Enter');
}
export async function checkEnrollmentOperations({ manager: page, teacher, origin }) {
  const name = '가명수강검수',
    day = '2093-12-10',
    stop = '2094-01-03',
    plan = '2094-01-06';
  const student = await page.request.put(origin + '/api/school/A/registrations/' + randomUUID(), {
    headers: { origin },
    data: {
      name,
      campus: '동관',
      guardian: { id: 'G1' },
      learning: true,
      billing: true,
      guardianSince: day,
      classIds: ['C1'],
      startsOn: day,
    },
  });
  assert.equal(student.status(), 200, await student.text());
  const { id } = await student.json(),
    api = origin + '/api/school/A/enrollment-operations/' + id;
  assert.equal((await teacher.request.get(api + '?day=' + day)).status(), 403);
  assert.equal(
    (
      await page.request.get(origin + '/api/school/B/enrollment-operations/' + id + '?day=' + day)
    ).status(),
    404,
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + '/s/A/consultations/?section=continuity&day=' + day + '&q=' + name);
  const opener = button(page, name + ' · ' + id);
  await opener.click();
  const panel = page.getByRole('dialog', { name: '학생 수강·상담', exact: true });
  await choose(page, panel, '수강 처리', 'pause', '휴원');
  await pickDate(page, panel, '효력일', stop);
  await pickDate(page, panel, '복귀 예정일', plan);
  const reason = panel.getByLabel('처리 사유', { exact: true });
  await reason.fill('가명 수강 일정 조정');
  await button(panel, '전체 보기').click();
  await button(panel, '패널 보기').waitFor();
  await waitForSplitLayout(page);
  assert.equal(await reason.inputValue(), '가명 수강 일정 조정');
  assert.equal(await page.locator('[data-split-pane="list"]').isHidden(), true);
  await button(panel, '패널 보기').click();
  await opener.waitFor();
  await waitForSplitLayout(page);
  const before = await opener.boundingBox();
  let lost;
  await page.route(
    api + '/changes/*',
    async (route) => {
      const response = await route.fetch();
      lost = { url: route.request().url(), status: response.status() };
      await route.abort('failed');
    },
    { times: 1 },
  );
  await button(panel, '수강 변경 저장').click();
  const retry = button(panel, '저장 결과 확인');
  await retry.waitFor();
  assert.equal(lost.status, 200);
  assert.deepEqual(await opener.boundingBox(), before);
  const [ack] = await Promise.all([
    page.waitForResponse((r) => r.url() === lost.url && r.request().method() === 'PUT'),
    retry.click(),
  ]);
  assert.equal(ack.status(), 200);
  await panel.getByText(new RegExp('복귀 예정 ' + plan)).waitFor();
  await button(panel, '처리 이력').click();
  await panel.getByText(/가명 수강 일정 조정/).waitFor();
  const current = await page.request.get(api + '?day=' + stop);
  assert.equal((await current.json()).history.length, 1);
  await button(panel, '상담 인계').click();
  await panel.getByLabel('인계 기록').fill('수동 배정 검수');
  await button(panel, '가족 관계').click();
  await button(panel, '계속 작성').click();
  assert.equal(await panel.getByLabel('인계 기록').inputValue(), '수동 배정 검수');
  await button(panel, '가족 관계').click();
  await button(panel, '입력 버리기').click();
  await panel.getByText(/보호가람/).waitFor();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await waitForSplitLayout(page);
    assert.ok(await page.locator('[data-split-pane="list"]').isHidden());
    const overflow = await panel.evaluate((el) => {
      const body = el.querySelector('.desk-frame-body');
      return [
        body.scrollWidth - body.clientWidth,
        document.documentElement.scrollWidth - innerWidth,
      ];
    });
    assert.ok(
      overflow.every((n) => n <= 1),
      JSON.stringify({ width, overflow }),
    );
  }
  await page.keyboard.press('Escape');
  await opener.and(page.locator(':focus')).waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
}
