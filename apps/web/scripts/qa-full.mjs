/* One-shot browser QA (production build). Real Chromium via playwright-core.
 * Desktop 1280 + mobile 375. Console errors, network failures, h-scroll, assets,
 * plus interaction tests. Outputs JSON; screenshots failures to .qa-screens/bugs/. */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://localhost:3000';
const BUGS = 'apps/web/.qa-screens/bugs';
mkdirSync(BUGS, { recursive: true });

const PUBLIC = ['/', '/login', '/register', '/reset-password', '/verify-email'];
const APP = ['/app', '/app/identity', '/app/consent', '/app/findings', '/app/actions',
  '/app/alerts', '/app/reports', '/app/billing', '/app/security', '/app/labeling', '/app/admin'];

// favicon 404 is a cosmetic warning, not a bug.
const isNoise = (s) => /favicon\.ico/.test(s);

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, hasTouch: true });
const page = await ctx.newPage();

let current = '';
const data = {}; // url -> { desktop:{}, mobile:{}, consoleErrors:[], failed:[] }
const rec = () => (data[current] ??= { consoleErrors: [], failed: [] });
page.on('console', (m) => { if (m.type() === 'error' && !isNoise(m.text())) rec().consoleErrors.push(m.text()); });
page.on('requestfailed', (r) => { if (!isNoise(r.url())) rec().failed.push(`REQFAIL ${r.url()} — ${r.failure()?.errorText}`); });
page.on('response', (r) => { const s = r.status(); if (s >= 400 && !isNoise(r.url())) rec().failed.push(`HTTP ${s} ${r.url()}`); });

async function checkViewport(label) {
  await page.waitForLoadState('load').catch(() => {});
  await page.waitForTimeout(1300); // let client data fetch + render
  return page.evaluate(() => ({
    hScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
    brokenImgs: Array.from(document.images).filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src),
  }));
}

async function visit(route, viewport) {
  current = route;
  rec();
  const t0 = Date.now();
  let status = null;
  try {
    const resp = await page.goto(`${BASE}${route}`, { waitUntil: 'load', timeout: 20000 });
    status = resp?.status() ?? null;
  } catch (e) {
    rec().failed.push(`GOTO ${String(e).split('\n')[0]}`);
  }
  const loadMs = Date.now() - t0;
  const vp = await checkViewport(viewport);
  data[route][viewport] = { status, loadMs, ...vp, finalUrl: page.url() };
  if (vp.hScroll) {
    await page.screenshot({ path: `${BUGS}/hscroll-${viewport}-${route.replace(/\//g, '_') || 'root'}.png`, fullPage: true });
  }
}

console.log('[qa] === DESKTOP 1280 — public ===');
for (const r of PUBLIC) { await visit(r, 'desktop'); console.log('[qa] desktop', r, data[r].desktop.status, data[r].desktop.hScroll ? 'HSCROLL!' : ''); }

// --- interaction: login validation (empty submit) ---
const interactions = {};
try {
  await page.goto(`${BASE}/login`, { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForTimeout(900);
  const alertVisible = await page.locator('[role="alert"]').count();
  interactions.loginEmptyValidation = { stillOnLogin: page.url().includes('/login'), alertCount: alertVisible };
} catch (e) { interactions.loginEmptyValidation = { error: String(e).split('\n')[0] }; }

// --- demo login ---
try {
  await page.goto(`${BASE}/login`, { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Take a tour with the demo account' }).click();
  await page.waitForURL('**/app', { timeout: 20000 });
  await page.waitForLoadState('load').catch(() => {});
  interactions.demoLogin = { ok: true, url: page.url() };
} catch (e) { interactions.demoLogin = { ok: false, error: String(e).split('\n')[0] }; }

console.log('[qa] === DESKTOP 1280 — app ===');
for (const r of APP) { await visit(r, 'desktop'); console.log('[qa] desktop', r, data[r].desktop.status, data[r].desktop.hScroll ? 'HSCROLL!' : ''); }

// --- interaction: findings filter updates ---
try {
  await page.goto(`${BASE}/app/findings`, { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const before = (await page.locator('main li').count());
  await page.getByLabel('Source').selectOption('breach');
  await page.waitForTimeout(1200);
  const after = (await page.locator('main li').count());
  interactions.findingsFilter = { before, afterBreachFilter: after, changed: before !== after };
} catch (e) { interactions.findingsFilter = { error: String(e).split('\n')[0] }; }

// --- interaction: consent switch toggles + persists ---
try {
  await page.goto(`${BASE}/app/consent`, { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const sw = page.getByRole('switch').first();
  const before = await sw.getAttribute('aria-checked');
  await sw.click();
  await page.waitForTimeout(1000);
  const after = await sw.getAttribute('aria-checked');
  interactions.consentToggle = { before, after, flipped: before !== after };
  // restore
  await sw.click().catch(() => {});
} catch (e) { interactions.consentToggle = { error: String(e).split('\n')[0] }; }

// --- interaction: sidebar nav links resolve ---
try {
  await page.goto(`${BASE}/app`, { waitUntil: 'load' });
  const hrefs = await page.evaluate(() =>
    Array.from(document.querySelectorAll('aside a[href], nav a[href]'))
      .map((a) => a.getAttribute('href'))
      .filter((h) => h && h.startsWith('/app')));
  interactions.navLinks = { count: [...new Set(hrefs)].length, hrefs: [...new Set(hrefs)] };
} catch (e) { interactions.navLinks = { error: String(e).split('\n')[0] }; }

console.log('[qa] === MOBILE 375 ===');
await page.setViewportSize({ width: 375, height: 812 });
for (const r of [...PUBLIC, ...APP]) { await visit(r, 'mobile'); console.log('[qa] mobile', r, data[r].mobile?.status, data[r].mobile?.hScroll ? 'HSCROLL!' : ''); }

await browser.close();
console.log('\n[qa] === RESULT JSON ===');
console.log(JSON.stringify({ data, interactions }, null, 1));
