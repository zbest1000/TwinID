/**
 * Dev-only: screenshot the app as the seeded demo account using the installed Edge
 * (Playwright, no browser download). Run with API + web up and after `seed:demo`.
 */
import 'dotenv/config';
import { chromium } from 'playwright-core';
import { DEMO_EMAIL, DEMO_PASSWORD } from './seed-demo.js';

const API = process.env.SHOTS_API ?? 'http://localhost:4000';
const WEB = process.env.SHOTS_WEB ?? 'http://localhost:3000';
const OUT = process.env.SHOTS_DIR ?? 'C:/Users/Automation/Documents/Automation/Claude/TwinID/.remember/tmp/shots';

async function main() {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: DEMO_EMAIL, password: DEMO_PASSWORD }),
  });
  if (!res.ok) throw new Error(`demo login failed (${res.status}): ${await res.text()}`);
  const setCookie = res.headers.getSetCookie?.()[0] ?? res.headers.get('set-cookie') ?? '';
  const token = /twinid_session=([^;]+)/.exec(setCookie)?.[1];
  if (!token) throw new Error('no session cookie from demo login');

  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 1400 } });
  await context.addCookies([
    { name: 'twinid_session', value: token, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' },
  ]);
  const page = await context.newPage();

  const pages: Array<{ name: string; path: string; fullPage: boolean }> = [
    { name: 'app-dashboard', path: '/app', fullPage: true },
    { name: 'app-findings', path: '/app/findings', fullPage: false }, // many items — viewport only
    { name: 'app-actions', path: '/app/actions', fullPage: false },
    { name: 'app-identity', path: '/app/identity', fullPage: true },
    { name: 'app-consent', path: '/app/consent', fullPage: true },
    { name: 'app-alerts', path: '/app/alerts', fullPage: true },
    { name: 'app-reports', path: '/app/reports', fullPage: true },
    { name: 'app-billing', path: '/app/billing', fullPage: true },
    { name: 'app-admin', path: '/app/admin', fullPage: true },
    { name: 'app-labeling', path: '/app/labeling', fullPage: false },
    { name: 'app-security', path: '/app/security', fullPage: true },
  ];
  for (const p of pages) {
    await page.goto(`${WEB}${p.path}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${OUT}/${p.name}.png`, fullPage: p.fullPage });
    console.log(`shot: ${p.name}`);
  }

  await browser.close();
  console.log('done');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
