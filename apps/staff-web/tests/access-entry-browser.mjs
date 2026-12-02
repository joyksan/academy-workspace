import assert from 'node:assert/strict';

export async function checkAccessEntry({ browser, origin }) {
  const routes = [
    ['/','직원 로그인','직원 이메일'],
    ['/portal/','보호자 로그인','계정 이메일'],
    ['/portal/?as=student','학생 로그인','계정 이메일'],
    ['/portal/?as=candidate','입학 지원자 로그인','계정 이메일'],
  ];
  const context = await browser.newContext({locale:'ko-KR'});
  try {
    const page = await context.newPage();
    for (const width of [1440,320]) for (const colorScheme of ['light','dark']) {
      await page.setViewportSize({width,height:900});
      await page.emulateMedia({colorScheme});
      const sizes = [];
      for (const [path,title,label] of routes) {
        await page.goto(origin+path);
        await page.getByRole('heading',{level:1,name:title,exact:true}).waitFor();
        assert.equal(await page.getByRole('heading',{level:1}).count(),1);
        assert.equal(await page.locator('main a[href="/w/A/files/"]').count(),0);
        await page.locator('.login-wrap .brand').getByText('학원 CRM+ERP',{exact:true}).waitFor();
        const email=page.getByLabel(label,{exact:true});
        const password=page.getByLabel('비밀번호',{exact:true});
        const submit=page.getByRole('button',{name:'로그인',exact:true});
        await email.focus();
        await page.keyboard.press('Tab');
        assert.ok(await password.evaluate(el=>el===document.activeElement));
        await page.keyboard.press('Tab');
        assert.ok(await submit.evaluate(el=>el===document.activeElement));
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
        assert.equal(await page.locator('html').getAttribute('data-theme'),colorScheme==='dark'?'night':'light');
        const card=await page.locator('.login-card').boundingBox(), control=await submit.boundingBox();
        assert.ok(card && control && control.height>=44 && Math.abs(card.x+card.width/2-width/2)<=1);
        sizes.push([card.width,control.width,control.height]);
      }
      assert.ok(sizes.every(s=>s.every((size,i)=>Math.abs(size-sizes[0][i])<=1)));
    }
    await page.goto(origin+'/portal/');
    await page.getByRole('link',{name:'학생 포털',exact:true}).click();
    await page.getByRole('heading',{name:'학생 로그인',exact:true}).waitFor();
    await page.getByLabel('계정 이메일').fill('login-fixture@academy.example');
    await page.getByLabel('비밀번호').fill('invalid-preview-password');
    await page.getByLabel('비밀번호').press('Enter');
    await page.getByRole('alert').filter({hasText:'이메일과 비밀번호를 확인해 주세요.'}).waitFor();
    await page.getByRole('link',{name:'보호자 포털',exact:true}).click();
    await page.getByRole('heading',{name:'보호자 로그인',exact:true}).waitFor();
    assert.equal(await page.getByLabel('비밀번호').inputValue(),'');
    await page.getByRole('link',{name:'직원 로그인',exact:true}).click();
    await page.getByRole('heading',{name:'직원 로그인',exact:true}).waitFor();
  } finally {
    await context.close();
  }
}
