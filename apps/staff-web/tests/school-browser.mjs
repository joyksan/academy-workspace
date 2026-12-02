import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import {
  checkDialogMotion,
  checkRepeatedSaves,
  checkSortAndAccount,
  useCompatibilitySelect,
  controlImage,
  rowBounds,
  toast,
} from './controls.mjs';
import { checkGuardianCalendar, checkLessonCalendar, checkCalendarBoundary } from './calendar.mjs';
import { checkFinanceDesk } from './finance-desk.mjs';
import { checkBilling, checkManualCollections, checkTestCheckout } from './billing.mjs';
import { checkFilterLayout } from './filter-layout.mjs';
import { checkLoadingLayout } from './loading-layout.mjs';
import { checkRegistration } from './registration.mjs';
import { checkSplitMotion } from './split-motion.mjs';
import { checkConsultations } from './consultations.mjs';
import { checkPhase1Boundaries } from './phase1-boundaries.mjs';
import { buildServer } from '../dist/server/api.js';
import { registerDynamicOrgFallback } from '../dist/server/platform.js';

const origin = process.env.STAFF_ORIGIN;
const app = await buildServer();
const staticRoot = fileURLToPath(new URL('../out/', import.meta.url));
app.useStaticAssets({ root: staticRoot, index: ['index.html'] });
registerDynamicOrgFallback(app, staticRoot);
await app.listen(Number(new URL(origin).port), '127.0.0.1');
const browser =
  process.env.STAFF_BROWSER === 'webkit'
    ? await webkit.launch()
    : await chromium.launch({
        channel: process.env.STAFF_BROWSER || 'chrome',
        headless: true,
        ignoreDefaultArgs: ['--hide-scrollbars'],
      });
const desktop = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'ko-KR' });
const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  locale: 'ko-KR',
  timezoneId: 'America/Los_Angeles',
});
desktop.setDefaultTimeout(10000);
mobile.setDefaultTimeout(10000);
await Promise.all([useCompatibilitySelect(desktop), useCompatibilitySelect(mobile)]);
const teacher = await desktop.newPage(),
  manager = await mobile.newPage();
