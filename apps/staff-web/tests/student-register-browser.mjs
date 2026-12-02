import assert from 'node:assert/strict';
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function choose(page, label, value, name) {
  const control = page.getByRole('combobox', { name: label, exact: true });
  if (await control.evaluate((el) => el.tagName === 'SELECT')) await control.selectOption(value);
  else {
    await control.click();
    await page.getByRole('option', { name }).click();
  }
}
async function pick(page, form, label, day) {
  await form.getByRole('button', { name: new RegExp('^' + label + ',') }).click();
  const input = page.getByRole('textbox', { name: label + ' 직접 입력' });
  await input.fill(day);
  await input.press('Enter');
}
export async function checkStudentRegister({ manager: page, teacher, origin }) {
  await page.goto(origin + '/s/A/students/');
  await button(page, '수강생 대장').click();
  await choose(page, '대장 반', 'C4', /문장 연습/);
  await pick(page, page, '대장 기준일', '2026-11-26');
  const table = page.getByRole('table', { name: '기준일 수강생 대장' });
  await table.getByRole('button', { name: /서나린/ }).click();
  const panel = page.getByRole('dialog', { name: '학생 대장 원본' });
  await panel.getByLabel('등록번호', { exact: true }).fill('가명-웹2');
  await panel.getByLabel('주소', { exact: true }).fill('가명시 중앙길 30');
  await panel.getByLabel('전화번호', { exact: true }).fill('010-0000-3000');
  await button(panel, '입원 이력 추가').click();
  await pick(page, panel, '1차 입원일', '2026-09-01');
  await panel.getByRole('textbox', { name: /문장 연습 .* 교습과목/ }).fill('영어');
  await panel.getByLabel('원본 확인 사유').fill('가명 서류 확인');
  await button(panel, '대장 원본 저장').click();
  await choose(page, '교습과목', '영어', '영어');
  await button(page, '대장 발급').click();
  const issue = page.getByRole('dialog', { name: '수강생 대장 발급' });
  await issue.getByLabel('발급 사유').fill('가명 기준일 발급');
  await button(issue, '정식 대장 발급').click();
  const detail = page.getByRole('dialog', { name: '발급한 수강생 대장' });
  await detail
    .getByRole('table', { name: '발급판 수강생 대장' })
    .getByText('가명시 중앙길 30')
    .waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    button(detail, '대장 PDF 내려받기').click(),
  ]);
  assert.match(download.suggestedFilename(), /\.pdf$/);
  const id = new URL(page.url()).searchParams.get('record').slice(6);
  assert.equal(
    (
      await teacher.request.get(origin + '/api/school/A/student-register/issues/' + id + '/pdf')
    ).status(),
    403,
  );
  const initial = page.viewportSize();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    const b = await detail.boundingBox();
    assert.ok(b && b.x >= -1 && b.x + b.width <= width + 1, '좁은 화면 대장 전체 보기');
  }
  await page.setViewportSize(initial);
  // Simulate a slow PDF response. A role or academy change while receiving the file must cancel the download.
  let release, start;
  const gate = new Promise((r) => {
      release = r;
    }),
    arrival = new Promise((r) => {
      start = r;
    });
  const pattern = '**/student-register/issues/' + id + '/pdf';
  await page.route(pattern, async (route) => {
    const allowed = await route.fetch();
    assert.equal(allowed.status(), 200);
    start();
    await gate;
    await route.fulfill({ response: allowed }).catch(() => {});
  });
  let late = 0;
  const watch = () => {
    late++;
  };
  page.on('download', watch);
  try {
    await button(detail, '대장 PDF 내려받기').click();
    await arrival;
    await page.goto(origin + '/s/B/students/?section=register');
    release();
    await page.getByRole('combobox', { name: '대장 반' }).waitFor();
    assert.equal(late, 0);
  } finally {
    release();
    page.off('download', watch);
    await page.unroute(pattern);
  }
}
