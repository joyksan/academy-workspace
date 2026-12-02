import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { seoulDay } from '../dist/shared/school.js';
import { waitForSplitLayout } from './controls.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const near = (actual, expected, label) =>
  assert.ok(Math.abs(actual - expected) <= 1, `${label}: ${actual}px (예상 ${expected}px)`);

async function seedRecords(manager, origin) {
  const prefix = origin + '/api/school/A/students/S2/';
  const key = '패널 검수 ' + randomUUID().slice(0, 8);
  async function put(path, data) {
    const response = await manager.request.put(prefix + path + '/' + randomUUID(), { headers: { origin }, data });
    assert.equal(response.status(), 200, path + ' 가명 기록 생성');
  }
  await put('consultations', { commandId: randomUUID(), expectedVersion: 0, day: seoulDay(),
    counselor: 'M1', title: key + ' 상담', category: 'general',
    body: Array.from({ length: 40 }, (_, i) => (i + 1) + '차시 수업 진도와 보강 내용을 확인했습니다.').join('\n'),
    followups: [] });
  for (const label of ['수강료', '교재비'])
    await put('billing', { title: key + ' ' + label, guardian: 'G1', amount: 10000, dueDay: seoulDay() });
  return key;
}

function consumers(page, key) {
  const query = new URLSearchParams({ q: key });
  const consultations = 'consultations/?' + query;
  const finance = 'billing/?' + query;
  const consultRow = page.getByRole('link', { name: new RegExp(key + ' 상담.*상담 열기') });
  const invoiceRow = page.getByRole('link', { name: key + ' 수강료', exact: true });
  const tags = button(page, '일괄 태그 관리');
  const group = button(page, '청구 묶기');
  const selectStudent = () => page.locator('.student-choice-step').getByRole('button', { name: /서나린.*S2/ }).click();
  return [
    { path: consultations, title: '상담 작성', opener: button(page, '상담 작성'), afterOpen: selectStudent, content: '.consult-form' },
    { path: consultations, title: '상담 상세', opener: consultRow, content: '.desk-record-intro' },
    { path: consultations, title: '상담 정정', opener: consultRow,
      afterOpen: () => button(page.getByRole('dialog', { name: '상담 상세' }), '편집').click(), content: '.consult-form' },
    { path: consultations, title: '일괄 태그 관리', opener: tags,
      prepare: () => page.getByRole('checkbox', { name: new RegExp(key + ' 상담 선택') }).check(), content: '.desk-tag-form' },
    { path: finance, title: '새 청구', opener: button(page, '청구 발행'), afterOpen: selectStudent, content: '.billing-form' },
    { path: finance, title: '청구 상세', opener: invoiceRow, content: 'article.invoice' },
    { path: finance, title: '청구 묶기', opener: group, prepare: async () => {
      for (const label of ['수강료', '교재비'])
        await page.getByRole('checkbox', { name: new RegExp(key + ' ' + label + ' 선택') }).check();
    }, content: '.invoice-group-form' },
    { path: finance, title: '수납 방식', opener: button(page, '수납 방식'), content: '.collection-panel-form',
      ready: page.getByRole('region', { name: '직접 수납 방식' }) },
    { path: 'settings/', title: '시험 상점 등록', opener: button(page, '상점 등록'), content: '.merchant-form' },
    { path: 'settings/', title: '결제선생 등록', opener: button(page, '결제선생 등록'), content: '.merchant-form' },
  ];
}

async function measure(frame, selector, mode, label) {
  const m = await frame.evaluate((node, selector) => {
    const host = node.closest('.record-workspace');
    const list = host.querySelector('[data-split-pane="list"]');
    const pane = node.parentElement;
    const head = node.querySelector('.desk-frame-head');
    const body = node.querySelector('.desk-frame-body');
    const content = body.querySelector(selector);
    const rect = (el) => {
      const { left, right, top, bottom, width } = el.getBoundingClientRect();
      return { left, right, top, bottom, width };
    };
    const original = body.scrollTop;
    const headTop = rect(head).top;
    const docTop = scrollY;
    body.scrollTop = body.scrollHeight;
    const scrolled = body.scrollTop;
    const headerShift = rect(head).top - headTop;
    const pageShift = scrollY - docTop;
    body.scrollTop = original;
    return {
      host: rect(host), list: rect(list), pane: rect(pane), frame: rect(node), head: rect(head), body: rect(body),
      content: rect(content), contentMax: parseFloat(getComputedStyle(content).maxWidth) || null,
      padding: parseFloat(getComputedStyle(body).paddingLeft), border: parseFloat(getComputedStyle(pane).borderLeftWidth),
      scrollRange: body.scrollHeight - body.clientHeight, scrolled, headerShift, pageShift,
      scrollbar: body.offsetWidth - body.clientWidth, overflow: body.scrollWidth - body.clientWidth,
      documentOverflow: document.documentElement.scrollWidth - innerWidth,
    };
  }, selector);
  near(m.pane.right, m.host.right, label + ' 패널 오른쪽');
  near(m.frame.left, m.pane.left + m.border, label + ' 프레임 왼쪽');
  near(m.head.left, m.frame.left, label + ' 머리 왼쪽');
  near(m.head.right, m.frame.right, label + ' 머리 오른쪽');
  near(m.head.bottom, m.body.top, label + ' 머리와 본문 경계');
  near(m.body.bottom, m.frame.bottom, label + ' 스크롤 영역 바닥');
  near(m.frame.bottom, m.host.bottom, label + ' 패널 바닥');
  if (mode === 'split') {
    assert.ok(m.list.width > 0 && m.pane.width < m.host.width, label + ' 목록과 상세 분할');
    near(m.list.left, m.host.left, label + ' 목록 왼쪽');
    near(m.list.right, m.pane.left, label + ' 분할 경계');
  } else {
    assert.equal(m.list.width, 0, label + ' 단일 보기에서 목록 숨김');
    near(m.pane.left, m.host.left, label + ' 업무 영역 전체 사용');
  }
  // The full-size frame shares the consultation workspace's 820px reading measure.
  near(m.body.width, mode === 'full' ? Math.min(m.frame.width, 820) : m.frame.width, label + ' 본문 폭');
  near(m.body.left - m.frame.left, m.frame.right - m.body.right, label + ' 본문 중앙');
  assert.ok(m.padding > 0, label + ' 본문 안쪽 여백');
  const available = m.body.width - 2 * m.padding - m.scrollbar;
  near(m.content.width, Math.min(available, m.contentMax ?? available), label + ' 업무 내용 폭');
  near(m.content.left - m.body.left, m.body.right - m.scrollbar - m.content.right, label + ' 업무 내용 좌우 여백');
  assert.ok(m.overflow <= 1 && m.documentOverflow <= 1, label + ' 가로 넘침 ' + JSON.stringify(m));
  near(m.scrolled, m.scrollRange, label + ' 본문 끝까지 스크롤');
  near(m.headerShift, 0, label + ' 스크롤 후 머리 위치');
  near(m.pageShift, 0, label + ' 스크롤 후 문서 위치');
  return m.scrollRange > 1;
}

