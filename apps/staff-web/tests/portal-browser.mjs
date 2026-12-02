import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { authPool, staffAuth } from '../dist/server/identity.js';
import { seoulDay } from '../dist/shared/school.js';
import { chooseStaffSelect, exerciseOpenStaffSelect, useCompatibilitySelect } from './controls.mjs';
import { TossTestGateway } from '../dist/server/payment-gateway.js';

export async function portalAccessBrowser(args) {
  return portalBrowser(args, true);
}

export async function portalBrowser({ browser, origin, ownerUrl, gateway }, accessOnly = false) {
  if (!/^\/staff_check_[a-f0-9]+$/.test(new URL(ownerUrl).pathname))
    throw Error('임시 검증 DB에서만 포털 시험을 실행합니다.');
  const owner = authPool(ownerUrl);
  const auth = staffAuth(owner, true),
    tag = randomUUID().slice(0, 8);
  const org = 'FAM_' + tag,
    day = seoulDay(),
    contexts = [];
  const previousMode = process.env.STAFF_PG_MODE,
    previousRegistry = process.env.STAFF_TOSS_TEST_MERCHANTS;
  const originalRead = gateway.toss.read,
    originalExecute = gateway.toss.execute;
  async function account(label) {
    const email = label + tag + '@academy.example',
      password = randomBytes(20).toString('hex');
    const { user } = await auth.api.signUpEmail({ body: { name: label, email, password } });
    return { email, password, id: user.id };
  }
  async function context(width, scheme) {
    const c = await browser.newContext({
      viewport: { width, height: 844 },
      hasTouch: true,
      isMobile: true,
      colorScheme: scheme,
      locale: 'ko-KR',
    });
    c.setDefaultTimeout(15000);
    contexts.push(c);
    return c;
  }
  async function call(c, method, path, data) {
    const res = await c.request.fetch(origin + path, { method, data, headers: { origin } });
    assert.ok(res.ok(), path + ' ' + res.status() + ' ' + (!res.ok() ? await res.text() : ''));
    return res.json();
  }
  const login = (c, user) => call(c, 'POST', '/api/auth/sign-in/email', user);
  async function fits(page, width) {
    const size = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.equal(size, width, '문서의 가로 폭');
  }
  try {
    const [manager, teacher, parent, joint] = await Promise.all(
      ['manager', 'teacher', 'parent', 'joint'].map(account),
    );
    const operator = 'manager_' + tag,
      actor = 'teacher_' + tag;
    await owner.query("INSERT INTO school.organizations(id,name) VALUES($1,'가명 모바일 학원')", [
      org,
    ]);
    await owner.query('INSERT INTO school.employees VALUES($1,$2,$1),($3,$4,$3)', [
      operator,
      manager.id,
      actor,
      teacher.id,
    ]);
    await owner.query(
      "INSERT INTO school.memberships VALUES($1,$2,'operator',true),($1,$3,'teacher',true)",
      [org, operator, actor],
    );
    await owner.query(
      "INSERT INTO school.students VALUES($1,'first','가람','본관'),($1,'next','나린','본관')",
      [org],
    );
    await owner.query(
      "INSERT INTO school.guardians VALUES($1,'main','보호자 가'),($1,'joint','보호자 나')",
      [org],
    );
    await owner.query(
      `INSERT INTO school.guardian_links VALUES ($1,'first','main',true,true,'2020-01-01',NULL),
      ($1,'next','main',false,true,'2020-01-01',NULL),($1,'first','joint',true,false,'2020-01-01',NULL)`,
      [org],
    );
    await owner.query("INSERT INTO school.classes VALUES($1,'class','독해','본관')", [org]);
    await owner.query("INSERT INTO school.assignments VALUES($1,'class',$2,true)", [org, actor]);
    await owner.query(
      "INSERT INTO school.enrollments VALUES($1,'first','class','2020-01-01',NULL)",
      [org],
    );
    await owner.query(
      "INSERT INTO school.lessons VALUES($1,'morning','class',$2,'09:00','정규'),($1,'evening','class',$2,'17:00','보강')",
      [org, day],
    );
    const exam = randomUUID();
    await owner.query(
      "INSERT INTO school.learning_items(org,id,lesson,kind,title,maximum,actor) VALUES($1,$2,'morning','assessment','독해 시험',100,$3)",
      [org, exam, actor],
    );
    const mc = await context(390, 'light'),
      pc = await context(390, 'light'),
      jc = await context(320, 'dark'),
      tc = await context(320, 'dark');
    await login(mc, manager);
    const settings = await mc.newPage();
    await settings.goto(origin + '/s/' + org + '/settings/?section=guardians');
    const main = settings.locator('.portal-list li').filter({ hasText: '보호자 가' });
    await main.getByRole('button', { name: '계정 선택' }).tap();
    await main.getByLabel('보호자 가 계정 이메일').fill(parent.email);
    await main.getByRole('button', { name: '연결 저장' }).tap();
    await main.getByText(parent.email, { exact: true }).waitFor();
    const staff = '/api/school/' + org,
      child = '/api/portal/' + org + '/children/first';
    await call(mc, 'PUT', staff + '/portal-accounts/joint', { email: joint.email, expected: null });
    await call(mc, 'PUT', staff + '/learning/items/' + exam + '/marks/first', {
      commandId: randomUUID(),
      expectedVersion: 0,
      attempt: 1,
      status: 'scored',
      score: 79,
      comment: '',
      evidence: {
        questions: [{ question: '1번', unit: '가명 단원', answer: 'incorrect', revisit: true }],
        submission: 'unknown',
        check: 'pending',
        share: true,
        privateNote: '가명 내부판정',
      },
    });
    const reports = staff + '/learning/students/first/reports',
      draft = await call(mc, 'GET', reports + '/preview?period=week&day=' + day);
    const published = await call(mc, 'POST', reports, {
      day,
      period: 'week',
      commandId: randomUUID(),
      expectedVersion: 0,
      digest: draft.digest,
    });
    const purchase = randomUUID(),
      amount = 100000,
      merchant = {
        org,
        label: '가명 모바일 상점',
        mid: 'ui_' + tag,
        clientKey: 'test_ck_' + tag,
        secretKey: 'test_sk_' + tag,
        webhookKey: randomBytes(32).toString('hex'),
      };
    process.env.STAFF_PG_MODE = 'toss-test';
    process.env.STAFF_TOSS_TEST_MERCHANTS = JSON.stringify([
      ...(previousRegistry ? JSON.parse(previousRegistry) : []),
      merchant,
    ]);
    const methods = staff + '/billing/methods',
      old = await call(mc, 'GET', methods);
    await call(mc, 'PUT', methods, { ...old, merchant: merchant.mid, allowInvoiceShare: false });
    await call(mc, 'PUT', staff + '/students/first/billing/' + purchase, {
      title: '주간 수강료',
      guardian: 'main',
      amount,
    });

    const shuttle=staff+'/shuttle', ver=randomUUID(), stop=randomUUID(), trip=shuttle+'/runs/'+randomUUID();
    await call(mc,'PUT',shuttle+'/route-versions/'+ver,{route:randomUUID(),version:1,label:'가명 저녁 셔틀',
      stops:[{id:stop,label:'가명 학원 앞'},{id:randomUUID(),label:'가명 사거리'}]});
    await call(mc,'PUT',trip,{routeVersion:ver,day,departure:'17:20',vehicle:'가명 차량'});
    await call(mc,'PUT',trip+'/manifest/'+randomUUID(),{student:'first',stop,reason:'가명 모바일 검수'});
    const tripPath=student=>'/api/portal/shuttle/'+org+'/'+student+'?day='+day;
    await call(mc,'PUT',trip+'/drivers/'+randomUUID(),{driver:operator,expected:0});
    const position=shuttle+'/driver/'+trip.slice(shuttle.length+1)+'/position';
    await call(mc,'PUT',position,{latitude:37,longitude:127,measuredAt:new Date(Date.now()-180000).toISOString()});
    const room=randomUUID(), rooms=staff+'/lesson-schedule/rooms';
    const seatPath=student=>'/api/portal/study-seats/guardian/'+org+'/'+student+'?day='+day;
    await call(mc,'PUT',rooms+'/commands/'+room,{campus:'본관',name:'보호자 검수 자습실',kind:'study',capacity:9});
    const booking={student:'first',day,seat:8,startsAt:'19:00',endsAt:'20:00',note:'보호자용 비공개 배정 메모'};
    await call(mc,'PUT',rooms+'/'+room+'/seats/'+randomUUID(),booking);
    const cancelledSeat=randomUUID();
    await call(mc,'PUT',rooms+'/'+room+'/seats/'+cancelledSeat,{...booking,seat:9,startsAt:'20:00',endsAt:'21:00'});
    await call(mc,'PUT',rooms+'/'+room+'/seats/'+cancelledSeat+'/cancel/'+randomUUID(),{note:'가명 취소'});
    await useCompatibilitySelect(pc);
    await useCompatibilitySelect(tc);
    const page = await pc.newPage(),
      shared = await jc.newPage(),
      faculty = await tc.newPage();
    await page.goto(origin + '/portal/');
    await page.getByLabel('계정 이메일').fill(parent.email);
    await page.getByLabel('비밀번호').fill(parent.password);
    await page.getByRole('button', { name: '로그인', exact: true }).tap();
    await page.getByRole('heading', { name: '학습 리포트', exact: true }).waitFor();
    const shuttleCard=page.getByRole('region',{name:'가명 셔틀'});
    await shuttleCard.getByText('가명 저녁 셔틀 · 17:20',{exact:true}).waitFor();
    await shuttleCard.getByText('배정 정류장 · 가명 학원 앞',{exact:true}).waitFor();
    await shuttleCard.getByText(/^위치 갱신 지연/).waitFor();
    assert.equal(await shuttleCard.getByText(/^가명 위치 좌표/).count(),0);
    assert.equal((await pc.request.get(origin+tripPath('next'))).status(),404);
    await call(mc,'PUT',position,{latitude:37.3,longitude:127.3,measuredAt:new Date().toISOString()});
    await shuttleCard.getByRole('button',{name:'셔틀 다시 조회',exact:true}).click();
    await shuttleCard.getByText('가명 위치 좌표 · 37.3, 127.3',{exact:true}).waitFor();

    const seatsCard=page.getByRole('region',{name:'자습 좌석'});
    await seatsCard.getByText('보호자 검수 자습실 · 8번',{exact:true}).waitFor();
    assert.equal(await seatsCard.getByText(/9번|비공개/).count(),0);
    assert.equal((await pc.request.get(origin+seatPath('next'))).status(),404);
    assert.deepEqual(await (await pc.request.get(origin+seatPath('first'))).json(),
      {rows:[{room:'보호자 검수 자습실',campus:'본관',seat:8,startsAt:'19:00',endsAt:'20:00'}],more:false});

    await fits(page, 390);
    await page.getByRole('button', { name: '리포트 열기' }).press('Enter');
    const pdf = page.getByRole('link', { name: '이 발행본 PDF 열기' });
    await pdf.waitFor();
    await page.getByText('1번 · 가명 단원 · 오답 · 재학습 단원', { exact: true }).waitFor();
    assert.equal(await page.getByText('가명 내부판정').count(), 0);
    const publishedPdf = origin + (await pdf.getAttribute('href'));
    const read = await pc.request.get(publishedPdf);
    assert.equal(read.status(), 200);
    assert.equal((await read.body()).subarray(0, 4).toString(), '%PDF');
    if (accessOnly) {
      await page.goto(origin + '/portal/?' + new URLSearchParams({ org, child: 'first' }));
      await page.getByText('보호자 검수 자습실 · 8번', { exact: true }).waitFor();
      await owner.query(
        "UPDATE school.guardian_links SET ends_on=(now() AT TIME ZONE 'Asia/Seoul')::date WHERE org=$1 AND student='first' AND guardian='main'",
        [org],
      );
      for (const target of [origin + seatPath('first'), origin + tripPath('first'), publishedPdf]) {
        const response = await pc.request.get(target);
        assert.equal(response.status(), 404);
        assert.equal(response.headers()['content-disposition'], undefined);
      }
      await page.getByRole('button', { name: '권한과 기록 다시 조회' }).tap();
      await page.getByText('이 자녀의 현재 열람 권한이 없습니다.').waitFor();
      assert.equal(await page.getByText('보호자 검수 자습실 · 8번', { exact: true }).count(), 0);
      assert.equal(await page.getByText('가명 저녁 셔틀 · 17:20', { exact: true }).count(), 0);
      assert.equal(await pdf.count(), 0);
      return;
    }
    await page.getByRole('button', { name: '자녀 기록으로 돌아가기' }).tap();
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === '리포트 열기');
    const children = page.getByRole('combobox', { name: '자녀 선택', exact: true });
    const childMenu = process.env.STAFF_TEST_SELECT === 'fallback'
      ? page.getByRole('listbox') : children.and(page.locator('select:open'));
    if (process.env.STAFF_TEST_SELECT === 'fallback') await children.and(page.locator('button')).waitFor();
    async function chooseChild(label) {
      await children.click();
      await childMenu.waitFor();
      await page.getByRole('option', { name: label, exact: true }).click();
      await childMenu.waitFor({ state: 'hidden' });
    }
    await children.press('Space');
    await childMenu.waitFor();
    await page.keyboard.press('Escape');
    await childMenu.waitFor({ state: 'hidden' });
    assert.ok(await children.evaluate((el) => el === document.activeElement));
    await chooseChild('나린 · 가명 모바일 학원 · next');
    await page.getByText('이 자녀에게 받은 청구가 없습니다.').waitFor();
    assert.equal(await page.getByRole('region',{name:'자습 좌석'}).count(),0);
    assert.equal(await page.getByText('주간 수강료', { exact: true }).count(), 0);
    // Keep a response for the first child in flight, then switch again before it arrives.
    let release, seen;
    const held = new Promise((r) => {
      release = r;
    });
    const inflight = new Promise((r) => {
      seen = r;
    });
    const match = (u) => u.pathname === child;
    await page.route(match, async (route) => {
      const response = await route.fetch();
      seen();
      await held;
      await route.fulfill({ response }).catch(() => {});
    });
    await chooseChild('가람 · 가명 모바일 학원 · first');
    let timer;
    try {
      await Promise.race([
        inflight,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('첫 자녀 기록 조회 시간 초과')), 12000);
        }),
      ]);
      await chooseChild('나린 · 가명 모바일 학원 · next');
    } finally {
      clearTimeout(timer);
      release();
      await page.unroute(match);
    }
    await page.getByText('이 자녀에게 받은 청구가 없습니다.').waitFor();
    assert.equal(await page.getByText('주간 수강료', { exact: true }).count(), 0);
    await chooseChild('가람 · 가명 모바일 학원 · first');
    await login(jc, joint);
    await shared.goto(origin + '/portal/');
    await shared.getByRole('button', { name: '리포트 열기' }).waitFor();
    assert.equal(await shared.getByRole('button', { name: '청구 열기' }).count(), 0);
    await fits(shared, 320);
    assert.equal((await jc.request.get(origin + child + '/invoices/' + purchase)).status(), 404);
    await call(mc, 'POST', reports + '/' + published.id + '/withdraw', {});
    await shared.getByRole('button', { name: '권한과 기록 다시 조회' }).tap();
    await shared.getByText('이 자녀에게 발행된 학습 리포트가 없습니다.').waitFor();
    assert.equal(
      (await jc.request.get(origin + child + '/reports/' + published.id + '/pdf')).status(),
      404,
    );

    const key = 'ui_' + tag;
    let paid = null,
      authorizations = 0;
    const wire = new TossTestGateway(async (url, init) => {
      if (init?.method === 'POST') {
        assert.deepEqual(JSON.parse(String(init.body)), {
          orderId: purchase,
          amount,
          paymentKey: key,
        });
        authorizations++;
        paid = {
          mId: merchant.mid,
          orderId: purchase,
          paymentKey: key,
          totalAmount: amount,
          balanceAmount: amount,
          currency: 'KRW',
          status: 'DONE',
          approvedAt: new Date().toISOString(),
          cancels: [],
        };
        throw Error('가명 결제 승인 응답 유실');
      }
      return Response.json(paid ?? { code: 'NOT_FOUND_PAYMENT' }, { status: paid ? 200 : 404 });
    });
    gateway.toss.read = function (order, ...rest) {
      return order.id === purchase
        ? wire.read(order, ...rest)
        : originalRead.call(this, order, ...rest);
    };
    gateway.toss.execute = function (order, ...rest) {
      return order.id === purchase
        ? wire.execute(order, ...rest)
        : originalExecute.call(this, order, ...rest);
    };
    await page.route('https://js.tosspayments.com/v2/standard', (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: `window.TossPayments=Object.assign(()=>({payment:()=>({requestPayment:async p=>{
        const url=new URL(p.successUrl);url.searchParams.set('orderId',p.orderId);url.searchParams.set('amount',String(p.amount.value));
        url.searchParams.set('paymentKey',${JSON.stringify(key)});location.assign(url);
      }})}),{ANONYMOUS:'test'});`,
      }),
    );
    await page.bringToFront();
    await page.getByRole('button', { name: '청구 열기' }).tap();
    await page.getByRole('button', { name: '카드·간편결제 시험' }).tap();
    const approve = page.getByRole('button', { name: '시험 결제 승인' });
    const failedResponse = page.waitForResponse((r) => r.url().endsWith('/confirm'));
    await approve.tap();
    assert.ok((await failedResponse).status() >= 500);
    await approve.tap();
    await page.getByText('수납 확인', { exact: false }).first().waitFor();
    assert.equal(authorizations, 1);
    await page.goto(origin+'/portal/?'+new URLSearchParams({org,child:'first'}));
    const certificateCard = page
      .locator('section')
      .filter({
        has: page.getByRole('heading', { name: '납입증명서', exact: true }),
      })
      .last();
    const issue = certificateCard.getByRole('button', { name: '이 달 납입증명서 발급' });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const monthControls = certificateCard.getByRole('group', { name: '납입 월', exact: true });
      const monthTrigger = monthControls.getByRole('button', { name: /^납입 월 ·/ });
      const field = await monthControls.boundingBox();
      const button = await issue.boundingBox();
      assert.ok(
        button.x >= field.x + field.width + 8 && Math.abs(button.y - field.y) <= 1,
        '납입 월과 발급 버튼의 간격 · ' + width,
      );
      await monthTrigger.click();
      const picker = page.getByRole('dialog', { name: '납입 월 선택', exact: true });
      await exerciseOpenStaffSelect(page, picker.getByRole('combobox', { name: '월' }), '01', '1월');
      await page.keyboard.press('Escape');
      await picker.waitFor({ state: 'hidden' });
      assert.ok(await monthTrigger.evaluate((el) => document.activeElement === el));

    }
    await issue.tap();
    const download=page.waitForEvent('download');
    await certificateCard.getByRole('button',{name:'PDF 받기',exact:true}).tap();
    const file=await download;
    assert.match(file.suggestedFilename().normalize('NFC'),/납입증명서.*1\.pdf$/);
    const fileBytes=[];
    for await(const part of await file.createReadStream()) fileBytes.push(part);
    assert.equal(Buffer.concat(fileBytes).subarray(0,4).toString(),'%PDF');
    const issued=await page.request.get(origin+'/api/portal/'+org+'/children/first/certificates?month='+day.slice(0,7));
    assert.equal(issued.status(),200);
    const statement=(await issued.json())[0];
    assert.ok(Number(statement.total)>0);
    assert.equal(
      (
        await owner.query(
          "SELECT count(*)::int AS n FROM billing.entries WHERE invoice=$1 AND kind='receipt'",
          [purchase],
        )
      ).rows[0].n,
      1,
    );
    await owner.query(
      "UPDATE school.guardian_links SET ends_on=(now() AT TIME ZONE 'Asia/Seoul')::date WHERE org=$1 AND student='first' AND guardian='main'",
      [org],
    );
    await page.getByRole('button', { name: '권한과 기록 다시 조회' }).tap();
    await page.getByText('이 자녀의 현재 열람 권한이 없습니다.').waitFor();
    assert.equal((await pc.request.get(origin+seatPath('first'))).status(),404);
    assert.equal((await pc.request.get(origin+tripPath('first'))).status(),404);
    assert.equal((await page.request.get(origin+'/api/portal/'+org+'/children/first/certificates/'+statement.id+'/pdf')).status(),404);
    assert.equal(await page.getByText('주간 수강료', { exact: true }).count(), 0);

    await login(tc, teacher);
    await faculty.goto(origin + '/s/' + org + '/work/');
    const today = faculty.getByRole('region', { name: '담당 수업', exact: true });
    await today.getByRole('link', { name: '평가 입력' }).waitFor();
    assert.equal(await today.getByRole('link', { name: '출결 명부' }).count(), 2);
    assert.equal(await today.getByRole('link', { name: '내 정산 명세' }).count(), 1);
    await fits(faculty, 320);
    await today.getByRole('link', { name: '출결 명부' }).first().tap();
    await faculty.getByRole('grid', { name: '학생 출결 입력' }).waitFor();
    await faculty.goBack();
    await today.getByLabel('수업일').fill('2000-01-01');
    await today.getByText('이 날의 담당 수업이 없습니다.').waitFor();
    await today.getByLabel('수업일').fill(day);
    await today.getByRole('link', { name: '평가 입력' }).tap();
    const grade = faculty.getByRole('button', { name: '가람 독해 시험 입력' });
    await grade.tap();
    const editor = faculty.getByRole('dialog', { name: '가람 학습 기록' });
    await chooseStaffSelect(faculty, editor.getByRole('combobox', { name: '기록 상태' }), 'scored', '점수 입력');
    await editor.getByLabel('점수 / 100').fill('85');
    await editor.getByRole('button', { name: '저장', exact: true }).tap();
    await grade.getByText('85 / 100점').waitFor();
    await owner.query('UPDATE school.assignments SET active=false WHERE org=$1 AND actor=$2', [
      org,
      actor,
    ]);
    await faculty.goto(origin + '/s/' + org + '/work/');
    await today.getByText('이 날의 담당 수업이 없습니다.').waitFor();
    assert.equal((await tc.request.get(origin + staff + '/lessons/morning')).status(), 404);
    console.log(
      '보호자 포털 390/320px, 자녀 전환과 발행본 회수, 본인 승인 유실 복구, 강사 오늘 회차·명세 진입 확인',
    );
  } finally {
    gateway.toss.read = originalRead;
    gateway.toss.execute = originalExecute;
    if (previousMode === undefined) delete process.env.STAFF_PG_MODE;
    else process.env.STAFF_PG_MODE = previousMode;
    if (previousRegistry === undefined) delete process.env.STAFF_TOSS_TEST_MERCHANTS;
    else process.env.STAFF_TOSS_TEST_MERCHANTS = previousRegistry;
    await Promise.all(contexts.map((c) => c.close()));
    await owner.end();
  }
}
