import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { allControlsTab, checkFormControlAlignment, checkTableCheckboxes, waitForSplitLayout } from './controls.mjs';
import { PDFDocument } from 'pdf-lib';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const dialog = (page, name) => page.getByRole('dialog', { name, exact: true });
async function image(page, name) {
  if (!process.env.STAFF_FINANCE_IMAGES) return;
  mkdirSync(process.env.STAFF_FINANCE_IMAGES, { recursive: true });
  await page.screenshot({
    path: join(process.env.STAFF_FINANCE_IMAGES, name + '.png'),
    animations: 'disabled',
  });
}
async function toolbarPositions(page) {
  await page.evaluate(() => document.fonts.ready);
  const search = await page.getByRole('searchbox').boundingBox();
  return [search.x, search.width, (await page.locator('.finance-table thead').boundingBox()).y];
}

async function checkInvoiceDraft(page, origin) {
  const listUrl = origin + '/s/A/billing/?status=unpaid&q=' + encodeURIComponent('교재');
  await page.goto(listUrl);
  const start = button(page, '청구 발행');
  await start.click();
  const draft = dialog(page, '새 청구');
  const ledger = page.getByRole('region', { name: '청구·수납 목록', exact: true });
  const search = draft.getByRole('searchbox', { name: '학생 이름 또는 학번' });
  await search.waitFor();
  await waitForSplitLayout(page);
  const left = await ledger.boundingBox();
  const right = await draft.boundingBox();
  assert.ok(left && right && left.x + left.width <= right.x);
  const metrics = page.getByRole('region', { name: '재무 요약' });
  const metricTops = await metrics.locator('dt').evaluateAll((items) =>
    items.map((item) => item.getBoundingClientRect().top),
  );
  assert.equal(metricTops.length, 4);
  assert.equal(new Set(metricTops).size, 1);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await page.waitForFunction(() => document.activeElement?.dataset.focus === 'create-student');
  await search.fill('일치하지 않는 이름');
  await draft.getByText('찾은 학생이 없습니다').waitFor();
  await search.fill('서나린');
  await draft.getByRole('button', { name: /서나린.*S2/ }).click();
  const form = draft.getByRole('form', { name: '청구 발행' });
  const title = form.getByLabel('청구 항목');
  await checkFormControlAlignment(form);
  await title.fill('작성 중인 청구');
  await form.getByLabel('청구 금액 (원)').fill('15000');
  await form.getByText('1만 5천 원', { exact: true }).waitFor();
  await ledger.getByRole('searchbox').fill('수강료');
  await ledger.getByRole('searchbox').fill('교재');
  await ledger.getByRole('link', { name: '교재비', exact: true }).waitFor();
  await button(draft, '전체 보기').click();
  assert.equal(await ledger.isVisible(), false);
  assert.equal(await title.inputValue(), '작성 중인 청구');
  await button(draft, '패널 보기').click();
  assert.equal(await ledger.isVisible(), true);
  await page.setViewportSize({ width: 390, height: 844 });
  await checkFormControlAlignment(form);
  assert.equal(await ledger.isVisible(), false);
  assert.equal(await button(draft, '전체 보기').isVisible(), false);
  assert.equal(await form.getByLabel('청구 금액 (원)').inputValue(), '15,000');
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.equal(await ledger.isVisible(), true);
  await button(draft, '학생 변경').click();
  await button(form, '계속 작성').click();
  assert.equal(await title.inputValue(), '작성 중인 청구');
  assert.equal(await page.locator('.desk-panel').count(), 1);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await page.goBack();
  await button(form, '입력 버리기').waitFor();
  await button(form, '입력 버리기').click();
  await page.waitForFunction(() => document.activeElement?.dataset.focus === 'work-create');
  assert.equal(new URL(page.url()).searchParams.get('status'), 'unpaid');
  assert.equal(new URL(page.url()).searchParams.get('q'), '교재');
  assert.equal(await draft.count(), 0);
}

