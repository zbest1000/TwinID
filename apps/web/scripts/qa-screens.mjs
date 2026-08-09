/* Visual QA: drive the system Chrome via playwright-core, log in as the demo
 * account, and screenshot every page (desktop + mobile drawer). Run while the web
 * dev server (:3000) and API (:4100) are up. Outputs to apps/web/.qa-screens/. */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = 'http://localhost:3000';
const OUT = 'apps/web/.qa-screens';
mkdirSync(OUT, { recursive: true });

const desktop = [
  ['03-findings', '/app/findings'],
  ['04-consent', '/app/consent'],
  ['05-identity', '/app/identity'],
  ['06-actions', '/app/actions'],
  ['07-reports', '/app/reports'],
  ['08-billing', '/app/billing'],
  ['09-admin', '/app/admin'],
  ['10-labeling', '/app/labeling'],
];

const log = (...a) => console.log('[qa]', ...a);

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));

async function shot(name) {
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  log('shot', name);
}

// Public pages
await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await shot('00-landing');
const font = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
log('body font-family =', font);

await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
await shot('01-login');

// Demo login
let loggedIn = false;
try {
  await page.getByRole('button', { name: 'Take a tour with the demo account' }).click();
  await page.waitForURL('**/app', { timeout: 20000 });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  loggedIn = true;
  log('login OK -> /app');
} catch (e) {
  log('LOGIN FAILED:', String(e).split('\n')[0]);
  await shot('01b-login-failed');
}

if (loggedIn) {
  await shot('02-dashboard');
  for (const [name, path] of desktop) {
    try {
      await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle', timeout: 20000 });
      await shot(name);
    } catch (e) {
      log('FAIL', path, String(e).split('\n')[0]);
    }
  }

  // Mobile + drawer
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE}/app`, { waitUntil: 'networkidle' });
  await page.screenshot({ path: `${OUT}/11-mobile-dashboard.png` });
  log('shot 11-mobile-dashboard');
  try {
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/12-mobile-drawer.png` });
    log('shot 12-mobile-drawer');
    // verify focus moved into the drawer (focus-trap claim)
    const active = await page.evaluate(() => {
      const el = document.activeElement;
      const dlg = document.querySelector('[role="dialog"]');
      return { tag: el?.tagName, inDialog: dlg ? dlg.contains(el) : false };
    });
    log('drawer activeElement =', JSON.stringify(active));
  } catch (e) {
    log('drawer FAIL', String(e).split('\n')[0]);
  }
}

log('console/page errors:', errors.length ? JSON.stringify(errors.slice(0, 8)) : 'none');
await browser.close();
log('done');
