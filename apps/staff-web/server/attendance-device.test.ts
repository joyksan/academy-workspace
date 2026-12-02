import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildServer } from './api.ts';
import { authPool, staffAuth } from './identity.ts';

test('가명 장치 수신은 최초 시각을 보존하고 수업 출결을 자동 갱신하지 않는다', async (t) => {
  const app = await buildServer();
  await app.init();
  t.after(() => app.close());
  const web = app.getHttpAdapter().getInstance(), origin = process.env.STAFF_ORIGIN!;
  const login = async (email: string, password: string) => {
    const result = await web.inject({ method:'POST',url:'/api/auth/sign-in/email',headers:{origin},payload:{email,password} });
    assert.equal(result.statusCode,200,result.body);
    return result.cookies.map((c:{name:string;value:string})=>c.name+'='+c.value).join('; ');
  };
  const operator = await login('desk@academy.example',process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example',process.env.STAFF_TEACHER_PASSWORD!);
  const owner = authPool(process.env.STAFF_TEST_OWNER_URL!);
  t.after(() => owner.end());
  const email = randomUUID() + '@academy.example', password = randomUUID();
  const { user } = await staffAuth(owner, true).api.signUpEmail({ body: { email, password, name: '가명 조교' } });
  await owner.query("INSERT INTO school.employees(actor,auth_id,name) VALUES('mock-device-assistant',$1,'가명 조교')",[user.id]);
  await owner.query("INSERT INTO school.memberships(org,actor,role) VALUES('A','mock-device-assistant','assistant')");
  const assistant = await login(email, password);
  const call = (path:string, payload?:object, org='A', cookie=operator) => web.inject({
    method:payload?'PUT':'GET',url:'/api/school/'+org+'/attendance-device/'+path,headers:{origin,cookie},payload,
  });
  const classroom = () => web.inject({method:'GET',url:'/api/school/A/lessons/L1',headers:{origin,cookie:operator}});
  const before = await classroom();
  assert.equal(before.statusCode,200,before.body);
  const device = 'mock-devices/'+randomUUID();
  const first = { student:'S2',direction:'in',occurredAt:'2026-11-09T06:50:00Z' };
  const info = { campus:'동관',label:'가명 단말 1' };
  assert.equal((await call(device+'/events/edge-1',first)).statusCode,404);
  assert.equal((await call(device,info,'A',teacher)).statusCode,403);
  assert.equal((await call(device,info,'A',assistant)).statusCode,403);
  const registered = await owner.query("SELECT id FROM school.attendance_devices WHERE org='A' AND id=$1",[device.split('/')[1]]);
  assert.equal(registered.rowCount,0);
  assert.equal((await call(device,info)).statusCode,200);
  assert.equal((await call(device,info)).statusCode,200);
  assert.equal((await call(device,{...info,label:'다른 장치'})).statusCode,409);
  assert.equal((await call(device+'/events/edge-1',{...first,student:'missing-student'})).statusCode,404);
  assert.equal((await call(device+'/events/edge-1',{...first,occurredAt:'2026-11-31T06:50:00Z'})).statusCode,400);
  assert.equal((await call(device+'/events/edge-1',{...first,occurredAt:'2026-11-09T24:00:00Z'})).statusCode,400);
  const [a,b] = await Promise.all([call(device+'/events/edge-1',first),call(device+'/events/edge-1',first)]);
  assert.equal(a.statusCode,200,a.body);
  assert.equal(b.statusCode,200,b.body);
  assert.deepEqual(a.json(),b.json());
  assert.equal(a.json().occurredAt,'2026-11-09T06:50:00.000Z');
  assert.ok(Date.parse(a.json().receivedAt)>Date.parse(a.json().occurredAt));
  assert.equal((await call(device+'/events/edge-1',{...first,direction:'out'})).statusCode,409);
  assert.equal((await call(device+'/events/edge-2',{...first,occurredAt:'2026-11-08T15:40:00Z'})).statusCode,200);
  assert.equal((await call(device+'/events/edge-1',first,'B')).statusCode,404);
  assert.equal((await call(device,info,'B')).statusCode,200);
  assert.deepEqual((await call('mock-events',undefined,'B')).json().events,[]);
  assert.equal((await call('mock-events',undefined,'A',teacher)).statusCode,403);
  const queue = (await call('mock-events')).json();
  assert.equal(queue.simulated,true);
  assert.deepEqual(queue.events.map((r:{sourceId:string})=>r.sourceId).sort(),['edge-1','edge-2']);
  assert.deepEqual((await classroom()).json(),before.json());
  const event = device+'/events/edge-1';
  const lessons = await call(event+'/lessons');
  assert.equal(lessons.statusCode,200,lessons.body);
  assert.ok(lessons.json().lessons.some((r:{id:string;version:number})=>r.id==='L1' && r.version===0));
  for (const [org, cookie, status] of [
    ['A', operator, 200], ['A', teacher, 403], ['A', assistant, 403], ['A', '', 401],
    ['B', operator, 404],
  ] as const) {
    const head = await web.inject({ method: 'HEAD', url: '/api/school/'+org+'/attendance-device/'+event+'/lessons',
      headers: {origin, cookie} });
    assert.equal(head.statusCode, status);
    assert.equal(head.rawPayload.length, 0);
    assert.match(String(head.headers['cache-control']), /no-store/);
  }
  const reviewPath = event+'/review/'+randomUUID();
  const decision = {decision:'late',lesson:'L1',note:'가명 담당 검토'};
  assert.equal((await call(device+'/events/assistant-intake',first,'A',assistant)).statusCode,403);
  assert.equal((await call(event+'/lessons',undefined,'A',assistant)).statusCode,403);
  assert.equal((await call(reviewPath,decision,'A',assistant)).statusCode,403);
  assert.equal((await call(reviewPath,decision,'A',teacher)).statusCode,403);
  assert.equal((await call(reviewPath,decision,'B')).statusCode,404);
  assert.equal((await call(reviewPath,{...decision,lesson:'L2'})).statusCode,404);
  assert.deepEqual((await classroom()).json(),before.json());
  assert.deepEqual((await call('mock-events')).json(),queue);
  const [review,repeat] = await Promise.all([call(reviewPath,decision),call(reviewPath,decision)]);
  assert.equal(review.statusCode,200,review.body);
  assert.equal(repeat.statusCode,200,repeat.body);
  assert.deepEqual(review.json(),repeat.json());
  assert.equal((await call(reviewPath,{...decision,note:'다른 입력'})).statusCode,409);
  const attendance = await classroom();
  assert.deepEqual(attendance.json().rows.find((r:{id:string})=>r.id==='S2').status,'late');
  const later = device+'/events/edge-3';
  assert.equal((await call(later,first)).statusCode,200);
  assert.equal((await call(later+'/review/'+randomUUID(),{...decision,decision:'present'})).statusCode,409);
  assert.deepEqual((await classroom()).json(),attendance.json());
  assert.equal((await call(later+'/review/'+randomUUID(),{decision:'ignore',note:'기존 출결 유지'})).statusCode,200);
  const departure = device+'/events/edge-out';
  assert.equal((await call(departure,{...first,direction:'out'})).statusCode,200);
  assert.deepEqual((await call(departure+'/lessons')).json(),{lessons:[]});
  assert.equal((await call(departure+'/review/'+randomUUID(),decision)).statusCode,400);
  assert.deepEqual((await classroom()).json(),attendance.json());
  const aQueueBefore = (await call('mock-events')).json();
  const bEvent = { ...first, student: 'S4', direction: 'out', occurredAt: '2026-11-09T09:08:00Z' };
  const captureB = await call(event, bEvent, 'B');
  assert.equal(captureB.statusCode, 200, captureB.body);
  assert.equal(captureB.json().student, 'S4');
  const decisionB = await call(reviewPath, { decision: 'ignore', note: '가명 학원 B 퇴실 검토' }, 'B');
  assert.equal(decisionB.statusCode, 200, decisionB.body);
  const queueB = (await call('mock-events', undefined, 'B')).json();
  assert.deepEqual(queueB.events.map((r: { sourceId: string; student: string; direction: string; decision: string }) =>
    [r.sourceId, r.student, r.direction, r.decision]), [['edge-1', 'S4', 'out', 'ignore']]);
  assert.equal((await call('mock-events', undefined, 'B', assistant)).statusCode, 403);
  assert.deepEqual((await call('mock-events')).json(), aQueueBefore);
  assert.deepEqual((await classroom()).json(), attendance.json());
  try {
    process.env.STAFF_ORIGIN = 'https://academy.example';
    assert.equal((await call('mock-events')).statusCode,404);
  } finally {
    process.env.STAFF_ORIGIN = origin;
  }
});
