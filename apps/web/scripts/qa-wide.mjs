/* Multi-width visual QA after the wide-layout + larger-type pass. */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = 'http://localhost:3000';
const OUT = 'apps/web/.qa-screens/wide';
mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log('[qa]', ...a);

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();

await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: 'Take a tour with the demo account' }).click();
await page.waitForURL('**/app', { timeout: 20000 });
await page.waitForLoadState('networkidle').catch(() => {});

const widths = [1440, 1920, 768];
const pages = [
  ['dashboard', '/app'],
  ['findings', '/app/findings'],
  ['admin', '/app/admin'],
];
for (const w of widths) {
  await page.setViewportSize({ width: w, height: 940 });
  for (const [name, path] of pages) {
    await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' }).catch(() => {});
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}/${w}-${name}.png` }); // viewport only
    log('shot', `${w}-${name}`);
  }
}
// Report the actual content width vs viewport at 1920 (how much screen is used).
await page.setViewportSize({ width: 1920, height: 940 });
await page.goto(`${BASE}/app/findings`, { waitUntil: 'networkidle' });
const widthInfo = await page.evaluate(() => {
  const main = document.querySelector('main > div');
  return { container: main?.getBoundingClientRect().width, viewport: window.innerWidth };
});
log('at 1920 -> container width:', JSON.stringify(widthInfo));
const font = await page.evaluate(() => ({
  rootPx: getComputedStyle(document.documentElement).fontSize,
  h1: getComputedStyle(document.querySelector('h1')).fontSize,
}));
log('font sizes:', JSON.stringify(font));
await browser.close();
log('done');