async function checkConsumer(page, base, item, mode) {
  const listUrl = new URL(base + item.path);
  const onList = (url) =>
    url.origin === listUrl.origin &&
    url.pathname.replace(/\/$/, '') === listUrl.pathname.replace(/\/$/, '') &&
    url.searchParams.toString() === listUrl.searchParams.toString();
  if (!onList(new URL(page.url()))) await page.goto(listUrl.href);
  const list = page.locator('.record-workspace > [data-split-pane="list"]');
  await list.waitFor();
  await item.prepare?.();
  await item.opener.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const original = await list.boundingBox();
  await item.opener.click();
  await item.afterOpen?.();
  const frame = page.getByRole('dialog', { name: item.title, exact: true });
  await frame.locator(item.content).waitFor();
  await item.ready?.waitFor();
  await waitForSplitLayout(page);
  const label = item.title + ' ' + page.viewportSize().width;
  let longBody = await measure(frame, item.content, mode, label + ' ' + mode);
  const handle = page.getByRole('separator', { name: '상세 패널 너비 조절' });
  const expand = button(frame, '전체 보기');
  if (mode === 'split') {
    assert.ok(await handle.isVisible(), label + ' 분할 너비 조절');
    await expand.click();
    await button(frame, '패널 보기').waitFor();
    await waitForSplitLayout(page);
    assert.ok(await handle.isHidden(), label + ' 전체 보기에서 손잡이 숨김');
    const fullScroll = await measure(frame, item.content, 'full', label + ' 전체');
    longBody ||= fullScroll;
    await button(frame, '패널 보기').click();
    await handle.waitFor();
    await waitForSplitLayout(page);
    await measure(frame, item.content, 'split', label + ' 분할 복귀');
  } else {
    assert.ok(await expand.isHidden() && await handle.isHidden(), label + ' 단일 보기에서 크기 조절 숨김');
  }
  await button(frame, item.title + ' 닫기').click();
  await frame.waitFor({ state: 'hidden' });
  await list.waitFor();
  await waitForSplitLayout(page);
  await page.waitForURL(onList);
  const restored = await list.boundingBox();
  near(restored.x, original.x, label + ' 목록 복귀 왼쪽');
  near(restored.width, original.width, label + ' 목록 복귀 폭');
  return longBody;
}

export async function checkPanelConsumers({ manager, origin }) {
  const previous = process.env.STAFF_PG_MODE;
  const { cookies } = await manager.context().storageState();
  const base = origin + '/s/A/';
  try {
    process.env.STAFF_PG_MODE = 'manual';
    const key = await seedRecords(manager, origin);
    for (const width of [1440, 1024, 390, 320]) {
      const mobile = width < 400;
      const context = await manager.context().browser().newContext({
        storageState: { cookies, origins: [] }, viewport: { width, height: 740 },
        locale: 'ko-KR', timezoneId: 'Asia/Seoul', hasTouch: mobile, reducedMotion: 'reduce',
      });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(12000);
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const items = consumers(page, key);
        let scrolled = false;
        for (const item of items) {
          try {
            const longBody = await checkConsumer(page, base, item, mobile ? 'single' : 'split');
            scrolled ||= longBody;
          } catch (cause) {
            throw new Error(width + 'px · ' + item.title, { cause });
          }
        }
        assert.ok(scrolled, width + 'px 긴 본문 실제 스크롤 확인');
        if (width === 1024) {
          await button(page, '사이드바 펼치기').click();
          await checkConsumer(page, base, items[0], 'single');
        }
        assert.deepEqual(errors, [], width + 'px 페이지 실행 오류');
        console.log('공용 업무 패널 ' + width + 'px · ' + items.length + '개 사용처');
      } finally {
        await context.close();
      }
    }
  } finally {
    if (previous === undefined) delete process.env.STAFF_PG_MODE;
    else process.env.STAFF_PG_MODE = previous;
  }
}
