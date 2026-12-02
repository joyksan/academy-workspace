import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { exerciseOpenStaffSelect, useCompatibilitySelect, waitForSplitLayout } from './controls.mjs';
import { installSplitMotionProbe } from './split-motion.mjs';

export async function checkPersonnelBrowser({ manager, teacher, origin }) {
  await useCompatibilitySelect(manager.context());
  await useCompatibilitySelect(teacher.context());
  const date = '2035-02-14',
    url = origin + '/s/A/personnel/',
    employee = origin + '/api/school/A/personnel';
  const board = async (page) => {
    await page.goto(url);
    await page.getByRole('heading', { name: '근태·결재', exact: true }).waitFor();
    await page.getByLabel('근태 기준일').fill(date);
    await page.getByRole('button', { name: '인사 신청', exact: true }).waitFor();
  };
  const grant = await manager.request.put(employee + '/grants/' + randomUUID(), {
    headers: { origin },
    data: { employee: 'T1', starts: '2035-02-01', ends: '2035-02-28', days: 4, reason: '가명 부여' },
  });
  assert.equal(grant.status(), 200, await grant.text());
  await teacher.addInitScript(installSplitMotionProbe);
  await board(teacher);
  await teacher.getByText('휴가 잔여 4일', { exact: true }).waitFor();
  const action = teacher.getByRole('button', { name: '인사 신청', exact: true });
  await teacher.setViewportSize({ width: 1440, height: 900 });
  const motionFrame = teacher.getByRole('dialog', { name: '인사 신청', exact: true });
  const nativeMotion = await teacher.evaluate(() => typeof document.startViewTransition === 'function');
  if (nativeMotion) {
    await action.click();
    await motionFrame.waitFor();
    await waitForSplitLayout(teacher);
    await motionFrame.getByRole('button', { name: '인사 신청 닫기', exact: true }).click();
    await motionFrame.waitFor({ state: 'hidden' });
    await waitForSplitLayout(teacher);
    const samples = await teacher.evaluate(() => window.splitSamples.map((s) => [s.area, s.phase, s.effects]));
    assert.deepEqual(samples.map(([area, phase]) => [area, phase]), [['personnel','open'],['personnel','close']]);
    assert.ok(samples[0][2].some((effect) => effect.name === 'split-detail-in' && effect.duration === 240));
    assert.ok(samples[1][2].some((effect) => effect.name === 'split-detail-out' && effect.duration === 150));
    await teacher.emulateMedia({ reducedMotion: 'reduce' });
    await action.click();
    await motionFrame.waitFor();
    await teacher.evaluate(() => history.back());
    await motionFrame.waitFor({ state: 'hidden' });
    await waitForSplitLayout(teacher);
    assert.equal(await teacher.evaluate(() => window.splitSamples.length), 2);
    await teacher.emulateMedia({ reducedMotion: 'no-preference' });
  }
  await teacher.evaluate(() => {
    window.personnelMotionFallback = [];
    window.personnelNativeViewTransition = document.startViewTransition;
    Object.defineProperty(document, 'startViewTransition', { configurable: true, value: undefined });
    document.addEventListener('animationstart', (e) => {
      if (e.animationName.startsWith('split-')) window.personnelMotionFallback.push(e.animationName);
    }, true);
  });
  await action.click();
  await motionFrame.waitFor();
  await waitForSplitLayout(teacher);
  await motionFrame.getByRole('button', { name: '인사 신청 닫기', exact: true }).click();
  await motionFrame.waitFor({ state: 'hidden' });
  await waitForSplitLayout(teacher);
  const fallback = await teacher.evaluate(() => {
    Object.defineProperty(document, 'startViewTransition', { configurable: true, value: window.personnelNativeViewTransition });
    return window.personnelMotionFallback;
  });
  assert.ok(fallback.includes('split-detail-in'));
  assert.ok(fallback.filter((name) => name === 'split-list-resize').length >= 2);

  for (const width of [1440, 1024, 390, 320]) {
    await teacher.setViewportSize({ width, height: 900 });
    for (const theme of ['light', 'dark']) {
      await teacher.emulateMedia({ colorScheme: theme });
      await action.scrollIntoViewIfNeeded();
      const before = await action.boundingBox();
      await action.click();
      const frame = teacher.getByRole('dialog', { name: '인사 신청' });
      await frame.waitFor();
      await waitForSplitLayout(teacher);
      if (await frame.getByRole('button', { name: '전체 보기' }).isVisible()) {
        await frame.getByRole('button', { name: '전체 보기' }).click();
        const time = frame.getByLabel('정정 출근');
        const finish = frame.getByLabel('정정 퇴근');
        const timeBox = await time.boundingBox();
        const finishBox = await finish.boundingBox();
        assert.ok(Math.abs(timeBox.y - finishBox.y) < 1, '정정 시각의 행 ' + width);
        assert.ok(timeBox.width < 480, '시각 입력 폭 ' + width);
        await frame.getByRole('button', { name: '패널 보기' }).click();
      }
      await teacher.keyboard.press('Escape');
      await frame.waitFor({ state: 'hidden' });
      await waitForSplitLayout(teacher);
      assert.ok(await action.evaluate((el) => el === document.activeElement));
      const after = await action.boundingBox();
      assert.ok(
        Math.abs(before.y - after.y) <= 1 && Math.abs(before.x - after.x) <= 1,
        '복귀 위치 ' + width + ' ' + theme,
      );
      assert.ok(
        await teacher.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        '목록 가로 범위 ' + width,
      );
    }
  }
  await teacher.setViewportSize({ width: 1440, height: 900 });
  await action.click();
  const form = teacher.getByRole('dialog', { name: '인사 신청' });
  await exerciseOpenStaffSelect(teacher, form.getByRole('combobox', { name: '신청 종류' }), 'leave', '휴가');
  await exerciseOpenStaffSelect(teacher, form.getByRole('combobox', { name: '결재 담당' }), 'M1', '윤서진');
  await form.getByLabel('신청 사유').fill('가명 휴가 검수');
  await teacher.getByLabel('근태 기준일').fill('2035-02-15');
  const warning=teacher.getByRole('dialog',{name:'저장하지 않은 변경사항'});
  await warning.getByRole('button',{name:'계속 작성'}).waitFor();
  await teacher.keyboard.press('Escape');
  await teacher.waitForFunction(()=>document.activeElement?.value==='가명 휴가 검수');
  assert.equal(await teacher.getByLabel('근태 기준일').inputValue(),date);
  await form.getByRole('button', { name: '신청 접수' }).click();
  await teacher.getByRole('button', { name: '휴가', exact: true }).waitFor();
  await board(manager);
  const menu = manager.getByRole('button', { name: '인사 관리' });
  await menu.click();
  await manager.getByRole('link', { name: '휴가 부여' }).click();
  await manager.getByRole('dialog', { name: '휴가 부여' }).waitFor();
  await manager.keyboard.press('Escape');
  await manager.getByRole('dialog', { name: '휴가 부여' }).waitFor({ state: 'hidden' });
  assert.ok(await menu.evaluate((el) => el === document.activeElement));
  await menu.click();
  await manager.getByRole('link', { name: '기기 기록 접수' }).click();
  const device = manager.getByRole('dialog', { name: '기기 기록 접수', exact: true });
  await exerciseOpenStaffSelect(manager, device.getByRole('combobox', { name: '기록 방향' }), 'out', '퇴근');
  await exerciseOpenStaffSelect(manager, device.getByRole('combobox', { name: '기록 방향' }), 'in', '출근');
  await manager.keyboard.press('Escape');
  await device.waitFor({ state: 'hidden' });
  await manager.getByRole('button', { name: '결재 대기', exact: true }).click();
  await manager.getByRole('button', { name: '휴가', exact: true }).click();
  const approval = manager.getByRole('dialog', { name: '휴가', exact: true });
  await exerciseOpenStaffSelect(manager, approval.getByRole('combobox', { name: '처리 결과' }), 'approved', '승인');
  await approval.getByLabel('처리 사유').fill('가명 승인');
  await approval.getByRole('button', { name: '처리 저장' }).click();
  await manager.getByText('대기 중인 결재가 없습니다', { exact: true }).waitFor();
  await board(teacher);
  await teacher.getByText('휴가 잔여 3일', { exact: true }).waitFor();
  await teacher.getByText('승인', { exact: true }).waitFor();
}
