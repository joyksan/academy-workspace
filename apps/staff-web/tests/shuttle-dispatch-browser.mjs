import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chooseStaffSelect, useCompatibilitySelect } from './controls.mjs';

export async function checkShuttleDispatch({manager:page,teacher,origin}) {
  await useCompatibilitySelect(page.context());
  const entry=origin+'/s/A/shuttle/?day=2026-11-10';
  await page.setViewportSize({width:320,height:840});
  await page.goto(entry);
  const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
  const dialog=(name)=>page.getByRole('dialog',{name,exact:true});
  const list=page;
  await page.getByRole('heading',{name:'셔틀 운행',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'셔틀 배차',exact:true}).count(),0);
  await list.getByText('이 날짜에 등록된 운행이 없습니다.').waitFor();
  await button(list,'새 노선').click();
  const route=dialog('셔틀 노선 등록');
  await route.getByLabel('노선명').fill('가명 동쪽 노선');
  await page.keyboard.press('Escape');
  await button(page,'계속 작성').waitFor();
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>document.activeElement?.value==='가명 동쪽 노선');
  await route.getByLabel('정류장 1').fill('본관');
  await route.getByLabel('정류장 2').fill('동관');
  const [created]=await Promise.all([
    page.waitForResponse(r=>r.request().method()==='PUT' && r.url().includes('/route-versions/')),
    button(route,'등록').click(),
  ]);
  assert.equal(created.status(),200,await created.text());
  const {id}=await created.json();
  await button(list,'운행 등록').click();
  const run=dialog('셔틀 운행 등록');
  await chooseStaffSelect(page,run.getByRole('combobox',{name:'노선'}),id,'가명 동쪽 노선 1판');
  await run.getByLabel('출발 시각').fill('18:15');
  await run.getByLabel('차량 표시명').fill('가명 차량');
  await button(run,'등록').click();
  await list.getByText('18:15 · 가명 동쪽 노선',{exact:true}).waitFor();
  await button(list,'가명 동쪽 노선 새 판본').click();
  await route.getByLabel('정류장 2').fill('서관');
  await button(route,'등록').click();
  await list.getByText('2판 · 정류장 2곳',{exact:true}).waitFor();
  await button(list,'가명 동쪽 노선').click();
  await list.getByRole('region',{name:'노선도'}).getByText('서관',{exact:true}).waitFor();
  await button(list,'18:15 가명 동쪽 노선 가명 차량 명단 열기').click();
  const detail=dialog('셔틀 탑승 명단');
  await detail.getByText('동관',{exact:true}).waitFor();
  assert.equal(await detail.getByText('서관',{exact:true}).count(),0);
  await button(detail,'탑승자 추가').click();
  const add=dialog('셔틀 탑승자 추가');
  await add.getByLabel('학생 검색').fill('서나린');
  await chooseStaffSelect(page,add.getByRole('combobox',{name:'탑승 학생'}),'S2','서나린 · S2');
  const trip=await (await page.request.get(origin+'/api/school/A/shuttle/runs?day=2026-11-10')).json();
  const path='/api/school/A/shuttle/runs/'+trip.runs[0].id+'/manifest';
  const original=await (await page.request.get(origin+path)).json();
  await chooseStaffSelect(page,add.getByRole('combobox',{name:'탑승 정류장'}),original.stops[1].id,'2. 동관');
  await add.getByLabel('변경 사유').fill('시범 배정');
  await button(add,'저장').click();
  await detail.getByText('동관 · 시범 배정',{exact:true}).waitFor();
  const absence='/api/school/A/academic-requests/students/S2/requests/'+randomUUID();
  for(const data of [
    {action:'submit',expected:0,kind:'absence',channel:'phone',lesson:null,day:'2026-11-10',reason:'가명 일정 변경'},
    {action:'process',expected:1,state:'accepted',result:'직원 확인'},
  ]){
    const request=await page.request.put(origin+absence,{headers:{origin},data:{...data,command:randomUUID()}});
    assert.equal(request.status(),200,await request.text());
  }
  await button(detail,'운행 목록').click();
  await button(page,'18:15 가명 동쪽 노선 가명 차량 명단 열기').click();
  await detail.getByText('당일 승인 결석 · 학사 변경 확인 필요',{exact:true}).waitFor();
  await button(detail,'기사 배정 변경').click();
  const assign=dialog('셔틀 기사 배정');
  const {staff}=await (await page.request.get(origin+'/api/school/A/shuttle/driver-options')).json();
  const driver=staff.find(s=>s.id==='T1');
  await chooseStaffSelect(page,assign.getByRole('combobox',{name:'배정 직원'}),'T1',driver.name+' · T1');
  await button(assign,'저장').click();
  await detail.getByText('기사 · '+driver.name,{exact:true}).waitFor();
  await teacher.goto(entry);
  await button(teacher,'배정 셔틀').waitFor();
  await button(detail,'서나린 S2 정정').click();
  const change=dialog('셔틀 탑승 명단 정정');
  await chooseStaffSelect(page,change.getByRole('combobox',{name:'탑승 정류장'}),'omit','명단 제외');
  await change.getByLabel('변경 사유').fill('가명 결석');
  await button(change,'저장').click();
  await detail.getByText('명단 제외 · 가명 결석',{exact:true}).waitFor();
  await detail.getByText('당일 승인 결석',{exact:true}).waitFor();
  assert.equal(await detail.getByText(/학사 변경 확인 필요/).count(),0);
  await button(detail,'운행 종료').click();
  const close=dialog('셔틀 운행 종료 확인');
  await button(close,'운행 종료 확정').click();
  await detail.getByText('운행 종료',{exact:true}).waitFor();
  await button(detail,'기사 배정 변경').waitFor({state:'hidden'});
  await teacher.reload();
  assert.equal(await button(teacher,'배정 셔틀').count(),0);
  for(const width of [320,1440]) {
    await page.setViewportSize({width,height:840});
    const box=await detail.boundingBox();
    assert.ok(box&&box.x>=0&&box.x+box.width<=width);
  }
  await page.keyboard.press('Escape');
  await detail.waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='명단 열기');
  await teacher.goto(entry);
  await teacher.getByRole('heading',{name:'셔틀 운행',exact:true}).waitFor();
  await teacher.getByText('이 날짜에 배정된 운행이 없습니다.',{exact:true}).waitFor();
  assert.equal(await button(teacher,'운행 등록').count(),0);
  await page.goto(origin+'/s/A/attendance/?day=2026-11-10');
  await button(page,'셔틀 운행으로').click();
  await page.waitForURL(/shuttle\?day=2026-11-10/);
  await page.getByRole('heading',{name:'셔틀 운행',exact:true}).waitFor();
}
