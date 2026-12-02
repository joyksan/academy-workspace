import assert from 'node:assert/strict';
import { exerciseOpenStaffSelect, useCompatibilitySelect } from './controls.mjs';
import { PDFDocument } from 'pdf-lib';

const button = (page, name) => page.getByRole('button', { name, exact: true });
async function visibleStableRows(page) {
  return page
    .getByRole('table', { name: '수업별 학습 기록' })
    .locator('tr')
    .evaluateAll((rows) =>
      rows.slice(0, 4).map((r) => {
        const box = r.getBoundingClientRect();
        return [box.y, box.height].map((n) => Math.round(n));
      }),
    );
}
export async function checkLearningBrowser({ teacher, manager, origin }) {
  await useCompatibilitySelect(teacher.context());
  const title = '가명 화면 독해 평가';
  const desktop = teacher.viewportSize(),
    mobile = manager.viewportSize();
  try {
    await teacher.goto(origin + '/s/A/learning?lesson=L1');
    await button(teacher, '평가·과제 추가').click();
    const create = teacher.getByRole('dialog', { name: '평가·과제 추가' });
    const name = create.getByLabel('이름', { exact: true });
    const confirm = teacher.getByRole('dialog', { name: '저장하지 않은 변경사항', exact: true });
    await name.fill('삭제 예정 가명 초안');
    await teacher.keyboard.press('Escape');
    await confirm.getByText('나가면 평가·과제 추가 내용이 사라집니다.').waitFor();
    await teacher.keyboard.press('Escape');
    await confirm.waitFor({ state: 'hidden' });
    assert.equal(await name.inputValue(), '삭제 예정 가명 초안');
    await teacher.waitForFunction(() => document.activeElement?.value === '삭제 예정 가명 초안');
    await button(create, '닫기').click();
    await button(confirm, '버리고 나가기').click();
    await create.waitFor({ state: 'hidden' });
    await button(teacher, '평가·과제 추가').click();
    assert.equal(await name.inputValue(), '');
    const kind = create.getByRole('combobox', { name: '평가·과제 구분' });
    await exerciseOpenStaffSelect(teacher, kind, 'assignment', '과제');
    await exerciseOpenStaffSelect(teacher, kind, 'assessment', '평가');
    await create.getByLabel('이름', { exact: true }).fill(title);
    await button(create, '추가').click();
    const cell = button(teacher, '서가람 ' + title + ' 입력');
    await cell.waitFor();
    await teacher.evaluate(() => document.fonts.ready);
    const before = await visibleStableRows(teacher);
    await cell.click();
    const edit = teacher.getByRole('dialog', { name: '서가람 학습 기록' });
    await exerciseOpenStaffSelect(teacher, edit.getByRole('combobox', { name: '기록 상태' }), 'scored', '점수 입력');
    await edit.getByLabel('점수 / 100').fill('0');
    await edit.getByLabel('강사 코멘트').fill('가명 독해 원본');
    await teacher.keyboard.press('Escape');
    const warn=teacher.getByRole('dialog',{name:'저장하지 않은 변경사항'});
    await button(warn,'계속 작성').waitFor();
    await teacher.keyboard.press('Escape');
    await teacher.waitForFunction(()=>document.activeElement?.value==='가명 독해 원본');
    const reload = teacher.waitForResponse(
      (r) => r.url().includes('/learning/items/') && r.request().method() === 'GET',
    );
    await button(teacher, '학습 기록 새로고침').click();
    await reload;
    assert.equal(await edit.getByLabel('강사 코멘트').inputValue(), '가명 독해 원본');
    assert.deepEqual(await visibleStableRows(teacher), before);
    let firstWrite;
    await teacher.route('**/learning/items/*/marks/S1',async route=>{
      firstWrite=route.request().postDataJSON();
      assert.equal((await route.fetch()).status(),200);
      await route.abort('failed');
    },{times:1});
    await button(edit, '저장').click();
    await button(edit,'같은 요청으로 재확인').waitFor();
    assert.equal(await edit.getByLabel('강사 코멘트').isDisabled(),true);
    const replay=teacher.waitForRequest(r=>r.method()==='PUT'&&r.url().endsWith('/marks/S1'));
    await button(edit,'같은 요청으로 재확인').click();
    assert.deepEqual((await replay).postDataJSON(),firstWrite);
    await cell.getByText('0 / 100점').waitFor();
    assert.deepEqual(await visibleStableRows(teacher), before);

    const queue = teacher.getByRole('group', { name: '학생 처리 목록' });
    for (const width of [1440, 320]) {
      await teacher.setViewportSize({ width, height: 900 });
      await queue.getByRole('button', { name: /^재응시 기록 0$/ }).click();
      await teacher.getByText('재응시 기록에 해당하는 학생이 없습니다.', { exact: true }).waitFor();
      await button(teacher, '전체 학생 보기').press('Enter');
      await teacher.waitForFunction(() =>
        document.activeElement?.getAttribute('aria-pressed') === 'true' &&
        document.activeElement?.textContent.trim().startsWith('전체'));
      await cell.getByText('0 / 100점').waitFor();
      assert.equal(new URL(teacher.url()).searchParams.get('lesson'), 'L1');
    }
    if (desktop) await teacher.setViewportSize(desktop);

    await manager.setViewportSize({ width: 320, height: 844 });
    await manager.goto(origin + '/s/B/reports/');
    const empty = manager.getByText('학생을 선택하면 출결과 평가 기록으로 만든 리포트 초안을 볼 수 있습니다.');
    await empty.waitFor();
    assert.ok((await empty.boundingBox()).x >= 16, '320px 빈 리포트의 왼쪽 여백');
    if (mobile) await manager.setViewportSize(mobile);
    await manager.goto(origin + '/s/A/reports?student=S1');
    const dateButton = manager.getByRole('button', { name: /리포트 기준일/ }).first();
    await dateButton.click();
    const input = manager.getByRole('textbox', { name: '리포트 기준일 직접 입력' });
    await input.fill('2026-11-09');
    await input.press('Enter');
    const article = manager.getByRole('article', { name: '학습 리포트 본문' });
    await article.getByText(title, { exact: true }).waitFor();
    await button(manager, '리포트 발행').click();
    const pdfLink = manager.getByRole('link', { name: 'A4 PDF 열기' });
    await pdfLink.waitFor();
    const download = await manager.request.get(origin + (await pdfLink.getAttribute('href')));
    assert.equal(download.status(), 200);
    assert.match((await PDFDocument.load(await download.body())).getTitle(), /서가람.*판/);
    await manager.goto(origin + '/s/A/reports/');
    const recent = manager.getByRole('button', { name: /서가람.*주간 1판/ });
    await recent.click();
    await pdfLink.waitFor();
    await manager.goBack();
    await manager.waitForFunction(() =>
      document.activeElement?.getAttribute('data-focus')?.startsWith('learning-report-'));
    await recent.click();
    await article.getByText(title, { exact: true }).waitFor();
    for (const width of [390, 320]) {
      await manager.setViewportSize({ width, height: 844 });
      await manager.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' });
      assert.ok(
        await article.evaluate((el) => el.getBoundingClientRect().right <= innerWidth + 1),
        '모바일 리포트 폭',
      );
      await teacher.setViewportSize({ width, height: 844 });
      await cell.click();
      await edit.getByLabel('강사 코멘트').waitFor();
      assert.equal(await edit.getByLabel('강사 코멘트').inputValue(), '가명 독해 원본');
      const box = await edit.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, '모바일 성적 입력 위치');
      await button(edit, '닫기').click();
    }
    await button(manager, '발행본 회수').click();
    await button(manager, '회수 확정').click();
    await article.getByText(title, { exact: true }).waitFor();
    await manager.locator('.learning-publication').getByText(/회수$/).waitFor();
    assert.equal(await button(manager, '발행본 회수').count(), 0);
  } finally {
    if (desktop) await teacher.setViewportSize(desktop);
    if (mobile) await manager.setViewportSize(mobile);
    await manager.emulateMedia({ colorScheme: null });
  }
}
