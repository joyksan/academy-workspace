import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

async function choose(page, root, label, option) {
  const field = root.getByRole('combobox', { name: label, exact: true });
  if (await field.evaluate((e) => e.tagName === 'SELECT')) {
    const value = await field.locator('option').filter({ hasText: option }).getAttribute('value');
    assert.ok(value);
    await field.selectOption(value);
  } else {
    await field.click();
    await page.getByRole('option', { name: option }).click();
  }
}
export async function checkBankReconciliation({ manager: page, teacher, origin }) {
  const mode = process.env.STAFF_PG_MODE;
  process.env.STAFF_PG_MODE = 'manual';
  const tag = randomUUID().slice(0, 8),
    url = origin + '/s/A/billing/?section=bank',
    base = origin + '/api/school/A',
    payer = '가명 입금 ' + tag;
  const first = '대사 수강 A ' + tag,
    second = '대사 수강 B ' + tag;
  const put = async (path, data) => {
    const r = await page.request.put(base + path, { headers: { origin }, data });
    assert.equal(r.status(), 200, await r.text());
    return r.json();
  };
  try {
    const policy = await (await page.request.get(base + '/billing/methods')).json();
    if (!policy.methods.includes('bank') || !policy.methods.includes('terminal'))
      await put('/billing/methods', {
        version: policy.version,
        methods: [...new Set([...policy.methods, 'bank', 'terminal'])],
      });
    for (const [title, amount] of [
      [first, 100000],
      [second, 50000],
    ])
      await put('/students/S2/billing/' + randomUUID(), { title, amount, guardian: 'G1' });
    await page.goto(url);
    const button = (root, name) => root.getByRole('button', { name, exact: true });
    await button(page, '입금 접수').click();
    let panel = page.getByRole('dialog', { name: '입금 접수' });
    await panel.getByLabel('입금 계좌 식별자').fill('가명 계좌');
    await panel.getByLabel('은행 원거래 번호').fill(tag);
    await panel.getByLabel('입금 표시명').fill(payer);
    await panel.getByLabel('입금액', { exact: true }).fill('150000');
    await button(panel, '전체 보기').click();
    assert.equal(await page.locator('[data-split-pane="list"]').isVisible(), false);
    assert.equal(await panel.getByLabel('입금 표시명').inputValue(), payer);
    await button(panel, '패널 보기').click();
    await button(panel, '입금 저장').click();
    panel = page.getByRole('dialog', { name: '입금 배분' });
    await panel.getByText('미배분 150,000원', { exact: true }).waitFor();
    await choose(page, panel, '배분할 청구', new RegExp(first));
    await panel.getByLabel('배분액', { exact: true }).fill('100000');
    await choose(page, panel, '추가 배분할 청구', new RegExp(second));
    await panel.getByLabel('추가 배분액', { exact: true }).fill('30000');
    await panel.getByLabel('처리 근거').fill('납부자 확인');
    await button(panel, '배분 확정').click();
    await panel.getByText('미배분 20,000원', { exact: true }).waitFor();
    await button(panel, second).click();
    await page.getByText('부분 수납', { exact: true }).first().waitFor();
    await page.getByRole('link', { name: '배분한 입금 보기' }).click();
    await panel.getByText('미배분 20,000원', { exact: true }).waitFor();
    await button(panel, '입금 배분 닫기').click();
    await page.getByRole('link', { name: '배분한 입금 보기' }).waitFor();
    await page.goto(url);
    const row = page.getByRole('row').filter({ hasText: payer }),
      opener = button(row, payer);
    await opener.waitFor();
    for (const width of [1440, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: width <= 390 ? 'dark' : 'light' });
      await opener.scrollIntoViewIfNeeded();
      if (width <= 390) {
        const amount = row.getByText('150,000원', { exact: true });
        const status = row.locator('small[aria-hidden]').filter({ hasText: '미배분 20,000원' });
        assert.ok(await status.isVisible(), '좁은 화면에서 처리 상태가 금액 아래 표시됨');
        for (const field of [amount, status]) {
          const box = await field.boundingBox();
          assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, '가로로 밀지 않고 원금액·상태 확인');
        }
      }
      const before = await opener.boundingBox();
      const headerY = (
        await page.getByRole('table', { name: '입금 배분' }).getByRole('row').first().boundingBox()
      ).y;
      await opener.click();
      await panel.getByText('미배분 20,000원', { exact: true }).waitFor();
      await page.waitForFunction(
        () => !document.querySelector('[data-split-motion],[data-split-fallback]'),
      );
      if (await page.locator('[data-split-pane="list"]').isVisible()) {
        const header = await page
          .getByRole('table', { name: '입금 배분' })
          .getByRole('row')
          .first()
          .boundingBox();
        assert.ok(Math.abs(header.y - headerY) <= 1, '패널을 열어도 목록 머리 위치 유지 · ' + width);
      }
      await button(panel, '입금 배분 닫기').click();
      await panel.waitFor({ state: 'hidden' });
      await page.waitForFunction(
        () => !document.querySelector('[data-split-motion],[data-split-fallback]'),
      );
      await page.waitForFunction(
        (label) => document.activeElement?.textContent?.trim() === label,
        payer,
      );
      assert.equal(await opener.evaluate((el) => el === document.activeElement), true);
      const after = await opener.boundingBox();
      assert.ok(Math.abs(before.y - after.y) <= 1, '입금 행 위치');
    }
    await page.setViewportSize({ width: 1440, height: 960 });
    const invoice = randomUUID(),
      card = '단말 수강 ' + tag,
      posted = '2026-08-05',
      paid = '2026-08-07';
    await put('/students/S2/billing/' + invoice, { title: card, amount: 105000, guardian: 'G1' });
    await put('/students/S2/billing/' + invoice + '/operations/' + randomUUID(), {
      kind: 'receipt',
      amount: 105000,
      method: 'terminal',
      businessDay: posted,
      evidence: '전표-' + tag,
    });
    await put('/bank-reconciliation/commands/' + randomUUID(), {
      kind: 'receipt',
      purpose: 'settlement',
      account: '가명 상점 계좌',
      reference: 'PG-' + tag,
      payer: '가명 가맹점',
      amount: 103000,
      day: paid,
    });
    await page.goto(url + '&status=line');
    await button(page, '정산 명세 등록').click();
    const create = page.getByRole('dialog', { name: '정산 명세 등록' });
    for (const width of [1440, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForFunction(
        () => !document.querySelector('[data-split-motion],[data-split-fallback]'),
      );
      // Capture all rectangles in the same frame while the workspace responds to resize.
      const [a, b, form] = await create.locator('form').evaluate((element) => {
        const box = (node) => {
          const { x, y, width } = node.getBoundingClientRect();
          return { x, y, width };
        };
        return [
          element.querySelector('[aria-label="거래일"]'),
          element.querySelector('[aria-label="입금 예정일"]'),
          element,
        ].map(box);
      });
      assert.ok(
        a.x >= form.x - 1 && b.x + b.width <= form.x + form.width + 1,
        '정산 날짜가 패널 안에 표시 · ' + width,
      );
      assert.ok(
        form.width < 340 ? b.y > a.y : Math.abs(b.y - a.y) <= 1,
        '사용 가능한 폼 폭에 맞춘 날짜 필드 · ' + width,
      );
    }
    await page.setViewportSize({ width: 1440, height: 960 });
    await choose(page, create, '정산 경로', '현장 단말');
    for (const [field, value] of Object.entries({
      가맹점: '가명 상점 ' + tag,
      카드사: '가명 카드',
      '거래·단말 전표 번호': '전표-' + tag,
      '원 주문 번호': invoice,
      거래일: posted,
      '입금 예정일': paid,
      매출액: '105000',
      수수료: '2000',
      '예정 입금액': '103000',
    }))
      await create.getByLabel(field, { exact: true }).fill(value);
    await button(create, '정산 명세 저장').click();
    const settle = page.getByRole('dialog', { name: 'PG·단말 정산' });
    await choose(page, settle, '원장 거래', new RegExp(card));
    await choose(page, settle, '가맹점 지급 통장 원본', new RegExp('PG-' + tag));
    await settle.getByLabel('매칭 근거', { exact: true }).fill('가맹점 지급 원본 확인');
    await button(settle, '입금 대조 저장').click();
    await settle.getByText(/대사 완료.*실입금 103,000원.*차이 0원/).waitFor();
    await page.goto(url + '&status=request');
    await button(page, '환불 신청').click();
    const submit = page.getByRole('dialog', { name: '환불 신청' });
    await choose(page, submit, '환불할 청구', new RegExp(card));
    await submit.getByLabel('환불 신청액').fill('15000');
    await submit.getByLabel('환불 요청 사유').fill('수강 변경');
    await choose(page, submit, '결재 담당', '윤서진');
    await choose(page, submit, '환급 수단', '현장 카드');
    await button(submit, '환불 신청 저장').click();
    const refund = page.getByRole('dialog', { name: '환불 결재' });
    await refund.getByLabel('결재 사유').fill('원 청구 확인');
    await button(refund, '결재 결과 저장').click();
    await refund.getByText('실제 환불 실행 대기', { exact: true }).waitFor();
    await button(refund, '승인된 환불 실행').click();
    await refund.getByText('실제 환불 완료', { exact: true }).waitFor();
    const denied = await teacher.request.get(base + '/bank-reconciliation');
    assert.equal(denied.status(), 403);
  } finally {
    process.env.STAFF_PG_MODE = mode;
    await page.setViewportSize({ width: 1440, height: 960 });
  }
}
