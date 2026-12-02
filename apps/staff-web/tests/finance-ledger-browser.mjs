import assert from 'node:assert/strict';
import { exerciseOpenStaffSelect, useCompatibilitySelect } from './controls.mjs';
import { randomUUID } from 'node:crypto';

export async function checkFinanceLedger({ manager: page, teacher, origin }) {
  const workspace = origin + '/s/A/billing/',
    base = origin + '/api/school/A/finance-ledger';
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(workspace + '?section=suppliers');
  const create = page.getByRole('link', { name: '거래처 명세 등록', exact: true });
  await create.click();
  const panel = page.getByRole('dialog', { name: '거래처 명세', exact: true });
  await panel.getByLabel('거래처', { exact: true }).fill('가명 검수 거래처');
  await panel.getByLabel('지점', { exact: true }).fill('가명 본관');
  await panel.getByLabel('과목', { exact: true }).fill('영어');
  await panel.getByLabel('품목명', { exact: true }).fill('문법 교재');
  for (const [label, value] of [
    ['발주 수량', '100'],
    ['입고 수량', '80'],
    ['청구 수량', '100'],
    ['단가', '1000'],
  ])
    await panel.getByLabel(label, { exact: true }).fill(value);
  await panel.getByLabel('거래처 명세 번호').fill('시연-' + randomUUID());
  await panel.getByLabel('처리 사유').fill('거래명세서와 첫 입고 확인');
  await panel.getByRole('button', { name: '전체 보기', exact: true }).click();
  assert.equal(await page.locator('[data-split-pane=list]').isVisible(), false);
  assert.equal(await panel.getByLabel('입고 수량').inputValue(), '80');
  await panel.getByRole('button', { name: '명세 등록', exact: true }).click();
  await panel.getByText(/지급 가능 80,000원/).waitFor();
  const bill = new URL(page.url()).searchParams.get('record');
  const res = await page.request.get(base + '/suppliers/' + bill);
  assert.equal(res.status(), 200);
  const { bill: stored } = await res.json();
  const pay = await page.request.put(base + '/supplier-commands/' + randomUUID(), {
    headers: { origin },
    data: {
      kind: 'pay',
      bill,
      expected: 1,
      amount: 80000,
      day: stored.day,
      reference: '시연이체-' + randomUUID(),
      reason: '검수된 수량 지급',
    },
  });
  assert.equal(pay.status(), 200, await pay.text());
  await page.reload();
  await panel.getByText(/미지급 20,000원/).waitFor();
  await panel.getByRole('button', { name: '증빙 발급·정정 이력' }).click();
  await panel.getByLabel('발급 공급자').fill('가명 공급자');
  await panel.getByLabel('공급자 요청 번호').fill('증빙-' + randomUUID());
  await panel.getByLabel('발급·정정 사유').fill('요청 접수');
  await panel.getByRole('button', { name: '발급 요청 번호 등록' }).click();
  await panel.getByRole('button', { name: /1판 · 접수/ }).waitFor();
  await page.goto(workspace + '?section=ledger&period=' + stored.day.slice(0, 7));
  const row = page.getByRole('link', { name: /가명 검수 거래처/ }).first();
  await page.getByRole('button', { name: '귀속 필터' }).click();
  const filters = page.getByRole('dialog', { name: '원장 귀속 필터' });
  await filters.getByLabel('지점', { exact: true }).fill('가명 본관');
  await filters.getByLabel('과목', { exact: true }).fill('영어');
  await filters.getByRole('button', { name: '적용' }).click();
  assert.equal(new URL(page.url()).searchParams.get('subject'), '영어');
  await row.click();
  await page.getByRole('link', { name: '거래처 명세 열기' }).click();
  assert.equal(new URL(page.url()).searchParams.get('record'), bill);
  await page.goBack();
  await page.getByRole('dialog', { name: '원장 거래 상세' }).waitFor();
  await page.goBack();
  await row.waitFor();
  await page.getByRole('button', { name: '지점 가명 본관 해제' }).click();
  assert.equal(new URL(page.url()).searchParams.has('campus'), false);
  const cash = page.getByRole('tab', { name: '현금 기준' });
  await cash.press('ArrowRight');
  const accrued = page.getByRole('table', { name: '발생 기준 매출·매입' });
  const source = accrued.getByRole('link', {
    name: stored.supplier + ' · ' + stored.document,
    exact: true,
  });
  await source.click();
  assert.equal(new URL(page.url()).searchParams.get('record'), bill);
  await page.goBack();
  await source.waitFor();
  assert.equal(await page.getByRole('tab', { name: '발생 기준' }).getAttribute('aria-selected'), 'true');
  assert.equal(new URL(page.url()).searchParams.get('tab'), 'accruals');
  assert.equal(await page.getByRole('table', { name: '수입·지출 원장', exact: true }).count(), 0);
  const saleHeader = accrued.getByRole('columnheader', { name: '매출', exact: true });
  assert.equal(await saleHeader.evaluate((el) => getComputedStyle(el).textAlign), 'right');
  const forbidden = await teacher.request.get(base + '/suppliers/' + bill);
  assert.equal(forbidden.status(), 403);
  const wrongOrg = await page.request.get(base.replace('/A/', '/B/') + '/suppliers/' + bill);
  assert.equal(wrongOrg.status(), 404);
}

