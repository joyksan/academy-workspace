import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { waitForSplitLayout } from './controls.mjs';

export async function checkSheetHorizontalAnchor({ manager: page, origin }) {
  const root = origin + '/s/A/billing/?section=ledger&period=2021-02';
  const name = '가명 가로 위치 대조';
  const res = await page.request.put(origin + '/api/school/A/finance-ledger/expenses/' + randomUUID(), {
    headers: { origin },
    data: { day:'2021-02-18', label:name, amount:4500, evidence:'가명-' + randomUUID() },
  });
  assert.equal(res.status(),200,await res.text());
  const table = page.getByRole('table',{name:'수입·지출 원장',exact:true});
  const sheet = page.getByRole('region',{name:'수입·지출 원장 가로 스크롤',exact:true});
  const row = table.getByRole('link',{name,exact:true});
  const panel = page.getByRole('dialog',{name:'원장 거래 상세',exact:true});
  const settle = async () => {
    await waitForSplitLayout(page);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  };
  const open = async () => { await row.scrollIntoViewIfNeeded(); await row.click(); await panel.waitFor(); await settle(); };
  const close = async () => {
    await panel.getByRole('button',{name:'원장 거래 상세 닫기',exact:true}).click();
    await panel.waitFor({state:'hidden'});
    await settle();
  };
  const metrics = () => sheet.evaluate((el) => ({ left:el.scrollLeft, max:el.scrollWidth-el.clientWidth, x:el.getBoundingClientRect().x }));
  async function setScroll(left) {
    await sheet.evaluate(async (el,value) => {
      el.scrollLeft = value;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    },left);
  }
  const near = (a,b,why) => assert.ok(Math.abs(a-b)<=1,why + ': ' + a + ' / ' + b);
  await page.setViewportSize({width:1440,height:900});
  await page.goto(root);
  await row.waitFor();
  assert.equal((await metrics()).max,0);
  await open();
  assert.ok((await metrics()).max>0);
  near((await metrics()).left,0,'원래 가로 스크롤이 없던 표는 왼쪽 유지');
  await close();

  for (const motion of ['no-preference','reduce','fallback']) {
    if (motion === 'fallback') await page.addInitScript(() => {
      Object.defineProperty(document,'startViewTransition',{ value:undefined, configurable:true });
    });
    await page.emulateMedia({ reducedMotion:motion === 'reduce' ? 'reduce' : 'no-preference' });
    await page.setViewportSize({width:1060,height:900});
    await page.goto(root);
    await row.waitFor();
    // Some widths collapse the sidebar. Vary the fixed column width to make the
    // long-sheet case reproducible without replacing the real list or drawer.
    await table.evaluate((el) => el.style.setProperty('--sheet-fixed-width','1300px'));
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await waitForSplitLayout(page);
    const before = await metrics();
    assert.ok(before.max>25,'패널을 열기 전에 가로 넘침이 있는 검수 표: ' + JSON.stringify(before));
    const mid = Math.floor(before.max/3);
    await setScroll(mid);
    await open();
    let current = await metrics();
    near(current.x,before.x,'목록의 왼쪽 화면 경계 유지');
    near(current.left,mid,'중간 열의 위치 유지');
    const handle = page.getByRole('separator',{name:'상세 패널 너비 조절'});
    await handle.press('ArrowRight');
    await page.waitForFunction((mid) => Math.abs(document.querySelector('[aria-label="수입·지출 원장 가로 스크롤"]').scrollLeft-mid)<=1,mid);
    await close();
    near((await metrics()).left,mid,'중간에서 닫으면 기존 열 유지');

    await setScroll((await metrics()).max);
    await open();
    current = await metrics();
    near(current.left,current.max,'오른쪽 끝에서 열면 마지막 열 유지');
    await handle.press('ArrowLeft');
    await page.waitForFunction(() => {
      const el = document.querySelector('[aria-label="수입·지출 원장 가로 스크롤"]');
      return Math.abs(el.scrollWidth-el.clientWidth-el.scrollLeft)<=1;
    });
    if (motion === 'no-preference') {
      const grip = await handle.boundingBox(), previous = (await metrics()).max;
      await page.mouse.move(grip.x + grip.width/2,grip.y+60);
      await page.mouse.down();
      await page.mouse.move(grip.x - 28,grip.y+60,{ steps:5 });
      await page.mouse.up();
      await settle();
      const afterDrag = await metrics();
      assert.ok(afterDrag.max > previous,'마우스로 패널 폭을 넓혔다.');
      near(afterDrag.left,afterDrag.max,'드래그해도 마지막 열 유지');
    }
    await panel.getByRole('button',{name:'전체 보기',exact:true}).click();
    await sheet.waitFor({state:'hidden'});
    await panel.getByRole('button',{name:'패널 보기',exact:true}).click();
    await sheet.waitFor();
    await settle();
    current = await metrics();
    near(current.left,current.max,'전체 보기에서 돌아올 때 오른쪽 끝 복귀');
    await page.goBack();
    await panel.waitFor({state:'hidden'});
    await settle();
    current = await metrics();
    near(current.left,current.max,'브라우저 뒤로가기로 닫아도 오른쪽 끝 유지');

    await open();
    await setScroll(mid);
    await handle.press('ArrowRight');
    await close();
    near((await metrics()).left,mid,'패널 열린 상태에서 직접 옮긴 열 우선');
  }
}
