import assert from 'node:assert/strict';
import { keepScheduleDraft } from './schedule-draft-controls.mjs';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { waitForSplitLayout } from './controls.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function selectOption(page, panel, field, label, value) {
  const select = panel.getByRole('combobox', { name: field, exact: true });
  if (await select.evaluate((el) => el.tagName === 'SELECT')) {
    await select.selectOption(value);
  } else {
    await select.click();
    await page.getByRole('option', { name: label }).click();
  }
}

async function save(page, panel, endpoint) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === 'PUT' && r.url().startsWith(endpoint + '/commands/'),
    ),
    button(panel, '시간표 저장').click(),
  ]);
  return response;
}

async function setTheme(page, mode) {
  await button(page, '내 프로필').click();
  await page.getByRole('radio', { name: mode === 'light' ? '밝게' : '야간' }).check();
  await button(page, '내 프로필 닫기').click();
  await page.waitForFunction((value) => document.documentElement.dataset.theme === value, mode);
}

async function checkPanelGeometry(page, panel, mode = 'compact') {
  await page
    .locator('.record-workspace[data-detail-open="true"][data-full="' + (mode === 'full') + '"]')
    .waitFor();
  await waitForSplitLayout(page);
  const geometry = await panel.evaluate((el) => {
    const workspace = el.closest('.record-workspace');
    const host = workspace.getBoundingClientRect();
    const frame = el.getBoundingClientRect();
    const body = el.querySelector('.desk-frame-body');
    const list = workspace.querySelector('[data-split-pane="list"]');
    return {
      host: [host.left, host.right],
      panel: [frame.left, frame.right],
      listRight: list.getBoundingClientRect().right,
      listVisible: getComputedStyle(list).display !== 'none',
      containerWidth: workspace.closest('.content').clientWidth,
      rootFont: parseFloat(getComputedStyle(document.documentElement).fontSize),
      bodyOverflow: body.scrollWidth - body.clientWidth,
      documentOverflow: document.documentElement.scrollWidth - innerWidth,
    };
  });
  const split = mode === 'responsive' && geometry.containerWidth >= 52 * geometry.rootFont;
  assert.equal(geometry.listVisible, split, JSON.stringify(geometry));
  const expectedLeft = split ? geometry.listRight : geometry.host[0];
  assert.ok(Math.abs(geometry.panel[0] - expectedLeft) <= 1, JSON.stringify(geometry));
  assert.ok(Math.abs(geometry.panel[1] - geometry.host[1]) <= 1, JSON.stringify(geometry));
  assert.ok(geometry.bodyOverflow <= 1 && geometry.documentOverflow <= 1, JSON.stringify(geometry));
}

async function checkDirectScheduleLoading(context, origin, day, id, width) {
  const page = await context.newPage();
  const space = Promise.withResolvers();
  const board = Promise.withResolvers();
  const spacePath = '/api/school/A/space';
  const boardPath = '/api/school/A/lesson-schedule';
  const isSpace = (url) => url.pathname === spacePath;
  const isBoard = (url) => url.pathname === boardPath && url.searchParams.get('day') === day;
  const panel = page.locator('[data-split-pane="detail"]');
  const list = page.locator('[data-split-pane="list"]');
  const position = () =>
    panel.evaluate((el) => {
      const { x, y, width } = el.getBoundingClientRect();
      return [x, y, width].map(Math.round);
    });
  try {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route(isSpace, async (route) => {
      await space.promise;
      await route.continue();
    });
    await page.route(isBoard, async (route) => {
      await board.promise;
      await route.continue();
    });
    const detail =
      origin + '/s/A/attendance/?' + new URLSearchParams({ section: 'schedule', day, record: id });
    await Promise.all([
      page.waitForRequest((r) => isSpace(new URL(r.url()))),
      page.goto(detail, { waitUntil: 'domcontentloaded' }),
    ]);
    await panel.getByRole('status').filter({ hasText: '자료를 읽는 중' }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await list.isHidden());
    assert.equal(await panel.locator('button, input, form').count(), 0);
    const gated = await position();

    const waiting = page.waitForRequest((r) => isBoard(new URL(r.url())));
    space.resolve();
    await waiting;
    const edit = panel.getByRole('dialog', { name: '수업 편성 변경' });
    await edit.locator('.record-skeleton').waitFor();
    assert.equal(await edit.locator('form, input').count(), 0);
    assert.ok(await list.isHidden());
    assert.deepEqual(await position(), gated, width + 'px 권한 확인 후 회차 조회 중 패널 위치');

    board.resolve();
    const room = edit.getByLabel('강의실', { exact: true });
    await room.waitFor();
    assert.equal(await room.inputValue(), '가명 동관 302');
    assert.ok(await list.isHidden());
    assert.deepEqual(await position(), gated, width + 'px 시간표 양식 도착 후 패널 위치');
  } finally {
    space.resolve();
    board.resolve();
    await page.unrouteAll({ behavior: 'wait' });
    await page.close();
  }
}

