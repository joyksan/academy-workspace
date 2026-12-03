#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '../../../../..');
const require = createRequire(path.join(WORKSPACE_ROOT, 'apps/staff-web/package.json'));
const { chromium } = require('playwright');
const sharp = require('sharp');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function parseArgs(argv) {
  const args = argv.slice(2);
  let target = null;
  let outDir = null;
  let signal = 'blue';
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--out') outDir = args[++i];
    else if (a === '--signal') signal = args[++i] || 'blue';
    else if (!a.startsWith('-')) target = a;
  }
  if (!target) {
    console.error('Usage: node eval-reconcile.mjs <path-to-html> [--out <dir>] [--signal blue|vermilion]');
    process.exit(2);
  }
  const resolvedTarget = path.resolve(process.cwd(), target);
  if (!fs.existsSync(resolvedTarget)) {
    console.error(`Target HTML not found: ${resolvedTarget}`);
    process.exit(2);
  }
  const rel = path.relative(WORKSPACE_ROOT, resolvedTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    console.error(`Target HTML must reside inside workspace root (${WORKSPACE_ROOT}): ${resolvedTarget}`);
    process.exit(2);
  }
  const resolvedOut = outDir ? path.resolve(process.cwd(), outDir) : path.join(path.dirname(resolvedTarget), 'eval-out');
  return { targetPath: resolvedTarget, targetRel: rel.split(path.sep).join('/'), outDir: resolvedOut, signal };
}

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const rawUrl = (req.url || '/').split('?')[0];
      const decoded = decodeURIComponent(rawUrl);
      const filePath = path.resolve(WORKSPACE_ROOT, decoded.replace(/^\/+/, ''));
      const rel = path.relative(WORKSPACE_ROOT, filePath);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404).end('Not Found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, origin: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function rgbToHsv(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const sat = max === 0 ? 0 : delta / max;
  let hue = 0;
  if (delta > 0) {
    if (max === r) hue = 60 * (((g - b) / delta) % 6);
    else if (max === g) hue = 60 * ((b - r) / delta + 2);
    else hue = 60 * ((r - g) / delta + 4);
    if (hue < 0) hue += 360;
  }
  return { hue, sat, delta, max, min };
}

function isSignalHue(hue, signal) {
  if (signal === 'vermilion' || signal === 'orange') return hue >= 0 && hue <= 45;
  if (signal === 'rose') return hue >= 330 || hue <= 20;
  return hue >= 190 && hue <= 240;
}

function isHorizonHue(hue, signal) {
  if (signal === 'vermilion' || signal === 'orange') return hue >= 190 && hue <= 248;
  if (signal === 'rose') return hue >= 190 && hue <= 265;
  return hue <= 42 || hue >= 348;
}

async function analyzePixels(pngBuffer, signal, isDark = false, ignoreRects = []) {
  const { data, info } = await sharp(pngBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const total = info.width * info.height;
  let signalPixels = 0;
  let horizonPixels = 0;
  let foreignChromaticPixels = 0;
  let breathingPixels = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const { hue, sat, delta, max } = rgbToHsv(r, g, b);

    const pxIdx = i / 4;
    const px = pxIdx % info.width;
    const py = Math.floor(pxIdx / info.width);
    const inIgnoredRect = ignoreRects.some((rect) => px >= rect.x && px <= rect.x + rect.w && py >= rect.y && py <= rect.y + rect.h);

    if (!inIgnoredRect) {
      if (sat >= 0.14 && delta >= 22 && isSignalHue(hue, signal)) {
        signalPixels++;
      } else if (sat >= 0.22 && delta >= 28 && isHorizonHue(hue, signal)) {
        horizonPixels++;
      } else if (sat >= 0.24 && delta >= 32 && !isSignalHue(hue, signal) && !isHorizonHue(hue, signal)) {
        foreignChromaticPixels++;
      }
    }

    // Canvas / paper breathing pixels: low saturation background surface
    if (delta <= 14) {
      if (!isDark && max >= 224) breathingPixels++;
      else if (isDark && max <= 42) breathingPixels++;
    }
  }

  return {
    width: info.width,
    height: info.height,
    signalPixelPct: Number(((signalPixels / total) * 100).toFixed(3)),
    horizonPixelPct: Number(((horizonPixels / total) * 100).toFixed(3)),
    foreignChromaticPct: Number(((foreignChromaticPixels / total) * 100).toFixed(3)),
    canvasBreathingPct: Number(((breathingPixels / total) * 100).toFixed(2)),
  };
}

function attachNetworkTracker(page, externalRequests, pageErrors) {
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.startsWith('data:') || url.startsWith('blob:')) {
      await route.continue();
      return;
    }
    try {
      const u = new URL(url);
      if (u.hostname === '127.0.0.1' || u.hostname === 'localhost') {
        await route.continue();
        return;
      }
      externalRequests.push({ url, resourceType: route.request().resourceType() });
      await route.abort('blockedbyclient');
    } catch {
      await route.continue();
    }
  });
}

