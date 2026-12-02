import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { PaymentGateway, TossTestGateway } from '../dist/server/payment-gateway.js';
import { selectField } from './consultation-desk.mjs';
import { checkPayerShare } from './payer-share.mjs';
import { waitForSplitLayout } from './controls.mjs';
import { installSplitMotionProbe } from './split-motion.mjs';

const button = (s, name) => s.getByRole('button', { name, exact: true });
const dialog = (p, name) => p.getByRole('dialog', { name, exact: true });
const billing = (p) => p.getByRole('region', { name: '청구·수납', exact: true });
async function enterDay(page, scope, label, day) {
  await scope.getByRole('button', { name: new RegExp('^' + label + ',') }).click();
  const input = page.getByRole('textbox', { name: label + ' 직접 입력' });
  await input.fill(day);
  await input.press('Enter');
}
async function issue(page, title, withTuition = false) {
  await page.getByRole('tab', { name: /^청구/ }).click();
  await page.getByRole('link', { name: '청구 발행으로' }).click();
  const form = dialog(page, '새 청구').getByRole('form', { name: '청구 발행' });
  await form.waitFor();
  assert.equal(await page.locator('.desk-panel').count(), 1);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  const titleInput = form.getByLabel('청구 항목');
  if (withTuition) {
    await titleInput.focus();
    await titleInput.evaluate((el) => el.blur());
    await form.getByText('청구 항목을 입력하세요.', { exact: true }).waitFor();
    await titleInput.fill(title);
    assert.equal(await form.getByText('청구 항목을 입력하세요.', { exact: true }).count(), 0);
    await selectField(page, form, '청구액 산정', 'calculate', '기본 수강료로 계산');
    await enterDay(page, form, '교습 시작일', '2026-10-01');
    await enterDay(page, form, '교습 종료일', '2026-10-31');
    const totalMinutes = form.getByLabel('총 교습시간 (분)');
    await totalMinutes.fill('900');
    const baseFee = form.getByLabel('기본 수강료 (원)');
    await baseFee.fill('120000');
    await form.locator('.staff-field', { has: page.getByLabel('기본 수강료 (원)') }).getByText('12만 원', { exact: true }).waitFor();
    const discount = form.getByLabel('감액 (원)');
    await discount.fill('20000');
    await form.locator('.staff-field', { has: page.getByLabel('감액 (원)') }).getByText('2만 원', { exact: true }).waitFor();
    await form.getByLabel('감액 사유').fill('가명 개별 감액');
    const finalAmount = form.getByLabel('청구 금액 (원)');
    assert.equal(await finalAmount.inputValue(), '100,000');
    await form.locator('.staff-field', { has: page.getByLabel('청구 금액 (원)') }).getByText('10만 원', { exact: true }).waitFor();
    await totalMinutes.fill('600');
    assert.equal(await form.getByLabel('청구 금액 (원)').inputValue(), '100,000');
  } else {
    await titleInput.fill(title);
    await form.getByLabel('청구 금액 (원)').fill('100000');
    assert.equal(await form.getByLabel('청구 금액 (원)').inputValue(), '100,000');
  }
  await button(form, '청구 발행').click();
  await form.waitFor({ state: 'hidden' });
  const invoice = billing(page).getByRole('article', { name: title });
  await invoice.getByText('수납 대기', { exact: true }).waitFor();
  return invoice;
}
async function screenshot(locator, name, dest = process.env.STAFF_BILLING_IMAGES) {
  if (!dest) return;
  mkdirSync(dest, { recursive: true });
  await locator.screenshot({
    path: join(dest, name + '.png'),
    animations: 'disabled',
  });
}

