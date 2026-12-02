import assert from 'node:assert/strict';
import { Pool } from 'pg';
import { waitForSplitLayout } from './controls.mjs';

const button = (part, name) => part.getByRole('button', { name, exact: true });
const views = (page) => page.getByRole('dialog', { name: '저장한 보기', exact: true });

export async function checkPhase1Boundaries(browser, origin) {
  const owner = new Pool({ connectionString: process.env.STAFF_TEST_OWNER_URL });
  const operator = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'ko-KR' });
  const teacher = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ko-KR' });
  try {
    await owner.query(`INSERT INTO school.organizations(id,name) VALUES ('C','학원 C');
      INSERT INTO school.memberships(org,actor,role) VALUES ('C','M1','operator');
      INSERT INTO school.students(org,id,name,campus)
      SELECT 'C', 'C' || lpad(i::text,3,'0'), '가명 학생 ' || lpad(i::text,3,'0'), '본관'
      FROM generate_series(1,101) i;`);
    for (const [context, email, password] of [
      [operator, 'desk@academy.example', process.env.STAFF_DESK_PASSWORD],
      [teacher, 'teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD],
    ]) {
      const login = await context.request.post(origin + '/api/auth/sign-in/email', {
        headers: { origin }, data: { email, password },
      });
      assert.equal(login.status(), 200);
    }
    const page = await operator.newPage();
    const other = await teacher.newPage();
    async function open(page, org, area, query = '') {
      await page.goto(`${origin}/s/${org}/${area}/${query}`);
      const switchOrg = button(page, `학원 ${org} 열기`);
      const heading = page.getByRole('heading', { level: 1 });
      await Promise.race([switchOrg.waitFor(), heading.waitFor()]);
      if (await switchOrg.isVisible()) await switchOrg.click();
    }
    async function save(page, name, share = false) {
      await button(page, '저장한 보기').click();
      await button(views(page), '현재 보기 저장').click();
      await views(page).getByLabel('보기 이름').fill(name);
      if (share) await views(page).getByLabel('학원에 공유').check();
      await button(views(page), '저장').click();
      await views(page).getByText(name, { exact: true }).waitFor();
      await page.keyboard.press('Escape');
    }
    await open(page, 'C', 'work');
    const nav = page.getByRole('navigation', { name: '업무', exact: true });
    const students = button(nav, '학생');
    await nav.waitFor();
    if (!(await students.isVisible())) await button(nav, '입학·학생').click();
    await students.click();
    await page.getByRole('table', { name: '학생 명부', exact: true }).waitFor();
    await page.getByText('학생 101명', { exact: true }).waitFor();
    const rows = page.locator('a.student-link');
    assert.equal(await rows.count(), 100);
    const last = page.getByRole('link', { name: /C101 학생 상세/ });
    await button(page, '학생 더 보기').click();
    await last.waitFor();
    assert.equal(await rows.count(), 101);
    await last.click();
    await button(page, '학생 상세 닫기').click();
    await waitForSplitLayout(page);
    await page.waitForFunction(() => document.activeElement?.dataset.focus === 'student-C101');
    const search = page.getByLabel('학생 이름 또는 학번');
    await search.fill('C101');
    await page.getByText('학생 1명', { exact: true }).waitFor();
    assert.equal(await rows.count(), 1);
    await save(page, '가명 마지막 학생');
    await open(page, 'C', 'students');
    await button(page, '저장한 보기').click();
    await views(page).getByText('가명 마지막 학생', { exact: true }).click();
    assert.equal(await search.inputValue(), 'C101');
    await page.getByText('학생 1명', { exact: true }).waitFor();
    await button(page, '저장한 보기').click();
    await button(views(page), '가명 마지막 학생 삭제').click();
    await button(views(page), '삭제').click();
    await views(page).getByText('저장한 보기가 없습니다.').waitFor();
    await page.keyboard.press('Escape');

    await open(page, 'A', 'attendance', '?day=2026-11-20');
    await save(page, '가명 공유 수업일', true);
    await open(other, 'A', 'attendance');
    await button(other, '저장한 보기').click();
    await views(other).getByText('가명 공유 수업일', { exact: true }).waitFor();
    assert.equal(await button(views(other), '가명 공유 수업일 삭제').count(), 0);
    await views(other).getByText('가명 공유 수업일', { exact: true }).click();
    assert.equal(new URL(other.url()).searchParams.get('day'), '2026-11-20');
    await open(other, 'A', 'students', '?q=S2');
    await button(other, '저장한 보기').click();
    await button(views(other), '현재 보기 저장').click();
    assert.equal(await views(other).getByLabel('학원에 공유').count(), 0);
    await other.keyboard.press('Escape');
    assert.equal((await teacher.request.get(origin + '/api/school/C/student-count')).status(), 403);
    assert.deepEqual(await (await operator.request.get(origin + '/api/school/B/views?area=attendance')).json(), []);
    assert.equal(await other.evaluate(() => document.documentElement.scrollWidth), 390);
    console.log('PASS 101명 명부·현재 메뉴, 마지막 행 복귀, 개인·공유 보기, 강사·학원 격리');
  } finally {
    await Promise.all([operator.close(), teacher.close(), owner.end()]);
  }
}