async function runDomAudit(page, signal) {
  return page.evaluate((sig) => {
    const parseColor = (str) => {
      if (!str || str === 'transparent') return null;
      const m = str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (m) return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
      const s = str.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)/);
      if (s) return { r: Math.round(Number(s[1]) * 255), g: Math.round(Number(s[2]) * 255), b: Math.round(Number(s[3]) * 255), a: s[4] === undefined ? 1 : Number(s[4]) };
      return null;
    };
    const blend = (fg, bg) => {
      const a = fg.a;
      return {
        r: Math.round(fg.r * a + bg.r * (1 - a)),
        g: Math.round(fg.g * a + bg.g * (1 - a)),
        b: Math.round(fg.b * a + bg.b * (1 - a)),
        a: 1,
      };
    };
    const lum = (c) => {
      const ch = [c.r, c.g, c.b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const contrast = (c1, c2) => {
      const l1 = lum(c1);
      const l2 = lum(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const rgbHsv = (c) => {
      const max = Math.max(c.r, c.g, c.b);
      const min = Math.min(c.r, c.g, c.b);
      const delta = max - min;
      let hue = 0;
      if (delta > 0) {
        if (max === c.r) hue = 60 * (((c.g - c.b) / delta) % 6);
        else if (max === c.g) hue = 60 * ((c.b - c.r) / delta + 2);
        else hue = 60 * ((c.r - c.g) / delta + 4);
        if (hue < 0) hue += 360;
      }
      return { hue, delta, sat: max === 0 ? 0 : delta / max };
    };
    const nearSignal = (hue) => {
      if (sig === 'vermilion' || sig === 'orange') return hue <= 52 || hue >= 345;
      if (sig === 'rose') return hue >= 325 || hue <= 25;
      return hue >= 182 && hue <= 248;
    };
    const effectiveBg = (el) => {
      const chain = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const bg = parseColor(getComputedStyle(cur).backgroundColor);
        if (bg && bg.a > 0) chain.unshift(bg);
        cur = cur.parentElement;
      }
      let out = { r: 244, g: 244, b: 242, a: 1 };
      const htmlTheme = document.documentElement.dataset.theme;
      if (htmlTheme === 'dark' || htmlTheme === 'night') out = { r: 20, g: 20, b: 19, a: 1 };
      for (const layer of chain) out = layer.a >= 0.999 ? { ...layer, a: 1 } : blend(layer, out);
      return out;
    };

    const radiusViolations = [];
    const shadowViolations = [];
    const gradientViolations = [];
    const foreignColorViolations = [];
    const transitionAllViolations = [];
    const wcagFailures = [];
    const skyApertureRects = [];
    let atmosphereElementCount = 0;

    const isVisible = (el) => {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    for (const el of document.querySelectorAll('*')) {
      const tag = el.tagName.toLowerCase();
      if (['html', 'head', 'meta', 'link', 'script', 'style', 'title', 'option', 'optgroup', 'datalist'].includes(tag)) continue;
      if (!isVisible(el)) continue;
      const cs = getComputedStyle(el);
      const isSvg = el instanceof SVGElement;
      const rect = el.getBoundingClientRect();
      const hasDirectText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
      const atmoKind = el.getAttribute('data-atmosphere');
      const hasInteractiveOrStatus =
        el.matches('[data-status], button, a, input, select, textarea, [data-record-id]') ||
        Boolean(el.querySelector('button, a, input, select, textarea, [data-record-id], [data-status]'));

      const isValidAtmoRibbon = !isSvg && atmoKind === 'ribbon' && !hasDirectText && !hasInteractiveOrStatus && Math.min(rect.width, rect.height) <= 6.5;
      const isValidAtmoWash = !isSvg && atmoKind === 'wash' && !hasDirectText && !hasInteractiveOrStatus && cs.pointerEvents === 'none' && Number(cs.opacity) <= 0.18;
      const isValidAtmoSvg = isSvg && tag === 'svg' && el.hasAttribute('data-atmosphere');
      const isInsideHeaderOrFooter =
        Boolean(el.closest('header, footer')) &&
        !el.closest('[data-role="ledger"], [data-record-id], [data-role="inspector"]') &&
        !el.querySelector('[data-role="ledger"], [data-record-id], [data-role="inspector"]');
      const areaRatio = (rect.width * rect.height) / Math.max(1, window.innerWidth * window.innerHeight);
      const isValidAtmoAperture = !isSvg && atmoKind === 'sky-aperture' && isInsideHeaderOrFooter && areaRatio <= 0.16;
      if (isValidAtmoAperture) {
        skyApertureRects.push({ x: Math.floor(rect.left), y: Math.floor(rect.top), w: Math.ceil(rect.width), h: Math.ceil(rect.height) });
      }
      const insideValidAperture = Boolean(el.closest('[data-atmosphere="sky-aperture"]')) && isInsideHeaderOrFooter && skyApertureRects.length > 0;
      if (isValidAtmoRibbon || isValidAtmoWash || isValidAtmoSvg || isValidAtmoAperture) atmosphereElementCount++;

      if (!isSvg && tag !== 'input') {
        const radii = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomLeftRadius, cs.borderBottomRightRadius];
        if (radii.some((r) => parseFloat(r) > 0.5)) {
          if (radiusViolations.length < 5) radiusViolations.push(`${tag}.${el.className || ''} (${radii[0]})`);
        }
      } else if (tag === 'input' && cs.borderRadius && parseFloat(cs.borderRadius) > 0.5 && cs.type !== 'radio') {
        if (radiusViolations.length < 5) radiusViolations.push(`input[type=${cs.type || el.type}] (${cs.borderRadius})`);
      }

      if (!isSvg && cs.boxShadow && cs.boxShadow !== 'none') {
        if (shadowViolations.length < 5) shadowViolations.push(`${tag} (${cs.boxShadow.slice(0, 40)})`);
      }

      if (!isSvg && cs.backgroundImage && cs.backgroundImage.includes('gradient(') && !(isValidAtmoRibbon || isValidAtmoWash || isValidAtmoAperture || insideValidAperture)) {
        if (gradientViolations.length < 5) gradientViolations.push(`${tag} (${cs.backgroundImage.slice(0, 40)})`);
      }

      const transProps = (cs.transitionProperty || '').split(',').map((p) => p.trim());
      const transDurs = (cs.transitionDuration || '').split(',').map((d) => parseFloat(d) || 0);
      if (transProps.some((p, idx) => p === 'all' && (transDurs[idx % transDurs.length] || 0) > 0)) {
        if (transitionAllViolations.length < 5) transitionAllViolations.push(`${tag}.${el.className || ''}`);
      }

      if (!isSvg) {
        const bgC = parseColor(cs.backgroundColor);
        if (bgC && bgC.a > 0.05 && !(isValidAtmoRibbon || isValidAtmoWash || isValidAtmoAperture || insideValidAperture)) {
          const { hue, delta } = rgbHsv(bgC);
          if (delta >= 15 && !nearSignal(hue) && foreignColorViolations.length < 6) {
            foreignColorViolations.push(`bg ${tag}: rgb(${bgC.r},${bgC.g},${bgC.b})`);
          }
        }
        const fgC = parseColor(cs.color);
        if (fgC && hasDirectText) {
          const { hue, delta } = rgbHsv(fgC);
          if (delta >= 15 && !nearSignal(hue) && foreignColorViolations.length < 6) {
            foreignColorViolations.push(`fg ${tag}: rgb(${fgC.r},${fgC.g},${fgC.b}) "${el.textContent.trim().slice(0, 18)}"`);
          }
          const bg = effectiveBg(el);
          const ratio = contrast(fgC, bg);
          const fontSize = parseFloat(cs.fontSize);
          const weight = parseInt(cs.fontWeight, 10) || 400;
          const isLarge = fontSize >= 24 || (fontSize >= 18.66 && weight >= 700);
          const minRatio = isLarge ? 3.0 : 4.5;
          if (ratio < minRatio && wcagFailures.length < 8) {
            wcagFailures.push(`${tag} "${el.textContent.trim().slice(0, 20)}" ratio=${ratio.toFixed(2)} (<${minRatio})`);
          }
        }
      }
    }

    // Check classic admin sidebar + top KPI box stack
    let hasLeftNavSidebar = false;
    for (const nav of document.querySelectorAll('nav, aside, [role="navigation"]')) {
      if (!isVisible(nav)) continue;
      const r = nav.getBoundingClientRect();
      if (r.left <= 24 && r.width >= 180 && r.height >= 450) {
        const nonRecordLinks = Array.from(nav.querySelectorAll('a, button')).filter(
          (b) => isVisible(b) && !b.closest('[data-record-id]') && b.getBoundingClientRect().width >= 120
        );
        if (nonRecordLinks.length >= 5) hasLeftNavSidebar = true;
      }
    }
    const topKpiBoxes = Array.from(document.querySelectorAll('div, section')).filter((el) => {
      if (!isVisible(el)) return false;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.top < 260 && r.height >= 64 && r.height <= 180 && r.width >= 160 && r.width <= 420 &&
        el.parentElement && getComputedStyle(el.parentElement).display.includes('grid') &&
        (parseFloat(cs.borderTopLeftRadius) > 0 || cs.boxShadow !== 'none' || parseFloat(cs.borderTopWidth) > 0);
    });
    const adminShellDetected = hasLeftNavSidebar && topKpiBoxes.length >= 3;

    // Check banned SF words in visible text
    const visibleText = document.body.innerText || '';
    const sfMatches = visibleText.match(/\b(PROTOCOL|BYPASS|SYS\s*REV|CLEARANCE|ENCRYPTION|SYNC\s*TELEMETRY|OPERATOR\s*ID)\b|T\+\d{2}:\d{2}:\d{2}/gi) || [];

    // Check tabular-nums on [data-numeric]
    const numEls = Array.from(document.querySelectorAll('[data-numeric]')).filter(isVisible);
    const tabularPass = numEls.filter((el) => {
      const cs = getComputedStyle(el);
      return cs.fontVariantNumeric.includes('tabular-nums');
    }).length;

    // Telemetry SVGs
    const telemetrySvgs = Array.from(document.querySelectorAll('svg[data-telemetry]')).filter(isVisible).length;

    // Fonts
    const loadedFonts = Array.from(document.fonts).filter((f) => f.status === 'loaded').map((f) => f.family.replace(/['"]/g, ''));

    const skyAperturePct = Number(
      skyApertureRects.reduce((sum, r) => sum + ((r.w * r.h) / Math.max(1, window.innerWidth * window.innerHeight)) * 100, 0).toFixed(3)
    );

    return {
      radiusViolations,
      shadowViolations,
      gradientViolations,
      foreignColorViolations,
      transitionAllViolations,
      wcagFailures,
      adminShellDetected,
      hasLeftNavSidebar,
      sfMatches: Array.from(new Set(sfMatches)).slice(0, 8),
      numericTotal: numEls.length,
      tabularPass,
      telemetrySvgs,
      atmosphereElementCount,
      skyApertureRects,
      skyAperturePct,
      nativeSelectCount: Array.from(document.querySelectorAll('[data-role="inspector"] select')).filter(isVisible).length,
      hasDrawerPresentation: Boolean(document.querySelector('[data-role="inspector"][data-presentation="drawer"]')),
      hasCommandPalette: Boolean(document.querySelector('[data-role="command-palette"]')),
      hasKstSkyBar: Boolean(document.querySelector('[data-role="kst-sky"]')),
      hasSortControls: document.querySelectorAll('[data-sort]').length > 0,
      hasBulkControls: document.querySelectorAll('[data-bulk-check]').length > 0,
      hasZeroSfLabels: !/\b(TELEMETRY|SPEC\s*MATRIX|INSPECTOR)\b/i.test(visibleText),
      loadedFonts: Array.from(new Set(loadedFonts)),
      visibleRecordCount: Array.from(document.querySelectorAll('[data-record-id]')).filter((el) => !el.matches('[data-role="inspector"]') && isVisible(el)).length,
    };
  }, signal);
}

async function waitForInspectorSettled(page) {
  const isDrawer = await page.locator('[data-role="inspector"][data-presentation="drawer"]').count();
  await page.waitForTimeout(isDrawer ? 320 : 80);
}

async function chooseField(page, fieldLocator, preferredValue = '') {
  if (!(await fieldLocator.count())) return '';
  const meta = await fieldLocator.evaluate((el) => {
    const role = el.getAttribute('role') || '';
    const hasCombo = role === 'combobox' || Boolean(el.querySelector('[role="combobox"]'));
    const hasRadio = !hasCombo && (role === 'radiogroup' || Boolean(el.querySelector('[role="radio"], button[data-value]:not([role="option"])')));
    return {
      tag: el.tagName,
      type: el.getAttribute('type') || '',
      fieldName: el.getAttribute('data-field') || '',
      role,
      hasRadio,
      hasCombo,
    };
  });

  if (meta.tag === 'SELECT') {
    const chosen = await fieldLocator.evaluate((el, pref) => {
      const opts = Array.from(el.options).filter((o) => o.value);
      if (!opts.length) return '';
      if (pref && opts.some((o) => o.value === pref)) return pref;
      return opts[0].value;
    }, preferredValue);
    if (chosen) await fieldLocator.selectOption(chosen);
    return chosen;
  }

  if (meta.tag === 'INPUT' && meta.type === 'radio' && meta.fieldName) {
    const targetVal = preferredValue || 'yes';
    await page.locator(`[data-role="inspector"] [data-field="${meta.fieldName}"][value="${targetVal}"]`).first().check().catch(() => {});
    await page.waitForTimeout(60);
    return targetVal;
  }

  if (meta.role === 'radiogroup' || meta.hasRadio) {
    const val = await fieldLocator.evaluate((el, pref) => {
      const items = Array.from(el.querySelectorAll('[data-value]'));
      if (!items.length) return '';
      const hit = pref && items.find((i) => i.getAttribute('data-value') === pref);
      return (hit || items.find((i) => i.getAttribute('data-value')) || items[0]).getAttribute('data-value') || '';
    }, preferredValue);
    if (val) {
      await fieldLocator.locator(`[data-value="${val}"]`).first().click();
      await page.waitForTimeout(60);
    }
    return val;
  }

  const triggerTarget = meta.role === 'combobox'
    ? fieldLocator
    : meta.hasCombo
      ? fieldLocator.locator('[role="combobox"]').first()
      : fieldLocator;
  await triggerTarget.click();
  await page.waitForTimeout(80);

  const hasScoped = (await fieldLocator.locator('[role="option"][data-value]:visible').count()) > 0;
  const optScope = hasScoped
    ? fieldLocator.locator('[role="option"][data-value]:visible')
    : page.locator('[role="listbox"] [role="option"][data-value]:visible');
  const chosenVal = await optScope.evaluateAll((els, pref) => {
    const nonEmpty = els.filter((e) => e.getAttribute('data-value'));
    if (!nonEmpty.length) return '';
    const hit = pref && nonEmpty.find((e) => e.getAttribute('data-value') === pref);
    return (hit || nonEmpty[0]).getAttribute('data-value') || '';
  }, preferredValue);

  if (chosenVal) {
    const targetOpt = hasScoped
      ? fieldLocator.locator(`[role="option"][data-value="${chosenVal}"]:visible`).first()
      : page.locator(`[role="listbox"] [role="option"][data-value="${chosenVal}"]:visible`).first();
    await targetOpt.click();
    await page.waitForTimeout(60);
  }
  return chosenVal;
}

async function main() {
  const opts = parseArgs(process.argv);
  fs.mkdirSync(opts.outDir, { recursive: true });
  const { server, origin } = await startStaticServer();
  const targetUrl = `${origin}/${opts.targetRel}`;

  const externalRequests = [];
  const pageErrors = [];
  let browser;

  try {
    browser = await chromium.launch({ channel: process.env.STAFF_BROWSER || 'chrome', headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR' });
    const page = await context.newPage();
    page.setDefaultTimeout(4500);
    attachNetworkTracker(page, externalRequests, pageErrors);

    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(150);

    // Ensure requested signal if toggleable
    await page.evaluate((sig) => {
      if (document.documentElement.dataset.signal) document.documentElement.dataset.signal = sig;
    }, opts.signal);
    await page.waitForTimeout(80);

    // Light 1440 screenshot & audit
    const lightShotPath = path.join(opts.outDir, '1440-light.png');
    const lightBuf = await page.screenshot({ path: lightShotPath });
    const lightDom = await runDomAudit(page, opts.signal);
    const lightPixels = await analyzePixels(lightBuf, opts.signal, false, lightDom.skyApertureRects);

    // Toggle Dark via [I] key and capture
    await page.evaluate(() => document.activeElement?.blur?.());
    const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme || '');
    await page.keyboard.press('i');
    await page.waitForTimeout(200);
    const themeAfter = await page.evaluate(() => document.documentElement.dataset.theme || '');
    const darkToggleWorked = themeAfter !== themeBefore && (themeAfter === 'dark' || themeAfter === 'night');
    const darkShotPath = path.join(opts.outDir, '1440-dark.png');
    const darkBuf = await page.screenshot({ path: darkShotPath });
    const darkDom = await runDomAudit(page, opts.signal);
    const darkPixels = await analyzePixels(darkBuf, opts.signal, true, darkDom.skyApertureRects);

    // Toggle back to light for remaining checks
    if (darkToggleWorked) await page.keyboard.press('i');
    await page.waitForTimeout(120);

    // =========================================================
    // GATE 5: Ledger Safety Invariants (on fresh state or cleanly reset)
    // =========================================================
    const gate5 = {
      emptyStateClearsInspector: false,
      hoverDoesNotOverwrite: false,
      unsavedDraftGuard: false,
      overAllocationBlocked: false,
      notes: [],
    };

    try {
      const searchBox = page.locator('[data-role="search-input"]').first();
      if (await searchBox.count()) {
        await searchBox.fill('존재하지않는입금자ZZZ');
        await page.waitForTimeout(120);
        const emptyVisible = await page.locator('[data-role="empty-state"]').first().isVisible().catch(() => false);
        const inspectorCleared = await page.evaluate(() => {
          const insp = document.querySelector('[data-role="inspector"]');
          if (!insp) return false;
          const cs = getComputedStyle(insp);
          return insp.dataset.empty === 'true' || !insp.dataset.recordId || cs.display === 'none';
        });
        gate5.emptyStateClearsInspector = emptyVisible && inspectorCleared;
        if (!gate5.emptyStateClearsInspector) gate5.notes.push(`emptyVisible=${emptyVisible}, inspectorCleared=${inspectorCleared}`);
        await searchBox.fill('');
        await page.waitForTimeout(100);
      } else {
        gate5.notes.push('missing [data-role="search-input"]');
      }
    } catch (e) {
      gate5.notes.push(`empty check error: ${e.message}`);
    }

    try {
      const r1 = page.locator('[data-record-id="RCV-2612-001"]').first();
      const r2 = page.locator('[data-record-id="RCV-2612-002"]').first();
      if ((await r1.count()) && (await r2.count())) {
        await r1.click();
        await waitForInspectorSettled(page);
        const amtField = page.locator('[data-role="inspector"] [data-field="amount"]').first();
        const reasonField = page.locator('[data-role="inspector"] [data-field="reason"]').first();
        if (await amtField.count()) {
          await amtField.fill('10000');
          if (await reasonField.count()) await reasonField.fill('초안 보존 테스트');
          await r2.hover();
          await page.waitForTimeout(100);
          const stillR1 = await page.evaluate(() => document.querySelector('[data-role="inspector"]')?.dataset.recordId === 'RCV-2612-001');
          const stillVal = (await amtField.inputValue()).replaceAll(',', '') === '10000';
          gate5.hoverDoesNotOverwrite = stillR1 && stillVal;
          if (!gate5.hoverDoesNotOverwrite) gate5.notes.push(`hover check stillR1=${stillR1} stillVal=${stillVal}`);

          // Unsaved draft guard check (prefer alertdialog over palette/drawer dialog)
          await r2.click();
          await page.waitForTimeout(120);
          const alertDlg = page.locator('[role="alertdialog"]').first();
          const dlg = (await alertDlg.count()) ? alertDlg : page.locator('[role="dialog"]').first();
          if (await dlg.isVisible().catch(() => false)) {
            const stayBtn = dlg.getByRole('button', { name: /계속 작성/ });
            const leaveBtn = dlg.getByRole('button', { name: /버리고 나가기/ });
            if ((await stayBtn.count()) && (await leaveBtn.count())) {
              await stayBtn.click();
              await page.waitForTimeout(80);
              const kept = (await amtField.inputValue()).replaceAll(',', '') === '10000';
              await r2.click();
              await page.waitForTimeout(100);
              await leaveBtn.click();
              await waitForInspectorSettled(page);
              const switched = await page.evaluate(() => document.querySelector('[data-role="inspector"]')?.dataset.recordId === 'RCV-2612-002');
              gate5.unsavedDraftGuard = kept && switched;
              if (!gate5.unsavedDraftGuard) gate5.notes.push(`draft guard kept=${kept} switched=${switched}`);
            } else {
              gate5.notes.push('dialog missing 계속 작성 / 버리고 나가기 buttons');
            }
          } else {
            gate5.notes.push('no unsaved-draft alertdialog opened on dirty row switch');
          }

          // Over-allocation check on RCV-2612-001
          await r1.click();
          await waitForInspectorSettled(page);
          await chooseField(page, page.locator('[data-role="inspector"] [data-field="invoice"]').first());
          await amtField.fill('9999999');
          await page.waitForTimeout(120);
          const submitBtn = page.locator('[data-role="inspector"] [data-action="submit-command"]').first();
          const btnDisabled = (await submitBtn.count()) ? await submitBtn.isDisabled() : false;
          const alertVisible = await page.locator('[data-role="inspector"] [role="alert"], [role="alert"]').first().isVisible().catch(() => false);
          gate5.overAllocationBlocked = btnDisabled && alertVisible;
          if (!gate5.overAllocationBlocked) gate5.notes.push(`over-alloc btnDisabled=${btnDisabled} alertVisible=${alertVisible}`);
        } else {
          gate5.notes.push('missing [data-field="amount"] inside inspector');
        }
      } else {
        gate5.notes.push('missing RCV-2612-001 or RCV-2612-002');
      }
    } catch (e) {
      gate5.notes.push(`gate5 interactive error: ${e.message}`);
    }

    // =========================================================
    // Fresh Page for Axis 2, Axis 3 (Domain), Axis 4 (Keyboard/IME/Print)
    // =========================================================
    const page2 = await context.newPage();
    page2.setDefaultTimeout(4500);
    attachNetworkTracker(page2, externalRequests, pageErrors);
    await page2.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    await page2.evaluate(() => document.fonts.ready);
    await page2.waitForTimeout(150);

    // Axis 2: Responsive checks + CLS
    const overflowResults = {};
    for (const w of [1440, 1024, 768, 390, 320]) {
      await page2.setViewportSize({ width: w, height: w <= 420 ? 844 : 900 });
      await page2.waitForTimeout(80);
      const sw = await page2.evaluate(() => document.documentElement.scrollWidth);
      overflowResults[w] = { scrollWidth: sw, pass: sw <= w };
    }
    await page2.setViewportSize({ width: 1440, height: 900 });
    await page2.waitForTimeout(80);

    // CLS measurement across filter, row select, inline alert
    let maxClsDelta = 999;
    try {
      const getAnchorBox = () => page2.evaluate(() => {
        const hdr = document.querySelector('header, [data-role="telemetry-bar"]');
        const list = document.querySelector('[data-record-id]')?.parentElement;
        const hr = hdr?.getBoundingClientRect();
        const lr = list?.getBoundingClientRect();
        return { hx: hr?.x ?? 0, hy: hr?.y ?? 0, hh: hr?.height ?? 0, lx: lr?.x ?? 0, ly: lr?.y ?? 0 };
      });
      const b0 = await getAnchorBox();
      const exBtn = page2.locator('[data-action="filter-exception"]').first();
      if (await exBtn.count()) {
        await exBtn.click();
        await page2.waitForTimeout(60);
        const b1 = await getAnchorBox();
        await exBtn.click();
        await page2.waitForTimeout(60);
        const r1 = page2.locator('[data-record-id="RCV-2612-001"]').first();
        if (await r1.count()) await r1.click();
        await waitForInspectorSettled(page2);
        const b2 = await getAnchorBox();
        const amt = page2.locator('[data-role="inspector"] [data-field="amount"]').first();
        if (await amt.count()) {
          await amt.fill('9999999');
          await page2.waitForTimeout(60);
        }
        const b3 = await getAnchorBox();
        maxClsDelta = Math.max(
          Math.abs(b1.hy - b0.hy), Math.abs(b1.hh - b0.hh), Math.abs(b1.ly - b0.ly),
          Math.abs(b2.hy - b0.hy), Math.abs(b2.hh - b0.hh), Math.abs(b2.ly - b0.ly),
          Math.abs(b3.hy - b0.hy), Math.abs(b3.hh - b0.hh), Math.abs(b3.ly - b0.ly)
        );
      }
    } catch {
      maxClsDelta = 999;
    }

    // Touch context test (390x844, pointer: coarse)
    let touchTargetPassRatio = 0;
    const touchCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      locale: 'ko-KR',
    });
    try {
      const tPage = await touchCtx.newPage();
      tPage.setDefaultTimeout(4500);
      attachNetworkTracker(tPage, externalRequests, pageErrors);
      await tPage.goto(targetUrl, { waitUntil: 'domcontentloaded' });
      await tPage.evaluate(() => document.fonts.ready);
      await tPage.waitForTimeout(120);
      await tPage.screenshot({ path: path.join(opts.outDir, '390-light.png') });
      const touchMetrics = await tPage.evaluate(() => {
        const els = Array.from(document.querySelectorAll('[data-mode], [data-action="filter-exception"], [data-role="search-input"], [data-record-id]')).filter((el) => {
          const cs = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return cs.display !== 'none' && r.width > 0 && r.height > 0;
        });
        const checked = els.slice(0, 12);
        const ok = checked.filter((el) => el.getBoundingClientRect().height >= 43.5).length;
        return { total: checked.length, ok };
      });
      touchTargetPassRatio = touchMetrics.total ? touchMetrics.ok / touchMetrics.total : 0;
    } finally {
      await touchCtx.close();
    }

    // Axis 3: Domain Workflows on clean reload of page2
    await page2.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    await page2.evaluate(() => document.fonts.ready);
    await page2.waitForTimeout(120);

    const domain = {
      helper32man: false,
      liveRem320: false,
      liveRem40: false,
      nonOptimisticLock: false,
      commitRemaining40: false,
      lineExceptionDelta: false,
      lineMatchConfirmed: false,
      refundBasisShown: false,
      refundApproveStep1: false,
      refundExecuteStep2: false,
      exceptionFilterWorks: false,
    };

    try {
      // Track 1: RCV-2612-001 split allocation
      const rcv1 = page2.locator('[data-record-id="RCV-2612-001"]').first();
      if (await rcv1.count()) {
        await rcv1.click();
        await waitForInspectorSettled(page2);
        const insp = page2.locator('[data-role="inspector"]');
        await chooseField(page2, insp.locator('[data-field="invoice"]').first(), 'INV-2612-101');
        await insp.locator('[data-field="amount"]').fill('320000');
        await page2.waitForTimeout(80);

        const helperTxt = await insp.locator('[data-role="amount-helper"]').first().innerText().catch(() => '');
        const remTxt1 = await insp.locator('[data-role="live-remaining"]').first().innerText().catch(() => '');
        domain.helper32man = helperTxt.includes('32만');
        domain.liveRem320 = remTxt1.includes('320,000');

        const addSplit = insp.locator('[data-action="add-split"]').first();
        if ((await addSplit.count()) && !(await insp.locator('[data-field="secondInvoice"]').isVisible().catch(() => false))) {
          await addSplit.click();
          await page2.waitForTimeout(60);
        }
        await chooseField(page2, insp.locator('[data-field="secondInvoice"]').first(), 'INV-2612-102');
        await insp.locator('[data-field="secondAmount"]').fill('280000');
        await page2.waitForTimeout(80);
        const remTxt2 = await insp.locator('[data-role="live-remaining"]').first().innerText().catch(() => '');
        domain.liveRem40 = remTxt2.includes('40,000');

        await insp.locator('[data-field="reason"]').fill('남매 수강료 분할 배분');
        const submitBtn = insp.locator('[data-action="submit-command"]').first();
        await submitBtn.click();
        await page2.waitForTimeout(25);
        domain.nonOptimisticLock = await submitBtn.isDisabled().catch(() => false);
        await page2.waitForTimeout(350);
        const rcv1TextAfter = await rcv1.innerText().catch(() => '');
        const inspTextAfter = await insp.innerText().catch(() => '');
        domain.commitRemaining40 = rcv1TextAfter.includes('40,000') || inspTextAfter.includes('40,000');
      }
    } catch {}

    try {
      // Track 2: PG / Terminal Settlement
      await page2.locator('[data-mode="line"]').first().click();
      await page2.waitForTimeout(100);
      const stl1 = page2.locator('[data-record-id="STL-2612-001"]').first();
      if (await stl1.count()) {
        const exAttr = await stl1.getAttribute('data-exception');
        const stl1Txt = await stl1.innerText();
        domain.lineExceptionDelta = exAttr === 'true' && (stl1Txt.includes('−3,200') || stl1Txt.includes('-3,200'));
      }
      const stl3 = page2.locator('[data-record-id="STL-2612-003"]').first();
      if (await stl3.count()) {
        await stl3.click();
        await waitForInspectorSettled(page2);
        const insp = page2.locator('[data-role="inspector"]');
        await chooseField(page2, insp.locator('[data-field="posting"]').first());
        await chooseField(page2, insp.locator('[data-field="bankReceipt"]').first(), 'RCV-2612-011');
        await insp.locator('[data-field="actual"]').fill('349200');
        await insp.locator('[data-field="reason"]').fill('토스 정산 원장 대조 완료');
        await insp.locator('[data-action="submit-command"]').first().click();
        await page2.waitForTimeout(350);
        const stl3Status = await stl3.getAttribute('data-status');
        const stl3Txt = await stl3.innerText();
        domain.lineMatchConfirmed = stl3Status === 'complete' || stl3Txt.includes('대사 완료');
      }
    } catch {}

    try {
      // Track 3: Refund Two-Step Approval & Execution
      await page2.locator('[data-mode="request"]').first().click();
      await page2.waitForTimeout(100);
      const ref1 = page2.locator('[data-record-id="REF-2612-001"]').first();
      if (await ref1.count()) {
        await ref1.click();
        await waitForInspectorSettled(page2);
        const insp = page2.locator('[data-role="inspector"]');
        const inspTxt = await insp.innerText();
        domain.refundBasisShown = inspTxt.includes('240,000') && (inspTxt.includes('2/3') || inspTxt.includes('240분') || inspTxt.includes('2026-12-07'));
        await chooseField(page2, insp.locator('[data-field="decision"]').first(), 'yes');
        await insp.locator('[data-field="reason"]').fill('기한 내 철회 기준 충족 승인');
        await insp.locator('[data-action="submit-command"]').first().click();
        await page2.waitForTimeout(350);
        const ref1Txt1 = await ref1.innerText();
        const ref1Status1 = await ref1.getAttribute('data-status');
        domain.refundApproveStep1 = ref1Txt1.includes('실행 대기') || ref1Status1 === 'pending';

        await insp.locator('[data-action="submit-command"]').first().click();
        await page2.waitForTimeout(350);
        const ref1Txt2 = await ref1.innerText();
        const ref1Status2 = await ref1.getAttribute('data-status');
        domain.refundExecuteStep2 = ref1Txt2.includes('환불 완료') || ref1Status2 === 'complete';

        const exFilter = page2.locator('[data-action="filter-exception"]').first();
        if (await exFilter.count()) {
          const countAll = await page2.locator('[data-record-id]:not([data-role="inspector"])').count();
          await exFilter.click();
          await page2.waitForTimeout(80);
          const countEx = await page2.locator('[data-record-id]:not([data-role="inspector"])').count();
          domain.exceptionFilterWorks = countEx > 0 && countEx < countAll;
        }
      }
    } catch {}

    // Axis 4: Keyboard, IME, Reduced Motion, Print (fresh page)
    await page2.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    await page2.evaluate(() => document.fonts.ready);
    await page2.waitForTimeout(120);

    const axis4 = {
      modeHotkeys: false,
      slashFocusSearch: false,
      keyboardRowNav: false,
      instantHighFreqDur: false,
      imeSafe: false,
      reducedMotionOk: false,
      printClean: false,
    };

    try {
      await page2.keyboard.press('2');
      await page2.waitForTimeout(40);
      const m2 = await page2.locator('[data-mode="line"]').first().getAttribute('aria-pressed') === 'true' ||
                 await page2.locator('[data-mode="line"]').first().getAttribute('aria-selected') === 'true';
      await page2.keyboard.press('3');
      await page2.waitForTimeout(40);
      const m3 = await page2.locator('[data-mode="request"]').first().getAttribute('aria-pressed') === 'true' ||
                 await page2.locator('[data-mode="request"]').first().getAttribute('aria-selected') === 'true';
      await page2.keyboard.press('1');
      await page2.waitForTimeout(40);
      const m1 = await page2.locator('[data-mode="receipt"]').first().getAttribute('aria-pressed') === 'true' ||
                 await page2.locator('[data-mode="receipt"]').first().getAttribute('aria-selected') === 'true';
      axis4.modeHotkeys = m2 && m3 && m1;

      await page2.keyboard.press('/');
      await page2.waitForTimeout(40);
      axis4.slashFocusSearch = await page2.evaluate(() => document.activeElement?.matches('[data-role="search-input"]') || false);

      // IME check in search box
      const searchEl = page2.locator('[data-role="search-input"]').first();
      const inspBeforeIme = await page2.evaluate(() => document.querySelector('[data-role="inspector"]')?.dataset.recordId || '');
      await searchEl.dispatchEvent('compositionstart');
      await searchEl.press('Enter');
      await page2.waitForTimeout(40);
      const inspDuringIme = await page2.evaluate(() => document.querySelector('[data-role="inspector"]')?.dataset.recordId || '');
      await searchEl.dispatchEvent('compositionend');
      axis4.imeSafe = inspBeforeIme === inspDuringIme;

      await searchEl.press('Escape');
      await page2.waitForTimeout(40);
      await page2.evaluate(() => (document.activeElement)?.blur?.());

      // j/ArrowDown navigation + Enter select
      await page2.keyboard.press('j');
      await page2.waitForTimeout(40);
      await page2.keyboard.press('j');
      await page2.waitForTimeout(40);
      await page2.keyboard.press('Enter');
      await waitForInspectorSettled(page2);
      const selectedAfterNav = await page2.evaluate(() => document.querySelector('[data-role="inspector"]')?.dataset.recordId || '');
      axis4.keyboardRowNav = Boolean(selectedAfterNav) && selectedAfterNav !== 'RCV-2612-001';

      // v3.0 informational checks: Drawer Esc return + Command Palette toggle
      if (lightDom.hasDrawerPresentation) {
        await page2.keyboard.press('Escape');
        await waitForInspectorSettled(page2);
        axis4.drawerEscReturn = await page2.evaluate(() => {
          const insp = document.querySelector('[data-role="inspector"]');
          const active = document.activeElement;
          return insp?.dataset.open === 'false' && Boolean(active?.closest('[data-record-id]'));
        });
      }
      if (lightDom.hasCommandPalette) {
        await page2.keyboard.press('Control+k');
        await page2.waitForTimeout(200);
        const opened = await page2.locator('[data-role="command-palette"]').first().isVisible().catch(() => false);
        await page2.keyboard.press('Escape');
        await page2.waitForTimeout(200);
        const closed = !(await page2.locator('[data-role="command-palette"]').first().isVisible().catch(() => false));
        axis4.commandPaletteWorks = opened && closed;
      }

      // High-freq row transition duration check (<= 0.02s on mode tabs & rows)
      axis4.instantHighFreqDur = await page2.evaluate(() => {
        const items = Array.from(document.querySelectorAll('[data-mode], [data-record-id]:not([data-role="inspector"])'));
        return items.length > 0 && items.every((el) => {
          const durs = getComputedStyle(el).transitionDuration.split(',').map((s) => parseFloat(s) || 0);
          return Math.max(...durs) <= 0.02;
        });
      });
    } catch {}

    // Reduced motion check
    try {
      await page2.emulateMedia({ reducedMotion: 'reduce' });
      await page2.waitForTimeout(60);
      axis4.reducedMotionOk = await page2.evaluate(() => {
        const els = Array.from(document.querySelectorAll('*')).slice(0, 120);
        return els.every((el) => {
          const td = Math.max(...getComputedStyle(el).transitionDuration.split(',').map((s) => parseFloat(s) || 0));
          const ad = Math.max(...getComputedStyle(el).animationDuration.split(',').map((s) => parseFloat(s) || 0));
          return td <= 0.02 && ad <= 0.02;
        });
      });
    } catch {}

    // Print check
    try {
      await page2.emulateMedia({ media: 'print', reducedMotion: 'no-preference' });
      await page2.setViewportSize({ width: 1240, height: 1754 });
      await page2.waitForTimeout(100);
      await page2.screenshot({ path: path.join(opts.outDir, 'print.png') });
      axis4.printClean = await page2.evaluate(() => {
        const overflowOk = document.documentElement.scrollWidth <= 1240;
        const hiddenInPrint = (el) => {
          let cur = el;
          while (cur && cur.nodeType === 1) {
            const cs = getComputedStyle(cur);
            if (cs.display === 'none' || cs.visibility === 'hidden') return true;
            cur = cur.parentElement;
          }
          const r = el.getBoundingClientRect();
          return r.width === 0 && r.height === 0;
        };
        const controls = Array.from(document.querySelectorAll('[data-action="submit-command"], [data-mode], [data-role="search-input"]'));
        const submitHidden = controls.length > 0 && controls.every(hiddenInPrint);
        return overflowOk && submitHidden;
      });
    } catch {}

    // =========================================================
    // Compute Hard Fail Gates & 80-pt Score
    // =========================================================
    const hasAtmo = lightDom.atmosphereElementCount > 0;
    const horizonCap = hasAtmo ? 1.8 : 0.25;
    const foreignCap = hasAtmo ? 0.45 : 0.25;

    const gates = {
      'GATE-1 Surface Anti-Inertia': {
        pass: lightDom.radiusViolations.length === 0 && lightDom.shadowViolations.length === 0 && lightDom.gradientViolations.length === 0,
        details: {
          radius: lightDom.radiusViolations,
          shadow: lightDom.shadowViolations,
          gradient: lightDom.gradientViolations,
        },
      },
      'GATE-2 Single-Signal & No Pastel': {
        pass: lightPixels.signalPixelPct >= 0.15 && lightPixels.signalPixelPct <= 10.0 &&
              lightPixels.foreignChromaticPct <= foreignCap &&
              lightPixels.horizonPixelPct <= horizonCap &&
              (lightPixels.signalPixelPct + lightPixels.horizonPixelPct) <= 10.0 &&
              lightDom.skyAperturePct <= 16.0 &&
              lightDom.foreignColorViolations.length === 0,
        details: {
          signalPixelPct: lightPixels.signalPixelPct,
          horizonPixelPct: lightPixels.horizonPixelPct,
          foreignChromaticPct: lightPixels.foreignChromaticPct,
          atmosphereElementCount: lightDom.atmosphereElementCount,
          skyAperturePct: lightDom.skyAperturePct,
          domForeignColors: lightDom.foreignColorViolations,
        },
      },
      'GATE-3 Anti-Admin Shell': {
        pass: !lightDom.adminShellDetected,
        details: { adminShellDetected: lightDom.adminShellDetected, hasLeftNavSidebar: lightDom.hasLeftNavSidebar },
      },
      'GATE-4 Offline & No Fake Telemetry / SF': {
        pass: externalRequests.length === 0 && lightDom.sfMatches.length === 0 && lightDom.telemetrySvgs >= 1,
        details: {
          externalRequests: externalRequests.slice(0, 6),
          sfMatches: lightDom.sfMatches,
          telemetrySvgs: lightDom.telemetrySvgs,
        },
      },
      'GATE-5 Ledger Safety Invariants': {
        pass: gate5.emptyStateClearsInspector && gate5.hoverDoesNotOverwrite && gate5.unsavedDraftGuard && gate5.overAllocationBlocked,
        details: gate5,
      },
    };

    const allGatesPass = Object.values(gates).every((g) => g.pass);

    // Axis 1 (20 pts)
    const wcagLightPts = lightDom.wcagFailures.length === 0 ? 4 : lightDom.wcagFailures.length <= 2 ? 2 : 0;
    const wcagDarkPts = darkToggleWorked ? (darkDom.wcagFailures.length === 0 ? 4 : darkDom.wcagFailures.length <= 2 ? 2 : 0) : 0;
    const tabularPts = lightDom.numericTotal >= 10 ? Number((4 * (lightDom.tabularPass / lightDom.numericTotal)).toFixed(2)) : 0;
    const transPts = lightDom.transitionAllViolations.length === 0 ? 3 : 0;
    const signalSweet = lightPixels.signalPixelPct >= 0.3 && lightPixels.signalPixelPct <= 8.0 ? 3 : (lightPixels.signalPixelPct >= 0.15 && lightPixels.signalPixelPct <= 10.0 ? 1.5 : 0);
    const hasApprovedSans = lightDom.loadedFonts.some((f) => /IBM Plex Sans KR|Pretendard/i.test(f));
    const hasApprovedMono = lightDom.loadedFonts.some((f) => /JetBrains Mono|IBM Plex Mono|Geist Mono|Fragment Mono/i.test(f));
    const fontPts = (hasApprovedSans ? 1 : 0) + (hasApprovedMono ? 1 : 0);
    const axis1Score = Number((wcagLightPts + wcagDarkPts + tabularPts + transPts + signalSweet + fontPts).toFixed(2));

    // Axis 2 (20 pts)
    const overflowPts = Number((Object.values(overflowResults).filter((r) => r.pass).length * 1.2).toFixed(2));
    const densityPts = (lightDom.visibleRecordCount >= 10 ? 3 : lightDom.visibleRecordCount >= 8 ? 2 : 0) +
                       (lightPixels.canvasBreathingPct >= 30 ? 2 : lightPixels.canvasBreathingPct >= 18 ? 1 : 0);
    const clsPts = maxClsDelta <= 1.5 ? 5 : maxClsDelta <= 4.0 ? 2.5 : 0;
    const touchPts = Number((4 * touchTargetPassRatio).toFixed(2));
    const axis2Score = Number((overflowPts + densityPts + clsPts + touchPts).toFixed(2));

    // Axis 3 (20 pts)
    const axis3Score =
      (domain.helper32man ? 2 : 0) +
      (domain.liveRem320 ? 1 : 0) +
      (domain.liveRem40 ? 2 : 0) +
      (domain.nonOptimisticLock ? 1 : 0) +
      (domain.commitRemaining40 ? 2 : 0) +
      (domain.lineExceptionDelta ? 2 : 0) +
      (domain.lineMatchConfirmed ? 4 : 0) +
      (domain.refundBasisShown ? 2 : 0) +
      (domain.refundApproveStep1 ? 2 : 0) +
      (domain.refundExecuteStep2 ? 1 : 0) +
      (domain.exceptionFilterWorks ? 1 : 0);

    // Axis 4 (20 pts)
    const axis4Score =
      (axis4.modeHotkeys ? 2 : 0) +
      (axis4.slashFocusSearch ? 2 : 0) +
      (axis4.keyboardRowNav ? 2 : 0) +
      (axis4.instantHighFreqDur ? 2 : 0) +
      (axis4.imeSafe ? 4 : 0) +
      (axis4.reducedMotionOk ? 4 : 0) +
      (axis4.printClean ? 4 : 0);

    const totalAutoScore = Number((axis1Score + axis2Score + axis3Score + axis4Score).toFixed(2));

    const report = {
      target: opts.targetRel,
      signal: opts.signal,
      allGatesPass,
      autoScore: totalAutoScore,
      maxAutoScore: 80,
      gates,
      axes: {
        axis1_visual_contrast_typo: { score: axis1Score, max: 20, lightWcagFailures: lightDom.wcagFailures, darkWcagFailures: darkDom.wcagFailures, darkToggleWorked, lightPixels, darkPixels, loadedFonts: lightDom.loadedFonts, numericTotal: lightDom.numericTotal, tabularPass: lightDom.tabularPass, transitionAllViolations: lightDom.transitionAllViolations },
        axis2_density_responsive_cls: { score: axis2Score, max: 20, overflowResults, visibleRecordCount: lightDom.visibleRecordCount, canvasBreathingPct: lightPixels.canvasBreathingPct, maxClsDelta, touchTargetPassRatio },
        axis3_domain_reconciliation: { score: axis3Score, max: 20, ...domain },
        axis4_keyboard_motion_ime_print: { score: axis4Score, max: 20, ...axis4 },
      },
      layeredArchitecture: {
        hasDrawerPresentation: lightDom.hasDrawerPresentation,
        hasCommandPalette: lightDom.hasCommandPalette,
        hasKstSkyBar: lightDom.hasKstSkyBar,
        hasSortControls: lightDom.hasSortControls,
        hasBulkControls: lightDom.hasBulkControls,
        hasZeroSfLabels: lightDom.hasZeroSfLabels,
        nativeSelectCount: lightDom.nativeSelectCount,
      },
      pageErrors,
      screenshots: {
        light1440: lightShotPath,
        dark1440: darkShotPath,
        mobile390: path.join(opts.outDir, '390-light.png'),
        print: path.join(opts.outDir, 'print.png'),
      },
    };

    const reportPath = path.join(opts.outDir, 'eval-report.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');

    console.log(`\n=== RECONCILIATION EVAL :: ${opts.targetRel} (${opts.signal}) ===`);
    for (const [k, g] of Object.entries(gates)) {
      console.log(`  [${g.pass ? 'PASS' : 'FAIL'}] ${k}`);
    }
    console.log(`\n  Axis 1 (Visual / Contrast / Typo)    : ${axis1Score.toFixed(1)} / 20`);
    console.log(`  Axis 2 (Density / Responsive / CLS)  : ${axis2Score.toFixed(1)} / 20`);
    console.log(`  Axis 3 (Reconciliation Workflows)    : ${axis3Score.toFixed(1)} / 20`);
    console.log(`  Axis 4 (Keyboard / Motion / IME/Prt) : ${axis4Score.toFixed(1)} / 20`);
    console.log(`  ------------------------------------------------------`);
    console.log(`  AUTO SCORE                           : ${totalAutoScore.toFixed(1)} / 80`);
    console.log(`  HARD GATES                           : ${allGatesPass ? 'ALL PASS' : 'FAILED'}`);
    console.log(`  REPORT                               : ${reportPath}\n`);

    process.exitCode = allGatesPass ? 0 : 1;
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('Eval harness error:', err);
  process.exit(1);
});
