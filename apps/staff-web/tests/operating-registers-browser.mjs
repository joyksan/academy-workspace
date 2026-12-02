import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { seoulDay } from '../dist/shared/school.js';
import { authPool, staffAuth } from '../dist/server/identity.js';
import { chooseStaffSelect, exerciseOpenStaffSelect, useCompatibilitySelect } from './controls.mjs';
export async function checkOperatingRegistersBrowser({ manager, teacher, origin, ownerUrl }) {
  await useCompatibilitySelect(manager.context());
  assert.match(new URL(ownerUrl).pathname, /^\/staff_check_[0-9a-f]{16}$/);
  const owner = authPool(ownerUrl);
  try {
    const { user } = await staffAuth(owner, true).api.signUpEmail({ body: {
      email: 'register-picker-' + randomUUID() + '@academy.example', password: randomUUID(), name: '가명 장부 담당',
    } });
    await owner.query("INSERT INTO school.employees(actor,auth_id,name) VALUES('PICKER-M2',$1,'가명 장부 담당')", [user.id]);
    await owner.query("INSERT INTO school.memberships(org,actor,role) VALUES('A','PICKER-M2','operator')");
  } finally {
    await owner.end();
  }
  await manager.setViewportSize({ width: 1440, height: 900 });
  await manager.goto(origin + '/s/A/billing/?section=registers');
  await manager.getByRole('heading', { name: '운영 장부', exact: true }).waitFor();
  const books = manager.getByRole('combobox', { name: '장부 선택', exact: true });
  await chooseStaffSelect(manager, books, 'staff', '직원 명부');
  async function settled() {
    await manager.waitForFunction(
      () => !document.querySelector('[data-split-motion],[data-split-fallback],[data-split-resize]'),
    );
    await manager.evaluate(() => document.fonts.ready);
  }
  const row = manager.getByRole('link', { name: '한도윤', exact: true }).first();
  await row.waitFor();
  await row.click();
  const dialog = manager.getByRole('dialog', { name: '한도윤' });
  await dialog.getByRole('button', { name: '전체 보기' }).click();
  const edit = dialog.getByRole('button', { name: '원본 편집' });
  assert.equal(await dialog.getByLabel('담당업무').count(), 0);
  await edit.click();
  await dialog.getByLabel('담당업무').waitFor();
  assert.equal(await dialog.locator('dl').count(), 0);
  await dialog.getByLabel('담당업무').fill('가명 폐기할 업무');
  await dialog.getByRole('button', { name: '취소' }).click();
  const discard=manager.getByRole('dialog',{name:'저장하지 않은 변경사항'});
  await discard.getByRole('button',{name:'계속 작성'}).click();
  await manager.waitForFunction(()=>document.activeElement?.value==='가명 폐기할 업무');
  await dialog.getByRole('button',{name:'취소'}).click();
  await discard.getByRole('button',{name:'버리고 나가기'}).click();
  await edit.waitFor();
  assert.ok(await edit.evaluate((el) => el === document.activeElement));
  await manager.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await row.evaluate((el) => el === document.activeElement));
  const actions = manager.getByRole('button', { name: '장부 작업' });
  await actions.click();
  await manager.getByRole('link', { name: '직원 원본 등록' }).click();
  const source = manager.getByRole('dialog', { name: '직원 원본 등록', exact: true });
  const account = source.getByRole('combobox', { name: '직원 계정', exact: true });
  await exerciseOpenStaffSelect(manager, account, 'T1', '한도윤');
  await exerciseOpenStaffSelect(manager, account, '~no-account', '계정 없음');
  await manager.keyboard.press('Escape');
  await source.waitFor({ state: 'hidden' });
  await actions.click();
  await manager.getByRole('link', { name: '장부 권한' }).click();
  const permission = manager.getByRole('dialog', { name: '장부 권한', exact: true });
  await exerciseOpenStaffSelect(manager, permission.getByRole('combobox', { name: '운영 담당' }), 'PICKER-M2', '가명 장부 담당');
  await exerciseOpenStaffSelect(manager, permission.getByRole('combobox', { name: '허용 범위' }), 'read', '열람');
  await manager.keyboard.press('Escape');
  await permission.waitFor({ state: 'hidden' });
  await actions.click();
  await manager.getByRole('link', { name: '서류 비치 확인' }).click();
  const form = manager.getByRole('dialog', { name: '서류 비치 확인' });
  await exerciseOpenStaffSelect(manager, form.getByRole('combobox', { name: '비치 서류' }), 'registration', '학원설립·운영등록증명서');
  await exerciseOpenStaffSelect(manager, form.getByRole('combobox', { name: '비치 서류' }), 'rules', '학원 원칙');
  await form.getByLabel('비치 위치').fill('가명 운영실');
  await form.getByLabel('확인 근거').fill('가명 점검');
  await form.getByRole('button', { name: '비치 확인 저장' }).click();
  await form.waitFor({ state: 'hidden' });
  assert.ok(await actions.evaluate((el) => el === document.activeElement));
  await manager.getByText('준영구 비치 서류', { exact: true }).click();
  await manager.getByText(/학원 원칙 · 가명 운영실/).waitFor();
  for (const width of [1440, 1024, 390, 320]) {
    await manager.setViewportSize({ width, height: 900 });
    for (const theme of ['light', 'dark']) {
      await manager.emulateMedia({ colorScheme: theme });
      await settled();
      for (const control of [
        manager.getByLabel('장부 선택'),
        manager.getByRole('button', { name: '점검 조건' }),
        manager.getByRole('link', { name: '발급·정정' }),
        actions,
      ]) {
        assert.ok(
          await control.evaluate((el) => {
            const r = el.getBoundingClientRect();
            return r.left >= 0 && r.right <= innerWidth + 1;
          }),
          '장부 도구 가로 범위 ' + width,
        );
      }
      await row.scrollIntoViewIfNeeded();
      const before = await row.boundingBox();
      await row.click();
      await dialog.waitFor();
      await manager.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await settled();
      const after = await row.boundingBox();
      assert.ok(await row.evaluate((el) => el === document.activeElement));
      assert.ok(
        Math.abs(before.x - after.x) <= 1 && Math.abs(before.y - after.y) <= 1,
        JSON.stringify({ width, theme, before, after }),
      );
      assert.ok(await manager.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }
  }
  await manager.setViewportSize({ width: 1440, height: 900 });
  const invoiceRoot = origin + '/api/school/A';
  const methods = await (await manager.request.get(invoiceRoot + '/billing/methods')).json();
  const put = async (path, data) => {
    const response = await manager.request.put(path, { headers: { origin }, data });
    assert.equal(response.status(), 200, await response.text());
  };
  const invoiceId = randomUUID();
  const mode = process.env.STAFF_PG_MODE;
  process.env.STAFF_PG_MODE = 'manual';
  try {
    if (!methods.methods.includes('bank')) await put(invoiceRoot + '/billing/methods', {
      ...methods, methods: [...methods.methods, 'bank'],
    });
    const invoice = invoiceRoot + '/students/S2/billing/' + invoiceId;
    await put(invoice, { title: '가명 원부 선택기', amount: 15000, guardian: 'G1' });
    await put(invoice + '/operations/' + randomUUID(), { kind: 'receipt', amount: 15000, method: 'bank', businessDay: seoulDay() });
  } finally {
    if (mode === undefined) delete process.env.STAFF_PG_MODE;
    else process.env.STAFF_PG_MODE = mode;
  }
  await chooseStaffSelect(manager, books, 'receipts', '교습비등 영수증 원부');
  const receipts = manager.getByRole('table', { name: '교습비등 영수증 원부', exact: true });
  await receipts.locator('tbody a[href*=' + JSON.stringify(invoiceId) + ']').click();
  const receipt = manager.getByRole('dialog');
  await receipt.getByRole('button', { name: '원본 편집' }).click();
  const substitute = receipt.getByRole('combobox', { name: '대체 전표 종류' });
  await exerciseOpenStaffSelect(manager, substitute, 'card', '신용카드 전표');
  await exerciseOpenStaffSelect(manager, substitute, '~statutory', '별지 제24호');
  await receipt.getByRole('button', { name: '취소' }).click();
  await manager.keyboard.press('Escape');
  await receipt.waitFor({ state: 'hidden' });
  await chooseStaffSelect(manager, books, 'students', '수강생 대장');
  const conditions = manager.getByRole('button', { name: '점검 조건' });
  await conditions.click();
  const campus = manager.getByRole('combobox', { name: '점검 지점', exact: true });
  await chooseStaffSelect(manager, campus, 'campus:동관', '동관');
  await manager.getByRole('button', { name: '적용', exact: true }).click();
  const classLink = manager.getByRole('link', { name: '독해 기초 · 동관' });
  await classLink.waitFor();
  assert.equal(await manager.getByRole('link', { name: /· 서관$/ }).count(), 0);
  await classLink.click();
  assert.equal(new URL(manager.url()).searchParams.get('class'), 'C1');
  await manager.getByRole('heading', { name: '수강생 대장', exact: true }).waitFor();
  await manager.goBack();
  await classLink.waitFor();
  await manager.getByRole('button', { name: '동관 해제' }).click();
  const register = manager.getByRole('link', { name: '반별 수강생 대장 열기', exact: true });
  await register.waitFor();
  for (const width of [1440, 320]) {
    await manager.setViewportSize({ width, height: 900 });
    const style = await register.evaluate((element) => {
      const pane = element.closest('[data-split-pane="list"]').getBoundingClientRect();
      const box = element.getBoundingClientRect();
      return {
        icons: element.querySelectorAll('svg[aria-hidden="true"]').length,
        button: element.classList.contains('button'),
        inside: box.left >= pane.left + 12 && box.right <= innerWidth && box.height >= 28,
      };
    });
    assert.deepEqual(style, { icons: 2, button: true, inside: true });
    const icon = books.locator('..').locator('.select-leading[aria-hidden="true"]');
    assert.ok(await icon.isVisible());
  }
  await register.press('Enter');
  assert.ok(manager.url().includes('section=register'));
  assert.equal(
    (await teacher.request.get(origin + '/api/school/A/operating-registers/options')).status(),
    403,
  );
}
