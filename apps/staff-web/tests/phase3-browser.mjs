import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { runStaffBrowser } from './staff-browser-session.mjs';
import { checkEnrollmentOperations } from './enrollment-operations-browser.mjs';
import { checkStudentRegister } from './student-register-browser.mjs';
import { checkAdmissionsEvidence } from './admissions-evidence-browser.mjs';
import { checkAcademicRequests } from './academic-requests-browser.mjs';
import { checkMakeup } from './makeup-browser.mjs';
import { checkScheduleSeries } from './schedule-series-browser.mjs';
import { checkLearningEvidence } from './learning-evidence-browser.mjs';
import { checkScheduleResources } from './schedule-resources-browser.mjs';
import { checkLessonSchedule } from './lesson-schedule-browser.mjs';

const button = (root, name) => root.getByRole('button', { name, exact: true });

async function choose(page, field, label) {
  if (await field.evaluate((node) => node.tagName === 'SELECT')) {
    const value = await field.locator('option').filter({ hasText: label }).getAttribute('value');
    assert.ok(value);
    await field.selectOption(value);
  } else {
    await field.click();
    await page.getByRole('option', { name: label }).click();
  }
}

async function checkLevelTestDesk({ manager: page, origin }) {
  const name = '가명시험문의';
  const title = '가명 독해 토요일';
  const board = origin + '/s/A/admissions/';
  const data = { name, source: '방문', contact: '가명 연락처', course: '독해', owner: 'M1' };
  const intake = await page.request.put(origin + '/api/school/A/admissions/intake/' + randomUUID(), {
    headers: { origin },
    data,
  });
  assert.equal(intake.status(), 200);
  const inquiry = await intake.json();

  await page.goto(board);
  await page.getByRole('navigation', { name: '입학 업무' }).getByRole('link', { name: '시험 회차' }).click();
  await button(page, '회차 추가').click();
  const panel = page.getByRole('dialog');
  await panel.getByLabel('회차명', { exact: true }).fill(title);
  await panel.getByLabel('시험일', { exact: true }).fill('2026-12-05');
  await panel.getByLabel('시작 시각', { exact: true }).fill('10:00');
  await panel.getByLabel('정원', { exact: true }).fill('1');
  await panel.getByLabel('영역명 1', { exact: true }).fill('독해');
  await panel.getByLabel('만점 1', { exact: true }).fill('30');
  await button(panel, '회차 저장').click();
  await page.getByText(title, { exact: true }).first().waitFor();
  await page.goto(board + '?record=' + inquiry.id);
  await page.getByText('시험 예약·결과', { exact: true }).click();
  await choose(page, panel.getByRole('combobox', { name: '예약할 회차' }), new RegExp(title));
  await button(panel, '좌석 예약').click();
  await button(panel, '예약 취소').waitFor();

  await page.goto(board + '?section=tests');
  await page.getByRole('button', { name: new RegExp(title) }).click();
  const row = panel.getByRole('button', { name: '채점 · ' + name });
  const listPane = page.locator('[data-split-pane="list"]');
  const selected = listPane.getByRole('button', { name: new RegExp(title) });
  await row.waitFor();
  await page.waitForFunction(() => {
    const split = document.querySelector('[data-master-detail="admissions"]');
    return (
      split?.dataset.detailOpen === 'true' &&
      !split.matches('[data-split-motion], [data-split-fallback]') &&
      !split.querySelector('[data-split-resize]')
    );
  });
  const beforeEditing = await selected.boundingBox();
  await row.click();
  assert.deepEqual(await selected.boundingBox(), beforeEditing, '채점 입력 중 선택한 회차 위치');
  await choose(page, panel.getByRole('combobox', { name: '응시 상태' }), '채점 완료');
  await panel.getByLabel('독해 점수').fill('0');
  await button(panel, '결과 저장').click();
  await panel.getByText('채점 완료', { exact: true }).first().waitFor();
  await page.reload();
  await row.click();
  const session = new URL(page.url()).searchParams.get('record');
  const record = origin + '/api/school/A/level-tests/sessions/' + session + '/inquiries/' + inquiry.id;
  await button(panel, '전체 보기').click();
  assert.equal(await listPane.isVisible(), false);
  assert.equal(await panel.getByLabel('독해 점수').inputValue(), '0');
  await button(panel, '패널 보기').click();
  await panel.getByLabel('독해 점수').fill('18');
  const concurrent = await page.request.put(record + '/' + randomUUID(), {
    headers: { origin },
    data: { action: 'record', expected: 2, status: 'graded', scores: { 독해: 7 } },
  });
  assert.equal(concurrent.status(), 200);
  await button(panel, '결과 저장').click();
  await button(panel, '최신 기록 열기').waitFor();
  assert.equal(await button(panel, '결과 저장').isDisabled(), true);
  assert.equal(await panel.getByLabel('독해 점수').inputValue(), '18');
  await button(panel, '최신 기록 열기').click();
  await button(panel, '입력 버리기').click();
  assert.equal(await panel.getByLabel('독해 점수').inputValue(), '7');
  await panel.getByLabel('독해 점수').fill('18');
  await panel.getByLabel('기록 메모').fill('가명 정정');
  const [correction] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && response.url().includes('/inquiries/' + inquiry.id + '/'),
    ),
    button(panel, '결과 저장').click(),
  ]);
  assert.equal(correction.status(), 200);
  await page.waitForFunction((id) => document.activeElement?.dataset.examInquiry === id, inquiry.id);
  const saved = await page.request.get(record + '/history');
  assert.deepEqual(
    (await saved.json()).map((r) => [r.status, r.scores.독해]),
    [
      ['graded', 18],
      ['graded', 7],
      ['graded', 0],
      ['reserved', undefined],
    ],
  );
  for (const [width, theme] of [
    [1440, 'light'],
    [1024, 'night'],
    [390, 'light'],
    [320, 'night'],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await page.reload();
    await row.waitFor();
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'overflow at ' + width,
    );
  }
}

