import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const id=()=>randomUUID();
const book=id(),warehouse=id(),incoming=id(),issued=id(),metadata=id(),room=id(),seat=id(),label=id();
const device=id(), review=id(), routeVersion=id(), route=id(), stopA=id(),stopB=id(),run=id(), manifest=id(), correction=id(), driver=id(), boarding=id();
const day='2026-11-09',student='S2';
const a='/api/school/A/';
const stock=a+'textbook-stock/',rooms=a+'lesson-schedule/rooms/',deviceRoot=a+'attendance-device/',shuttle=a+'shuttle/';
const runPath=shuttle+'runs/'+run, driverPath=shuttle+'driver/runs/'+run;
const event=deviceRoot+'mock-devices/'+device+'/events/phase5-restore-1';
const shelf={book,warehouse,quantity:3,reason:'가명 동일 학생 교재'};
const bookInfo={sku:'RESTORE-P5-TEXTBOOK',title:'복원 교재',edition:'가명 초판'};
const roomInfo={name:'복원 자습실',campus:'동관',kind:'study',capacity:10};
const routeInfo={route,version:1,label:'복원 셔틀',stops:[{id:stopA,label:'복원 정류장 A'},{id:stopB,label:'복원 정류장 B'}]};
const record={decision:'present',lesson:'L1',note:'가명 수신 출석 확인'};
const action={student,stop:stopB,action:'board'};

export async function phase5FieldRestore({desk,teacher,prepare}){
  if(prepare){
    await desk('PUT',stock+'catalog/'+book,bookInfo);
    await desk('PUT',stock+'warehouses/'+warehouse,{name:'복원 P5 보관',campus:'동관'});
    await desk('PUT',stock+'movements/'+incoming,{...shelf,kind:'receive'});
    await desk('PUT',stock+'movements/'+issued,{...shelf,kind:'issue',quantity:1,student,lesson:'L1'});
    await desk('PUT',stock+'catalog/'+book+'/metadata/'+metadata,{expected:0,sourceKind:'academy',reason:'가명 상세 복원'});
    await desk('PUT',rooms+'commands/'+room,roomInfo);
    await desk('PUT',rooms+room+'/seats/'+seat,{student,day,seat:2,startsAt:'10:00',endsAt:'11:00',note:'가명 자리 배정'});
    await desk('PUT',rooms+room+'/label/'+label,{expected:0,name:'복원 자습실 현재 표기',note:'가명 이름 정정'});
    await desk('PUT',deviceRoot+'mock-devices/'+device,{campus:'동관',label:'복원 단말'});
    await desk('PUT',event,{student,direction:'in',occurredAt:'2026-11-09T06:50:00Z'});
    await desk('PUT',event+'/review/'+review,record);
    await desk('PUT',shuttle+'route-versions/'+routeVersion,routeInfo);
    await desk('PUT',runPath,{routeVersion,day,departure:'18:55',vehicle:'복원 차량'});
    await desk('PUT',runPath+'/manifest/'+manifest,{student,stop:stopA,reason:'가명 원 정류장'});
    await desk('PUT',runPath+'/manifest-changes/'+correction,{student,expected:0,stop:stopB,reason:'가명 정류장 정정'});
    await desk('PUT',runPath+'/drivers/'+driver,{driver:'T1',expected:0});
    await teacher('PUT',driverPath+'/boardings/'+boarding,action);
  }
  const ledger=await desk('GET',stock+'catalog/'+book);
  assert.equal(ledger.balances[0].quantity,2);
  assert.equal(ledger.sourceKind,'academy');
  const seating=await desk('GET',rooms+room+'/seats?day='+day);
  assert.equal(seating.rows[0].student,student);
  assert.equal(seating.room.displayName,'복원 자습실 현재 표기');
  const classroom=await teacher('GET',a+'lessons/L1');
  const attendance=classroom.rows.find(r=>r.id===student);
  assert.equal(attendance.status,'present');
  const received=await desk('GET',deviceRoot+'mock-events');
  assert.ok(received.events.some(r=>r.device===device&&r.sourceId==='phase5-restore-1'));
  const roster=await teacher('GET',driverPath);
  assert.deepEqual(roster.passengers,[{student,stop:stopB,boarded:true,alighted:false}]);
  const replay=await teacher('PUT',driverPath+'/boardings/'+boarding,action);
  const manifestState=await desk('GET',runPath+'/manifest');
  assert.equal(manifestState.passengers[0].revision,1);
  const toB=(path)=>path.replace('/school/A/','/school/B/');
  for(const url of [stock+'catalog/'+book, rooms+room+'/seats?day='+day, runPath+'/manifest'])
    await desk('GET',toB(url),undefined,404);
  await teacher('GET',runPath+'/manifest',undefined,403);
  return {ledger,seating,attendance,received,roster,replay,manifestState};
}
