import assert from 'node:assert/strict';

export async function checkWorkspaceTree({ manager, teacher, origin }) {
  // The first assertions use the expanded desktop rail, independent of earlier scenarios.
  await manager.setViewportSize({ width: 1440, height: 960 });
  await teacher.setViewportSize({ width: 1440, height: 960 });
  const go = (page, path) => page.goto(origin + '/s/A/' + path);
  const nav = (page) => page.getByRole('navigation', { name: '업무', exact: true });
  const heading = (page) => page.getByRole('heading', { name: '업무 목록', exact: true });
  const button = (target, name) => target.getByRole('button', { name, exact: true });
  await go(manager, 'work/');
  await heading(manager).waitFor();
  const finance = button(nav(manager), '재무');
  assert.equal(await finance.getAttribute('aria-expanded'), 'false');
  await finance.press('Enter');
  const billing = button(nav(manager), '청구·수납');
  await billing.waitFor();
  await finance.press('Enter');
  await billing.waitFor({ state: 'hidden' });
  await go(manager, 'settlements/');
  await button(nav(manager), '강사 정산').waitFor();
  assert.equal(await button(nav(manager), '강사 정산').getAttribute('aria-current'), 'page');
  await button(nav(manager), '업무 목록').click();
  await heading(manager).waitFor();
  await manager.getByRole('heading', { name: /오늘의 수업|최근 수업 일정/ }).waitFor();
  assert.equal(await manager.getByRole('heading', { name: '출결 기록', exact: true }).count(), 0);
  async function search(page, query) {
    await button(page.locator('.sidebar'), '전체 검색').click();
    const modal = page.getByRole('dialog', { name: '전체 검색', exact: true });
    const input = modal.getByRole('combobox', { name: '검색어' });
    await input.fill(query);
    return { modal, input };
  }
  const financeQuery = await search(manager, '입금 환불 대사');
  await financeQuery.modal.getByRole('option', { name: '입금·환불 대사' }).waitFor();
  await financeQuery.input.press('Enter');
  await manager.waitForURL(/[?&]section=bank/);
  await manager.getByRole('heading', { name: '입금·환불 대사', exact: true }).waitFor();
  const controls = await finance.getAttribute('aria-controls');
  assert.equal(await manager.locator('#' + controls).isVisible(), true);
  await finance.click();
  assert.equal(await manager.locator('#' + controls).isHidden(), true);
  const bookQuery = await search(manager, '운영 장부');
  await bookQuery.modal.getByRole('option', { name: '운영 장부', exact: true }).click();
  await manager.waitForURL(/[?&]section=registers/);
  await button(nav(manager), '운영 장부').waitFor();
  assert.equal(await button(nav(manager), '운영 장부').getAttribute('aria-current'), 'page');
  await manager.goBack();
  await manager.getByRole('heading', { name: '입금·환불 대사', exact: true }).waitFor();
  await manager.goBack();
  await heading(manager).waitFor();
  await manager.waitForFunction(() => document.activeElement?.getAttribute('data-focus') === 'global');
  const schedule = await search(manager, '시간표');
  await schedule.modal.getByRole('option', { name: '시간표', exact: true }).click();
  await manager.waitForURL(/[?&]section=schedule/);
  assert.equal(new URL(manager.url()).searchParams.get('tab'), 'rooms');
  await button(nav(manager), '업무 목록').click();
  await heading(manager).waitFor();
  await manager.setViewportSize({ width: 320, height: 820 });
  assert.equal(await manager.evaluate(() => document.documentElement.scrollWidth), 320);
  await go(teacher, 'work/');
  await heading(teacher).waitFor();
  assert.equal(await button(nav(teacher), '재무').count(), 0);
  await teacher.getByRole('heading', { name: '담당 수업', exact: true }).waitFor();
  for (const query of ['입금 환불 대사', '시간표']) {
    const { modal, input } = await search(teacher, query);
    await modal.getByText('검색 결과가 없습니다', { exact: true }).waitFor();
    assert.equal(await modal.getByRole('option').count(), 0);
    await input.press('Escape');
    await modal.waitFor({state: 'hidden'});
  }
  await button(teacher, '출결부 열기').click();
  await teacher.waitForURL(/\/attendance/);
  await teacher.goBack();
  await heading(teacher).waitFor();
  await teacher.waitForFunction(() => document.activeElement?.getAttribute('data-focus') === 'start-attendance');
}
