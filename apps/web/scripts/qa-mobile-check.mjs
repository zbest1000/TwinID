import { chromium } from 'playwright-core';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true });
const page = await ctx.newPage();
await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: 'Take a tour with the demo account' }).click();
await page.waitForURL('**/app', { timeout: 20000 });
for (const path of ['/app', '/app/findings', '/app/identity', '/app/consent', '/app/actions', '/app/alerts', '/app/reports', '/app/billing', '/app/security', '/app/labeling', '/app/admin']) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  const r = await page.evaluate(() => {
    const docW = document.documentElement.clientWidth;
    const offenders = [];
    document.querySelectorAll('*').forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.right > docW + 1 && rect.width > 0) {
        offenders.push({ tag: el.tagName, cls: (el.className || '').toString().slice(0, 50), right: Math.round(rect.right) });
      }
    });
    return { scrollW: document.documentElement.scrollWidth, clientW: docW, overflow: document.documentElement.scrollWidth > docW + 1, top3: offenders.slice(0, 3) };
  });
  console.log(path, r.overflow ? `OVERFLOW ${r.scrollW}>${r.clientW}` : 'ok', r.overflow ? JSON.stringify(r.top3) : '');
}
await browser.close();
