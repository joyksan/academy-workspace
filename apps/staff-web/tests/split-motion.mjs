import assert from 'node:assert/strict';
import { waitForSplitLayout as idle } from './controls.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const visible = (page, selector) => page.locator(selector).first().waitFor();
export function installSplitMotionProbe() {
  const original = document.startViewTransition;
  window.splitSamples = [];
  if (!original) return;
  document.startViewTransition = function (...args) {
    const transition = original.apply(this, args);
    const host = document.querySelector('[data-split-motion]');
    if (!host) return transition;
    const state = {
      area: host.dataset.masterDetail,
      phase: host.dataset.splitMotion,
      index: window.splitSamples.length,
    };
    window.splitSamples.push(state);
    transition.ready.then(
      () => {
        performance.mark('split-ready-' + state.index);
        state.width = parseFloat(
          getComputedStyle(document.documentElement, '::view-transition-group(staff-detail)').width,
        );
        const list = host.querySelector('[data-split-pane="list"]');
        state.from = parseFloat(list.style.getPropertyValue('--split-list-from'));
        state.to = parseFloat(list.style.getPropertyValue('--split-list-to'));
        state.listWidths = [];
        function sampleWidth() {
          if (state.finished) return;
          state.listWidths.push(list.getBoundingClientRect().width);
          requestAnimationFrame(sampleWidth);
        }
        requestAnimationFrame(sampleWidth);
        state.effects = document
          .getAnimations()
          .filter((a) => a instanceof CSSAnimation)
          .map((a) => ({
            name: a.animationName,
            duration: a.effect.getTiming().duration,
            positions: a.effect.getKeyframes().map((frame) => frame.transform),
            keys: [
              ...new Set(
                a.effect
                  .getKeyframes()
                  .flatMap((k) =>
                    Object.keys(k).filter(
                      (key) => !['computedOffset', 'offset', 'easing', 'composite'].includes(key),
                    ),
                  ),
              ),
            ],
          }));
      },
      () => {
        state.skipped = true;
      },
    );
    transition.finished.then(() => {
      performance.mark('split-end-' + state.index);
      state.finished = true;
    });
    return transition;
  };
}
export async function checkSplitMotion(context, origin) {
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.addInitScript(installSplitMotionProbe);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  let cdp;
  try {
    await page.goto(origin + '/s/A/consultations/');
    const root = page.locator('[data-master-detail="consultations"]');
    const row = page.locator('.desk-summary a').first(),
      second = page.locator('.desk-summary a').nth(1);
    await row.waitFor();
    await page.evaluate(() => document.fonts.ready);
    const native = await page.evaluate(() => typeof document.startViewTransition === 'function');
    const chromium = context.browser()?.browserType().name() === 'chromium';
    const events = [];
    if (native && chromium) {
      cdp = await context.newCDPSession(page);
      cdp.on('Tracing.dataCollected', (packet) => events.push(...packet.value));
      await cdp.send('Tracing.start', {
        categories: 'devtools.timeline,blink.user_timing',
        transferMode: 'ReportEvents',
      });
    }
    await row.click();
    await visible(page, '.desk-record-intro');
    await idle(page);
    const right = await page.locator('.desk-panel').boundingBox();
    await second.click();
    await visible(page, '.desk-record-intro');
    await idle(page);
    if (native)
      assert.equal(
        await page.evaluate(() => window.splitSamples.length),
        1,
        'switching rows keeps the split open',
      );
    await button(page, '상담 상세 닫기').click();
    await visible(page, '[data-detail-open="false"]');
    await idle(page);
    if (native) {
      const samples = await page.evaluate(() => window.splitSamples);
      assert.deepEqual(
        samples.map((s) => s.phase),
        ['open', 'close'],
      );
      assert.ok(Math.abs(samples[1].width - right.width) < 1);
      for (const s of samples) {
        const opening = s.phase === 'open';
        const panel = s.effects.find((fx) => fx.name === (opening ? 'split-detail-in' : 'split-detail-out'));
        const list = s.effects.find((fx) => fx.name === 'split-list-resize');
        assert.ok(panel && list, JSON.stringify(s));
        assert.equal(panel.duration, opening ? 240 : 150);
        assert.equal(list.duration, panel.duration);
        assert.equal(s.from > s.to, opening);
        assert.ok(s.listWidths.some((w) => w > Math.min(s.from, s.to) + 1 && w < Math.max(s.from, s.to) - 1),
          '목록 중간 폭 ' + JSON.stringify(s));
        assert.deepEqual(panel.keys, ['transform']);
        const endpoints = ['translateX(100%)', 'translateX(0px)'];
        assert.deepEqual(panel.positions, opening ? endpoints : endpoints.reverse());
      }
      if (cdp) {
        const complete = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
        await cdp.send('Tracing.end');
        await complete;
        const ready = events.find((e) => e.name === 'split-ready-1'),
          end = events.find((e) => e.name === 'split-end-1');
        assert.ok(ready && end);
        const layouts = events.filter(
          (e) =>
            e.name === 'Layout' &&
            e.pid === ready.pid &&
            e.tid === ready.tid &&
            e.ts > ready.ts &&
            e.ts < end.ts,
        );
        const peak = Math.max(0, ...layouts.map((e) => (e.dur ?? 0) / 1000));
        assert.ok(peak < 16.7, '한 프레임 목록 레이아웃 ' + peak + 'ms');
        console.log(
          '상담 스플릿 · 열기/닫기 ' +
            samples.map((s) => s.effects[0].duration).join('/') +
            'ms · 닫기 중 Layout ' +
            layouts.length +
            '회 · 최장 ' + peak.toFixed(2) + 'ms · 상세 폭 ' +
            Math.round(right.width) +
            'px',
        );
      }
    }
    // Trigger back and forward during the incoming transition, before its scheduled finish.
    const href = await row.getAttribute('href');
    await row.evaluate((el) => el.click());
    await page.evaluate(() => history.back());
    await visible(page, '[data-detail-open="false"]');
    await page.evaluate(() => history.forward());
    await visible(page, '.desk-record-intro');
    await idle(page);
    assert.equal(new URL(page.url()).search, new URL(href, origin).search);
    await page.keyboard.press('Escape');
    await visible(page, '[data-detail-open="false"]');
    await idle(page);
    await row.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !new URL(location.href).searchParams.has('record'));
    await idle(page);
    assert.equal(await page.locator('.desk-panel').count(), 0);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const prior = await page.evaluate(() => window.splitSamples.length);
    await row.click();
    await visible(page, '.desk-record-intro');
    await button(page, '상담 상세 닫기').click();
    await visible(page, '[data-detail-open="false"]');
    assert.equal(await page.evaluate(() => window.splitSamples.length), prior);
    assert.equal(
      await root.evaluate(
        (e) => e.getAnimations({ subtree: true }).filter((a) => a.animationName?.startsWith('split-')).length,
      ),
      0,
    );
    // Exercise the same supported fallback without modifying the installed browser.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() =>
      Object.defineProperty(document, 'startViewTransition', { configurable: true, value: undefined }),
    );
    await page.evaluate(() => {
      window.splitFallbacks = [];
      document.addEventListener(
        'animationstart',
        (e) => {
          if (e.animationName.startsWith('split-')) window.splitFallbacks.push(e.animationName);
        },
        true,
      );
    });
    await row.click();
    await visible(page, '.desk-record-intro');
    await idle(page);
    await button(page, '상담 상세 닫기').click();
    await visible(page, '[data-detail-open="false"]');
    await idle(page);
    assert.deepEqual(await page.evaluate(() => window.splitFallbacks.sort()), ['split-detail-in', 'split-list-resize', 'split-list-resize']);
    for (const [area, selector] of [
      ['students', 'a.student-link'],
      ['attendance', '.attendance-lesson-link'],
      ['files', '.file-link'],
    ]) {
      const files = area === 'files';
      await page.goto(
        origin + (files ? '/w/A/files/?q=' + encodeURIComponent('독해') : '/s/A/' + area + '/'),
      );
      const host = page.locator('[data-master-detail="' + area + '"]');
      const opener = files
        ? host.getByRole('link', { name: /독해.pdf/ }).first()
        : host.locator(selector).first();
      await opener.click();
      const back = button(host, files ? '원문 닫기' : area === 'students' ? '학생 상세 닫기' : '수업 명부 닫기');
      await back.waitFor();
      await idle(page);
      await back.click();
      await visible(page, '[data-detail-open="false"]');
      await idle(page);
      if (native)
        assert.deepEqual(await page.evaluate(() => window.splitSamples.map((s) => s.phase)), [
          'open',
          'close',
        ]);
      if (!files) {
        const name = area === 'students' ? '학생 상세' : '수업 명부';
        const key = await opener.getAttribute('data-focus');
        await opener.click();
        const refresh = button(host, name + ' 새로고침');
        const close = button(host, name + ' 닫기');
        await close.waitFor();
        await idle(page);
        const left = await refresh.boundingBox(), right = await close.boundingBox();
        assert.equal(right.x - (left.x + left.width), 8);
        assert.equal(right.y, left.y);
        for (const control of [refresh, close]) {
          const borders = await control.evaluate((el) => {
            const s = getComputedStyle(el);
            return [s.borderTopWidth, s.boxShadow, s.outlineStyle];
          });
          assert.deepEqual(borders, ['0px', 'none', 'none']);
        }
        await refresh.focus();
        const macWebKit = process.platform === 'darwin' && context.browser().browserType().name() === 'webkit';
        await page.keyboard.press(macWebKit ? 'Alt+Tab' : 'Tab');
        assert.ok(await close.evaluate((el) => el === document.activeElement));
        assert.ok(await close.evaluate((el) => {
          const s = getComputedStyle(el);
          return el.matches(':focus-visible') && s.backgroundColor !== 'rgba(0, 0, 0, 0)'
            && s.borderTopWidth === '0px' && s.outlineStyle === 'none' && s.boxShadow === 'none';
        }));
        await page.keyboard.press('Enter');
        await page.waitForFunction((target) => document.activeElement?.dataset.focus === target, key);
        assert.ok(await opener.isVisible());
      }
    }
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(origin + '/s/A/work/');
      await button(page, '출결부 열기').click();
      const dismissRoster = button(page, '수업 명부 닫기');
      const rosterTitle = page.locator('[data-focus="roster-heading"]');
      await rosterTitle.waitFor();
      await page.waitForFunction(() => document.activeElement?.dataset.focus === 'roster-heading');
      const openedUrl = page.url();
      const opened = new URL(openedUrl).searchParams;
      const rosterList = page.locator('[data-master-detail="attendance"] [data-split-pane="list"]');
      assert.equal(await rosterList.isVisible(), width === 1440);
      assert.deepEqual(await page.evaluate(() => window.splitSamples), [], 'shortcut arrives at the selected roster');
      const buttonSize = await dismissRoster.boundingBox();
      const isCoarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
      if (isCoarse) assert.ok(buttonSize.width >= 44 && buttonSize.height >= 44);
      await dismissRoster.click();
      await page.waitForFunction((key) => document.activeElement?.dataset.focus === key, 'lesson-' + opened.get('lesson'));
      assert.equal(new URL(page.url()).pathname.replace(/\/$/, ''), '/s/A/attendance');
      assert.equal(new URL(page.url()).searchParams.get('day'), opened.get('day'));
      assert.equal(new URL(page.url()).searchParams.has('lesson'), false);
      await page.goto(openedUrl);
      await rosterTitle.waitFor();
      assert.deepEqual(await page.evaluate(() => window.splitSamples), [], 'direct link renders the open record');
      await page.reload();
      await rosterTitle.waitFor();
      assert.deepEqual(await page.evaluate(() => window.splitSamples), [], 'refresh restores the open record');
    }
    await page.goto(origin + '/s/A/consultations/');
    await row.click();
    await visible(page, '.desk-record-intro');
    await idle(page);
    assert.equal(await page.locator('.desk-list').isVisible(), false);
    await button(page, '상담 상세 닫기').click();
    await visible(page, '[data-detail-open="false"]');
    await idle(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    assert.deepEqual(errors, []);
  } finally {
    await cdp?.detach();
    await page.close();
  }
}
