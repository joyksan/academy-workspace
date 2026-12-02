import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function checkShuttleCrew({manager,teacher:page,origin}){
  const base=origin+'/api/school/A/shuttle', day='2026-11-09';
  const routeVersion=randomUUID(), stop=randomUUID(), run=randomUUID();
  const path=base+'/runs/'+run;
  const write=async(url,data)=>{
    const response=await manager.request.put(url,{headers:{origin},data});
    assert.equal(response.status(),200,await response.text());
  };
  await write(base+'/route-versions/'+routeVersion,{route:randomUUID(),version:1,label:'가명 셔틀',
    stops:[{id:stop,label:'가명 학원 앞'},{id:randomUUID(),label:'가명 사거리'}]});
  await write(path,{routeVersion,day,vehicle:'가명 차량',departure:'18:00'});
  await write(path+'/manifest/'+randomUUID(),{student:'S2',stop,reason:'가명 탑승'});
  await page.setViewportSize({width:320,height:840});
  const entry=origin+'/s/A/shuttle/?day='+day;
  await page.goto(entry);
  await page.getByRole('heading',{name:'셔틀 운행',exact:true}).waitFor();
  const open=page.getByRole('button',{name:'배정 셔틀',exact:true});
  assert.equal(await open.count(),0);
  await write(path+'/drivers/'+randomUUID(),{driver:'T1',expected:0});
  await page.reload();
  await open.click();
  const dialog=page.getByRole('dialog',{name:'배정 셔틀 승하차',exact:true});
  const first=dialog.getByRole('button',{name:'가명 학원 앞',exact:true});
  await first.waitFor();
  assert.equal(await first.getAttribute('aria-pressed'),'true');
  await dialog.getByRole('button',{name:'S2 승차 기록',exact:true}).click();
  await dialog.getByText('탑승 중',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'S2 하차 기록',exact:true}).click();
  await dialog.getByText('하차 완료',{exact:true}).waitFor();
  const box=await dialog.boundingBox();
  assert.ok(box&&box.x>=0&&box.x+box.width<=320);
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='배정 셔틀');
  await write(path+'/drivers/'+randomUUID(),{driver:null,expected:1});
  await Promise.all([page.waitForResponse(r=>r.url().includes('/shuttle/driver/runs')),page.reload()]);
  assert.equal(await open.count(),0);
}