const errors = [];
for (const page of [teacher, manager]) {
  page.on('pageerror', (error) => errors.push(error.message));
}
const button = (page, name) => page.getByRole('button', { name, exact: true });
const heading = (page, name) => page.getByRole('heading', { name, exact: true });
const waitText = (part, value) => part.getByText(value, { exact: true }).waitFor();
const keypress = (page, key) => page.keyboard.press(key);
const capture = async (page, name) => {
  if (!process.env.STAFF_QA_IMAGES) return;
  mkdirSync(process.env.STAFF_QA_IMAGES, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: process.env.STAFF_QA_IMAGES + '/' + name + '.png', animations: 'disabled' });
};
async function login(page, email, password) {
  await heading(page, '직원 로그인').waitFor();
  await page.getByLabel('직원 이메일').fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill(password);
  await button(page, '로그인').click();
}
const row = (page) => page.locator('.mark-row').filter({ hasText: '서나린' });
const labels = { present: '출석', absent: '결석', late: '지각' };
const change = async (page, status) => {
  await row(page)
    .getByRole('button', { name: /서나린 S2 출결 (입력|.+ 정정)/ })
    .click();
  await row(page).getByRole('radio', { name: labels[status], exact: true }).check();
};
const save = async (page) => button(page, '서나린 S2 출결 저장').click();
try {
  await teacher.goto(origin);
  await heading(teacher, '직원 로그인').waitFor();
  await teacher.getByRole('link', { name: '보호자 포털', exact: true }).waitFor();
  await teacher.getByRole('link', { name: '학생 포털', exact: true }).waitFor();
  assert.equal(await teacher.getByRole('link', { name: '공유폴더 시안 열기', exact: true }).count(), 0);
  await teacher.evaluate(() => document.fonts.ready);
  const loginButton = button(teacher, '로그인');
  const loginBox = await loginButton.boundingBox();
  await login(teacher, 'unknown@academy.example', 'synthetic-invalid-login');
  await teacher.getByRole('alert').getByText('이메일과 비밀번호를 확인해 주세요.').waitFor();
  assert.deepEqual(await loginButton.boundingBox(), loginBox);
  await login(teacher, 'teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD);
  await heading(teacher, '수업별 출결').waitFor();
  await button(teacher, '업무 목록').click();
  await heading(teacher, '업무 목록').waitFor();
  await capture(teacher, 'home');
  await button(teacher, '출결부 열기').click();
  await heading(teacher, '독해 기초').waitFor();
  await button(teacher, '돌아가기').click();
  await heading(teacher, '업무 목록').waitFor();
  await teacher.waitForFunction(
    () => document.activeElement?.getAttribute('data-focus') === 'start-attendance',
  );
  await button(teacher, '수업별 출결').click();
  await checkLessonCalendar(teacher, 'night', false);
  await teacher.getByRole('button', { name: /16:00.*독해 기초/ }).click();
  await heading(teacher, '독해 기초').waitFor();
  const first = teacher.locator('[data-student-cell="S5"]');
  await first.focus();
  await keypress(teacher, 'ArrowDown');
  await keypress(teacher, 'Enter');
  await row(teacher).getByRole('radiogroup').waitFor();
  await keypress(teacher, 'Escape');
  await teacher.waitForFunction(() => document.activeElement?.getAttribute('data-student-cell') === 'S2');
  const deep = teacher.url();
  await manager.goto(deep);
  await login(manager, 'desk@academy.example', process.env.STAFF_DESK_PASSWORD);
  await heading(manager, '독해 기초').waitFor();
  const teacherBounds = await rowBounds(teacher),
    managerBounds = await rowBounds(manager);
  await change(manager, 'absent');
  await change(teacher, 'present');
  await row(teacher).getByRole('radio', { name: '출석', exact: true }).press('Enter');
  await toast(teacher).filter({ hasText: '서나린(S2) · 출석 기록을 저장했습니다.' }).waitFor();
  assert.deepEqual(await rowBounds(teacher), teacherBounds);
  await controlImage(teacher, 'attendance-saved');
  await save(manager);
  await manager
    .getByRole('alert')
    .getByText(/다른 직원이 먼저 저장했습니다/)
    .waitFor();
  assert.deepEqual(await rowBounds(manager), managerBounds);
  await waitText(row(manager).locator('.att-status'), '출석');
  await change(manager, 'late');
  await save(manager);
  await toast(manager).filter({ hasText: '서나린(S2) · 지각 기록을 저장했습니다.' }).waitFor();
  assert.deepEqual(await rowBounds(manager), managerBounds);
  const toastBox = await toast(manager).boundingBox();
  assert.ok(Math.abs(toastBox.x + toastBox.width / 2 - 195) < 1);
  await button(teacher, '수업 명부 새로고침').click();
  await waitText(row(teacher).locator('.att-status'), '지각');
  await capture(teacher, 'roster');
  for (const width of [320, 390, 768, 1024, 1440]) {
    await teacher.setViewportSize({ width, height: 900 });
    assert.equal(await teacher.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await keypress(teacher, 'Control+k');
  const palette = teacher.getByRole('dialog', { name: '전체 검색' }),
    query = palette.getByRole('combobox');
  await query.fill('서가람');
  await palette.getByRole('option', { name: /서가람.*S5/ }).waitFor();
  assert.equal(await palette.getByRole('option', { name: /S1/ }).count(), 0);
  await query.fill('S2');
  await palette.getByRole('option', { name: /서나린/ }).waitFor();
  await query.press('Enter');
  await heading(teacher, '서나린').waitFor();
  await waitText(teacher.locator('.school-detail'), '지각');
  assert.equal(await heading(teacher, '출결 변경 이력').count(), 0);
  assert.equal(await teacher.getByRole('tab', { name: /^청구/ }).count(), 0);
  assert.equal(await teacher.getByRole('tab', { name: /^이력/ }).count(), 0);
  const overviewTab = teacher.getByRole('tab', { name: /^개요/ });
  await overviewTab.focus();
  await keypress(teacher, 'ArrowRight');
  assert.equal(await teacher.getByRole('tab', { name: /^출결/ }).getAttribute('aria-selected'), 'true');
  assert.equal(await teacher.getByRole('button', { name: /^보호자 기준일,/ }).count(), 0);
  assert.equal(await teacher.locator('.sidebar [data-name="학원 설정"]').count(), 0);
  await button(manager, '내 프로필').tap();
  await manager.getByRole('radio', { name: '밝게' }).check();
  await button(manager, '내 프로필 닫기').tap();
  await checkLessonCalendar(manager, 'light', true);
  await checkGuardianCalendar(mobile, origin);
  await checkCalendarBoundary(mobile, origin);
  await button(manager, '업무 메뉴 열기').tap();
  await button(manager.getByRole('dialog', { name: '업무 메뉴' }), '학생').tap();
  await manager.getByLabel('학생 이름 또는 학번').fill('서');
  await manager.getByRole('link', { name: /서나린.*S2/ }).tap();
  await heading(manager, '서나린').waitFor();
  assert.equal(await manager.locator('html').getAttribute('data-theme'), 'light');
  assert.equal(await manager.evaluate(() => document.documentElement.scrollWidth), 390);
  await capture(manager, 'student-mobile');
  await manager.getByRole('tab', { name: /^이력/ }).tap();
  const history = manager.locator('.audit-timeline');
  await history.getByText('윤서진', { exact: true }).waitFor();
  await history.getByText('한도윤', { exact: true }).waitFor();
  assert.equal(await history.locator('li').count(), 2);
  await checkConsultations(teacher, manager, origin);
  await checkSplitMotion(desktop, origin);
  await checkFilterLayout(desktop, origin);
  await checkBilling(teacher, manager);
  await checkFinanceDesk(manager, teacher, origin);
  await checkLoadingLayout(mobile, origin);
  await checkTestCheckout(app, mobile, origin);
  await checkManualCollections(mobile, origin);
  await button(manager, '돌아가기').tap();
  await manager.waitForFunction(() => !new URL(location.href).searchParams.has('student'));
  assert.equal(await manager.getByLabel('학생 이름 또는 학번').inputValue(), '서');
  await manager.waitForFunction(() => document.activeElement?.getAttribute('data-focus') === 'student-S2');
  await manager.goto(origin + '/s/A/students/?student=S2&tab=history');
  const unified = manager.locator('.audit-timeline');
  await unified.getByText('상담 작성', { exact: true }).first().waitFor();
  await unified.getByText('청구 발행', { exact: true }).first().waitFor();
  await unified.getByText(/청구 안내/, { exact: false }).first().waitFor();
  const s2Filters = manager.getByRole('group', { name: '이력 분류 필터' });
  await s2Filters.getByRole('button', { name: /^청구\s+\d+$/ }).click();
  assert.equal(await unified.getByText('상담 작성', { exact: true }).count(), 0);
  await s2Filters.getByRole('button', { name: /^전체/ }).click();
  await teacher.goto(origin + '/s/A/students/?student=S2');
  await heading(teacher, '서나린').waitFor();
  assert.equal(await teacher.getByRole('tab', { name: /^이력/ }).count(), 0);
  await checkRegistration(browser, manager, teacher, origin);
  const deepStudent = origin + '/s/A/students/?student=S2';
  await manager.goto(deepStudent);
  await heading(manager, '서나린').waitFor();
  await button(manager, 'A 학원 A').tap();
  await manager
    .getByRole('dialog', { name: '조직 전환' })
    .getByRole('button', { name: /학원 B/ })
    .tap();
  await heading(manager, '학생').waitFor();
  await button(manager, '전체 검색').tap();
  const mq = manager.getByRole('dialog', { name: '전체 검색' });
  await mq.getByRole('combobox').fill('서가람');
  await mq.getByRole('option', { name: /S4/ }).waitFor();
  assert.equal(await mq.getByRole('option', { name: /S1|S5/ }).count(), 0);
  await teacher.goto(origin + '/s/B/attendance/');
  await waitText(teacher, '현재 조직에서 열 수 없는 주소입니다');
  await teacher.goto(origin + '/s/A/settings/');
  await waitText(teacher, '이 업무를 열 수 없습니다');
  await button(teacher, '내 프로필').click();
  await button(teacher, '로그아웃').click();
  await heading(teacher, '직원 로그인').waitFor();
  await teacher.goto(deep);
  await heading(teacher, '직원 로그인').waitFor();
  await login(teacher, 'teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD);
  await waitText(row(teacher).locator('.att-status'), '지각');
  await checkRepeatedSaves(teacher);
  await checkDialogMotion(teacher, '내 프로필', () => button(teacher, '내 프로필').click());
  await checkDialogMotion(teacher, '전체 검색', () => teacher.keyboard.press('Control+k'));
  await teacher.emulateMedia({ reducedMotion: 'reduce' });
  await button(teacher, '내 프로필').click();
  const profile = teacher.getByRole('dialog', { name: '내 프로필' });
  assert.equal(await profile.evaluate((d) => getComputedStyle(d).animationName), 'none');
  await teacher.keyboard.press('Escape');
  await teacher.waitForFunction(
    () =>
      !document.querySelector('dialog[open],dialog[data-state=exiting]') &&
      document.activeElement?.getAttribute('data-focus') === 'profile',
  );
  assert.equal(await button(teacher, '내 프로필').evaluate((el) => el === document.activeElement), true);
  await checkSortAndAccount(browser, origin);
  await checkPhase1Boundaries(browser, origin);
  assert.deepEqual(errors, []);
  console.log(
    'PASS 상담·재무 목록과 학생별 이력 연결, 청구 안내 접수·결과, 시험 수납·부분 환불·PG 대조·결제창 복귀, 상담 정정·이력 권한·모바일 인계, 달력·키보드·선택 메뉴·토스트·모션 축소·출결·주야간 테마·조직 전환·재로그인',
  );
} finally {
  await browser.close();
  await app.close();
}
