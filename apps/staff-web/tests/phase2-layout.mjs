import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export async function checkPhase2Layouts({ manager, teacher, origin, browser }) {
  const cases = [
    [manager, 'admissions', '?section=list', '입학 문의'],
    [teacher, 'learning', '?lesson=L1', '평가·과제'],
    [manager, 'reports', '?student=S2', '학습 리포트'],
    [manager, 'settlements', '', '강사 정산'],
    [teacher, 'statements', '', '내 정산 명세'],
  ];
  const samples = [];
  for (const width of [1440, 1024, 390, 320]) {
    for (const [actor, area, query, title] of cases) {
      const ctx = await browser.newContext({
        storageState: await actor.context().storageState(),
        locale: 'ko-KR',
        viewport: { width, height: 900 },
        hasTouch: width < 400,
      });
      try {
        const page = await ctx.newPage();
        await page.goto(origin + '/s/A/' + area + '/' + query, { waitUntil: 'networkidle' });
        const heading = page.locator('main h1').first();
        await heading.waitFor();
        assert.equal(await heading.innerText(), title);
        for (const theme of ['light', 'night']) {
          await page.evaluate((t) => {
            document.documentElement.dataset.theme = t;
          }, theme);
          await page.evaluate(() => document.fonts.ready);
          const geometry = await page.evaluate(() => ({
            width: innerWidth,
            document: document.documentElement.scrollWidth,
            heading: Math.round(document.querySelector('main h1').getBoundingClientRect().height),
          }));
          assert.ok(
            geometry.heading > 0 && geometry.document <= geometry.width,
            JSON.stringify({ area, width, theme, geometry }),
          );
          if (process.env.STAFF_QA_IMAGES) {
            await mkdir(process.env.STAFF_QA_IMAGES, { recursive: true });
            await page.screenshot({
              path: join(process.env.STAFF_QA_IMAGES, area + '-' + width + '-' + theme + '.png'),
              animations: 'disabled',
            });
          }
          samples.push({ area, width, theme });
        }
      } finally {
        await ctx.close();
      }
    }
  }
  console.log('Phase 2 직원 화면 너비·테마 대조 ' + samples.length + '건');
}