export async function checkLessonSchedule({ manager: page, teacher, origin, ownerUrl }) {
  const day = '2027-05-13';
  const nextDay = '2027-05-14';
  const api = origin + '/api/school/A/lesson-schedule';
  const attendance = origin + '/s/A/attendance/';
  const fixture = await page.request.put(api + '/commands/' + randomUUID(), {
    headers: { origin },
    data: {
      lessonId: null,
      classId: 'C4',
      day,
      startsAt: '14:00',
      endsAt: '15:00',
      teacherId: 'T1',
      room: '가명 동관 301',
      reason: '브라우저 검수 선행 회차',
      expected: 0,
    },
  });
  assert.equal(fixture.status(), 200);
  const weeklyView = attendance + '?section=schedule&day=' + nextDay;
  await page.goto(weeklyView);
  const weeklyToggle = button(page, '반별 주간 보기');
  await weeklyToggle.click();
  let location = new URL(page.url());
  assert.equal(location.searchParams.get('tab'), 'week');
  const chooser = page.getByRole('combobox',{name:'주간 조회 반'});
  await page.getByText('반을 선택하면 이번 주 일정이 나와요',{exact:true}).waitFor();
  await chooser.selectOption('C4');
  const weeklyRoster = button(page, '문장 연습 14:00 출결 명부 열기');
  await weeklyRoster.click();
  await page.getByRole('article', { name: '수업 명부' }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('day'), day);
  assert.equal(new URL(page.url()).searchParams.has('tab'), false);
  await button(page, '돌아가기').click();
  await weeklyRoster.waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '문장 연습 14:00 출결 명부 열기');
  location = new URL(page.url());
  assert.equal(location.searchParams.get('day'), nextDay);
  assert.equal(location.searchParams.get('tab'), 'week');
  assert.equal(await weeklyToggle.getAttribute('aria-pressed'), 'true');
  await page.reload();
  await weeklyRoster.waitFor();
  assert.equal(await weeklyToggle.getAttribute('aria-pressed'), 'true');
  await teacher.goto(attendance + '?day=' + day);
  await teacher.getByRole('heading', { name: '수업별 출결', exact: true }).waitFor();
  await teacher.getByRole('button', { name: /14:00.*문장 연습/ }).waitFor();
  assert.ok(await button(teacher, '시간표 편성').isHidden());
  assert.equal((await teacher.request.get(api + '?day=' + day)).status(), 403);
  await teacher.goto(attendance + '?section=schedule&day=' + day);
  await teacher.getByText('시간표 편성 권한이 없습니다', { exact: true }).waitFor();
  assert.ok(await button(teacher, '수업 추가').isHidden());

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(attendance + '?day=' + day);
  await setTheme(page, 'light');
  await button(page, '시간표 편성').click();
  const opener = button(page, '수업 추가');
  const firstLesson = button(page, '문장 연습 14:00 편성 열기');
  await firstLesson.waitFor();
  await opener.click();
  const create = page.getByRole('dialog', { name: '수업 추가', exact: true });
  await keepScheduleDraft(page, '수업 추가', create.getByLabel('강의실', { exact: true }), '가명 수업 추가 초안');
  await selectOption(page, create, '수업 반', /독해 기초/, 'C1');
  await selectOption(page, create, '담당 강사', /한도윤/, 'T1');
  await create.getByLabel('시작 시각', { exact: true }).fill('14:30');
  await create.getByLabel('종료 시각', { exact: true }).fill('16:00');
  const room = create.getByLabel('강의실', { exact: true });
  await room.fill('가명 동관 302');
  await create.getByLabel('편성 사유', { exact: true }).fill('가명 배정');
  await button(create, '전체 보기').click();
  await button(create, '패널 보기').waitFor();
  await waitForSplitLayout(page);
  assert.ok(await page.locator('[data-split-pane="list"]').isHidden());
  await checkPanelGeometry(page, create, 'full');
  assert.equal(await room.inputValue(), '가명 동관 302');
  await button(create, '패널 보기').click();
  await firstLesson.waitFor();
  await waitForSplitLayout(page);
  const before = await firstLesson.boundingBox();
  const tableHead = page.getByRole('columnheader', { name: '반 · 수업' });
  const beforeHead = await tableHead.boundingBox();
  assert.equal((await save(page, create, api)).status(), 409, '강사 중복');
  await create.getByRole('alert').waitFor();
  assert.equal(await room.inputValue(), '가명 동관 302');
  assert.deepEqual(await firstLesson.boundingBox(), before, '오류 전후 기존 회차 위치');
  assert.equal((await tableHead.boundingBox()).y, beforeHead.y, '오류 전후 표 머리 위치');
  const overlap = await page.request.get(api + '?day=' + day);
  assert.equal((await overlap.json()).lessons.length, 1);

  await create.getByLabel('시작 시각', { exact: true }).fill('15:00');
  let lost;
  await page.route(
    api + '/commands/*',
    async (route) => {
      const result = await route.fetch();
      lost = { url: route.request().url(), status: result.status(), body: await result.json() };
      await route.abort('failed');
    },
    { times: 1 },
  );
  await button(create, '시간표 저장').click();
  const retry = button(create, '저장 결과 확인');
  await retry.waitFor();
  assert.equal(lost.status, 200, '인접 회차가 저장된 직후 응답 유실');
  const [saved] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === 'PUT' && r.url().startsWith(api + '/commands/'),
    ),
    retry.click(),
  ]);
  assert.equal(saved.url(), lost.url, '결과 재확인에 같은 요청 번호 사용');
  assert.equal(saved.status(), 200, '앞 수업 종료 시각에 연속 편성');
  const result = await saved.json();
  assert.deepEqual(result, lost.body, '같은 회차와 판 재확인');
  const { id } = result;
  const confirmed = await page.request.get(api + '?day=' + day);
  assert.equal((await confirmed.json()).lessons.length, 2, '선행 회차와 신규 회차 각 한 건');
  const selected = button(page, '독해 기초 15:00 편성 열기');
  await selected.and(page.locator(':focus')).waitFor();
  const rosterApi = origin + '/api/school/A/lessons/' + id;
  const enrolled = async () => {
    const roster = await teacher.request.get(rosterApi);
    assert.equal(roster.status(), 200);
    return (await roster.json()).rows.map((row) => row.id).sort();
  };
  assert.deepEqual(await enrolled(), ['S2', 'S5']);

  await selected.click();
  const edit = page.getByRole('dialog', { name: '수업 편성 변경', exact: true });
  const editRoom = edit.getByLabel('강의실', { exact: true });
  await editRoom.waitFor();
  for (const width of [1024, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await checkPanelGeometry(page, edit, 'responsive');
    if (await button(edit, '전체 보기').isVisible()) {
      await button(edit, '전체 보기').click();
      await checkPanelGeometry(page, edit, 'full');
      await button(edit, '패널 보기').click();
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await setTheme(page, 'night');
  const originalFont = await editRoom.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  // Match a browser's larger default font while retaining the app's rem-based type scale.
  await page.addStyleTag({ content: ':root { font-size: 125% }' });
  const largeFont = await editRoom.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  assert.ok(largeFont > originalFont, '브라우저 기본 글자 크기 확대');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await checkPanelGeometry(page, edit);
    assert.ok(await button(edit, '전체 보기').isHidden());
    assert.ok(await firstLesson.isHidden());
    assert.equal(await editRoom.inputValue(), '가명 동관 302');
  }
  const calendar = edit.getByRole('button', { name: /^편성일,/ });
  await calendar.click();
  const dateInput = page.getByRole('textbox', { name: '편성일 직접 입력' });
  await dateInput.fill(nextDay);
  await dateInput.press('Enter');
  await calendar.and(page.locator(':focus')).waitFor();
  await keepScheduleDraft(page, '수업 변경', edit.getByLabel('변경 사유', { exact: true }), '가명 수업 변경 초안');
  await edit.getByLabel('변경 사유', { exact: true }).fill('강의실 사용일 변경');
  const moved = await save(page, edit, api);
  assert.equal(moved.status(), 200);
  assert.equal((await moved.json()).id, id, '이동한 회차의 원본 식별자');
  await selected.and(page.locator(':focus')).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('day'), nextDay);
  assert.deepEqual(await enrolled(), ['S2', 'S5']);
  const prior = await page.request.get(api + '?day=' + day);
  assert.ok(!(await prior.json()).lessons.some((lesson) => lesson.id === id));

  await selected.click();
  await edit.getByText('편성 이력', { exact: true }).click();
  await edit.getByText('강의실 사용일 변경', { exact: true }).waitFor();
  await edit.getByText('가명 배정', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await selected.and(page.locator(':focus')).waitFor();

  // Place the edited day outside the first page of both staff members' recent lessons.
  assert.match(new URL(ownerUrl).pathname, /^\/staff_check_[0-9a-f]{16}$/);
  const owner = new Pool({ connectionString: ownerUrl });
  try {
    await owner.query(
      `INSERT INTO school.lessons(org,id,class_id,day,starts_at,kind)
      SELECT 'A','schedule-window-' || n, 'C4', $1::date+n, time '10:00', '정규'
      FROM generate_series(1,101) n`,
      [nextDay],
    );
  } finally {
    await owner.end();
  }
  const recent = await teacher.request.get(origin + '/api/school/A/lessons');
  const recentLessons = await recent.json();
  assert.equal(recentLessons.length, 100);
  assert.ok(!recentLessons.some((row) => row.id === id));
  await page.reload();
  const rosterButton = button(page, '독해 기초 15:00 출결 명부 열기');
  await rosterButton.click();
  await page
    .getByRole('article', { name: '수업 명부' })
    .getByText('서나린', { exact: true })
    .waitFor();
  await page.goBack();
  await rosterButton.and(page.locator(':focus')).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('day'), nextDay);
  await teacher.goto(attendance + '?day=2027-06-01');
  const dayPicker = teacher.getByRole('button', { name: /^수업일,/ });
  await dayPicker.click();
  const calendarDialog = teacher.getByRole('dialog', { name: '수업일 달력' });
  await button(calendarDialog, '이전 수업 월').click();
  const mayLesson = calendarDialog.locator('button[data-day="' + nextDay + '"]');
  assert.ok(await mayLesson.isEnabled(), '최근 100건 밖 수업일을 이전 달에서 선택');
  assert.match(await mayLesson.getAttribute('aria-label'), /수업 1회/);
  await mayLesson.click();
  await dayPicker.and(teacher.locator(':focus')).waitFor();
  assert.equal(new URL(teacher.url()).searchParams.get('day'), nextDay);
  await teacher.locator('[data-focus="lesson-' + id + '"]').click();
  const roster = teacher.getByRole('article', { name: '수업 명부' });
  await roster.getByText('서나린', { exact: true }).waitFor();
  await roster.getByText('서가람', { exact: true }).waitFor();
  for (const width of [320, 390]) {
    await checkDirectScheduleLoading(page.context(), origin, nextDay, id, width);
  }
}