async function checkLedgerPeriod(page) {
  const periodTools = page.locator('.finance-period-tools');
  const options = dialog(page, '청구 조회 기간');
  const period = periodTools.getByRole('button', { name: /^조회 기간 선택/ });
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: '시설 이용료', exact: true }) });
  await row.getByRole('checkbox').check();
  await button(periodTools, '이전 달').click();
  await page.getByText('이 기간에 발행한 청구가 없습니다').waitFor();
  await button(periodTools, '다음 달').click();
  await row.waitFor();
  assert.equal(await row.getByRole('checkbox').isChecked(), false);
  await period.click();
  const anchorBox = await period.boundingBox();
  const popupBox = await options.boundingBox();
  assert.ok(Math.abs(popupBox.x - anchorBox.x) <= 1, '월 버튼 시작선에 기간 선택창을 정렬');
  const presets = options.getByRole('group', { name: '기간', exact: true });
  const basis = options.getByRole('group', { name: '목록 날짜 기준' });
  assert.ok(await presets.getByRole('radio', { name: '이번 달' }).isChecked());
  assert.equal(await options.getByRole('combobox').count(), 0);
  await presets.getByRole('radio', { name: '이번 달' }).press('ArrowRight');
  assert.ok(await presets.getByRole('radio', { name: '지난달' }).isChecked());
  await page.keyboard.press('Escape');
  await options.waitFor({ state: 'hidden' });
  assert.ok(await period.evaluate((el) => el === document.activeElement));
  await page.setViewportSize({ width: 320, height: 740 });
  await period.click();
  await presets.getByText('직접 지정', { exact: true }).click();
  const narrowBox = await options.boundingBox();
  assert.ok(narrowBox.x >= 0 && narrowBox.x + narrowBox.width <= 320);
  assert.ok(await options.evaluate((el) => el.scrollWidth === el.clientWidth));
  async function date(label, value) {
    await options.getByRole('button', { name: new RegExp('^' + label + ',') }).click();
    const picker = dialog(page, label + ' 달력');
    await picker.getByRole('textbox', { name: label + ' 직접 입력' }).fill(value);
    await button(picker, '적용').click();
  }
  await date('종료일', '20240102');
  assert.equal(await button(options, '적용').isDisabled(), true);
  await date('시작일', '20240102');
  await basis.getByText('납부기한', { exact: true }).click();
  await button(options, '적용').click();
  await row.waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await row.getByText('납부기한 2024년 1월 2일').waitFor();
  await page.reload();
  await row.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('period'), '2024-01-02..2024-01-02');
  await periodTools.getByRole('link', { name: '기간 수납 리포트' }).click();
  await page.getByText('이 기간에 기록된 거래가 없습니다.').waitFor();
  await page.getByRole('link', { name: '청구·수납 목록' }).click();
  await row.waitFor();
  await period.click();
  await presets.getByText('전체 기간', { exact: true }).click();
  await button(options, '취소').click();
  assert.equal(new URL(page.url()).searchParams.get('period'), '2024-01-02..2024-01-02');
}

