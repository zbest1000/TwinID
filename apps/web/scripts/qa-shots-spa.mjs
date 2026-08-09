/* Clean desktop screenshots of every app page via realistic SPA navigation
 * (clicks sidebar links — one /auth/me, stays under the 100/min rate limit). */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://localhost:3000';
const OUT = 'apps/web/.qa-screens/suite';
mkdirSync(OUT, { recursive: true });

const NAV = [
  ['dashboard', 'Dashboard'],
  ['identity', 'Identity'],
  ['consent', 'Consent'],
  ['findings', 'Findings'],
  ['actions', 'Actions'],
  ['alerts', 'Alerts'],
  ['reports', 'Reports'],
  ['billing', 'Billing'],
  ['security', 'Security'],
  ['labeling', 'Labeling'],
  ['admin', 'Admin'],
];

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: 'Take a tour with the demo account' }).click();
await page.waitForURL('**/app', { timeout: 20000 });
await page.waitForTimeout(1200);

for (const [name, label] of NAV) {
  // SPA navigate via the sidebar link (desktop <aside>), no full reload.
  await page.locator('aside').getByRole('link', { name: label, exact: true }).first().click();
  await page.waitForTimeout(1400);
  await page.screenshot({ path: `${OUT}/clean-${name}.png` });
  console.log('[qa] shot clean-' + name, page.url());
}
await browser.close();
console.log('[qa] done');
