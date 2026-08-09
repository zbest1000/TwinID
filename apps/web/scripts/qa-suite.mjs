/* Comprehensive UI test: every page at desktop (1440) + mobile (375). Captures
 * HTTP status, load time, console errors, failed requests, horizontal scroll,
 * broken images, plus interaction tests. Writes report.json + screenshots. */
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://localhost:3000';
const OUT = 'apps/web/.qa-screens/suite';
mkdirSync(OUT, { recursive: true });

const PUBLIC = [
  ['landing', '/'],
  ['login', '/login'],
  ['register', '/register'],
  ['reset-password', '/reset-password'],
  ['verify-email', '/verify-email'],
];
const APP = [
  ['dashboard', '/app'],
  ['identity', '/app/identity'],
  ['consent', '/app/consent'],
  ['findings', '/app/findings'],
  ['actions', '/app/actions'],
  ['alerts', '/app/alerts'],
  ['reports', '/app/reports'],
  ['billing', '/app/billing'],
  ['security', '/app/security'],
  ['labeling', '/app/labeling'],
  ['admin', '/app/admin'],
];
const isNoise = (s) => /favicon\.ico|__nextjs|_next\/static\/.*\.hot-update/.test(s);

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true });
const page = await ctx.newPage();
let current = '';
const data = {};
const rec = () => (data[current] ??= { consoleErrors: [], failed: [] });
page.on('console', (m) => { if (m.type() === 'error' && !isNoise(m.text())) rec().consoleErrors.push(m.text().slice(0, 200)); });
page.on('requestfailed', (r) => { if (!isNoise(r.url())) rec().failed.push(`REQFAIL ${r.url().replace(BASE, '')}`); });
page.on('response', (r) => { const s = r.status(); if (s >= 400 && !isNoise(r.url())) rec().failed.push(`HTTP ${s} ${r.url().replace(BASE, '')}`); });

async function vp() {
  await page.waitForLoadState('load').catch(() => {});
  await page.waitForTimeout(1100);
  return page.evaluate(() => ({
    hScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    scrollW: document.documentElement.scrollWidth,
    brokenImgs: Array.from(document.images).filter((i) => i.complete && i.naturalWidth === 0).length,
  }));
}
async function visit(name, route, mode) {
  current = `${name}`;
  rec();
  const t0 = Date.now();
  let status = null;
  try { status = (await page.goto(`${BASE}${route}`, { waitUntil: 'load', timeout: 25000 }))?.status() ?? null; }
  catch (e) { rec().failed.push(`GOTO ${String(e).split('\n')[0].slice(0, 80)}`); }
  const v = await vp();
  data[name][mode] = { status, loadMs: Date.now() - t0, ...v };
  await page.screenshot({ path: `${OUT}/${mode}-${name}.png`, fullPage: mode === 'mobile' }).catch(() => {});
}

const log = (...a) => console.log('[qa]', ...a);

log('DESKTOP 1440 — public');
for (const [n, r] of PUBLIC) { await visit(n, r, 'desktop'); }

const interactions = {};
try {
  await page.goto(`${BASE}/login`, { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForTimeout(800);
  interactions.loginEmptyValidation = { stillOnLogin: page.url().includes('/login'), alert: await page.locator('[role="alert"]').count() };
} catch (e) { interactions.loginEmptyValidation = { error: String(e).split('\n')[0] }; }

try {
  await page.goto(`${BASE}/login`, { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Take a tour with the demo account' }).click();
  await page.waitForURL('**/app', { timeout: 20000 });
  await page.waitForLoadState('load').catch(() => {});
  interactions.demoLogin = { ok: true };
} catch (e) { interactions.demoLogin = { ok: false, error: String(e).split('\n')[0] }; }

log('DESKTOP 1440 — app');
for (const [n, r] of APP) { await visit(n, r, 'desktop'); }

try {
  await page.goto(`${BASE}/app/findings`, { waitUntil: 'load' });
  await page.waitForTimeout(1100);
  const before = await page.locator('main li').count();
  await page.getByLabel('Source').selectOption('breach');
  await page.waitForTimeout(1100);
  interactions.findingsFilter = { before, afterBreach: await page.locator('main li').count() };
} catch (e) { interactions.findingsFilter = { error: String(e).split('\n')[0] }; }

try {
  await page.goto(`${BASE}/app/consent`, { waitUntil: 'load' });
  await page.waitForTimeout(1000);
  const sw = page.getByRole('switch').first();
  const b = await sw.getAttribute('aria-checked');
  await sw.click();
  await page.waitForTimeout(900);
  interactions.consentToggle = { before: b, after: await sw.getAttribute('aria-checked') };
  await sw.click().catch(() => {});
} catch (e) { interactions.consentToggle = { error: String(e).split('\n')[0] }; }

try {
  await page.goto(`${BASE}/app`, { waitUntil: 'load' });
  const links = await page.evaluate(() => [...new Set(Array.from(document.querySelectorAll('aside a[href]')).map((a) => a.getAttribute('href')))]);
  interactions.navLinks = links;
} catch (e) { interactions.navLinks = { error: String(e).split('\n')[0] }; }

log('MOBILE 375');
await page.setViewportSize({ width: 375, height: 812 });
for (const [n, r] of [...PUBLIC, ...APP]) { await visit(n, r, 'mobile'); }

await browser.close();
writeFileSync(`${OUT}/report.json`, JSON.stringify({ data, interactions }, null, 1));

// console summary
const bugs = [];
for (const [name, d] of Object.entries(data)) {
  if (d.consoleErrors?.length) bugs.push(`${name}: ${d.consoleErrors.length} console error(s)`);
  if (d.failed?.length) bugs.push(`${name}: ${d.failed.length} failed req(s) — ${d.failed[0]}`);
  if (d.desktop?.hScroll) bugs.push(`${name}: desktop h-scroll`);
  if (d.mobile?.hScroll) bugs.push(`${name}: mobile h-scroll`);
  if (d.desktop?.brokenImgs) bugs.push(`${name}: ${d.desktop.brokenImgs} broken img(s)`);
  if ((d.desktop?.status ?? 200) >= 400) bugs.push(`${name}: HTTP ${d.desktop.status}`);
}
log('PAGES:', Object.keys(data).length, '| ISSUES:', bugs.length);
bugs.forEach((b) => log(' -', b));
log('interactions:', JSON.stringify(interactions));
log('report:', `${OUT}/report.json`);
