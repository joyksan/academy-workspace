import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chooseStaffSelect, useCompatibilitySelect } from './controls.mjs';

export async function checkAttendanceDeviceReview({manager:page,teacher,origin}) {
  await useCompatibilitySelect(page.context());
  const root=origin+'/api/school/A/attendance-device/mock-devices/'+randomUUID();
  const app=origin+'/s/A/attendance/?day=2026-11-09';
  const send=async(url,data)=>{
    const res=await page.request.put(url,{headers:{origin},data});
    assert.equal(res.status(),200,await res.text());
  };
  await send(root,{campus:'동관',label:'가명 브라우저 단말'});
  await send(root+'/events/browser-1',{student:'S2',direction:'in',occurredAt:'2026-11-09T06:58:00Z'});
  await page.setViewportSize({width:320,height:830});
  await page.goto(app);
  const open=page.getByRole('button',{name:'가명 단말 수신함',exact:true});
  await open.click();
  const queue=page.getByRole('dialog',{name:'가명 단말 수신함',exact:true});
  await queue.getByRole('button',{name:'S2 browser-1 검토',exact:true}).click();
  const outcome=queue.getByRole('combobox',{name:'처리 결과'});
  await chooseStaffSelect(page,outcome,'present','출석');
  await chooseStaffSelect(page,queue.getByRole('combobox',{name:'반영할 회차'}),'L1','16:00 · 독해 기초');
  const reason=queue.getByLabel('검토 사유');
  await reason.fill('가명 브라우저 검토');
  await page.keyboard.press('Escape');
  const discard=page.getByRole('dialog',{name:'저장하지 않은 변경사항'});
  await discard.waitFor();
  await page.keyboard.press('Escape');
  await discard.waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.activeElement?.value==='가명 브라우저 검토');
  await queue.getByRole('button',{name:'검토 기록',exact:true}).click();
  const rows=queue.getByRole('list',{name:'수신 기록'});
  await rows.getByText('출석',{exact:true}).waitFor();
  const response=await page.request.get(origin+'/api/school/A/lessons/L1');
  assert.equal(response.status(),200);
  assert.equal((await response.json()).rows.find(r=>r.id==='S2').status,'present');
  const size=await queue.boundingBox();
  assert.ok(size && size.x>=0 && size.x+size.width<=321);
  await page.keyboard.press('Escape');
  await queue.waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='가명 단말 수신함');
  await teacher.goto(app);
  await teacher.getByRole('heading',{name:'수업별 출결',exact:true}).waitFor();
  assert.equal(await teacher.getByRole('button',{name:'가명 단말 수신함',exact:true}).count(),0);
}
