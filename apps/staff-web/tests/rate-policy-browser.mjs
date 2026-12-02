import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function checkRatePolicy({ manager: page, origin }) {
  const title = '가명 원비 ' + randomUUID().slice(0, 8),
    base = origin + '/api/school/A/rate-policy',
    cycle = '2026-12-01';
  const api = async (path, data) => {
    const r = await page.request.put(base + path, { headers: { origin }, data });
    assert.equal(r.status(), 200, await r.text());
  };
  const register = origin + '/api/school/A/student-register/students/S2',
    details = await (await page.request.get(register)).json();
  const profile = {
    ...details,
    subjects: [
      { classId: 'C1', startsOn: '2026-09-01', subjects: ['영어'] },
      { classId: 'C4', startsOn: '2026-11-15', subjects: ['수학'] },
    ],
  };
  const subjects = await page.request.put(register + '/commands/' + randomUUID(), {
    headers: { origin },
    data: { expected: details.version, reason: '가명 수강 과목 확인', profile },
  });
  assert.equal(subjects.status(), 200, await subjects.text());
  await api('/policies/' + randomUUID() + '/' + randomUUID(), {
    expected: 0,
    classId: 'C4',
    item: title,
    settings: {
      from: cycle,
      until: null,
      unit: 'month',
      amount: 120000,
      basisDay: 1,
      dueDay: 10,
      credit: false,
      scheduled: false,
      retroactive: false,
      rules: [
        {
          kind: 'multiple',
          amount: 10000,
          priority: 1,
          stack: true,
          from: cycle,
          until: null,
          policy: '',
        },
      ],
    },
  });
  await page.goto(origin + '/s/A/billing/?section=rates&day=2026-12-11');
  const row = page.getByRole('row').filter({ hasText: title }),
    button = row.getByRole('button', { name: '서나린', exact: true });
  await button.waitFor();
  assert.match(await row.innerText(), /110,000원/);
  const checkbox = row.getByRole('checkbox'),
    top = (await button.boundingBox()).y;
  const selectAll = page.getByRole('checkbox', { name: '발행 가능한 청구 전체 선택' });
  await selectAll.check();
  assert.ok(await checkbox.isChecked());
  await page.getByRole('button', { name: '청구 선택 해제' }).click();
  assert.ok(!(await checkbox.isChecked()));
  assert.ok(Math.abs((await button.boundingBox()).y - top) <= 1);
  await checkbox.check();
  assert.ok(Math.abs((await button.boundingBox()).y - top) <= 1);
  await checkbox.uncheck();
  assert.ok(Math.abs((await button.boundingBox()).y - top) <= 1);
  await button.click();
  const dialog = page.getByRole('dialog', { name: '서나린 · ' + title });
  const full = dialog.getByRole('button', { name: '전체 보기', exact: true });
  await full.click();
  await page.locator('[data-split-pane="list"]').waitFor({ state: 'hidden' });
  const beforeViewport = page.viewportSize();
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    const box = await dialog.boundingBox();
    assert.ok(
      box && box.x >= -1 && box.x + box.width <= width + 1,
      '전체 보기 대화상자가 화면 안에 들어간다 · ' + width,
    );
  }
  await page.setViewportSize(beforeViewport);
  await dialog.getByRole('button', { name: '패널 보기', exact: true }).click();
  await dialog.getByRole('button', { name: '선택 발행', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await row.getByText('발행 완료', { exact: true }).waitFor();
  await button.click();
  await dialog.getByRole('button', { name: '원 청구 열기', exact: true }).click();
  await page.getByText('정기 청구 산정 근거', { exact: true }).click();
  await page.getByText('110,000원', { exact: true }).first().waitFor();
  await page.goBack();
  await dialog.waitFor();
  await dialog.getByRole('button', { name: '서나린 · ' + title + ' 닫기', exact: true }).click();
  await button.waitFor();
  await page.goto(origin + '/s/A/billing/?section=rates&status=policies&record=policy:new');
  const policyForm = page.getByRole('dialog', { name: '수강료 정책' });
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    const toggle = policyForm.getByRole('switch', { name: '사용 가능한 이월금 적용' });
    const layout = await toggle.evaluate((input) => {
      const track = input.parentElement.querySelector('.staff-switch-track').getBoundingClientRect();
      const label = input.parentElement.querySelector('.staff-switch-label').getBoundingClientRect();
      return {
        right: track.right,
        left: label.left,
        w: track.width,
        overlap: Math.min(track.bottom, label.bottom) - Math.max(track.top, label.top),
      };
    });
    assert.ok(
      layout.w > 0 && layout.w <= 44 && layout.left >= layout.right && layout.overlap > 0,
      '공통 스위치와 레이블 정렬 · ' + width,
    );
    await toggle.focus();
    const checked = await toggle.isChecked();
    await toggle.press('Space');
    assert.equal(await toggle.isChecked(), !checked);
  }
  await page.setViewportSize(beforeViewport);
}
