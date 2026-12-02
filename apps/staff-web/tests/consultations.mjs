import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { assertFieldFocus, waitForSplitLayout } from './controls.mjs';
import { checkDeskControls, selectField } from './consultation-desk.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const section = (page) => page.getByRole('region', { name: '상담 기록', exact: true });
const dialog = (page, name) => page.getByRole('dialog', { name, exact: true });
async function capture(page, name, dest = process.env.STAFF_CONSULTATION_IMAGES) {
  if (!dest) return;
  mkdirSync(dest, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(dest, name + '.png'), animations: 'disabled' });
}

export async function checkConsultations(teacher, manager, origin) {
  await teacher.getByRole('tab', { name: /^상담/ }).click();
  await manager.getByRole('tab', { name: /^상담/ }).tap();
  const create = section(teacher).getByRole('button', { name: '상담 작성' });
  await create.click();
  const form = dialog(teacher, '상담 작성');
  await form.getByLabel('상담 제목').fill('읽기 과제 분량 조정');
  await selectField(teacher, form, '상담 유형', 'learning', '학습');
  const body = form.getByRole('textbox', { name: '상담 내용' });
  await form.evaluate((el) => Promise.allSettled(el.getAnimations().map((a) => a.finished)));
  const bounds = await body.boundingBox();
  await body.fill('읽기 과제의 분량을 함께 확인했습니다.');
  await assertFieldFocus(body);
  assert.deepEqual(await body.boundingBox(), bounds);
  await form.getByRole('button', { name: /^상담일,/ }).click();
  const calendar = dialog(teacher, '상담일 달력');
  await calendar.getByRole('textbox').fill('20261124');
  await button(calendar, '적용').click();
  await calendar.waitFor({ state: 'hidden' });
  assert.ok(await form.isVisible());
  await form.getByRole('button', { name: /상담일,.*11월 24일/ }).waitFor();
  await selectField(teacher, form, '상담자', 'M1', '윤서진');
  await teacher.keyboard.press('Escape');
  await button(dialog(teacher, '저장하지 않은 변경사항'), '계속 작성').click();
  assert.ok((await form.getByLabel('상담 내용').inputValue()).includes('분량'));
  await capture(teacher, 'consultation-editor');

  // The server commits the first request, but its response never reaches this browser.
  const writes = [];
  const consultUrl = '**/api/school/A/students/S2/consultations/*';
  await teacher.route(consultUrl, async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    writes.push(route.request().postDataJSON().commandId);
    if (writes.length === 1) {
      const saved = await route.fetch();
      assert.equal(saved.status(), 200);
      return route.abort('failed');
    }
    return route.continue();
  });
  try {
    await button(form, '저장').click();
    await form.getByText(/저장 결과를 확인하지 못했습니다/).waitFor();
    assert.equal(await form.getByLabel('상담 내용').isDisabled(), true);
    await teacher.keyboard.press('Escape');
    const unconfirmed = dialog(teacher, '저장 결과 미확인');
    await unconfirmed.waitFor();
    assert.equal(await button(unconfirmed, '버리고 나가기').count(), 0);
    await button(unconfirmed, '계속 작성').press('Enter');
    await teacher.waitForFunction(() => document.activeElement?.textContent?.trim() === '다시 저장');
    await assertFieldFocus(button(form, '다시 저장'));
    await button(form, '다시 저장').click();
    await form.waitFor({ state: 'hidden' });
    assert.equal(writes.length, 2);
    assert.equal(writes[0], writes[1]);
  } finally {
    await teacher.unroute(consultUrl);
  }
  await section(teacher).getByText('상담자 윤서진 · 입력자 한도윤').waitFor();
  assert.equal(await section(teacher).locator('li').count(), 1);
  const editButton = (s) => s.getByRole('button', { name: /11월 24일 상담 열기/ });
  await editButton(section(teacher)).click();
  await button(dialog(teacher, '상담 상세'), '편집').click();
  const openTeacher = dialog(teacher, '상담 정정');
  await openTeacher.getByLabel('상담 내용').fill('다음 수업에서 과제 수행 결과를 함께 확인합니다.');
  await button(manager, '학생 상세 새로고침').tap();
  await editButton(section(manager)).tap();
  await button(dialog(manager, '상담 상세'), '편집').tap();
  const openManager = dialog(manager, '상담 정정');
  await selectField(manager, openManager, '상담자', 'T1', '한도윤');
  await openManager.getByLabel('상담 내용').fill('과제 분량을 두 쪽으로 정정했습니다.');
  await button(openManager, '저장').tap();
  await openManager.waitFor({ state: 'hidden' });
  const managerDetail = dialog(manager, '상담 상세');
  await managerDetail.getByText('과제 분량을 두 쪽으로 정정했습니다.', { exact: true }).waitFor();
  await button(managerDetail, '상담 상세 닫기').tap();
  await button(openTeacher, '저장').click();
  await openTeacher.getByRole('alert').getByText('과제 분량을 두 쪽으로 정정했습니다.').waitFor();
  assert.ok((await openTeacher.getByLabel('상담 내용').inputValue()).includes('다음 수업'));
  await button(openTeacher, '최신 기록 확인 · 내 입력 유지').click();
  await button(openTeacher, '저장').click();
  await openTeacher.waitFor({ state: 'hidden' });
  const teacherDetail = dialog(teacher, '상담 상세');
  await teacherDetail.getByText('다음 수업에서 과제 수행 결과를 함께 확인합니다.', { exact: true }).waitFor();
  await button(teacherDetail, '상담 상세 닫기').click();
  await section(teacher)
    .getByText(/마지막 정정 한도윤/)
    .waitFor();
  await section(teacher).getByText('상담자 한도윤 · 입력자 한도윤').waitFor();
  await teacher.waitForFunction(() =>
    document.activeElement?.getAttribute('aria-label')?.includes('상담 열기'),
  );
  assert.equal(await button(section(teacher), '정정 이력').count(), 0);
  assert.equal(await section(teacher).getByText(/두 쪽/).count(), 0);

  await button(manager, '학생 상세 새로고침').tap();
  await button(section(manager), '정정 이력').tap();
  const history = dialog(manager, '상담 정정 이력');
  await history.getByText('최초 작성', { exact: true }).waitFor();
  assert.equal(await history.getByRole('listitem').count(), 3);
  await history.getByText('현재 기록', { exact: true }).waitFor();
  await history.getByText('읽기 과제의 분량을 함께 확인했습니다.', { exact: true }).waitFor();
  assert.equal(
    await manager.evaluate(() => document.documentElement.scrollWidth),
    manager.viewportSize().width,
  );
  await capture(manager, 'consultation-history-mobile');
  await button(history, '상담 정정 이력 닫기').tap();
  await history.waitFor({ state: 'hidden' });
  const work = await teacher.context().newPage();
  try {
    await work.goto(origin + '/s/A/consultations/');
    await button(work, '상담 작성').click();
    const second = dialog(work, '상담 작성');
    await second.getByRole('heading', { name: '학생 선택' }).waitFor();
    assert.equal(await work.locator('dialog[open]').count(), 0);
    const list = work.getByRole('region', { name: '상담 목록' });
    assert.ok(await list.isVisible());
    await work.waitForFunction(() => document.activeElement?.dataset.focus === 'create-student');
    const studentSearch = second.getByRole('searchbox', { name: '학생 이름 또는 학번' });
    await studentSearch.fill('일치할 학생이 없는 검색');
    await second.getByText('찾은 학생이 없습니다', { exact: true }).waitFor();
    await button(second.locator('.work-students'), '검색어 지우기').press('Enter');
    await work.waitForFunction(() => document.activeElement?.dataset.focus === 'create-student');
    assert.equal(await studentSearch.inputValue(), '');
    await second.getByRole('button', { name: /서나린 S2/ }).click();
    await second.getByLabel('상담 제목').fill('작성 중인 제목');
    await button(second, '학생 변경').click();
    await button(dialog(work, '저장하지 않은 변경사항'), '계속 작성').click();
    await button(second, '전체 보기').click();
    assert.equal(await list.isVisible(), false);
    await button(second, '패널 보기').click();
    await list.getByRole('searchbox').fill('가명');
    assert.equal(await second.getByLabel('상담 제목').inputValue(), '작성 중인 제목');
    await button(second, '학생 변경').click();
    await button(dialog(work, '저장하지 않은 변경사항'), '버리고 나가기').click();
    await second.getByRole('button', { name: /서가람 S5/ }).click();
    assert.equal(await second.getByLabel('상담 제목').inputValue(), '');
    await second.getByLabel('상담 제목').fill('독해 과제 중간 점검');
    await second
      .getByLabel('상담 내용')
      .fill(
        '두 번째 학생의 가명 상담입니다. 다음 주 과제의 분량과 독해 복습 방법을 함께 정했습니다.\n첫 수업 뒤 보호자와 다시 이야기하기로 했습니다.',
      );
    await selectField(work, second, '상담 유형', 'general', '일반');
    await second.getByLabel('추가 연락 필요').check();
    await second.getByLabel('원장 공유 필요').check();
    await button(second, '저장').click();
    await second.waitFor({ state: 'hidden' });
    assert.equal(await list.getByRole('searchbox').inputValue(), '가명');
    await list.getByRole('searchbox').fill('');
    await work.getByRole('link', { name: /서가람.*상담 열기/ }).waitFor();
    if (process.env.STAFF_WORK_IMAGES) {
      await work.locator('.save-toast[data-visible="true"]').waitFor({ state: 'hidden' });
      await capture(work, 'consultation-list', process.env.STAFF_WORK_IMAGES);
    }
    const search = work.getByRole('searchbox', { name: '학생·상담자·내용 검색' });
    await checkDeskControls(work, manager.context(), origin);
    await search.fill('두 번째');
    const row = work.getByRole('link', { name: /서가람.*상담 열기/ });
    await row.click();
    await work.keyboard.press('Escape');
    await work.waitForFunction(() =>
      document.activeElement?.getAttribute('data-focus')?.startsWith('consult-'),
    );
    assert.equal(await search.inputValue(), '두 번째');
    assert.equal(await work.getByRole('link', { name: /서나린.*상담 열기/ }).count(), 0);

    const freshDetail = work.waitForResponse((response) =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === '/api/school/A/students/S5/consultations',
    );
    await row.click();
    assert.equal((await freshDetail).status(), 200);
    const pendingToggle = work.getByRole('button', { name: /원장 공유 후속 조치 대기 중/ });
    await pendingToggle.waitFor();
    const consultPut = '**/api/school/A/students/S5/consultations/*';
    await work.route(
      consultPut,
      (r) =>
        r.request().method() === 'PUT'
          ? r.fulfill({ status: 500, json: { message: '모의 후속 저장 실패' } })
          : r.continue(),
      { times: 1 },
    );
    await pendingToggle.click();
    await work.getByRole('alert').getByText('모의 후속 저장 실패').waitFor();
    assert.equal(await pendingToggle.getAttribute('aria-pressed'), 'false');

    let releaseToggle;
    let putIntercepted;
    const holdToggle = new Promise((resolve) => {
      releaseToggle = resolve;
    });
    const putStarted = new Promise((resolve) => {
      putIntercepted = resolve;
    });
    await work.route(
      consultPut,
      async (r) => {
        if (r.request().method() !== 'PUT') return r.continue();
        putIntercepted(r.request());
        await holdToggle;
        await r.continue();
      },
      { times: 1 },
    );
    let optimisticRequest;
    try {
      await pendingToggle.click();
      optimisticRequest = await putStarted;
      const doneToggle = work.getByRole('button', { name: /원장 공유 후속 조치 완료됨/ });
      await doneToggle.waitFor();
      assert.equal(await doneToggle.getAttribute('aria-pressed'), 'true');
    } finally {
      releaseToggle();
    }
    const savedResponse = await optimisticRequest.response();
    assert.equal(savedResponse?.status(), 200, '낙관적 표시 후 후속 조치 저장이 확정된다');
    const doneToggle = work.getByRole('button', { name: /원장 공유 후속 조치 완료됨/ });
    await work.locator('.save-toast').getByText(/후속 조치를 완료로 변경했습니다/).waitFor();
    await doneToggle.click();
    await pendingToggle.waitFor();
    assert.equal(await pendingToggle.getAttribute('aria-pressed'), 'false');

    await work.keyboard.press('Escape');
    await waitForSplitLayout(work);
    await search.fill('');
    const searchBoxBefore = await search.boundingBox();
    await work.locator('.sidebar [data-name="학생"]').click();
    await work.getByRole('heading', { name: '학생', level: 1 }).waitFor();
    await work.locator('.sidebar [data-name="상담"]').click();
    await search.waitFor();
    assert.deepEqual(await search.boundingBox(), searchBoxBefore);
  } finally {
    await work.close();
  }
  const forbiddenPage = await teacher.context().newPage();
  try {
    await forbiddenPage.goto(origin + '/s/A/students/?student=S1');
    await forbiddenPage.getByText('이 기록을 열 수 없습니다', { exact: true }).waitFor();
    assert.equal(await section(forbiddenPage).count(), 0);
  } finally {
    await forbiddenPage.close();
  }
}
