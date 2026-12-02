import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { authPool, staffAuth } from '../dist/server/identity.js';
import { runStaffBrowser } from './staff-browser-session.mjs';

async function checkPhase5AccessContracts({ manager, teacher, browser, ownerUrl, origin }) {
  const day = '2026-11-09';
  const school = origin + '/api/school/A';
  const expected = async (response, status) => assert.equal(response.status(), status, response.url());
  const owner = authPool(ownerUrl);
  const email = 'phase5-assistant@academy.example', password = randomUUID();
  try {
    const { user } = await staffAuth(owner, true).api.signUpEmail({ body: { email, password, name: '가명 조교' } });
    await owner.query('INSERT INTO school.employees(actor,auth_id,name) VALUES($1,$2,$3)', ['P5AX', user.id, '가명 조교']);
    await owner.query("INSERT INTO school.memberships(org,actor,role) VALUES('A','P5AX','assistant')");
  } finally { await owner.end(); }
  const account = await browser.newContext({ locale: 'ko-KR' });
  const anonymous = await browser.newContext();
  try {
    await expected(await account.request.post(origin + '/api/auth/sign-in/email', { headers: { origin }, data: { email, password } }), 200);
    const page = await account.newPage();
    await page.goto(origin + '/s/A/inventory/');
    await page.getByText('이 업무를 열 수 없습니다', { exact: true }).waitFor();
    await page.goto(origin + '/s/A/attendance/?day=' + day);
    await page.getByRole('heading', { name: '수업별 출결', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '가명 단말 수신함', exact: true }).count(), 0);
    await page.goto(origin + '/s/A/shuttle/?day=' + day);
    await page.getByText('이 날짜에 배정된 운행이 없습니다.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '운행 등록', exact: true }).count(), 0);

    // Ordinary read/metadata requests exercise the same per-role contract.
    for (const endpoint of ['/textbook-stock/board', '/attendance-device/mock-events', '/shuttle/route-versions', '/lesson-schedule?day=' + day]) {
      for (const [client, status] of [[manager.request, 200], [account.request, 403], [anonymous.request, 401]]) {
        const target = school + endpoint;
        await expected(await client.get(target), status);
        const head = await client.head(target);
        await expected(head, status);
        assert.equal((await head.body()).length, 0);
        assert.match(head.headers()['cache-control'] ?? '', /no-store/);
      }
    }
    const routeVersion = randomUUID(), stop = randomUUID(), run = randomUUID();
    const shuttle = school + '/shuttle', runPath = shuttle + '/runs/' + run;
    const put = async (url, data) => expected(await manager.request.put(url, { headers: { origin }, data }), 200);
    await put(shuttle + '/route-versions/' + routeVersion, { route: randomUUID(), version: 1, label: '가명 노선', stops: [
      { id: stop, label: '가명 정류장' }, { id: randomUUID(), label: '가명 종점' },
    ] });
    await put(runPath, { routeVersion, day, vehicle: '가명 차량', departure: '18:00' });
    await put(runPath + '/manifest/' + randomUUID(), { student: 'S2', stop, reason: '가명 명단 확정' });
    await put(runPath + '/drivers/' + randomUUID(), { driver: 'T1', expected: 0 });
    await teacher.goto(origin + '/s/A/shuttle/?day=' + day);
    await teacher.getByRole('button', { name: '배정 셔틀', exact: true }).click();
    const dialog = teacher.getByRole('dialog', { name: '배정 셔틀 승하차', exact: true });
    await dialog.getByRole('button', { name: 'S2 승차 기록', exact: true }).waitFor();
    await put(runPath + '/drivers/' + randomUUID(), { driver: null, expected: 1 });
    // Refresh the page through the browser's normal navigation after the assignment changed.
    await teacher.reload();
    await teacher.getByText('이 날짜에 배정된 운행이 없습니다.', { exact: true }).waitFor();
    assert.equal(await dialog.count(), 0);
    assert.equal(await teacher.getByRole('button', { name: '배정 셔틀', exact: true }).count(), 0);
    const manifest = await manager.request.get(runPath + '/manifest');
    await expected(manifest, 200);
    assert.equal((await manifest.json()).passengers[0].student, 'S2');
    // A staff account with membership in A only has no remaining workspace access after suspension.
    const staffOwner = authPool(ownerUrl);
    try {
      await staffOwner.query("UPDATE school.memberships SET role='teacher' WHERE org='A' AND actor='P5AX'");
      await staffOwner.query("INSERT INTO school.assignments(org,class_id,actor) VALUES('A','C1','P5AX')");
      await page.goto(origin + '/s/A/attendance/?day=' + day);
      await page.getByRole('heading', { name: '수업별 출결', exact: true }).waitFor();
      await page.keyboard.press('Control+k');
      const search = page.getByRole('dialog', { name: '전체 검색' });
      await search.getByRole('combobox').fill('S2');
      await search.getByRole('option', { name: /서나린/ }).waitFor();
      await staffOwner.query("UPDATE school.memberships SET active=false WHERE org='A' AND actor='P5AX'");
      const denied = await account.request.get(school + '/search?q=S2');
      await expected(denied, 403);
      assert.equal((await denied.json()).students, undefined);
      const refreshed = page.waitForResponse((response) =>
        new URL(response.url()).pathname === '/api/school/session');
      await page.reload();
      const response = await refreshed;
      await expected(response, 403);
      assert.equal((await response.json()).session, undefined);
      await page.getByText('직원 웹을 열지 못했습니다', { exact: true }).waitFor();
      assert.equal(await search.count(), 0);
      assert.equal(await page.getByText('서나린', { exact: true }).count(), 0);
      await expected(await manager.request.get(school + '/search?q=S2'), 200);
    } finally {
      await staffOwner.end();
    }
  } finally {
    await account.close();
    await anonymous.close();
  }
}

await runStaffBrowser([checkPhase5AccessContracts]);
