import { chromium } from 'playwright-core';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = 'http://localhost:3000';
const OUT = 'apps/web/.qa-screens';
const log = (...a) => console.log('[qa]', ...a);

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();

await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: 'Take a tour with the demo account' }).click();
await page.waitForURL('**/app', { timeout: 20000 });
await page.waitForLoadState('networkidle').catch(() => {});

// Fresh full reload of the dashboard (session now established).
await page.goto(`${BASE}/app`, { waitUntil: 'networkidle' });
await page.waitForTimeout(1800);
await page.screenshot({ path: `${OUT}/02b-dashboard-fresh.png` });
log('shot 02b-dashboard-fresh');
const dash = await page.evaluate(() => ({
  h1: document.querySelector('h1')?.textContent,
  score: document.querySelector('[role="img"]')?.getAttribute('aria-label'),
}));
log('dashboard:', JSON.stringify(dash));

// Findings close-up (viewport only, not fullPage) to inspect badges + select chevron.
await page.goto(`${BASE}/app/findings`, { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/03b-findings-top.png` }); // viewport only
log('shot 03b-findings-top');

await browser.close();
log('done');