export async function checkFinanceDesk(manager, teacher, origin) {
  const page = await manager.context().newPage();
  const endpoint = origin + '/api/school/A/students/S2/billing/';
  const second = randomUUID();
  try {
    const issue = await page.request.put(endpoint + second, {
      headers: { origin },
      data: { title: '교재비', amount: 15000, guardian: 'G1' },
    });
    assert.equal(issue.status(), 200);
    await page.setViewportSize({ width: 1440, height: 900 });
    await checkInvoiceDraft(page, origin);
    await page.goto(origin + '/s/A/billing/');
    await button(page, '청구 발행').click();
    const draft = dialog(page, '새 청구');
    await draft.getByRole('heading', { name: '학생 선택' }).waitFor();
    assert.equal(await page.locator('.desk-panel').count(), 1);
    assert.equal(await page.locator('dialog[open]').count(), 0);
    await draft
      .getByRole('button', { name: /서나린.*S2/ })
      .click();
    const form = draft.getByRole('form', { name: '청구 발행' });
    await form.waitFor();
    assert.equal(await page.locator('.desk-panel').count(), 1);
    assert.equal(await page.locator('dialog[open]').count(), 0);
    await form.getByLabel('청구 항목').fill('시설 이용료');
    await form.getByLabel('청구 금액 (원)').fill('15000');
    await button(form, '납부기한, 기한 없음').click();
    const calendar = dialog(page, '납부기한 달력');
    await calendar.getByRole('textbox', { name: '납부기한 직접 입력' }).fill('20240102');
    await button(calendar, '적용').click();
    const attempts = [];
    const issuePath = '**/api/school/A/students/S2/billing/*';
    await page.route(issuePath, async (route) => {
      attempts.push([route.request().url(), route.request().postData()]);
      if (attempts.length === 1) {
        const saved = await route.fetch();
        assert.equal(saved.ok(), true);
        await route.abort('failed');
      } else await route.continue();
    });
    await button(form, '청구 발행').click();
    await button(form, '같은 요청으로 재확인').waitFor();
    await button(form, '취소').click();
    await button(form, '계속 작성').click();
    await page.waitForFunction(() => document.activeElement?.textContent === '같은 요청으로 재확인');
    await button(form, '같은 요청으로 재확인').click();
    await page.unroute(issuePath);
    assert.equal(attempts.length, 2);
    assert.deepEqual(attempts[0], attempts[1]);
    await dialog(page, '청구 상세').getByText('납부기한 2024년 1월 2일').waitFor();
    const first = new URL(page.url()).searchParams.get('record');
    await button(page, '청구 상세 닫기').click();
    await dialog(page, '청구 상세').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.dataset.focus === 'work-create');
    const summary = page.getByRole('region', { name: '재무 요약' });
    await summary.getByText('130,000원').waitFor();
    assert.deepEqual(await summary.locator('dd').allTextContents(), [
      '130,000원',
      '70,000원',
      '30,000원',
      '30,000원',
    ]);
    await checkLedgerPeriod(page);
    await page.goto(origin + '/s/A/billing/');
    await summary.getByText('130,000원').waitFor();
    const states = page.getByRole('group', { name: '청구 상태' });
    const tab = (name) => states.getByRole('button', { name: new RegExp('^' + name + '\\s*\\d+$') });
    const list = page.locator('.finance-table');
    const firstRow = list
      .getByRole('row')
      .filter({ has: page.getByRole('link', { name: '시설 이용료', exact: true }) });
    const paidRow = list
      .getByRole('row')
      .filter({ has: page.getByRole('link', { name: '11월 수강료', exact: true }) });
    const frame = dialog(page, '청구 상세');
    await firstRow.getByText('안내 미요청', { exact: true }).waitFor();
    await paidRow.getByText('모의 · 발송 완료', { exact: true }).waitFor();
    const checkAll = list.getByRole('checkbox', { name: '이 페이지 청구 모두 선택' });
    await checkTableCheckboxes(page, list);
    for (const width of [1440, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      // Measure the toolbar after the shell has applied this viewport's rail width.
      await page.waitForFunction(() => document.querySelector('.shell')?.dataset.railCollapsed ===
        String(matchMedia('(max-width: 1199px)').matches));
      await list.getByRole('link', { name: '교재비' }).waitFor();
      const baseline = await toolbarPositions(page);
      const search = await page.getByRole('searchbox').boundingBox();
      const statusTab = await tab('수납 대기').boundingBox();
      if (width === 1440) {
        assert.ok(statusTab.x >= search.x + search.width && statusTab.y < search.y + search.height);
      } else if (width <= 390) {
        assert.ok(statusTab.y >= search.y + search.height);
      }
      const hit = await firstRow.locator('.finance-check label').boundingBox();
      const minHit = await page.evaluate(() => (matchMedia('(pointer: coarse)').matches ? 44 : 31));
      assert.ok(hit.width >= minHit && hit.height >= minHit, JSON.stringify(hit));
      await tab('기한 경과').click();
      await list.getByRole('link', { name: '교재비' }).waitFor({ state: 'detached' });
      await firstRow.waitFor();
      assert.deepEqual(await toolbarPositions(page), baseline);
      await tab('기한 경과').click();
      await list.getByRole('link', { name: '교재비' }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get('status'), 'unpaid');
      await tab('전체').click();
      await list.getByRole('link', { name: '11월 수강료', exact: true }).waitFor();
      await checkAll.check();
      const batch = page.getByRole('group', { name: '선택한 청구 작업' });
      await batch.getByText('3건 선택').waitFor();
      assert.ok((await batch.boundingBox()).height < 60, '청구 선택 작업은 한 줄에 맞는다');
      assert.deepEqual(await toolbarPositions(page), baseline);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      if (width === 320) await image(page, 'selection-mobile');
      if (width === 390) {
        const url = page.url();
        const receipt = button(firstRow, '수납 확인');
        await receipt.tap();
        await dialog(page, '시험 수납').waitFor();
        assert.equal(await page.locator('.desk-panel').count(), 0);
        assert.equal(await page.locator('dialog[open]').count(), 1);
        assert.equal(page.url(), url);
        await button(dialog(page, '시험 수납'), '취소').tap();
        await page.waitForFunction(() => document.activeElement?.textContent === '수납 확인');
        assert.equal(await checkAll.isChecked(), true);
      }
      await button(batch, '청구 선택 해제').click();
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    const money = firstRow.locator('.money').first();
    assert.deepEqual(
      await money.evaluate((el) => [getComputedStyle(el).textAlign, getComputedStyle(el).fontVariantNumeric]),
      ['right', 'tabular-nums'],
    );
    // Leaving the row while its fresh balance loads must not open a late dialog.
    const lookup = '**/api/school/A/students/S2/billing';
    const arrived = Promise.withResolvers();
    await page.route(lookup, () => arrived.resolve(), { times: 1 });
    try {
      await button(firstRow, '수납 확인').press('Enter');
      await arrived.promise;
      await firstRow.getByRole('button', { name: '확인 중…' }).waitFor();
      const canceled = page.waitForEvent('requestfailed', (req) => req.url().endsWith('/S2/billing'));
      await page.getByRole('searchbox').click();
      await canceled;
    } finally {
      await page.unroute(lookup);
    }
    await button(firstRow, '수납 확인').waitFor();
    assert.equal(await page.locator('dialog[open], .desk-panel').count(), 0);
    for (const [row, name, title] of [
      [firstRow, '수납 확인', '시험 수납'],
      [paidRow, '환불 확인', '환불 입력'],
    ]) {
      const url = page.url();
      const before = await toolbarPositions(page);
      const trigger = button(row, name);
      if (name === '수납 확인') {
        await row.hover();
        await trigger.click();
      } else await trigger.press('Enter');
      const form = dialog(page, title);
      await form.waitFor();
      assert.equal(await page.locator('.desk-panel').count(), 0);
      assert.equal(await page.locator('dialog[open]').count(), 1);
      assert.equal(page.url(), url);
      if (name === '수납 확인') await image(page, 'quick-receipt');
      await page.keyboard.press('Escape');
      await form.waitFor({ state: 'hidden' });
      await page.waitForFunction((label) => document.activeElement?.textContent === label, name);
      assert.deepEqual(await toolbarPositions(page), before);
    }
    await firstRow.getByRole('link').click();
    await frame.waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.equal(await button(frame, '수납 내역 인쇄').count(), 0);
    assert.match(await frame.locator('.print-org').textContent(), /청구 내역/);
    await button(frame, '전체 보기').click();
    assert.equal(await list.isVisible(), false);
    await button(frame, '패널 보기').click();
    await list.waitFor();
    await tab('기한 경과').click();
    await list.getByRole('link', { name: '교재비' }).waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await frame.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.textContent === '시설 이용료');
    assert.equal(new URL(page.url()).searchParams.get('status'), 'overdue');
    // A user can choose a list filter while the adjacent detail is sliding out.
    await tab('전체').click();
    await page.waitForURL((url) => !url.searchParams.has('status'));
    await list.getByRole('link', { name: '교재비' }).waitFor();
    await checkAll.check();
    const batch = page.getByRole('group', { name: '선택한 청구 작업' });
    const groupTrigger = button(batch, '청구 묶기');
    await groupTrigger.click();
    const invalidGroup = dialog(page, '청구 묶기');
    await invalidGroup.waitFor();
    assert.ok(await invalidGroup.evaluate(el => !!document.getElementById(el.getAttribute('aria-describedby'))?.textContent));
    assert.equal(await invalidGroup.getByRole('button').count(), 1);
    await button(invalidGroup, '청구 묶기 닫기').click();
    await invalidGroup.waitFor({ state: 'hidden' });
    assert.ok(await checkAll.isChecked());
    await button(batch, '금액 합계').click();
    const totals = dialog(page, '선택한 청구 금액 합계');
    await totals.getByText('선택한 청구 3건').waitFor();
    assert.deepEqual(await totals.locator('dd').allTextContents(), ['130,000원', '70,000원', '30,000원', '30,000원']);
    await button(totals, '선택한 청구 금액 합계 닫기').click();
    assert.ok(await checkAll.isChecked());
    await firstRow.getByRole('link').click();
    await frame.waitFor();
    await button(batch, '금액 합계').waitFor();
    await button(frame, '전체 보기').click();
    await batch.waitFor({ state: 'hidden' });
    await button(frame, '패널 보기').click();
    await button(batch, '금액 합계').waitFor();
    await button(frame, '청구 상세 닫기').click();
    const download = page.waitForEvent('download');
    await button(batch, '엑셀 다운로드').click();
    assert.equal((await download).suggestedFilename().normalize('NFC'), '선택한 청구.xlsx');
    await button(batch, '안내 대상 확인').click();
    const preview = dialog(page, '청구 안내 대상 확인');
    await button(preview, '2건 안내 요청').waitFor();
    assert.equal(await preview.getByText('요청 가능', { exact: true }).count(), 2);
    await preview.getByText('발송 완료', { exact: true }).waitFor();
    const routePattern = '**/api/school/*/students/*/billing/*/notice',
      writes = [];
    let failed = false;
    await page.route(routePattern, (route) => {
      if (route.request().method() === 'PUT') {
        const id = new URL(route.request().url()).pathname.split('/').at(-2);
        writes.push(id);
        if (id === first && !failed) {
          failed = true;
          return route.abort('failed');
        }
      }
      return route.continue();
    });
    try {
      await button(preview, '2건 안내 요청').click();
      await preview.getByText('요청 결과 재확인 필요', { exact: true }).waitFor();
      await preview.getByText('공급자 접수', { exact: true }).waitFor();
      await button(preview, '상태 다시 조회').click();
      await button(preview, '1건 안내 요청').click();
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll('.finance-preview li > span')].filter(
            (e) => e.textContent === '공급자 접수',
          ).length === 2,
      );
      assert.deepEqual(writes.sort(), [first, first, second].sort());
    } finally {
      await page.unroute(routePattern);
    }
    await button(preview, '닫기').click();
    await button(batch, '청구 선택 해제').click();
    await firstRow.getByText('모의 · 공급자 접수', { exact: true }).waitFor();
    await firstRow.getByRole('link').click();
    const notice = frame.getByRole('region', { name: '청구 안내' });
    await button(notice, '결과 확인').click();
    await notice.getByText('발송 완료', { exact: true }).first().waitFor();
    await button(frame, '청구 상세 닫기').click();
    await firstRow.getByText('모의 · 발송 완료', { exact: true }).waitFor();
    await checkPointerAndThemes(manager, origin);
    await paidRow.getByText('70,000원', { exact: true }).click();
    await frame.getByRole('link', { name: /서나린 · S2/ }).waitFor();
    await frame.getByText('−30,000원', { exact: true }).waitFor();
    assert.equal(await frame.getByRole('listitem').filter({ hasText: '가명 수강 변경' }).count(), 1);
    await image(page, 'receipt-desktop');
    await page.evaluate(() => {
      window.print = () => {
        document.body.dataset.printed = 'yes';
      };
    });
    await button(frame, '수납 내역 인쇄').click();
    assert.equal(await page.locator('body').getAttribute('data-printed'), 'yes');
    const history = frame.locator('.invoice-footer details');
    await history.locator('summary').click();
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    assert.ok(await history.evaluate((el) => el.open));
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.locator('.print-org').isVisible(), true);
    const paper = await frame.locator('.invoice').evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.color, s.backgroundColor];
    });
    assert.deepEqual(paper, ['rgb(17, 17, 17)', 'rgb(255, 255, 255)']);
    assert.equal(await list.isVisible(), false);
    assert.equal(await frame.locator('.invoice-commands').isVisible(), false);
    assert.equal(await frame.getByText('가명 수강 변경', { exact: true }).isVisible(), true);
    if (page.context().browser().browserType().name() === 'chromium') {
      const path = process.env.STAFF_FINANCE_IMAGES && join(process.env.STAFF_FINANCE_IMAGES, 'receipt.pdf');
      const pdf = await PDFDocument.load(await page.pdf({ ...(path ? { path } : {}), format: 'A4' }));
      assert.equal(pdf.getPageCount(), 1);
    }
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.equal(await history.evaluate((el) => el.open), false);
    await frame.getByRole('link', { name: /서나린 · S2/ }).click();
    await page.getByRole('heading', { name: '서나린', exact: true }).waitFor();
    await page.goBack();
    await frame.getByText('−30,000원', { exact: true }).waitFor();
    await button(frame, '청구 상세 닫기').click();
    await checkAll.waitFor();
    const reportLink = page.locator('.finance-period-tools').getByRole('link', { name: '월간 수납 리포트' });
    await reportLink.click();
    await page.getByRole('heading', { name: '월간 수납 리포트' }).waitFor();
    const report = page.locator('.finance-report-table');
    await report.getByText('130,000원', { exact: true }).first().waitFor();
    assert.deepEqual(await report.locator('tfoot td').allTextContents(), [
      '130,000원',
      '100,000원',
      '30,000원',
      '70,000원',
    ]);
    await button(page, '이전 달').click();
    await report.getByText('이 달에 기록된 거래가 없습니다.').waitFor();
    await page.reload();
    await report.getByText('이 달에 기록된 거래가 없습니다.').waitFor();
    await button(page, '다음 달').click();
    await report.getByText('130,000원', { exact: true }).first().waitFor();
    const globalSearchBox = await page.locator('.sidebar-search .global-trigger').boundingBox();
    assert.ok(
      globalSearchBox && globalSearchBox.width >= 160 && globalSearchBox.height <= 48,
      '사이드바 전체 검색 버튼이 접히거나 세로로 줄바꿈되지 않아야 한다',
    );
    await image(page, 'monthly-report');
    await button(page, '사이드바 접기').click();
    await button(page, '사이드바 펼치기').waitFor();
    await page.reload();
    await button(page, '사이드바 펼치기').click();
    await button(page, '워크스페이스 정보').click();
    await dialog(page, '워크스페이스 정보').getByText('운영 담당', { exact: true }).waitFor();
    await button(dialog(page, '워크스페이스 정보'), '워크스페이스 정보 닫기').click();
    assert.equal(await teacher.getByRole('group', { name: '재무', exact: true }).count(), 0);
    const denied = await teacher.request.get(origin + '/api/school/A/billing/report');
    assert.equal(denied.status(), 403);
    await page.goto(origin + '/s/A/billing/?status=unpaid');
    await button(firstRow, '수납 확인').press('Enter');
    await button(dialog(page, '시험 수납'), '시험 수납 처리').click();
    await firstRow.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.type === 'search');
    assert.equal(new URL(page.url()).searchParams.get('status'), 'unpaid');
    await tab('전체').click();
    await button(firstRow, '환불 확인').press('Enter');
    const refund = dialog(page, '환불 입력');
    await refund.getByLabel('환불 금액 (원)').fill('3000');
    await refund.getByLabel('환불 사유').fill('가명 수강 변경');
    await button(refund, '환불 내용 확인').click();
    const review = dialog(page, '환불 확인');
    await review.getByText('12,000원', { exact: true }).waitFor();
    assert.equal(await page.locator('.desk-panel').count(), 0);
    await button(review, '환불 처리').click();
    await firstRow.getByText('부분 환불', { exact: true }).waitFor();
    await firstRow.getByText('12,000원', { exact: true }).waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent === '환불 확인');
    // Another operator paid between the list read and the local confirmation.
    const otherRow = list
      .getByRole('row')
      .filter({ has: page.getByRole('link', { name: '교재비', exact: true }) });
    assert.equal(
      (
        await page.request.put(endpoint + second + '/operations/' + randomUUID(), {
          headers: { origin },
          data: { kind: 'receipt', amount: 15000 },
        })
      ).status(),
      200,
    );
    await button(otherRow, '수납 확인').press('Enter');
    await otherRow.getByText('수납 완료', { exact: true }).waitFor();
    assert.equal(await page.locator('dialog[open], .desk-panel').count(), 0);
    console.log(
      '재무 · KPI와 원장 대조, 4개 폭 검색창·표 머리 위치 변화 0px, 안내 건별 재시도·엑셀·인쇄·메뉴 복원',
    );
  } finally {
    await page.close();
  }
}