async function checkClassQueue({ manager: page, origin }) {
  await page.setViewportSize({ width: 1440, height: 960 });
  const base = origin + '/api/school/A/admissions';
  const board = origin + '/s/A/admissions/';
  await page.goto(board);
  const work = page.getByRole('navigation', { name: '입학 업무' });
  await button(page, '목록').click();
  await page.getByRole('searchbox', { name: '문의 검색' }).fill('문의 보기 복귀');
  await work.getByRole('link', { name: '시험 회차' }).click();
  await work.getByRole('link', { name: '입학·장학 증빙' }).click();
  await page.getByRole('heading', { name: '입학·장학 증빙', exact: true }).waitFor();
  await work.getByRole('link', { name: '문의 현황' }).click();
  assert.equal(await button(page, '목록').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('searchbox', { name: '문의 검색' }).inputValue(), '문의 보기 복귀');
  await work.getByRole('link', { name: '반 대기' }).click();
  const queue = page.getByRole('region', { name: '반 대기 명부' });
  assert.equal(await work.getByRole('link', { name: '반 대기' }).getAttribute('aria-current'), 'page');
  await choose(page, queue.getByRole('combobox', { name: '대기 반' }), /독해 기초/);
  await queue.getByRole('heading', { name: /대기 명단.*0명/ }).waitFor();
  await queue.getByText('정원 변경', { exact: true }).click();
  await queue.getByLabel('반 정원', { exact: true }).fill('30');
  await button(queue, '정원 저장').click();
  await queue.getByText('정원을 저장했습니다.', { exact: true }).waitFor();
  const intake = await page.request.put(base + '/intake/' + randomUUID(), {
    headers: { origin },
    data: { name: '가명대기문의', course: '독해', contact: '가명 대기 연락처', source: '방문', owner: 'M1' },
  });
  assert.equal(intake.status(), 200);
  const { id } = await intake.json();
  await page.goto(origin + '/s/A/admissions/?record=' + id);
  const panel = page.getByRole('dialog');
  await panel.getByText('반 정원·대기', { exact: true }).click();
  await choose(page, panel.getByRole('combobox', { name: '대기 반' }), /독해 기초/);
  await button(panel, '대기 접수').click();
  await button(panel, '대기 취소').waitFor();
  let result = await page.request.get(base + '/waitlist/classes/C1?on=2026-12-05&inquiry=' + id);
  assert.equal(result.status(), 200);
  assert.equal((await result.json()).waiting.filter((r) => r.inquiry === id).length, 1);
  await page.goto(board + '?record=class-waitlist&class=C1&day=2026-12-05');
  await button(queue, '가명대기문의 문의 열기').click();
  await panel.getByRole('heading', { name: /가명대기문의.*독해/ }).waitFor();
  await page.goBack();
  await button(queue, '가명대기문의 문의 열기').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('class'), 'C1');
  assert.equal(new URL(page.url()).searchParams.get('day'), '2026-12-05');
  await button(queue, '가명대기문의 문의 열기').click();
  await panel.getByText('반 정원·대기', { exact: true }).click();
  await choose(page, panel.getByRole('combobox', { name: '대기 반' }), /독해 기초/);
  await button(panel, '대기 취소').click();
  await button(panel, '대기 접수').waitFor();
  result = await page.request.get(base + '/waitlist/classes/C1?on=2026-12-05&inquiry=' + id);
  assert.equal((await result.json()).history.find((r) => r.inquiry === id)?.status, 'withdrawn');
}

await runStaffBrowser([checkClassQueue, checkLevelTestDesk, checkLessonSchedule, checkMakeup, checkEnrollmentOperations, checkAcademicRequests, checkScheduleSeries, checkScheduleResources, checkLearningEvidence, checkAdmissionsEvidence, checkStudentRegister], process.env.STAFF_PHASE3_SCENARIO);
