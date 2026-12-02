import assert from 'node:assert/strict';
import { exerciseOpenStaffSelect, useCompatibilitySelect } from './controls.mjs';
import { randomUUID, randomBytes } from 'node:crypto';
import { seoulDay } from '../dist/shared/school.js';
import { authPool, staffAuth } from '../dist/server/identity.js';

const button = (root, name) => root.getByRole('button', { name, exact: true });
export async function checkAcademicRequests({ manager: desk, teacher, browser, origin, ownerUrl }) {
  await useCompatibilitySelect(desk.context());
  await desk.setViewportSize({ width: 1440, height: 900 });
  const database = new URL(ownerUrl);
  assert.match(database.pathname, /^\/staff_check_[0-9a-f]{16}$/);
  const pool = authPool(ownerUrl),
    id = 'request-' + randomUUID(),
    email = id + '@academy.example',
    password = randomBytes(24).toString('hex');
  const name = '가명 학사신청 학생';
  try {
    await staffAuth(pool, true).api.signUpEmail({ body: { name, email, password } });
    await pool.query("INSERT INTO school.students VALUES('A',$1,$2,'본관')", [id, name]);
  } finally {
    await pool.end();
  }
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
  });
  await useCompatibilitySelect(context);
  const page = await context.newPage(),
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(12000);
  const staff = origin + '/api/school/A/academic-requests';
  try {
    await desk.goto(origin + '/s/A/settings/?section=guardians');
    const settings = desk.getByRole('heading', { name: '학생 계정과 신청권' }).locator('..');
    await settings.getByLabel('학생 찾기').fill(id);
    await button(settings, '학생 검색').click();
    await button(settings, name + ' · ' + id).click();
    await settings.getByLabel('학생 계정 이메일').fill(email);
    const expiry = new Date(Date.now() + 86400000).toISOString().slice(0, 16);
    await settings.getByLabel('코드 만료 시각').fill(expiry);
    await button(settings, '연결 코드 발급').click();
    const codeBox = settings.getByLabel('발급한 학생 연결 코드');
    await codeBox.waitFor();
    const code = await codeBox.textContent();
    assert.match(code, /^[0-9a-f-]{36}$/);
    await page.goto(origin + '/portal/');
    await page.getByRole('link', { name: '학생 포털', exact: true }).click();
    await page.getByRole('heading', { name: '학생 로그인' }).waitFor();
    await page.getByLabel('계정 이메일').fill(email);
    await page.getByLabel('비밀번호').fill(password);
    await button(page, '로그인').click();
    await page.getByLabel('일회용 연결 코드').fill(code);
    await button(page, '학생 계정 연결').click();
    await page.getByRole('heading', { name: '내 학습 리포트' }).waitFor();
    const room=randomUUID(), seats=origin+'/api/school/A/lesson-schedule/rooms', day=seoulDay();
    const put=async (url,data)=> {
      const response=await desk.request.put(url,{headers:{origin},data});
      assert.equal(response.status(),200,await response.text());
    };
    await put(seats+'/commands/'+room,{campus:'동관',name:'학생 좌석실',kind:'study',capacity:2});
    await put(seats+'/'+room+'/seats/'+randomUUID(),{student:id,day,seat:null,startsAt:'08:00',endsAt:'09:00',note:'학생용 비공개 메모'});
    await page.reload();
    const seatCard=page.getByRole('region',{name:'자습 좌석'});
    await seatCard.getByText('학생 좌석실 · 자유석',{exact:true}).waitFor();
    assert.equal(await page.getByText('학생용 비공개 메모').count(),0);
    const seatPath=origin+'/api/portal/study-seats/student/A/';
    const ownSeats=await (await page.request.get(seatPath+id+'?day='+day)).json();
    assert.deepEqual(ownSeats,{rows:[{room:'학생 좌석실',campus:'동관',seat:null,startsAt:'08:00',endsAt:'09:00'}],more:false});
    assert.equal((await page.request.get(seatPath+'S1?day='+day)).status(),404);
    const profile = page.getByRole('combobox', { name: '내 학원 선택' });
    await exerciseOpenStaffSelect(page, profile,
      '/portal/?' + new URLSearchParams({ as: 'student', org: 'A', student: id }),
      name + ' · 학원 A · ' + id);
    assert.equal(await page.getByRole('heading', { name: /청구/ }).count(), 0);
    await button(page, '신청 작성').click();
    await page.setViewportSize({ width: 320, height: 850 });
    const reason = page.getByLabel('신청 사유');
    const exitDraft = page.getByRole('dialog', { name: '저장하지 않은 변경사항' });
    await button(page, '작성 닫기').click();
    await reason.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === '신청 작성');
    await button(page, '신청 작성').click();
    await reason.fill('폐기할 신청 초안');
    await button(page, '작성 닫기').click();
    await exitDraft.waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === '계속 작성');
    const bounds = await exitDraft.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320);
    await page.keyboard.press('Escape');
    await exitDraft.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.value === '폐기할 신청 초안');
    await button(page, '작성 닫기').click();
    await button(exitDraft, '버리고 나가기').click();
    await reason.waitFor({ state: 'hidden' });
    await button(page, '신청 작성').click();
    assert.equal(await reason.inputValue(), '');
    const kind = page.getByRole('combobox', { name: '신청 종류' });
    await exerciseOpenStaffSelect(page, kind, 'consultation', '상담 희망');
    await exerciseOpenStaffSelect(page, kind, 'absence', '결석 신청');
    await exerciseOpenStaffSelect(page, page.getByRole('combobox', { name: '대상 수업' }), 'all-day', '종일');
    await page.getByLabel('신청 사유').fill('가명 학생 결석');
    await button(page, '신청 접수').click();
    await page.getByText('가명 학생 결석', { exact: true }).waitFor();
    await button(page, '정정').click();
    await reason.fill('폐기할 정정 초안');
    await button(page, '정정 닫기').click();
    const exitEdit = page.getByRole('dialog', { name: '저장하지 않은 변경사항' });
    await button(exitEdit, '버리고 나가기').click();
    await reason.waitFor({ state: 'hidden' });
    await button(page, '정정').click();
    assert.equal(await reason.inputValue(), '가명 학생 결석');
    await reason.fill('가명 사유 정정');
    await button(page, '신청 정정').click();
    await page.getByText('가명 사유 정정', { exact: true }).waitFor();
    await desk.goto(origin + '/s/A/consultations/?section=requests');
    const row = button(desk, name + ' · ' + id);
    await row.click();
    const panel = desk.getByRole('dialog');
    await panel.getByText('가명 사유 정정', { exact: true }).waitFor();
    await button(panel, '전체 보기').click();
    await desk.locator('[data-split-pane="list"]').waitFor({ state: 'hidden' });
    const disposition = panel.getByRole('combobox', { name: '처리 상태' });
    await exerciseOpenStaffSelect(desk, disposition, 'accepted', '처리 중');
    await exerciseOpenStaffSelect(desk, disposition, 'completed', '처리 완료');
    await panel.getByLabel('공개할 처리 결과').fill('담당자 확인 완료');
    await button(panel, '패널 보기').click();
    assert.equal(await panel.getByLabel('공개할 처리 결과').inputValue(), '담당자 확인 완료');
    await button(panel, '처리 저장').click();
    await desk.getByRole('cell', { name: '처리 완료', exact: true }).first().waitFor();
    await page.reload();
    await page.getByText('처리 결과 · 담당자 확인 완료', { exact: true }).waitFor();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' });
      const layout = await page.evaluate(() => ({
        width: innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        outside: [...document.querySelectorAll('body, body *')].filter((el) =>
          el.getBoundingClientRect().right > innerWidth + 1 || (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
        ).slice(0, 8).map((el) => [el.tagName, el.className, Math.round(el.getBoundingClientRect().right), el.clientWidth, el.scrollWidth]),
      }));
      assert.ok(layout.scrollWidth <= layout.width, '학생 포털 ' + width + ' ' + JSON.stringify(layout));
    }
    await button(desk, '전화·방문 접수').click();
    const intake = desk.getByRole('dialog', { name: '전화·방문 접수', exact: true });
    await intake.getByLabel('학생 찾기').fill(id);
    await button(intake, '학생 검색').click();
    await button(intake, name + ' · ' + id).click();
    await exerciseOpenStaffSelect(desk, intake.getByRole('combobox', { name: '접수 경로' }), 'visit', '방문');
    await exerciseOpenStaffSelect(desk, intake.getByRole('combobox', { name: '신청 종류' }), 'consultation', '상담 희망');
    await intake.getByLabel('신청 사유').fill('가명 현장 상담 신청');
    await button(intake, '신청 접수').click();
    await intake.waitFor({ state: 'hidden' });
    await desk.getByRole('row').filter({ hasText: '상담 희망' }).getByRole('button', { name: name + ' · ' + id }).click();
    await exerciseOpenStaffSelect(desk, panel.getByRole('combobox', { name: '연결할 상담' }), 'none', '선택 안 함');
    assert.equal((await teacher.request.get(staff)).status(), 403);
    const listing = await desk.request.get(staff + '/students?q=' + id);
    const [subject] = await listing.json();
    const unlink = await desk.request.put(staff + '/students/' + id + '/link', {
      headers: { origin },
      data: { expected: subject.id, code: null },
    });
    assert.equal(unlink.status(), 200);
    assert.equal((await page.request.get(seatPath+id+'?day='+day)).status(),404);
    await button(page, '신청 권한 다시 조회').click();
    await page.getByText('현재 연결된 학생을 확인하세요.', { exact: true }).waitFor();
    assert.equal(await page.getByText('가명 사유 정정', { exact: true }).count(), 0);
    assert.equal(await page.getByText('학생 좌석실 · 자유석',{exact:true}).count(),0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
