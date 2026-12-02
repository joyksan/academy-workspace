import assert from 'node:assert/strict';

export async function checkPayerShare(page, url, screenshot) {
  const trigger = page.getByRole('button', { name: '청구서 전달', exact: true });
  const sheet = page.getByRole('dialog', { name: '청구서 전달', exact: true });
  const kakao = sheet.getByRole('button', { name: /카카오톡으로 전달/ });
  const sms = sheet.getByRole('link', { name: /SMS 문자로 전달/ });
  const copy = sheet.getByRole('button', { name: '주소 복사' });
  const message = '학원 청구서입니다. 링크에서 납부 정보를 확인해 주세요.';
  await page.evaluate(() => {
    const withQuery = new URL(location.href);
    withQuery.search = '?from=fixture';
    history.replaceState(null, '', withQuery);
    Object.defineProperties(navigator, {
      canShare: { configurable: true, value: () => true },
      share: { configurable: true, value: () => Promise.reject(new DOMException('취소', 'AbortError')) },
    });
  });
  await trigger.click();
  await sheet.waitFor();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await sheet.evaluate(async (element) => {
      await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
    });
    const aligned = await sheet.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return Math.abs(rect.bottom - innerHeight) <= 1 && Math.abs(rect.width - innerWidth) <= 1
        && element.scrollWidth <= element.clientWidth;
    });
    assert.ok(aligned, width + 'px 하단 시트 배치');
  }
  await screenshot(page, 'payer-forward', process.env.STAFF_PAYER_IMAGES);
  const uri = new URL(await sms.getAttribute('href'));
  assert.equal(uri.protocol, 'sms:');
  assert.equal(uri.pathname, '');
  assert.equal(uri.searchParams.get('body'), message + '\n' + url);
  assert.equal(uri.hash, '');
  await kakao.click();
  assert.ok(await sheet.isVisible());
  assert.equal(await sheet.getByRole('status').textContent(), '');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (data) => { window.sharedData = data; } });
  });
  await kakao.click();
  await sheet.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => window.sharedData), { text: message, url });

  await page.evaluate(() => {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'iPhone' });
  });
  await trigger.click();
  await sheet.getByRole('button', { name: /SMS 문자로 전달.*메시지 선택/ }).click();
  await sheet.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => window.sharedData), { text: message, url });
  await page.evaluate(() => {
    Object.defineProperties(navigator, {
      share: { configurable: true, value: undefined },
      clipboard: { configurable: true, value: { writeText: async () => { throw Error('권한 없음'); } } },
    });
  });
  await trigger.click();
  assert.equal(await sms.getAttribute('href'), 'sms:');
  await kakao.click();
  assert.equal(await sheet.getByRole('textbox', { name: '전달할 청구서 주소' }).inputValue(), url);
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (value) => { window.copied = value; };
  });
  await copy.click();
  await sheet.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.copied), url);

  // Only the Kakao app boundary is substituted. Use the authenticated staff-issued link and real public lookup.
  process.env.STAFF_KAKAO_JAVASCRIPT_KEY = 'b'.repeat(32);
  await page.evaluate(() => {
    window.Kakao = {
      isInitialized: () => false,
      init: (key) => { window.appKey = key; },
      Share: { sendDefault: (data) => { window.kakaoPayload = data; } },
    };
    delete navigator.userAgent;
  });
  const current = page.waitForResponse((response) => response.url().endsWith('/api/payer/invoice'));
  await trigger.click();
  assert.equal((await (await current).json()).kakaoShareKey, 'b'.repeat(32));
  await kakao.click();
  await sheet.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.appKey), 'b'.repeat(32));
  assert.deepEqual(await page.evaluate(() => window.kakaoPayload), {
    objectType: 'text', text: message, link: { webUrl: url, mobileWebUrl: url }, buttonTitle: '청구서 열기',
  });
  console.log('PASS 한 건 청구 전달 · 카카오 템플릿, SMS 본문, 공유 취소, 주소 복사와 수동 복구');
}
