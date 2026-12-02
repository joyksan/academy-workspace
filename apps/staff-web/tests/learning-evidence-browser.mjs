import assert from 'node:assert/strict';
import { chooseStaffSelect, useCompatibilitySelect } from './controls.mjs';
import { randomUUID } from 'node:crypto';

const button = (r, name) => r.getByRole('button', { name, exact: true });
export async function checkLearningEvidence({ teacher, manager, origin }) {
  await useCompatibilitySelect(teacher.context());
  const exam = randomUUID(),
    title = '가명 오답 확인 평가',
    base = origin + '/api/school/A/learning';
  const created = await teacher.request.put(base + '/lessons/L1/items/' + exam, {
    headers: { origin },
    data: { kind: 'assessment', title, maximum: 20 },
  });
  assert.equal(created.status(), 200);
  await teacher.setViewportSize({ width: 1440, height: 900 });
  // The original lesson remains available through its direct URL after it leaves the recent list.
  const recent = '**/api/school/A/lessons';
  await teacher.route(recent, (r) => r.fulfill({ json: [] }));
  await teacher.goto(origin + '/s/A/learning?lesson=L1&record=' + exam);
  await teacher.getByRole('navigation', { name: '반·수업 회차' }).waitFor();
  const rail = teacher.getByRole('navigation', { name: '반·수업 회차' });
  const list = teacher.getByRole('table', { name: '수업별 학습 기록' });
  assert.ok((await rail.boundingBox()).x < (await list.boundingBox()).x);
  await teacher.unroute(recent);
  const cell = button(teacher, '서가람 ' + title + ' 입력');
  await cell.waitFor();
  const bounds = await cell.boundingBox();
  await cell.click();
  const form = teacher.getByRole('dialog', { name: '서가람 학습 기록' });
  await chooseStaffSelect(teacher, form.getByRole('combobox', { name: '기록 상태' }), 'scored', '점수 입력');
  await form.getByLabel('점수 / 20').fill('0');
  await form.getByText('응시·문항별 결과', { exact: true }).click();
  await button(form, '문항 추가').click();
  await form.getByLabel('문항 번호 또는 이름').fill('2번');
  await form.getByLabel('단원', { exact: true }).fill('가명 시제');
  await form.getByRole('checkbox', { name: '다시 학습할 단원' }).check();
  await form.getByRole('checkbox', { name: '문항·단원 결과를 발행본에 포함' }).check();
  await form.getByLabel('직원 전용 메모').fill('가명 내부 의견');
  assert.deepEqual(await cell.boundingBox(), bounds);
  await button(form, '저장').click();
  await cell.getByText('0 / 20점').waitFor();
  await teacher.getByRole('button', { name: /^재학습 1$/ }).click();
  assert.equal(await list.locator('tbody tr').count(), 1);
  await list.getByText('1차 응시 · 재학습 가명 시제', { exact: true }).waitFor();
  await teacher.getByRole('button', { name: /^미입력 / }).click();
  assert.equal(await cell.count(), 0, '0점이 미입력 목록에 포함됐습니다');
  const allStudents = teacher.getByRole('button', { name: /^전체 [0-9]+$/ });
  for (const width of [1440, 320]) {
    await teacher.setViewportSize({ width, height: 900 });
    const filter = teacher.getByRole('button', { name: /^재응시 기록 0$/ });
    await filter.scrollIntoViewIfNeeded();
    const header = teacher.locator('table[aria-label="수업별 학습 기록"] thead');
    const headBefore = (await header.boundingBox())?.y;
    await filter.click();
    const empty = teacher.locator('.sheet-body-state');
    await empty.getByText('재응시 기록에 해당하는 학생이 없습니다.', { exact: true }).waitFor();
    const layout = await empty.evaluate((body) => {
      const list = body.closest('.sheet-scroll');
      const view = body.getBoundingClientRect();
      const panel = body.closest('section[aria-label="회차별 평가·과제"]').getBoundingClientRect();
      const state = body.querySelector('.state').getBoundingClientRect();
      return {
        x: Math.abs(state.x + state.width / 2 - (view.x + view.width / 2)),
        y: Math.abs(state.y + state.height / 2 - (view.y + view.height / 2)),
        bottom: Math.abs(view.bottom - panel.bottom),
        overflow: list.scrollWidth - list.clientWidth,
      };
    });
    assert.ok(layout.x <= 1 && layout.y <= 1 && layout.bottom <= 1, '남은 표 본문의 가운데');
    if (width === 320) {
      assert.equal(await header.isVisible(), false, '모바일에서 빈 표의 열 머리를 접는다');
      assert.equal(layout.overflow, 0, '빈 표는 가로 스크롤이 없다');
    } else {
      assert.equal((await header.boundingBox())?.y, headBefore, '넓은 화면의 열 머리 위치를 유지한다');
    }
    await allStudents.click();
    assert.equal(await allStudents.getAttribute('aria-pressed'), 'true');
    await cell.waitFor();
  }
  await teacher.setViewportSize({ width: 1440, height: 900 });
  await button(teacher, '평가 통계').click();
  const stats = teacher.getByRole('dialog', { name: '평가 통계' });
  await stats.getByText(/2번 · 가명 시제 · 응답 1명 · 오답 1명/).waitFor();
  await teacher.keyboard.press('Escape');
  const reports = base + '/students/S1/reports';
  const draft = await (
    await manager.request.get(reports + '/preview?day=2026-11-09&period=week')
  ).json();
  const release = await manager.request.post(reports, {
    headers: { origin },
    data: {
      commandId: randomUUID(),
      period: 'week',
      day: '2026-11-09',
      expectedVersion: draft.latestVersion,
      digest: draft.digest,
    },
  });
  assert.equal(release.status(), 201);
  const copy = await release.json();
  assert.ok(!JSON.stringify(copy).includes('가명 내부 의견'));
  for (const width of [390, 320]) {
    await teacher.setViewportSize({ width, height: 844 });
    const navBox = await rail.boundingBox();
    const tableBox = await list.boundingBox();
    assert.ok(navBox.y + navBox.height <= tableBox.y + 1, '모바일 반·회차 선택 위치');
    assert.ok(await teacher.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await cell.click();
    await form.getByText('응시·문항별 결과', { exact: true }).click();
    assert.equal(await form.getByLabel('단원', { exact: true }).inputValue(), '가명 시제');
    const rect = await form.boundingBox();
    assert.ok(rect.x >= 0 && rect.x + rect.width <= width + 1);
    await button(form, '닫기').click();
  }
  await teacher.setViewportSize({ width: 1440, height: 900 });
  const assignment = randomUUID();
  const setAssignment = await teacher.request.put(base + '/lessons/L1/items/' + assignment, {
    headers: { origin },
    data: { kind: 'assignment', title: '가명 재확인 과제', maximum: null },
  });
  assert.equal(setAssignment.status(), 200);
  const mark = await teacher.request.put(base + '/items/' + assignment + '/marks/S1', {
    headers: { origin },
    data: {
      status: 'partial',
      score: null,
      comment: '재작성 후 확인',
      expectedVersion: 0,
      commandId: randomUUID(),
      evidence: {
        questions: [],
        submission: 'submitted',
        check: 'requested',
        privateNote: '',
        share: false,
      },
      attempt: 1,
    },
  });
  assert.equal(mark.status(), 200, await mark.text());
  await teacher.goto(origin + '/s/A/learning?lesson=L1&record=' + assignment);
  await teacher.getByRole('button', { name: '재확인 예정 1', exact: true }).click();
  await list.getByText('제출 확인 · 재확인 예정', { exact: true }).waitFor();
  assert.equal(await list.locator('tbody tr').count(), 1);
  await teacher.getByRole('button', { name: /^검사 전 / }).click();
  assert.equal(await list.getByText('서가람', { exact: true }).count(), 0);

  const detailUrl = base + '/items/' + exam;
  await teacher.route(detailUrl, (request) => request.fulfill({
    status: 503,
    json: { message: '가명 조회 실패' },
  }));
  await teacher.goto(origin + '/s/A/learning?lesson=L1&record=' + exam);
  const failure = teacher.locator('.state[data-kind=error][role=alert]').filter({ hasText: '가명 조회 실패' });
  await failure.waitFor();
  await teacher.unroute(detailUrl);
  await button(failure, '다시 조회').click();
  await cell.waitFor();

  await teacher.goto(origin + '/s/A/billing/');
  const denied = teacher.locator('.state[data-kind=denied]').filter({ hasText: '이 업무를 열 수 없습니다' });
  await denied.waitFor();
  await button(denied, '업무 목록으로').waitFor();
}