async function checkPointerAndThemes(manager, origin) {
  const context = await manager
    .context()
    .browser()
    .newContext({
      storageState: await manager.context().storageState(),
      viewport: { width: 1440, height: 900 },
      locale: 'ko-KR',
    });
  try {
    const page = await context.newPage();
    await page.goto(origin + '/s/A/billing/');
    const row = page
      .getByRole('row')
      .filter({ has: page.getByRole('link', { name: '교재비', exact: true }) });
    const action = button(row, '수납 확인');
    await row.waitFor();
    const opacity = () => action.evaluate((el) => getComputedStyle(el).opacity);
    await page.getByRole('columnheader', { name: '작업', exact: true }).waitFor();
    assert.equal(await action.count(), 1);
    assert.equal(await opacity(), '1');
    const bounds = await action.boundingBox();
    await row.hover();
    assert.deepEqual(await action.boundingBox(), bounds);
    await page.mouse.move(0, 0);
    await row.getByRole('link').focus();
    await page.keyboard.press(allControlsTab(page));
    assert.equal(await action.evaluate((el) => el === document.activeElement), true);
    assert.equal(await opacity(), '1');
    await page.getByRole('searchbox').focus();
    assert.equal(await opacity(), '1');
    assert.deepEqual(await action.boundingBox(), bounds);
    await image(page, 'ledger-desktop');
    await button(page, '내 프로필').click();
    await page.getByRole('radio', { name: '야간' }).check();
    await button(page, '내 프로필 닫기').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'night');
    await image(page, 'ledger-night');
  } finally {
    await context.close();
  }
}