export async function checkManualCollections(context, origin) {
  const previous = process.env.STAFF_PG_MODE;
  const previousShareKey = process.env.STAFF_KAKAO_JAVASCRIPT_KEY;
  const page = await context.newPage();
  const guest = await context
    .browser()
    .newContext({ viewport: { width: 390, height: 844 }, locale: 'ko-KR' });
  const payer = await guest.newPage();
  try {
    await page.addInitScript(installSplitMotionProbe);
    delete process.env.STAFF_PG_MODE;
    delete process.env.STAFF_KAKAO_JAVASCRIPT_KEY;
    await page.goto(origin + '/s/A/work/');
    await button(page, '업무 메뉴 열기').click();
    await button(dialog(page, '업무 메뉴'), '채팅').click();
    await page.getByRole('heading', { name: '새 대화', level: 1 }).waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 0);
    await button(page, '업무 메뉴 열기').click();
    await button(dialog(page, '업무 메뉴'), '설정').click();
    await page.getByRole('heading', { name: '외부 서비스 연동', level: 1 }).waitFor();
    assert.match(page.url(), /\/s\/A\/settings/);
    await button(page, '업무 메뉴 열기').click();
    const settingsMenu = dialog(page, '업무 메뉴');
    assert.equal(await button(settingsMenu, '돌아가기').count(), 0);
    await button(settingsMenu, '홈').waitFor();
    await button(settingsMenu, '외부 서비스 연동').waitFor();
    await button(settingsMenu, '결제·수납').waitFor();
    await page.keyboard.press('Escape');
    const payments = page.getByRole('region', { name: '온라인 결제' });
    const messages = page.getByRole('region', { name: '메시지' });
    await payments.getByText('토스페이먼츠', { exact: true }).waitFor();
    await messages.getByText('NHN Cloud · 서버 관리', { exact: true }).waitFor();
    assert.equal(await messages.getByRole('button').count(), 0);
    await messages.getByRole('link', { name: /NHN Cloud 알림톡 안내/ }).waitFor();
    for (const logo of await page.locator('.integration-row img').all()) {
      await logo.evaluate((img) => img.decode());
    }
    await button(page, '상점 등록').click();
    const connection = dialog(page, '시험 상점 등록');
    await connection.waitFor();
    assert.equal(await connection.getAttribute('aria-modal'), 'false');
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.equal(await payments.isVisible(), false);
    await button(connection, '취소').waitFor();
    await button(connection, '저장').waitFor();
    assert.ok(await connection.getByLabel('상점 이름').evaluate(el => el === document.activeElement));
    const footerGap = await connection.evaluate(el => {
      const hint = el.querySelector('#merchant-webhook-hint').getBoundingClientRect();
      const actions = el.querySelector('.consult-actions').getBoundingClientRect();
      return actions.top - hint.bottom;
    });
    assert.ok(footerGap >= 12, `도움말과 패널 푸터 간격 ${footerGap}px`);
    await connection.getByLabel('상점 이름').fill('모바일 등록 검증');
    await connection.getByRole('heading').click();
    assert.ok(await connection.isVisible());
    const secret = connection.getByLabel('시크릿 키');
    await secret.fill('test_sk_browser_setup');
    await page.bringToFront();
    const refreshed = page.waitForResponse((r) => r.url() === origin + '/api/school/A/space');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await refreshed;
    assert.equal(await secret.inputValue(), 'test_sk_browser_setup');
    assert.ok(await secret.evaluate((input) => document.activeElement === input));
    await page.route('**/api/school/session', route => route.fulfill({ status: 503, json: {} }), { times: 1 });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.getByText('연결을 확인하지 못했습니다. 입력한 내용은 열려 있습니다.').waitFor();
    assert.equal(await connection.locator('input[name="mid"]').count(), 0);
    await connection.getByLabel('클라이언트 키').fill('test_ck_browser_setup');
    await button(connection, '저장').click();
    await connection.waitFor({ state: 'hidden' });
    await page.getByText('시험 상점 키를 저장했습니다.', { exact: true }).waitFor();
    await page.reload();
    await page.getByText('첫 거래 확인 전', { exact: true }).waitFor();
    await page.getByText('웹훅 설정', { exact: true }).click();
    await page.getByText(/보안 키 미등록/).waitFor();
    assert.match(await page.locator('.merchant-info code').innerText(), /^\/api\/pg\/toss-test\/~[\w-]+\/events$/);
    await button(page, '모바일 등록 검증 키 교체').click();
    const replace = dialog(page, '시험 상점 키 교체');
    await replace.waitFor();
    assert.equal(await replace.getAttribute('aria-modal'), 'false');
    assert.equal(await replace.getByLabel('시크릿 키').inputValue(), '');
    await page.keyboard.press('Escape');
    await replace.waitFor({ state: 'hidden' });
    const settingsUrl = page.url();
    const sameMerchant = button(page, '모바일 등록 검증 키 교체');
    assert.ok(await sameMerchant.evaluate(el => document.activeElement === el));
    await sameMerchant.click();
    await replace.getByLabel('클라이언트 키').fill('test_ck_browser_updated');
    await replace.getByLabel('시크릿 키').fill('test_sk_browser_updated');
    await button(replace, '저장').click();
    await replace.getByText('이 연결에 처음 등록한 클라이언트 키를 입력하세요.').waitFor();
    await replace.getByLabel('클라이언트 키').fill('test_ck_browser_setup');
    await button(replace, '저장').click();
    await replace.waitFor({ state: 'hidden' });
    await sameMerchant.waitFor();
    assert.ok(await sameMerchant.evaluate(el => document.activeElement === el));
    assert.equal(page.url(), settingsUrl);
    await checkTossPanelMotion(page, sameMerchant);
    await button(page, '업무 메뉴 열기').click();
    await button(dialog(page, '업무 메뉴'), '결제·수납').click();
    await page.getByRole('heading', { name: '결제·수납', level: 1 }).waitFor();
    assert.match(page.url(), /section=billing/);
    const billingSettingsUrl = page.url();
    assert.equal(await page.locator('dialog[open]').count(), 0);
    const shareSwitch = page.getByRole('switch', { name: '전달받은 사람의 한 건 대납 허용' });
    await shareSwitch.waitFor();
    assert.equal(await shareSwitch.isChecked(), true);
    await page.getByRole('switch', { name: '계좌 입금' }).check();
    await page.getByLabel('청구 학원명', { exact: true }).fill('참여 학원 A');
    await page.getByLabel('은행', { exact: true }).fill('검증 은행');
    await page.getByLabel('계좌번호', { exact: true }).fill('000-000000-00');
    await page.getByLabel('예금주', { exact: true }).fill('가명 수납처');
    await button(page, '저장').click();
    await page.getByText('수납 방식을 저장했습니다.', { exact: true }).waitFor();
    assert.equal(page.url(), billingSettingsUrl);
    await button(page, '업무 메뉴 열기').click();
    await button(dialog(page, '업무 메뉴'), '홈').click();
    await page.getByRole('table', { name: '학생 명부', exact: true }).waitFor();
    assert.match(page.url(), /\/s\/A\/students/);
    await button(page, '업무 메뉴 열기').click();
    await button(dialog(page, '업무 메뉴'), '업무 목록').click();
    await page.getByRole('heading', { name: '업무 목록' }).waitFor();
    assert.match(page.url(), /\/s\/A\/work/);
    await page.goto(origin + '/s/A/students/?student=S2');
    const invoice = await issue(page, '현장 수납 검증', true);
    await button(invoice, '링크 발급').click();
    const url = await invoice.getByLabel('한 건 대납 주소').inputValue();
    const lookupRequests = [];
    payer.on('request', (request) => lookupRequests.push(request.url()));
    await payer.goto(url);
    await payer.getByText('000-000000-00', { exact: true }).waitFor();
    await screenshot(payer.getByRole('main'), 'single-invoice-payer', process.env.STAFF_PAYER_IMAGES);
    assert.deepEqual(await guest.cookies(), []);
    assert.ok(lookupRequests.every((address) => !address.includes(new URL(url).hash.slice(1))));
    assert.equal(await payer.getByText(/서나린|보호가람|현장 수납 검증/).count(), 0);
    const summary = payer.getByRole('region', { name: '청구 내역' });
    const amount = summary.locator('strong');
    const before = await amount.boundingBox();
    let resume;
    const release = new Promise((resolve) => { resume = resolve; });
    await payer.route('**/api/payer/invoice', async (route) => { await release; await route.continue(); }, { times: 1 });
    try {
      await button(payer, '납부 상태 다시 조회').press('Enter');
      await payer.getByRole('status').filter({ hasText: '납부 상태를 확인하는 중' }).waitFor();
      assert.deepEqual(await amount.boundingBox(), before);
      assert.ok(await button(payer, '납부 상태 다시 조회').evaluate((el) => el === document.activeElement));
      assert.equal(await button(payer, '청구서 전달').getAttribute('aria-disabled'), 'true');
    } finally {
      resume();
    }
    await payer.getByText('수납 대기', { exact: true }).waitFor();
    await checkPayerShare(payer, url, screenshot);
    const recipient = await guest.newPage();
    await recipient.goto(await payer.evaluate(() => window.kakaoPayload.link.mobileWebUrl));
    await recipient.getByText('000-000000-00', { exact: true }).waitFor();
    for (const width of [390, 320]) {
      await payer.setViewportSize({ width, height: 780 });
      assert.ok(await payer.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await button(invoice, '수납 기록').click();
    const receipt = dialog(page, '수납 기록');
    await receipt.getByLabel('거래 참조번호 (선택)').fill('BANK-42');
    await button(receipt, '수납 기록').click();
    await invoice.getByText('수납 완료', { exact: true }).waitFor();
    await invoice.getByText(/계좌 입금.+BANK-42/).waitFor();
    await button(payer, '청구서 전달').click();
    await payer.getByText('수납 확인', { exact: true }).waitFor();
    assert.equal(await button(payer, '청구서 전달').count(), 0);
    assert.equal(await dialog(payer, '청구서 전달').count(), 0);
    assert.equal(await payer.getByText('000-000000-00', { exact: true }).count(), 0);
    await button(invoice, '링크 회수').click();
    await button(invoice, '링크 회수').waitFor({ state: 'hidden' });
    await button(recipient, '청구서 전달').click();
    await recipient.getByText(/새 링크를 요청/).waitFor();
    assert.equal(await button(recipient, '청구서 전달').count(), 0);
    assert.ok(lookupRequests.every((address) => !address.includes(new URL(url).hash.slice(1))));
    assert.equal(await button(invoice, 'PG 대조').count(), 0);
    await button(invoice, '환불 입력').click();
    const form = dialog(page, '환불 입력');
    await form.getByLabel('환불 금액 (원)').fill('30000');
    await selectField(page, form, '환불액 산정', 'calculate', '경과 교습시간으로 계산');
    await enterDay(page, form, '반환사유 발생일', '2026-10-10');
    await selectField(page, form, '교습 진행', 'started', '시작 후');
    await form.getByLabel('경과 시간 (분)').fill('200');
    await button(form, '기준액 적용').click();
    assert.equal(await form.getByLabel('환불 금액 (원)').inputValue(), '50,000');
    await form.getByLabel('환불 금액 (원)').fill('30000');
    await form.getByLabel('환불 사유').fill('계좌 반환 확인');
    await button(form, '환불 내용 확인').click();
    await button(dialog(page, '환불 확인'), '반환 기록').click();
    await invoice.getByText('부분 환불', { exact: true }).waitFor();
    await invoice.getByText('70,000원', { exact: true }).waitFor();
    await invoice.getByText('추가 반환 기준액 50,000원', { exact: true }).waitFor();
    await invoice.getByText('수강료 산정 내역', { exact: true }).click();
    await invoice.getByText('감액 사유 · 가명 개별 감액', { exact: true }).waitFor();
    await button(invoice, '환불 입력').click();
    await selectField(page, form, '환불액 산정', 'calculate', '경과 교습시간으로 계산');
    await enterDay(page, form, '반환사유 발생일', '2026-10-10');
    await selectField(page, form, '교습 진행', 'started', '시작 후');
    await form.getByLabel('경과 시간 (분)').fill('200');
    await button(form, '기준액 적용').click();
    assert.equal(await form.getByLabel('환불 금액 (원)').inputValue(), '20,000');
    await form.getByLabel('환불 사유').fill('남은 반환액 입금 확인');
    await button(form, '환불 내용 확인').click();
    await button(dialog(page, '환불 확인'), '반환 기록').click();
    await invoice.getByText('추가 반환 기준액 20,000원', { exact: true }).waitFor();
    assert.equal(await invoice.locator('dd').filter({ hasText: /^50,000원$/ }).count(), 2);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    // Multi-month classroom tuition issue, inspection, receipt, and two-step statutory withdrawal calculation.
    await page.goto(origin + '/s/A/students/?student=S2');
    await page.getByRole('tab', { name: /^청구/ }).click();
    await page.getByRole('link', { name: '청구 발행으로' }).click();
    const multiForm = dialog(page, '새 청구').getByRole('form', { name: '청구 발행' });
    await multiForm.waitFor();
    await multiForm.getByLabel('청구 항목').fill('2개월 대면 수강료');
    await selectField(page, multiForm, '청구액 산정', 'calculate', '기본 수강료로 계산');
    await enterDay(page, multiForm, '교습 시작일', '2026-10-01');
    await enterDay(page, multiForm, '교습 종료일', '2026-11-30');
    await multiForm.getByLabel('월별 교습 구간').waitFor();
    await multiForm.getByLabel('기본 수강료 (원)').fill('210000');
    await multiForm.getByLabel('1개월차 교습시간 (분)').fill('600');
    await multiForm.getByLabel('1개월차 실납부액 (원)').fill('120000');
    await multiForm.getByLabel('2개월차 교습시간 (분)').fill('600');
    await multiForm.getByLabel('2개월차 실납부액 (원)').fill('90000');
    await multiForm.getByText('월별 합계 210,000원 · 총 1200분 (청구액과 일치)', { exact: true }).waitFor();
    assert.equal(await multiForm.getByLabel('총 교습시간 (분)').inputValue(), '1200');
    assert.equal(await multiForm.getByLabel('청구 금액 (원)').inputValue(), '210,000');
    await button(multiForm, '청구 발행').click();
    await multiForm.waitFor({ state: 'hidden' });
    const multiInvoice = billing(page).getByRole('article', { name: '2개월 대면 수강료' });
    await multiInvoice.getByText('수납 대기', { exact: true }).waitFor();
    await multiInvoice.getByText('수강료 산정 내역', { exact: true }).click();
    await multiInvoice.getByText('1개월차', { exact: true }).waitFor();
    await multiInvoice.getByText('2개월차', { exact: true }).waitFor();
    await button(multiInvoice, '수납 기록').click();
    await button(dialog(page, '수납 기록'), '수납 기록').click();
    await multiInvoice.getByText('수납 완료', { exact: true }).waitFor();

    await button(multiInvoice, '환불 입력').click();
    const multiRefundForm = dialog(page, '환불 입력');
    await selectField(page, multiRefundForm, '환불액 산정', 'calculate', '경과 교습시간으로 계산');
    await enterDay(page, multiRefundForm, '반환사유 발생일', '2026-10-10');
    await selectField(page, multiRefundForm, '교습 진행', 'started', '시작 후');
    await multiRefundForm.getByLabel('경과 시간 (분)').fill('200');
    await multiRefundForm.getByText(/반환 기한 2026-10-15/).waitFor();
    await multiRefundForm.getByText('추가 반환 기준액 150,000원', { exact: true }).waitFor();
    await button(multiRefundForm, '기준액 적용').click();
    assert.equal(await multiRefundForm.getByLabel('환불 금액 (원)').inputValue(), '150,000');
    await multiRefundForm.getByLabel('환불 금액 (원)').fill('10000');
    await multiRefundForm.getByLabel('환불 사유').fill('다개월 1차 반환');
    await button(multiRefundForm, '환불 내용 확인').click();
    await button(dialog(page, '환불 확인'), '반환 기록').click();
    await multiInvoice.getByText('추가 반환 기준액 150,000원', { exact: true }).waitFor();

    await button(multiInvoice, '환불 입력').click();
    await selectField(page, multiRefundForm, '환불액 산정', 'calculate', '경과 교습시간으로 계산');
    await enterDay(page, multiRefundForm, '반환사유 발생일', '2026-10-10');
    await selectField(page, multiRefundForm, '교습 진행', 'started', '시작 후');
    await multiRefundForm.getByLabel('경과 시간 (분)').fill('200');
    await multiRefundForm.getByText('추가 반환 기준액 140,000원', { exact: true }).waitFor();
    await button(multiRefundForm, '취소').click();
    console.log(
      'PASS 320·390px 단건 입금 안내, 수강료 120,000원에서 감액 후 100,000원 청구, 30,000원과 남은 20,000원 반환 및 다개월(150,000원→140,000원) 원장 대조',
    );
    await page.goto(origin + '/s/A/settings/');
    await button(page, '상점 등록').click();
    await connection.getByLabel('상점 이름').fill('세션 만료 검사');
    await page.route('**/api/school/session', route => route.fulfill({ json: {session: null} }));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.getByRole('button', { name: '로그인', exact: true }).waitFor();
    assert.equal(await page.locator('input[name="secretKey"]').count(), 0);
  } finally {
    await guest.close();
    await page.close();
    if (previous !== undefined) process.env.STAFF_PG_MODE = previous;
    if (previousShareKey === undefined) delete process.env.STAFF_KAKAO_JAVASCRIPT_KEY;
    else process.env.STAFF_KAKAO_JAVASCRIPT_KEY = previousShareKey;
  }
}

async function checkTossPanelMotion(page, replaceOpener) {
  const viewport = page.viewportSize();
  const register = button(page, '상점 등록');
  const samples = () => page.evaluate(() => window.splitSamples);
  const nativeMotion = await page.evaluate(() => typeof document.startViewTransition === 'function');
  await page.bringToFront();
  await waitForSplitLayout(page);
  try {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 960 });
      for (const [opener, title] of [[register, '시험 상점 등록'], [replaceOpener, '시험 상점 키 교체']]) {
        const index = (await samples()).length;
        const panel = dialog(page, title);
        await opener.click();
        await panel.waitFor();
        await waitForSplitLayout(page);
        if (width === 1440) await button(panel, title + ' 닫기').click();
        else await page.keyboard.press('Escape');
        await panel.waitFor({ state: 'hidden' });
        await waitForSplitLayout(page);
        assert.ok(await opener.evaluate((node) => node === document.activeElement));
        if (nativeMotion) {
          const recent = (await samples()).slice(index);
          assert.deepEqual(recent.map(({ area, phase }) => [area, phase]), [['settings', 'open'], ['settings', 'close']]);
          assert.equal(recent[0].effects.find((effect) => effect.name === 'split-detail-in')?.duration, 240);
          assert.equal(recent[1].effects.find((effect) => effect.name === 'split-detail-out')?.duration, 150);
        }
      }
    }
    const beforeReducedMotion = await samples();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const panel = dialog(page, '시험 상점 등록');
    await register.click();
    await panel.waitFor();
    await button(panel, '취소').click();
    await panel.waitFor({ state: 'hidden' });
    assert.deepEqual(await samples(), beforeReducedMotion);
    console.log('PASS 토스 설정 · 등록/키 교체 1440/390px · 패널 열기/닫기 · 초점 복귀 · 모션 줄이기');
  } finally {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize(viewport);
  }
}
export async function checkBilling(teacher, manager) {
  assert.equal(await teacher.getByRole('tab', { name: /^청구/ }).count(), 0);
  assert.equal(await teacher.getByRole('region', { name: '청구 이력' }).count(), 0);
  const invoice = await issue(manager, '11월 수강료');
  await invoice.getByText('보호가람 · 로컬 모의 PG').waitFor();
  const notice = invoice.getByRole('region', {name:'청구 안내'});
  await notice.getByText('로컬 모의 알림톡').waitFor();
  await button(notice,'안내 요청').click();
  await notice.getByText('공급자 접수',{exact:true}).first().waitFor();
  await button(notice,'결과 확인').click();
  await notice.getByText('발송 완료',{exact:true}).first().waitFor();
  await notice.locator('summary').click();
  assert.equal(await notice.getByRole('listitem').count(),3);
  await button(invoice, '시험 수납').click();
  await button(dialog(manager, '시험 수납'), '시험 수납 처리').click();
  await invoice.getByText('수납 완료', { exact: true }).waitFor();
  await button(invoice, '환불 입력').click();
  const form = dialog(manager, '환불 입력');
  await form.evaluate((el) => Promise.allSettled(el.getAnimations().map((a) => a.finished)));
  const reviewButton = button(form, '환불 내용 확인');
  const reviewBox = await reviewButton.boundingBox();
  await form.getByLabel('환불 금액 (원)').fill('100001');
  await form.getByLabel('환불 사유').fill('가명 수강 변경');
  await form.getByText('환불 가능액을 초과했습니다.').waitFor();
  assert.ok(await button(form, '환불 내용 확인').isDisabled());
  assert.deepEqual(await reviewButton.boundingBox(), reviewBox);
  await form.getByLabel('환불 금액 (원)').fill('30000');
  await form.getByText('3만 원', { exact: true }).waitFor();
  await form.getByText('환불 후 순수납 70,000원').waitFor();
  assert.deepEqual(await reviewButton.boundingBox(), reviewBox);
  await button(form, '환불 내용 확인').click();
  const confirmation = dialog(manager, '환불 확인');
  await button(confirmation, '이전').click();
  assert.equal(await form.getByLabel('환불 금액 (원)').inputValue(), '30,000');
  await button(form, '환불 내용 확인').click();
  await confirmation.getByRole('heading', { name: '환불할 금액 30,000원' }).waitFor();
  await screenshot(confirmation, 'partial-refund');
  const requests = [],
    path = '**/api/school/*/students/*/billing/*/operations/*';
  await manager.route(path, async (route) => {
    requests.push(route.request().url());
    if (requests.length > 1) return route.continue();
    const res = await route.fetch();
    assert.equal(res.status(), 200);
    return route.abort('failed');
  });
  try {
    await button(confirmation, '환불 처리').click();
    await confirmation.getByRole('alert').waitFor();
    assert.equal(await button(confirmation, '이전').count(), 0);
    await button(confirmation, '같은 요청으로 재확인').click();
    await confirmation.waitFor({ state: 'hidden' });
    assert.deepEqual(requests, [requests[0], requests[0]]);
  } finally {
    await manager.unroute(path);
  }
  await invoice.getByText('부분 환불', { exact: true }).waitFor();
  assert.deepEqual(await invoice.locator('dd').allTextContents(), [
    '100,000원',
    '100,000원',
    '30,000원',
    '70,000원',
  ]);
  await button(invoice, 'PG 대조').click();
  const comparison = dialog(manager, 'PG 대조');
  await comparison.getByText('잔액 일치').waitFor();
  assert.deepEqual((await comparison.locator('dd').allTextContents()).slice(0, 2), ['70,000원', '70,000원']);
  await button(comparison, '닫기').click();
  const ledgerHistory = invoice.locator('.invoice-footer .invoice-history');
  assert.ok(await ledgerHistory.evaluate(el => el.open));
  assert.equal(await ledgerHistory.getByRole('listitem').count(), 3);
  for (const width of [320, 390, 1280]) {
    await manager.setViewportSize({ width, height: 850 });
    assert.equal(await manager.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await manager.locator('.save-toast[data-visible="true"]').waitFor({ state: 'hidden', timeout: 6500 });
  await screenshot(billing(manager), 'invoice-history');
  await screenshot(manager, 'invoice-notice', process.env.STAFF_WORK_IMAGES || '');
  await manager.setViewportSize({ width: 390, height: 844 });
  const detailURL = manager.url();
  await button(manager, '돌아가기').click();
  await manager.getByRole('region', { name: '청구 이력' }).getByRole('link', { name: '11월 수강료' }).waitFor();
  assert.equal(new URL(manager.url()).searchParams.get('tab'), 'billing');
  const list = await manager.context().newPage();
  try {
    await list.goto(new URL('/s/A/billing/?status=partial&q=11', detailURL).href);
    const row = list.getByRole('link', { name: '11월 수강료', exact: true });
    await row.click();
    await list.getByRole('heading', { name: '청구 상세' }).waitFor();
    assert.equal(new URL(list.url()).searchParams.get('record'), new URL(detailURL).searchParams.get('record'));
    await button(list, '청구 상세 닫기').click();
    await list.waitForFunction(() => document.activeElement?.getAttribute('data-focus')?.startsWith('invoice-'));
    assert.equal(new URL(list.url()).searchParams.get('status'), 'partial');
    assert.equal(await list.getByRole('searchbox').inputValue(), '11');
  } finally { await list.close(); }
}

// Both the hosted checkout script and the merchant HTTP transport are replaced in this isolated run.
async function checkCollectionPanel(page, origin) {
  const viewport = page.viewportSize();
  await page.addInitScript(() => {
    const start = document.startViewTransition;
    window.collectionTransitions = [];
    if (!start) return;
    document.startViewTransition = function (...args) {
      window.collectionTransitions.push(document.querySelector('[data-split-motion]')?.dataset.splitMotion);
      return start.apply(document, args);
    };
  });
  const phases = () => page.evaluate(() => window.collectionTransitions);
  const hasMotion = () => page.evaluate(() => typeof document.startViewTransition === 'function');
  const opener = button(page, '수납 방식');
  const panel = dialog(page, '수납 방식');
  try {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 960 });
      await page.goto(origin + '/s/A/billing/');
      await opener.click();
      await panel.getByRole('region', { name: '직접 수납 방식' }).waitFor();
      await waitForSplitLayout(page);
      assert.equal(await page.locator('.desk-panel').count(), 1);
      assert.equal(await page.locator('dialog[open]').count(), 0);
      const fields = ['청구 학원명', '은행', '계좌번호', '예금주'].map((name) => panel.getByLabel(name, { exact: true }));
      if (!(await fields[2].count())) await panel.getByRole('switch', { name: '계좌 입금', exact: true }).click();
      const boxes = await Promise.all(fields.map((field) => field.boundingBox()));
      assert.ok(boxes.every((box) => box.height === boxes[0].height && box.width === boxes[0].width));
      if (width === 1440) assert.equal(boxes[2].y, boxes[3].y);
      await fields[2].fill('12');
      await fields[3].focus();
      await panel.getByRole('alert').getByText(/숫자와 하이픈/).waitFor();
      const after = await Promise.all(fields.map((field) => field.boundingBox()));
      assert.ok(after.every((box, i) => box.height === boxes[i].height && box.width === boxes[i].width));
      if (width === 1440) assert.equal(after[2].y, after[3].y);
      if (width === 1440) await button(panel, '취소').click();
      else await page.keyboard.press('Escape');
      await panel.waitFor({ state: 'hidden' });
      await waitForSplitLayout(page);
      await page.waitForFunction(() => document.activeElement?.textContent?.trim() === '수납 방식');
      if (await hasMotion()) assert.deepEqual(await phases(), ['open', 'close']);
    }
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.locator('.invoice-title a').first().click();
    await dialog(page, '청구 상세').waitFor();
    await waitForSplitLayout(page);
    const beforeSwap = await phases();
    await opener.click();
    await panel.waitFor();
    await waitForSplitLayout(page);
    assert.deepEqual(await phases(), beforeSwap);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await button(panel, '수납 방식 닫기').click();
    await panel.waitFor({ state: 'hidden' });
    await opener.click();
    await panel.waitFor();
    assert.deepEqual(await phases(), beforeSwap);
    await button(panel, '수납 방식 닫기').click();
    await page.goto(origin + '/s/A/billing/?student=S2&record=new');
    const newInvoice = dialog(page, '새 청구');
    const title = newInvoice.getByLabel('청구 항목');
    await title.fill('가명 작성 중 청구');
    await opener.click();
    await button(newInvoice, '계속 작성').click();
    assert.equal(await title.inputValue(), '가명 작성 중 청구');
    await opener.click();
    await button(newInvoice, '입력 버리기').click();
    await panel.waitFor();
    await button(panel, '수납 방식 닫기').click();
    console.log('PASS 수납 방식 · 1440/390px 입력 정렬 · 열기/닫기 · 초점 복귀 · 상세 교체 · 모션 줄이기');
  } finally {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize(viewport);
  }
}

