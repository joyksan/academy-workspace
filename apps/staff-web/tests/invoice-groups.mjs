import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { buildServer } from '../dist/server/api.js';

process.env.STAFF_PG_MODE = 'manual';
const origin = process.env.STAFF_ORIGIN;
const app = await buildServer();
app.useStaticAssets({ root: fileURLToPath(new URL('../out/', import.meta.url)), index: ['index.html'] });
await app.listen(Number(new URL(origin).port), '127.0.0.1');
const browser =
  process.env.STAFF_BROWSER === 'webkit'
    ? await webkit.launch()
    : await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR' });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const headers = { origin };
  const signIn = await page.request.post(origin + '/api/auth/sign-in/email', {
    headers,
    data: { email: 'desk@academy.example', password: process.env.STAFF_DESK_PASSWORD },
  });
  assert.equal(signIn.status(), 200);
  const config = origin + '/api/school/A/billing/methods';
  const methods = await (await page.request.get(config)).json();
  const policy = await page.request.put(config, {
    headers,
    data: {
      ...methods,
      allowInvoiceShare: true,
      methods: ['bank'],
      deposit: { academy: '학원 A', bank: '가명 은행', number: '000000000', holder: '가명 수납처' },
    },
  });
  assert.equal(policy.status(), 200);
  const invoices = origin + '/api/school/A/students/S2/billing/';
  for (const mode of ['statement', 'combined', 'reissue']) {
    const width = mode === 'statement' ? 390 : 1440;
    await page.setViewportSize({ width, height: 900 });
    const titles = [mode + ' 수강료', mode + ' 교재비'];
    for (const [i, title] of titles.entries()) {
      const issue = await page.request.put(invoices + randomUUID(), {
        headers,
        data: { title, amount: i ? 15000 : 100000, guardian: 'G1', dueDay: i ? '2026-12-10' : '2026-12-05' },
      });
      assert.equal(issue.status(), 200);
    }
    await page.goto(origin + '/s/A/billing/?q=' + mode);
    const button = (name) => page.getByRole('button', { name, exact: true });
    const firstCheck = page.getByRole('checkbox', { name: titles[0] + ' 선택', exact: false });
    await firstCheck.waitFor();
    const initial = await firstCheck.boundingBox();
    const secondCheck = page.getByRole('checkbox', { name: new RegExp(titles[1] + ' 선택') });
    const groupAction = button('청구 묶기');
    await firstCheck.check();
    await page.getByText('1건 선택', { exact: true }).waitFor();
    assert.ok(await groupAction.isHidden());
    assert.ok(await page.getByText('2건부터', { exact: true }).isHidden());
    await secondCheck.check();
    assert.ok(await groupAction.isEnabled());
    await secondCheck.uncheck();
    await groupAction.waitFor({ state: 'hidden' });
    await secondCheck.check();
    const selected = await firstCheck.boundingBox();
    assert.ok(Math.abs(initial.y - selected.y) <= 1);
    const bar = await page.getByRole('group', { name: '선택한 청구 작업' }).boundingBox();
    assert.ok(bar.x >= -1 && bar.x + bar.width <= width + 1);
    await button('청구 묶기').click();
    const dialog = page.getByRole('dialog', { name: '청구 묶기', exact: true });
    await dialog.waitFor();
    assert.equal(await page.locator('.desk-panel').count(), 1);
    assert.equal(await page.locator('dialog[open]').count(), 0);
    if (width === 1440) assert.equal(await page.locator('.finance-list').isVisible(), true);
    if (mode === 'statement') {
      await dialog.getByRole('checkbox').check();
      await button('명세서 만들기').click();
      const statement = page.getByRole('dialog', { name: '청구 명세서' });
      await statement.getByText('합계 115,000원 · 2건').waitFor();
      const links = statement.getByRole('link');
      assert.equal(await links.count(), 2);
      for (const [i, title] of titles.entries()) {
        const address = await statement.getByRole('link', { name: title + ' 납부' }).getAttribute('href');
        const target = await browser.newPage();
        await target.goto(address);
        await target
          .getByText(i ? '15,000원' : '100,000원', { exact: true })
          .first()
          .waitFor();
        await target.close();
      }
      await page.emulateMedia({ media: 'print' });
      assert.equal(await statement.isVisible(), true);
      assert.equal(await page.locator('main').first().isVisible(), false);
      assert.equal(await button('명세서 인쇄').count(), 0);
      if (browser.browserType().name() === 'chromium') assert.ok((await page.pdf()).byteLength > 1000);
      await page.emulateMedia({ media: 'screen' });
      await statement.getByRole('button', { name: '닫기', exact: true }).click();
      await page.locator('.invoice-title a').filter({ hasText: titles[0] }).click();
      await button('명세서 해제').click();
      const release = page.getByRole('dialog', { name: '명세서 해제' });
      await release.getByLabel('해제 사유').fill('명세서 선택 오류');
      await release.getByRole('button', { name: '명세서 해제' }).click();
      await page.getByText(/묶음 해제 · 명세서 선택 오류/).waitFor();
    } else {
      const select = dialog.getByRole('combobox', { name: '묶는 방식' });
      const label = mode === 'combined' ? '한 번에 납부' : '한 건으로 재발행';
      if (await select.evaluate((el) => el.tagName === 'SELECT')) await select.selectOption(mode);
      else {
        await select.click();
        await page.getByRole('option', { name: label, exact: true }).click();
      }
      if (mode === 'reissue') await dialog.getByLabel('재발행 사유').fill('납부기한 조정');
      await dialog
        .getByRole('button', { name: mode === 'combined' ? '묶음 청구 만들기' : '청구 재발행', exact: true })
        .click();
      const detail = page.getByRole('article', { name: mode === 'combined' ? '묶음 청구' : '재발행 청구' });
      await detail.getByText(label + ' · 원 청구 2건').waitFor();
      for (const title of titles) await detail.getByRole('link', { name: title }).waitFor();
      await page.emulateMedia({ media: 'print' });
      assert.ok(await detail.getByRole('link', { name: titles[0] }).isVisible());
      await page.emulateMedia({ media: 'screen' });
      await detail.getByRole('link', { name: titles[0] }).click();
      const original = page.getByRole('article', { name: titles[0] });
      await original
        .getByText(mode === 'combined' ? '묶음 납부 대상' : '재발행으로 대체', { exact: true })
        .waitFor();
      assert.equal(await original.getByRole('button', { name: '수납 기록' }).count(), 0);
      await original.getByRole('link', { name: mode === 'combined' ? '묶음 청구 보기' : '재발행 청구 보기' }).click();
      await detail.getByRole('button', { name: '묶음 해제' }).click();
      const release = page.getByRole('dialog', { name: '묶음 해제' });
      await release.getByLabel('해제 사유').fill('원 청구로 수납');
      await release.getByRole('button', { name: '묶음 해제' }).click();
      await detail.getByText(/묶음 해제 · 원 청구로 수납/).waitFor();
      await detail.getByRole('link', { name: titles[0] }).click();
      await original.getByRole('button', { name: '청구 수정' }).click();
      await button('취소').click();
      await original.getByRole('button', { name: '청구 수정' }).click();
      const revisedTitle = titles[0] + ' 정정';
      await page.getByLabel('청구 항목', { exact: true }).fill(revisedTitle);
      await page.getByLabel('정정 사유').fill('항목명 정정');
      await button('정정 저장').click();
      const version = page.getByRole('article', { name: revisedTitle, exact: true });
      await version.getByRole('button', { name: '이전 청구 보기' }).click();
      await original.getByRole('button', { name: '정정한 청구 보기' }).waitFor();
      assert.equal(await original.getByRole('button', { name: '수납 기록' }).count(), 0);
    }
    console.log(mode, browser.browserType().name(), 'passed');
  }

  // Per-original-item refund on settled combined group (multi-month tuition + textbook).
  await page.setViewportSize({ width: 1440, height: 900 });
  const itemTuitionId = randomUUID();
  const itemBookId = randomUUID();
  const itemTuitionIssue = await page.request.put(invoices + itemTuitionId, {
    headers,
    data: {
      title: '묶음반환 수강료',
      amount: 210000,
      guardian: 'G1',
      tuition: {
        startsOn: '2026-10-01',
        endsOn: '2026-11-30',
        totalMinutes: 1200,
        baseAmount: 210000,
        discount: 0,
        discountReason: '',
        months: [
          { startsOn: '2026-10-01', endsOn: '2026-10-31', totalMinutes: 600, amount: 120000 },
          { startsOn: '2026-11-01', endsOn: '2026-11-30', totalMinutes: 600, amount: 90000 },
        ],
      },
    },
  });
  assert.equal(itemTuitionIssue.status(), 200);
  const itemBookIssue = await page.request.put(invoices + itemBookId, {
    headers,
    data: { title: '묶음반환 교재비', amount: 15000, guardian: 'G1' },
  });
  assert.equal(itemBookIssue.status(), 200);

  await page.goto(origin + '/s/A/billing/?q=' + encodeURIComponent('묶음반환'));
  await page.getByRole('checkbox', { name: '묶음반환 수강료 선택', exact: false }).check();
  await page.getByRole('checkbox', { name: '묶음반환 교재비 선택', exact: false }).check();
  await page.getByRole('button', { name: '청구 묶기', exact: true }).click();
  const groupDialog = page.getByRole('dialog', { name: '청구 묶기', exact: true });
  await groupDialog.waitFor();
  const modeSelect = groupDialog.getByRole('combobox', { name: '묶는 방식' });
  if (await modeSelect.evaluate((el) => el.tagName === 'SELECT')) await modeSelect.selectOption('combined');
  else {
    await modeSelect.click();
    await page.getByRole('option', { name: '한 번에 납부', exact: true }).click();
  }
  await groupDialog.getByLabel('새 청구 제목').fill('원 과목 반환 묶음');
  await groupDialog.getByRole('button', { name: '묶음 청구 만들기', exact: true }).click();
  const bundled = page.getByRole('article', { name: '원 과목 반환 묶음' });
  await bundled.getByText('한 번에 납부 · 원 청구 2건').waitFor();
  await bundled.getByRole('button', { name: '수납 기록', exact: true }).click();
  await page.getByRole('dialog', { name: '수납 기록', exact: true }).getByRole('button', { name: '수납 기록', exact: true }).click();
  await bundled.getByText('수납 완료', { exact: true }).waitFor();

  const pickOption = async (scope, label, value, optionText) => {
    const combo = scope.getByRole('combobox', { name: label });
    if (await combo.evaluate((el) => el.tagName === 'SELECT')) await combo.selectOption(value);
    else {
      await combo.click();
      await page.getByRole('option', { name: optionText, exact: false }).first().click();
    }
  };
  const enterDay = async (scope, label, day) => {
    await scope.getByRole('button', { name: new RegExp('^' + label + ',') }).click();
    const input = page.getByRole('textbox', { name: label + ' 직접 입력' });
    await input.fill(day);
    await input.press('Enter');
  };

  await bundled.getByRole('button', { name: '환불 입력', exact: true }).click();
  const refundModal = page.getByRole('dialog', { name: '환불 입력', exact: true });
  await pickOption(refundModal, '반환 대상 항목', itemBookId, '묶음반환 교재비');
  await refundModal.getByText(/교습비 산정 근거가 없어/).waitFor();
  assert.equal(await refundModal.getByRole('combobox', { name: '환불액 산정' }).count(), 0);
  await refundModal.getByLabel('환불 금액 (원)').fill('5000');
  await refundModal.getByLabel('환불 사유').fill('교재 일부 반품');
  await refundModal.getByRole('button', { name: '환불 내용 확인', exact: true }).click();
  const confirmModal = page.getByRole('dialog', { name: '환불 확인', exact: true });
  await confirmModal.getByText('묶음반환 교재비', { exact: true }).waitFor();
  await confirmModal.getByRole('button', { name: '반환 기록', exact: true }).click();
  await bundled.getByText('부분 환불', { exact: true }).waitFor();
  await bundled.getByText('기환불 5,000원 · 항목 잔여 10,000원', { exact: true }).waitFor();
  await bundled.getByText('대상 원 항목 · 묶음반환 교재비', { exact: true }).waitFor();

  await bundled.getByRole('button', { name: '환불 입력', exact: true }).click();
  await pickOption(refundModal, '반환 대상 항목', itemTuitionId, '묶음반환 수강료');
  await pickOption(refundModal, '환불액 산정', 'calculate', '경과 교습시간으로 계산');
  await enterDay(refundModal, '반환사유 발생일', '2026-10-10');
  await pickOption(refundModal, '교습 진행', 'started', '시작 후');
  await refundModal.getByLabel('경과 시간 (분)').fill('200');
  await refundModal.getByText(/반환 기한 2026-10-15/).waitFor();
  await refundModal.getByText('추가 반환 기준액 150,000원', { exact: true }).waitFor();
  await refundModal.getByRole('button', { name: '기준액 적용', exact: true }).click();
  await refundModal.getByLabel('환불 사유').fill('다개월 수강료 원 항목 반환');
  await refundModal.getByRole('button', { name: '환불 내용 확인', exact: true }).click();
  await confirmModal.getByRole('button', { name: '반환 기록', exact: true }).click();
  await bundled.getByText('기환불 150,000원 · 항목 잔여 60,000원', { exact: true }).waitFor();
  await bundled.getByText('대상 원 항목 · 묶음반환 수강료', { exact: true }).waitFor();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  console.log('grouped per-item refund', browser.browserType().name(), 'passed');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await app.close();
}