export async function checkFinanceLayouts({ manager: page, origin }) {
  await useCompatibilitySelect(page.context());
  const workspace = origin + '/s/A/billing/?section=ledger&period=',
    first = '2021-02',
    next = '2021-03';
  const base = origin + '/api/school/A/finance-ledger';
  const result = await page.request.put(base + '/expenses/' + randomUUID(), {
    headers: { origin },
    data: {
      day: first + '-18',
      label: '가명 월말 우편비',
      amount: 4500,
      evidence: '레이아웃-' + randomUUID(),
    },
  });
  assert.equal(result.status(), 200);
  await page.goto(workspace + first);
  const table = page.getByRole('table', { name: '수입·지출 원장', exact: true }),
    row = page.getByRole('link', { name: '가명 월말 우편비' });
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 920 });
    for (const theme of ['light', 'night']) {
      await page.evaluate((v) => localStorage.setItem('staff-web-theme-M1', v), theme);
      await page.goto(workspace + first);
      await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
      await row.waitFor();
      const compact = row.locator('xpath=ancestor::tr').locator('span[aria-hidden="true"]').filter({ hasText: '지출 4,500원' });
      assert.equal(await compact.isVisible(), width <= 390, '좁은 화면에서 거래일 아래 지출액 표시');
      if (width <= 390) {
        const box = await compact.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, '가로로 밀지 않고 거래액 판독');
      }
      const bounds = await table.locator('thead').boundingBox(),
        initial = await row.boundingBox();
      await row.click();
      const dialog = page.getByRole('dialog', { name: '원장 거래 상세' });
      await dialog.getByRole('heading', { name: '가명 월말 우편비' }).waitFor();
      const expand = dialog.getByRole('button', { name: '전체 보기', exact: true });
      if (await expand.isVisible()) await expand.click();
      assert.equal(await page.locator('[data-split-pane=list]').isVisible(), false);
      assert.ok(
        await dialog.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return r.left >= -1 && r.right <= innerWidth + 1;
        }),
        '전체 보기 폭',
      );
      await dialog.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await page.waitForFunction(
        () => document.activeElement?.textContent?.trim() === '가명 월말 우편비',
      );
      assert.ok(
        Math.abs((await table.locator('thead').boundingBox()).y - bounds.y) <= 1,
        '표 머리 복귀',
      );
      assert.ok(Math.abs((await row.boundingBox()).y - initial.y) <= 1, '현재 거래 복귀');
    }
  }
  const path = '**/finance-ledger/periods/' + next;
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 920 });
    await page.goto(workspace + first);
    await row.waitFor();
    let release, started;
    const blocked = new Promise((resolve) => {
      started = resolve;
    });
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const hold = async (route) => {
      started();
      await gate;
      await route.continue();
    };
    await page.route(path, hold);
    try {
      const monthTrigger = page.getByRole('button', { name: /^조회 월 ·/ });
      await monthTrigger.click();
      const picker = page.getByRole('dialog', { name: '조회 월 선택', exact: true });
      await exerciseOpenStaffSelect(page, picker.getByRole('combobox', { name: '월' }), '03', '3월');
      await picker.getByRole('button', { name: '적용', exact: true }).click();
      await blocked;
      const loading = await table.locator('thead').boundingBox();
      assert.equal(await row.count(), 0, '이전 월 금액을 숨긴다.');
      assert.equal(await table.getAttribute('aria-busy'), 'true');
      release();
      await page.getByText('이 달에 기록된 현금 이동이 없습니다').waitFor();
      if (width === 1440) {
        assert.ok(
          Math.abs((await table.locator('thead').boundingBox()).y - loading.y) <= 1,
          '데스크톱은 월 변경 후에도 표 머리를 유지한다.',
        );
      } else {
        assert.equal(await table.isVisible(), false, '모바일은 빈 표의 열 머리를 접는다.');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      }
    } finally {
      release();
      await page.unroute(path, hold);
    }
  }
  await page.route(path, (route) =>
    route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({ message: '재무 열람권을 확인하세요.' }),
    }),
  );
  await page.reload();
  await page.getByText('이 대장의 열람 권한이 필요합니다').waitFor();
  assert.equal(await row.count(), 0);
  await page.unroute(path);
  await page.setViewportSize({ width: 1440, height: 960 });
}