export async function checkTestCheckout(app, context, origin) {
  const keys = ['STAFF_PG_MODE', 'STAFF_TOSS_CLIENT_KEY', 'STAFF_TOSS_SECRET_KEY', 'STAFF_TOSS_TEST_MERCHANTS'];
  const prev = keys.map((k) => process.env[k]);
  const pg = app.get(PaymentGateway),
    original = pg.toss,
    page = await context.newPage();
  const orderTitle = '시험 상점 수강료';
  const calls = [];
  let payment = null;
  try {
    process.env.STAFF_PG_MODE = 'toss-test';
    process.env.STAFF_TOSS_CLIENT_KEY = 'test_ck_fixture';
    process.env.STAFF_TOSS_SECRET_KEY = 'test_sk_fixture';
    pg.toss = new TossTestGateway(async (url, init) => {
      const body = init.body && JSON.parse(init.body);
      calls.push({ url, body });
      if (url.endsWith('/confirm')) {
        payment = {
          mId: 'payer_browser',
          orderId: body.orderId,
          paymentKey: body.paymentKey,
          totalAmount: body.amount,
          balanceAmount: body.amount,
          currency: 'KRW',
          approvedAt: new Date().toISOString(),
          status: 'DONE',
          cancels: null,
        };
      } else if (url.endsWith('/cancel')) {
        payment = {
          ...payment,
          status: 'PARTIAL_CANCELED',
          balanceAmount: payment.totalAmount - body.cancelAmount,
          cancels: [
            {
              transactionKey: 'external-cancel-1',
              cancelStatus: 'DONE',
              cancelReason: body.cancelReason,
              cancelAmount: body.cancelAmount,
              canceledAt: new Date().toISOString(),
            },
          ],
        };
      }
      return Response.json(payment ?? { code: 'NOT_FOUND_PAYMENT' }, { status: payment ? 200 : 404 });
    });
    const mockCheckout = (target) => target.route('https://js.tosspayments.com/v2/standard', (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: `window.TossPayments = () => ({ payment: () => ({ requestPayment: async (o) => {
          const success = new URL(o.successUrl);
          success.searchParams.set('orderId', o.orderId);
          success.searchParams.set('amount', o.amount.value);
          success.searchParams.set('paymentKey', 'test-payment');
          if (o.windowTarget === 'self') {
            const checkout = new URL('https://checkout.example.test/card');
            checkout.searchParams.set('success', success);
            checkout.searchParams.set('cancel', o.failUrl);
            location.assign(checkout);
          } else location.assign(success);
        } }) });
        window.TossPayments.ANONYMOUS = 'ANONYMOUS';`,
      }),
    );
    await page.route('https://checkout.example.test/card?*', (route) => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html lang="ko"><meta charset="utf-8">
        <button id="cancel">취소</button><button id="success">인증</button>
        <script>const urls = new URLSearchParams(location.search);
        for (const button of document.querySelectorAll('button'))
          button.onclick = () => location.assign(urls.get(button.id));</script>`,
    }));
    await mockCheckout(page);
    await page.goto(origin + '/s/A/students/?student=S2');
    const invoice = await issue(page, orderTitle);
    await button(invoice, '시험 수납').click();
    await button(dialog(page, '시험 수납'), '시험 결제창 열기').click();
    await page.waitForURL('https://checkout.example.test/card?*');
    await button(page, '취소').click();
    await page.getByText('결제 인증을 마치지 않았습니다.').waitFor();
    assert.equal(await button(page, '시험 수납 승인').count(), 0);
    assert.equal(calls.filter((c) => c.url.endsWith('/confirm')).length, 0);
    await page.getByRole('link', { name: '청구 상세로 돌아가기' }).click();
    await button(invoice, '시험 수납').click();
    await button(dialog(page, '시험 수납'), '시험 결제창 열기').click();
    await page.waitForURL('https://checkout.example.test/card?*');
    await button(page, '인증').click();
    await page.getByRole('heading', { name: '시험 결제 확인' }).waitFor();
    const good = page.url(),
      bad = new URL(good);
    bad.searchParams.set('amount', '1');
    await page.goto(bad.href);
    await page.getByText('인증 결과가 청구 정보와 일치하지 않습니다.').waitFor();
    assert.equal(await button(page, '시험 수납 승인').count(), 0);
    await page.goto(good);
    await button(page, '시험 수납 승인').click();
    await invoice.getByText('수납 완료', { exact: true }).waitFor();
    await button(invoice, '환불 입력').click();
    const form = dialog(page, '환불 입력');
    await form.getByLabel('환불 금액 (원)').fill('30000');
    await form.getByLabel('환불 사유').fill('시험 수강 변경');
    await button(form, '환불 내용 확인').click();
    await button(dialog(page, '환불 확인'), '환불 처리').click();
    await invoice.getByText('부분 환불', { exact: true }).waitFor();
    assert.equal(calls.filter((c) => c.url.endsWith('/confirm')).length, 1);
    assert.equal(calls.filter((c) => c.url.endsWith('/cancel')).length, 1);
    assert.equal(payment.balanceAmount, 70000);

    payment = null;
    process.env.STAFF_TOSS_TEST_MERCHANTS = JSON.stringify([
      {
        org: 'A',
        mid: 'payer_browser',
        label: '가명 시험 학원',
        clientKey: 'test_ck_payer_browser',
        secretKey: 'test_sk_payer_browser',
        webhookKey: 'cd'.repeat(32),
      },
    ]);
    await checkCollectionPanel(page, origin);
    await button(page, '수납 방식').click();
    const settings = dialog(page, '수납 방식');
    await settings.waitFor();
    assert.equal(await page.locator('.desk-panel').count(), 1);
    assert.equal(await page.locator('dialog[open]').count(), 0);
    await selectField(page, settings, '새 청구의 시험 상점', 'mid/payer_browser', '가명 시험 학원');
    await button(settings, '저장').click();
    await settings.waitFor({ state: 'hidden' });
    await page.goto(origin + '/s/A/students/?student=S2');
    const sharedInvoice = await issue(page, '모바일 카드 수납 검증');
    await button(sharedInvoice, '링크 발급').click();
    const link = await sharedInvoice.getByLabel('한 건 대납 주소').inputValue();
    const guest = await context.browser().newContext({ viewport: { width: 390, height: 844 } });
    try {
      const payer = await guest.newPage();
      await mockCheckout(payer);
      await payer.goto(link);
      await payer.getByText('가명 시험 학원').waitFor();
      await button(payer, '카드·간편결제 시험').click();
      await button(payer, '시험 결제 승인').waitFor();
      assert.ok(!payer.url().includes(new URL(link).hash.slice(1)));
      await button(payer, '시험 결제 승인').click();
      await payer.getByText('수납 확인', { exact: true }).waitFor();
      assert.equal(await button(payer, '카드·간편결제 시험').count(), 0);
      await page.reload();
      await sharedInvoice.getByText('수납 완료', { exact: true }).waitFor();
      await sharedInvoice.getByText(/모바일 납부 ·/).waitFor();
      assert.equal(calls.filter((c) => c.url.endsWith('/confirm')).length, 2);
      console.log(
        'PASS 학원별 시험 상점 선택 → 청구 발급 → 보호자 모바일 카드 인증·승인 → 직원 원장 수납 완료',
      );
    } finally {
      await guest.close();
    }
  } finally {
    await page.close();
    pg.toss = original;
    keys.forEach((k, i) => {
      if (prev[i] === undefined) delete process.env[k];
      else process.env[k] = prev[i];
    });
  }
}
