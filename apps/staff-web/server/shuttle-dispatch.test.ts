import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildServer } from './api.ts';
import { authPool, staffAuth } from './identity.ts';

test('가명 운행은 당시 노선 판본과 명단을 고정하고 다른 학원에는 노출하지 않는다', async (t) => {
  const app=await buildServer();
  await app.init();
  t.after(()=>app.close());
  const web=app.getHttpAdapter().getInstance(),origin=process.env.STAFF_ORIGIN!;
  async function login(email:string,password:string) {
    const x=await web.inject({method:'POST',url:'/api/auth/sign-in/email',headers:{origin},payload:{email,password}});
    assert.equal(x.statusCode,200,x.body);
    return x.cookies.map((c:{name:string;value:string})=>c.name+'='+c.value).join('; ');
  }
  const desk=await login('desk@academy.example',process.env.STAFF_DESK_PASSWORD!);
  const teacher=await login('teacher@academy.example',process.env.STAFF_TEACHER_PASSWORD!);
  const owner=authPool(process.env.STAFF_TEST_OWNER_URL!);
  t.after(()=>owner.end());
  const assistantEmail=randomUUID()+'@academy.example',assistantPassword=randomUUID();
  const {user:assistantUser}=await staffAuth(owner,true).api.signUpEmail({body:{email:assistantEmail,password:assistantPassword,name:'가명 셔틀 조교'}});
  await owner.query("INSERT INTO school.employees(actor,auth_id,name) VALUES('shuttle-assistant',$1,'가명 셔틀 조교')",[assistantUser.id]);
  await owner.query("INSERT INTO school.memberships(org,actor,role) VALUES('A','shuttle-assistant','assistant')");
  const assistant=await login(assistantEmail,assistantPassword);
  const call=(path:string,payload?:object,org='A',cookie=desk)=>web.inject({method:payload?'PUT':'GET',
    url:'/api/school/'+org+'/shuttle/'+path,headers:{origin,cookie},payload});
  const first=randomUUID(),second=randomUUID(),route=randomUUID(),run=randomUUID(),stopA=randomUUID(),stopB=randomUUID();
  const day='2026-11-09',path='runs/'+run;
  const v1={route,version:1,label:'가명 1호',stops:[{id:stopA,label:'본관'},{id:stopB,label:'동관'}]};
  const v2={...v1,version:2,stops:[{id:randomUUID(),label:'새 위치'},{id:stopA,label:'본관'}]};
  const initialRoutes = (await call('route-versions')).json();
  assert.equal((await call('route-versions/'+first,v1,'A',teacher)).statusCode,403);
  assert.equal((await call('route-versions/'+first,v1,'A',assistant)).statusCode,403);
  assert.deepEqual((await call('route-versions')).json(), initialRoutes);
  const [a,b]=await Promise.all([call('route-versions/'+first,v1),call('route-versions/'+first,v1)]);
  assert.equal(a.statusCode,200,a.body);
  assert.equal(b.statusCode,200,b.body);
  assert.deepEqual(a.json(),b.json());
  assert.equal((await call('route-versions/'+first,{...v1,stops:[...v1.stops].reverse()})).statusCode,409);
  const plan={routeVersion:first,day,departure:'16:20',vehicle:'가명 차량'};
  assert.equal((await call(path,{...plan,departure:'24:00'})).statusCode,400);
  assert.equal((await call(path,plan,'B')).statusCode,404);
  const initialRuns = (await call('runs?day='+day)).json();
  assert.equal((await call(path,plan,'A',assistant)).statusCode,403);
  assert.deepEqual((await call('runs?day='+day)).json(), initialRuns);
  const created=await call(path,plan);
  assert.equal(created.statusCode,200,created.body);
  assert.equal((await call(path,plan)).statusCode,200);
  assert.equal((await call('route-versions/'+second,v2)).statusCode,200);
  assert.equal((await call('route-versions',undefined,'A',teacher)).statusCode,403);
  assert.deepEqual((await call('route-versions',undefined,'B')).json(),{routes:[],more:false});
  assert.deepEqual((await call('route-versions')).json(),{routes:[{id:second,...v2}],more:false});
  const pick={student:'S2',stop:stopB,reason:'가명 기본 정류장'};
  const command=path+'/manifest/'+randomUUID();
  assert.equal((await call(command,{...pick,stop:v2.stops[0].id})).statusCode,404);
  assert.equal((await call(command,{...pick,student:'S4'})).statusCode,404);
  const initialManifest = (await call(path+'/manifest')).json();
  assert.equal((await call(command,pick,'A',assistant)).statusCode,403);
  assert.deepEqual((await call(path+'/manifest')).json(), initialManifest);
  assert.equal((await call(command,pick)).statusCode,200);
  assert.equal((await call(command,pick)).statusCode,200);
  assert.equal((await call(path+'/manifest/'+randomUUID(),pick)).statusCode,409);
  const view=await call(path+'/manifest');
  assert.equal(view.statusCode,200,view.body);
  assert.equal(view.json().version,1);
  assert.deepEqual(view.json().stops.map((s:{id:string})=>s.id),[stopA,stopB]);
  assert.equal(view.json().passengers[0].student,'S2');
  assert.equal(view.json().passengers[0].stop,stopB);
  assert.equal((await call(path+'/manifest',undefined,'A',teacher)).statusCode,403);
  assert.equal((await call(path+'/manifest',undefined,'B')).statusCode,404);
  assert.deepEqual((await call('runs?day='+day,undefined,'B')).json().runs,[]);
  assert.equal((await call('runs?day='+day)).json().runs[0].passengers,1);
  const driverPath='driver/'+path;
  const adminAssign=path+'/drivers/'+randomUUID();
  assert.equal((await call(driverPath,undefined,'A',teacher)).statusCode,404);
  assert.equal((await call(adminAssign,{driver:'T1',expected:0},'A',teacher)).statusCode,403);
  const beforeAssistantAssign=(await call('runs?day='+day)).json();
  assert.equal((await call(adminAssign,{driver:'T1',expected:0},'A',assistant)).statusCode,403);
  assert.deepEqual((await call('runs?day='+day)).json(),beforeAssistantAssign);
  assert.equal((await call(adminAssign,{driver:'T1',expected:0})).statusCode,200);
  const assigned=await call(driverPath,undefined,'A',teacher);
  assert.equal(assigned.statusCode,200,assigned.body);
  assert.deepEqual(assigned.json().passengers,[{student:'S2',stop:stopB,boarded:false,alighted:false}]);
  assert.equal((await call(driverPath,undefined,'B')).statusCode,404);
  assert.equal((await call(driverPath+'/boardings/'+randomUUID(),{student:'S2',stop:stopB,action:'alight'},'A',teacher)).statusCode,409);
  const adjust=()=>path+'/manifest-changes/'+randomUUID();
  const move=adjust(),changed={student:'S2',stop:stopA,reason:'가명 보강 반영',expected:0};
  const manifestBeforeMove=(await call(path+'/manifest')).json();
  assert.equal((await call(move,changed,'A',teacher)).statusCode,403);
  assert.equal((await call(move,changed,'A',assistant)).statusCode,403);
  assert.equal((await call(move,changed,'B')).statusCode,404);
  assert.deepEqual((await call(path+'/manifest')).json(),manifestBeforeMove);
  assert.deepEqual((await call(driverPath,undefined,'A',teacher)).json(),assigned.json());
  const moved=await call(move,changed);
  assert.equal(moved.statusCode,200,moved.body);
  assert.deepEqual((await call(move,changed)).json(),moved.json());
  assert.equal((await call(adjust(),{...changed,stop:null})).statusCode,409);
  assert.equal((await call(driverPath,undefined,'A',teacher)).json().passengers[0].stop,stopA);
  assert.equal((await call(adjust(),{...changed,stop:null,expected:1})).statusCode,200);
  assert.deepEqual((await call(driverPath,undefined,'A',teacher)).json().passengers,[]);
  assert.equal((await call(path+'/manifest')).json().passengers[0].stop,null);
  assert.equal((await call('runs?day='+day)).json().runs[0].passengers,0);
  assert.equal((await call(adjust(),{...changed,stop:stopB,expected:2})).statusCode,200);
  const board=driverPath+'/boardings/'+randomUUID(),boarding={student:'S2',stop:stopB,action:'board'};
  assert.equal((await call(board,{...boarding,stop:stopA},'A',teacher)).statusCode,409);
  assert.equal((await call(board,{...boarding,student:'S4'},'A',teacher)).statusCode,404);
  const [firstBoard,repeatedBoard]=await Promise.all([call(board,boarding,'A',teacher),call(board,boarding,'A',teacher)]);
  assert.equal(firstBoard.statusCode,200,firstBoard.body);
  assert.equal(repeatedBoard.statusCode,200,repeatedBoard.body);
  assert.deepEqual(firstBoard.json(),repeatedBoard.json());
  assert.equal((await call(driverPath+'/boardings/'+randomUUID(),{...boarding,action:'alight'},'A',teacher)).statusCode,200);
  assert.deepEqual((await call(driverPath,undefined,'A',teacher)).json().passengers,
    [{student:'S2',stop:stopB,boarded:true,alighted:true}]);
  assert.equal((await call(adjust(),{...changed,expected:3})).statusCode,409);
  const email=randomUUID()+'@academy.example',password=randomUUID();
  const {user}=await staffAuth(owner,true).api.signUpEmail({body:{email,password,name:'가명 셔틀 보호자'}});
  await owner.query("INSERT INTO school.guardian_accounts(org,guardian,account,linked_by) VALUES('A','G1',$1,'M1')",[user.id]);
  const parent=await login(email,password);
  const guardian=(student:string,org='A')=>web.inject({method:'GET',url:'/api/portal/shuttle/'+org+'/'+student+'?day='+day,
    headers:{origin,cookie:parent}});
  const absent=(await guardian('S2')).json().rows[0];
  assert.deepEqual(absent,{route:'가명 1호',departure:'16:20',stop:'동관',state:'unavailable',measuredAt:null,position:null});
  assert.equal((await guardian('S1')).statusCode,404);
  assert.equal((await guardian('S2','B')).statusCode,404);
  const extra=randomUUID(),extraPath='runs/'+extra;
  assert.equal((await call(extraPath,{...plan,departure:'16:21'})).statusCode,200);
  assert.equal((await call(extraPath+'/manifest/'+randomUUID(),pick)).statusCode,200);
  assert.equal((await guardian('S2')).json().rows.length,2);
  async function schoolWrite(path:string,payload:object,cookie=desk){
    const response=await web.inject({method:'PUT',url:'/api/school/A/'+path,headers:{origin,cookie},payload});
    assert.equal(response.statusCode,200,response.body);
    return response.json();
  }
  const requests='academic-requests/students/S2/requests/'+randomUUID();
  await schoolWrite(requests,{action:'submit',expected:0,kind:'absence',channel:'phone',lesson:'L1',day,
    reason:'가명 수업 결석',command:randomUUID()});
  assert.deepEqual((await call(extraPath+'/manifest')).json().passengers[0].academicKinds,[]);
  await schoolWrite(requests,{action:'process',expected:1,state:'accepted',result:'확인',command:randomUUID()});
  const alerted=(await call(extraPath+'/manifest')).json().passengers[0];
  assert.deepEqual(alerted.academicKinds,['absence']);
  assert.equal(alerted.academicChanged,true);
  assert.equal(alerted.stop,stopB); // no automatic exclusion.
  assert.equal((await guardian('S2')).json().rows.length,2);
  assert.equal((await call(extraPath+'/manifest-changes/'+randomUUID(),{...changed,stop:stopB,academicToken:'0'.repeat(32)})).statusCode,409);
  assert.equal((await call(extraPath+'/manifest-changes/'+randomUUID(),{...changed,stop:stopB,
    academicToken:alerted.academicToken,reason:'이 회차 셔틀 유지'})).statusCode,200);
  assert.equal((await call(extraPath+'/manifest')).json().passengers[0].academicChanged,false);
  assert.equal((await call(extraPath+'/manifest-changes/'+randomUUID(),{...changed,stop:null,expected:1})).statusCode,200);
  assert.equal((await guardian('S2')).json().rows.length,1);
  const makeupDay='2099-04-07', makeupRun='runs/'+randomUUID();
  assert.equal((await call(makeupRun,{...plan,day:makeupDay})).statusCode,200);
  assert.equal((await call(makeupRun+'/manifest/'+randomUUID(),pick)).statusCode,200);
  await schoolWrite('lessons/C1-20261125/attendance/S2',{status:'absent',expectedVersion:0,commandId:randomUUID()},teacher);
  const target=await schoolWrite('lesson-schedule/commands/'+randomUUID(),{
    lessonId:null,expected:0,classId:'C4',day:makeupDay,startsAt:'10:00',endsAt:'11:00',
    teacherId:'T1',room:'가명 101',reason:'보강 일정',makeupCapacity:2,
  });
  const makeup={mode:'session',status:'planned',targetLesson:target.id,expected:0,note:'가명 보강 계획'};
  const makeupCommand='makeups/C1-20261125/students/S2/commands/';
  await schoolWrite(makeupCommand+randomUUID(),makeup);
  let linked=(await call(makeupRun+'/manifest')).json().passengers[0];
  assert.deepEqual(linked.academicKinds,['makeup']);
  assert.equal(linked.academicChanged,true);
  assert.equal((await call(makeupRun+'/manifest-changes/'+randomUUID(),{...changed,stop:stopB,academicToken:linked.academicToken})).statusCode,200);
  await schoolWrite(makeupCommand+randomUUID(),{...makeup,status:'cancelled',expected:1,note:'가명 보강 취소'});
  linked=(await call(makeupRun+'/manifest')).json().passengers[0];
  assert.deepEqual(linked.academicKinds,[]);
  assert.equal(linked.academicChanged,true);
  const position=driverPath+'/position', older=new Date(Date.now()-180000).toISOString();
  assert.equal((await call(position,{latitude:37,longitude:127,measuredAt:older},'A',teacher)).statusCode,200);
  const stale=(await guardian('S2')).json().rows[0];
  assert.equal(stale.state,'stale');
  assert.equal(stale.position,null);
  const fresh=new Date().toISOString();
  assert.equal((await call(position,{latitude:37.2,longitude:127.2,measuredAt:fresh},'A',teacher)).statusCode,200);
  assert.deepEqual((await call(position,{latitude:37,longitude:127,measuredAt:older},'A',teacher)).json(),{state:'older'});
  const latest=(await guardian('S2')).json().rows[0];
  assert.deepEqual(latest.position,{latitude:37.2,longitude:127.2});
  assert.equal(latest.state,'fresh');
  assert.equal(Date.parse(latest.measuredAt),Date.parse(fresh));
  const checkHead=async (url:string,cookie:string,status:number)=>{
    const result=await web.inject({ method:'HEAD',url,headers:{origin,cookie} });
    assert.equal(result.statusCode,status,url);
    assert.equal(result.rawPayload.length,0,url);
    assert.equal(result.headers['cache-control'],'private, no-store',url);
  };
  const driverUrl='/api/school/A/shuttle/'+driverPath;
  const guardianUrl='/api/portal/shuttle/A/S2?day='+day;
  const listPath='driver/runs?day='+day;
  const listUrl='/api/school/A/shuttle/'+listPath;
  for (const read of ['driver-options', 'runs?day='+day, path+'/manifest']) {
    for (const [cookie, status] of [[desk, 200], [teacher, 403], [assistant, 403], ['', 401]] as const) {
      assert.equal((await call(read,undefined,'A',cookie)).statusCode,status,read);
      await checkHead('/api/school/A/shuttle/'+read,cookie,status);
    }
  }
  await checkHead('/api/school/B/shuttle/'+path+'/manifest',desk,404);
  const beforeDriverList=(await call(listPath,undefined,'A',teacher)).json();
  assert.deepEqual(beforeDriverList.runs.map((item:{id:string})=>item.id),[run]);
  assert.deepEqual((await call(listPath,undefined,'A',assistant)).json(),{day,runs:[]});
  await checkHead(listUrl,teacher,200);
  await checkHead(listUrl,assistant,200);
  await checkHead(listUrl,'',401);
  await checkHead(driverUrl,teacher,200);
  await checkHead(guardianUrl,parent,200);
  await checkHead(guardianUrl,'',401);
  const revoke=path+'/drivers/'+randomUUID();
  assert.equal((await call(revoke,{driver:null,expected:1})).statusCode,200);
  await checkHead(driverUrl,teacher,404);
  await checkHead(listUrl,teacher,200);
  assert.deepEqual((await call(listPath,undefined,'A',teacher)).json(),{day,runs:[]});
  assert.equal((await call(driverPath,undefined,'A',teacher)).statusCode,404);
  assert.equal((await call(board,boarding,'A',teacher)).statusCode,404);
  const shuttleState = async () => ({
    manifest: (await call(path+'/manifest')).json(),
    positions: (await owner.query("SELECT latitude,longitude,measured_at,actor FROM school.shuttle_latest_position WHERE org='A' AND run=$1", [run])).rows,
    boardings: (await owner.query("SELECT id,student,stop,action,actor FROM school.shuttle_boardings WHERE org='A' AND run=$1 ORDER BY id", [run])).rows,
  });
  const beforeRevokedWrites = await shuttleState();
  assert.equal(beforeRevokedWrites.positions.length,1);
  assert.equal(beforeRevokedWrites.boardings.length,2);
  assert.equal((await call(driverPath+'/boardings/'+randomUUID(),boarding,'A',teacher)).statusCode,404);
  assert.equal((await call(position,{latitude:37.3,longitude:127.3,measuredAt:new Date().toISOString()},'A',teacher)).statusCode,404);
  assert.deepEqual(await shuttleState(),beforeRevokedWrites);
  const closePath = path+'/close/'+randomUUID();
  assert.equal((await call(closePath,{},'A',assistant)).statusCode,403);
  assert.deepEqual(await shuttleState(),beforeRevokedWrites);

  assert.equal((await call(path+'/drivers/'+randomUUID(),{driver:'T1',expected:2})).statusCode,200);
  assert.equal((await call(closePath,{})).statusCode,200);
  assert.equal((await call(driverPath,undefined,'A',teacher)).statusCode,404);
  assert.equal((await call(path+'/manifest/'+randomUUID(),{...pick,student:'S1'})).statusCode,409);
  assert.equal((await call(position,{latitude:37,longitude:127,measuredAt:fresh},'A',teacher)).statusCode,404);
  const closed=(await guardian('S2')).json().rows[0];
  assert.equal(closed.state,'closed');
  assert.equal(closed.position,null);
  // Create independent B records with the same identifiers after the missing-target checks.
  const bRoute = { ...v1, label: '가명 B 노선' };
  const bPlan = { ...plan, vehicle: '가명 B 차량' };
  const originalA = (await call(path+'/manifest')).json();
  await owner.query("INSERT INTO school.students(org,id,name,campus) VALUES('B','S2','가명 B 승객','동관')");
  assert.equal((await call('route-versions/'+first,bRoute,'B')).statusCode,200);
  assert.equal((await call(path,bPlan,'B')).statusCode,200);
  assert.equal((await call(path+'/manifest/'+randomUUID(),pick,'B')).statusCode,200);
  const getB = await call(path+'/manifest',undefined,'B');
  assert.equal(getB.statusCode,200);
  assert.equal(getB.json().passengers[0].student,'S2');
  assert.notDeepEqual(getB.json().passengers,originalA.passengers);
  assert.deepEqual((await call(path+'/manifest')).json(),originalA);
  assert.ok(JSON.stringify((await call('runs?day='+day,undefined,'B')).json()).includes(bPlan.vehicle));
  assert.ok(!JSON.stringify((await call('runs?day='+day)).json()).includes(bPlan.vehicle));
  await checkHead('/api/school/B/shuttle/'+path+'/manifest',desk,200);
  await checkHead('/api/school/B/shuttle/'+path+'/manifest',assistant,403);
  await checkHead(guardianUrl.replace('/A/','/B/'),parent,404);
  assert.equal((await guardian('S2','B')).statusCode,404);
  assert.equal((await guardian('S2')).json().rows[0].state,'closed');
  await owner.query("UPDATE school.guardian_links SET learning=false WHERE (org,student,guardian)=('A','S2','G1')");
  await checkHead(guardianUrl,parent,404);
  assert.equal((await guardian('S2')).statusCode,404);


});
