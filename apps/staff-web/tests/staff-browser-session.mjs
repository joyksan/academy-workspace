import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { buildServer } from '../dist/server/api.js';
import { PaymentGateway } from '../dist/server/payment-gateway.js';
import { registerDynamicOrgFallback } from '../dist/server/platform.js';

export async function runStaffBrowser(scenarios, requested) {
  const origin = process.env.STAFF_ORIGIN,
    ownerUrl = process.env.STAFF_TEST_OWNER_URL;
  assert.match(new URL(ownerUrl).pathname, /^\/staff_check_[0-9a-f]{16}$/);
  const app = await buildServer(),
    root = fileURLToPath(new URL('../out/', import.meta.url));
  app.useStaticAssets({ root, index: ['index.html'] });
  registerDynamicOrgFallback(app, root);
  await app.listen(Number(new URL(origin).port), '127.0.0.1');
  let browser;
  try {
    browser =
      process.env.STAFF_BROWSER === 'webkit'
        ? await webkit.launch()
        : await chromium.launch({ channel: 'chrome' });
    const sessions = [];
    const errors = [];
    for (const [email, password] of [
      ['desk@academy.example', process.env.STAFF_DESK_PASSWORD],
      ['teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD],
    ]) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 960 },
        locale: 'ko-KR',
        timezoneId: 'Asia/Seoul',
      });
      const res = await context.request.post(origin + '/api/auth/sign-in/email', {
        headers: { origin },
        data: { email, password },
      });
      assert.equal(res.status(), 200);
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      page.on('pageerror', (error) => errors.push(error.message));
      sessions.push(page);
    }
    const [manager, teacher] = sessions;
    const args = { origin, manager, teacher, browser, ownerUrl, gateway: app.get(PaymentGateway) };
    const failures = [];
    const selected = requested ? scenarios.filter((s) => s.name === requested) : scenarios;
    assert.ok(selected.length, '검증할 화면 시나리오를 확인하세요.');
    for (const scenario of selected) {
      try {
        await scenario(args);
        console.log('PASS ' + scenario.name);
      } catch (error) {
        console.error('FAIL ' + scenario.name, error);
        failures.push(error);
      }
    }
    assert.deepEqual(errors, []);
    if (failures.length) throw new AggregateError(failures, '직원 업무 화면 검증');
  } finally {
    await browser?.close();
    await app.close();
  }
}
