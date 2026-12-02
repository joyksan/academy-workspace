import assert from 'node:assert/strict';

async function hold(page, matches) {
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(
    matches,
    async (route) => {
      await pending;
      await route.continue();
    },
    { times: 1 },
  );
  return release;
}

function geometry(page) {
  return page.locator('h1, .list-tools input[type=search], thead th').evaluateAll((items) =>
    items
      .filter((el) => el.getClientRects().length)
      .map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height].map(Math.round);
      }),
  );
}

async function checkRosterShortcut(page, origin, width) {
  const panel = page.locator('[data-split-pane="detail"]');
  const list = page.locator('[data-split-pane="list"]');
  const releaseRoster = () => hold(page, (url) => /^\/api\/school\/A\/lessons\/[^/]+$/.test(url.pathname));
  const positions = () => panel.evaluate((el) =>
    [el, ...['.roster-title', '.roster-count', '.mark-row'].map((s) => el.querySelector(s))].map((node) => {
      const { x, y, width } = node.getBoundingClientRect();
      return [x, y, width].map(Math.round);
    }),
  );
  await page.goto(origin + '/s/A/work/');
  const release = await releaseRoster();
  let pending;
  try {
    await page.getByRole('button', { name: '출결부 열기' }).click();
    await panel.locator('.mark-row').first().waitFor();
    assert.equal(await panel.locator('[data-student-cell]').count(), 0);
    assert.equal(await list.isVisible(), width === 1440);
    pending = await positions();
  } finally { release(); }
  await panel.locator('[data-student-cell]').first().waitFor();
  assert.deepEqual(await positions(), pending, '출결부 바로가기 ' + width);
  const releaseSpace = await hold(page, (url) => url.pathname === '/api/school/A/space');
  const releaseAgain = await releaseRoster();
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await panel.getByRole('status').filter({ hasText: '자료를 읽는 중' }).waitFor();
    assert.equal(await panel.getByRole('button').count(), 0);
    assert.equal(await list.isVisible(), width === 1440);
    const gated = await positions();
    releaseSpace();
    await panel.getByRole('button', { name: '수업 명부 닫기' }).waitFor();
    assert.deepEqual(await positions(), gated, '권한 조회 후에도 같은 출결부 자리 ' + width);
  } finally { releaseSpace(); releaseAgain(); }
  await panel.locator('[data-student-cell]').first().waitFor();
  assert.deepEqual(await positions(), pending, '출결부 직접 주소 ' + width);
}

export async function checkLoadingLayout(context, origin) {
  const page = await context.newPage();
  const loading = page.getByRole('status').filter({ hasText: /^불러오는 중$/ });
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await checkRosterShortcut(page, origin, width);
      for (const [area, resource] of [
        ['students', 'students'],
        ['attendance', 'lessons'],
        ['consultations', 'consultations'],
        ['billing', 'billing'],
      ]) {
        const release = await hold(page, (url) => url.pathname === '/api/school/A/' + resource);
        let before;
        try {
          await page.goto(origin + '/s/A/' + area + '/', { waitUntil: 'domcontentloaded' });
          await loading.waitFor();
          await page.locator('.list-skeleton[aria-hidden=true]').waitFor();
          await page.evaluate(() => document.fonts.ready);
          before = await geometry(page);
          assert.ok(before.length >= 3);
          assert.equal(await page.locator('tbody a').count(), 0);
          const search = page.locator('.list-tools input[type=search]');
          if (await search.count()) await search.focus();
        } finally {
          release();
        }
        await loading.waitFor({ state: 'hidden' });
        assert.deepEqual(await geometry(page), before, area + ' ' + width + 'px');
        const search = page.locator('.list-tools input[type=search]');
        if (await search.count()) assert.ok(await search.evaluate((el) => document.activeElement === el));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      }
    }
    await page.goto(origin + '/s/A/students/?student=S2');
    const detail = page.getByRole('article', { name: '학생 상세' });
    const name = detail.getByRole('heading', { name: '서나린' });
    await name.waitFor();
    const studentQuery = (url) => url.pathname === '/api/school/A/students/S2';
    const release = await hold(page, studentQuery);
    const refresh = detail.getByRole('button', { name: '학생 상세 새로고침' });
    try {
      await refresh.focus();
      await refresh.press('Space');
      await detail.getByRole('status').filter({ hasText: '업데이트 중' }).waitFor();
      assert.ok(await name.isVisible());
      assert.ok(await refresh.evaluate((node) => node === document.activeElement));
    } finally {
      release();
    }
    await detail.getByText('업데이트 중').waitFor({ state: 'hidden' });
    await page.route(studentQuery, (route) => route.fulfill({ status: 403, json: {} }), { times: 1 });
    await refresh.click();
    await detail.getByText('이 기록을 열 수 없습니다').waitFor();
    assert.equal(await name.count(), 0);
    await detail.getByRole('button', { name: '다시 시도' }).click();
    await name.waitFor();
    await page.goto(origin + '/s/A/students/?q=S2&student=S2');
    await name.waitFor();
    await detail.getByRole('button', { name: '학생 상세 닫기' }).click();
    await page.waitForFunction(() => document.activeElement?.dataset.focus === 'student-S2');
    assert.equal(new URL(page.url()).search, '?q=S2');
  } finally {
    await page.close();
  }
}
