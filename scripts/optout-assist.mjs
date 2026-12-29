#!/usr/bin/env node
// Assisted opt-out helper. Runs on YOUR computer, in a browser window you can see.
//
//   node scripts/optout-assist.mjs <plan.json>              work through every broker in the plan
//   node scripts/optout-assist.mjs <plan.json> --only Name  just the brokers whose name contains "Name"
//   node scripts/optout-assist.mjs --self-test              check the form filler against the stand-in forms
//
// It uses Edge or Chrome if installed. Set TWINID_BROWSER_PATH to use another browser program.
//
// Get the plan from TwinID: Actions → "Assisted opt-out" (GET /actions/assist-plan). It holds
// your name, email, city and listing links, so keep it out of shared folders; .local/ is ignored
// by git.
//
// What it does: opens each broker's opt-out form, types your details into the fields it
// recognises from their labels, and outlines them. What it never does: click, submit, tick a
// box, or touch a CAPTCHA. You check the form and send it yourself.

import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import readline from 'node:readline/promises';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tools = join(root, 'tools', 'local-native');
const args = process.argv.slice(2);
const selfTest = args.includes('--self-test');
const onlyAt = args.indexOf('--only');
const only = onlyAt >= 0 ? (args[onlyAt + 1] ?? '').toLowerCase() : '';
const planPath = args.find((a, i) => !a.startsWith('--') && i !== onlyAt + 1);

// ── Browser library: an installed copy, else playwright-core into tools/local-native ──────────
async function loadPlaywright() {
  const tryLoad = (from) => {
    const req = createRequire(from);
    for (const name of ['playwright-core', 'playwright']) {
      try {
        return req(name);
      } catch {
        /* try the next one */
      }
    }
    return null;
  };
  let pw = tryLoad(join(tools, 'package.json')) ?? tryLoad(import.meta.url);
  if (!pw) {
    for (const dir of (process.env.NODE_PATH ?? '').split(/[:;]/).filter(Boolean)) {
      pw = tryLoad(join(dir, 'x.js'));
      if (pw) break;
    }
  }
  if (!pw) {
    console.log('Installing the browser driver (playwright-core) into tools/local-native …');
    mkdirSync(tools, { recursive: true });
    if (!existsSync(join(tools, 'package.json'))) writeFileSync(join(tools, 'package.json'), '{"private":true}\n');
    const r = spawnSync('npm', ['install', '--no-audit', '--no-fund', 'playwright-core@1'], {
      cwd: tools,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    if (r.status !== 0) throw new Error('Could not install playwright-core.');
    pw = tryLoad(join(tools, 'package.json'));
  }
  if (!pw) throw new Error('playwright-core is not available.');
  return pw;
}

/**
 * A browser already on the machine (Edge, then Chrome), else the driver's bundled one.
 * TWINID_BROWSER_PATH points at a specific browser program instead.
 */
async function launch(pw, headless) {
  const errors = [];
  const tries = process.env.TWINID_BROWSER_PATH
    ? [{ executablePath: process.env.TWINID_BROWSER_PATH }]
    : [{ channel: 'msedge' }, { channel: 'chrome' }, {}];
  for (const opt of tries) {
    try {
      return await pw.chromium.launch({ headless, ...opt });
    } catch (e) {
      errors.push(`${opt.channel ?? opt.executablePath ?? 'bundled chromium'}: ${String(e.message).split('\n')[0]}`);
    }
  }
  throw new Error(`No browser could be opened.\n  ${errors.join('\n  ')}`);
}

// ── Field recognition: the rules come from the plan (apps/api …/removal/optout-assist.ts) ─────
function matcher(plan) {
  const skipTypes = new Set(plan.skip.types);
  const skipText = new RegExp(plan.skip.text, 'i');
  const rules = plan.rules.map((r) => ({ ...r, re: new RegExp(r.pattern, 'i') }));
  return (field) => {
    const type = (field.type || '').toLowerCase();
    if (skipTypes.has(type) || skipText.test(field.text)) return null;
    for (const r of rules) if (r.types?.includes(type)) return r.key;
    for (const r of rules) if (r.re.test(field.text)) return r.key;
    return null;
  };
}

/** Empty, visible form fields on the page, each tagged so it can be filled by index. */
async function describeFields(page) {
  return page.evaluate(() => {
    const out = [];
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
    };
    let i = 0;
    for (const el of document.querySelectorAll('input, textarea, select')) {
      if (el.disabled || el.readOnly || !visible(el)) continue;
      const tag = el.tagName.toLowerCase();
      if (tag !== 'select' && el.value) continue; // never overwrite what is already there
      if (tag === 'select' && el.selectedIndex > 0) continue;
      const labels = [...(el.labels ?? [])].map((l) => l.textContent ?? '');
      const by = (el.getAttribute('aria-labelledby') ?? '')
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? '');
      const text = [...labels, ...by, el.getAttribute('aria-label'), el.getAttribute('placeholder'), el.name, el.id]
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      el.setAttribute('data-twinid-field', String(i));
      out.push({ index: i, tag, type: el.getAttribute('type') ?? '', text });
      i += 1;
    }
    return out;
  });
}

/** Type the user's values into recognised fields. Returns what was filled. Clicks nothing. */
async function fillPage(page, match, values) {
  let fields;
  try {
    fields = await describeFields(page);
  } catch {
    return []; // the page navigated away mid-read; the next load event fills it
  }
  const filled = [];
  for (const f of fields) {
    const key = match(f);
    const value = key ? values[key] : undefined;
    if (!value) continue;
    const loc = page.locator(`[data-twinid-field="${f.index}"]`);
    try {
      if (f.tag === 'select') {
        const done = await loc.evaluate((el, v) => {
          const want = v.trim().toUpperCase();
          const opt = [...el.options].find((o) => o.value.trim().toUpperCase() === want || o.text.trim().toUpperCase() === want);
          if (!opt) return false;
          el.value = opt.value;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        }, value);
        if (!done) continue;
      } else {
        await loc.fill(value, { timeout: 3000 });
      }
      await loc.evaluate((el) => {
        el.style.outline = '2px solid #2bb5a6';
        el.style.outlineOffset = '1px';
      });
      filled.push({ key, label: f.text.slice(0, 60) });
    } catch {
      /* a field that cannot be typed into is left for the user */
    }
  }
  return filled;
}

// ── Self-test: the filler against stand-in forms, headless, nothing leaves the machine ────────
async function runSelfTest(pw) {
  const plan = JSON.parse(readFileSync(join(root, 'scripts', 'fixtures', 'optout-plan.sample.json'), 'utf8'));
  const browser = await launch(pw, true);
  const page = await browser.newPage();
  const match = matcher(plan);
  const failures = [];
  const check = (name, ok, detail = '') => {
    console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  ${detail}`}`);
    if (!ok) failures.push(name);
  };
  for (const [file, expect] of [
    ['optout-form-a.html', { email: 'dana@example.com', url: 'https://peoplefinder.example/p/dana-rivera', first: 'Dana', last: 'Rivera', city: 'Austin', state: 'TX' }],
    ['optout-form-b.html', { fullname: 'Dana Rivera', contact: 'dana@example.com', link: 'https://peoplefinder.example/p/dana-rivera' }],
  ]) {
    await page.goto(pathToFileURL(join(root, 'scripts', 'fixtures', file)).href);
    const filled = await fillPage(page, match, plan.entries[0].values);
    const got = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-check]')].map((el) => [el.dataset.check, el.type === 'checkbox' ? String(el.checked) : el.value])));
    for (const [k, v] of Object.entries(expect)) check(`${file}: ${k}`, got[k] === v, `got "${got[k]}"`);
    for (const k of ['password', 'search', 'captcha', 'agree', 'prefilled', 'comments']) {
      if (!(k in got)) continue;
      const untouched = k === 'agree' ? got[k] === 'false' : k === 'prefilled' ? got[k] === 'keep me' : got[k] === '';
      check(`${file}: leaves "${k}" alone`, untouched, `got "${got[k]}"`);
    }
    check(`${file}: nothing clicked or submitted`, (await page.evaluate(() => window.__submitted === true || window.__clicked === true)) === false);
    check(`${file}: filled ${filled.length} field(s)`, filled.length === Object.keys(expect).length, filled.map((x) => x.key).join(','));
  }
  await browser.close();
  if (failures.length) {
    console.error(`\n${failures.length} check(s) failed.`);
    process.exit(1);
  }
  console.log('\nSelf-test passed.');
}

// ── Main ──────────────────────────────────────────────────────────────────────────────────────
async function main() {
  const pw = await loadPlaywright();
  if (selfTest) return runSelfTest(pw);
  if (!planPath) {
    console.error('Usage: node scripts/optout-assist.mjs <plan.json> [--only "Broker name"]');
    process.exit(2);
  }
  const raw = JSON.parse(readFileSync(resolve(planPath), 'utf8'));
  const plan = raw.data ?? raw; // accept the API envelope as saved, or the bare plan
  if (plan.version !== 1 || !Array.isArray(plan.entries)) throw new Error('This file is not a TwinID assisted opt-out plan.');
  const entries = plan.entries.filter((e) => !only || e.broker.toLowerCase().includes(only));
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  console.log(`\n${plan.notice}\n`);
  for (const s of plan.skipped ?? []) console.log(`Not in this run: ${s.broker}. ${s.reason}`);
  if (entries.length === 0) {
    console.log('No broker forms to open.');
    rl.close();
    return;
  }

  const match = matcher(plan);
  const browser = await launch(pw, false);
  const context = await browser.newContext();
  const results = [];
  for (const [n, entry] of entries.entries()) {
    console.log(`\n── ${n + 1} of ${entries.length}: ${entry.broker} ──`);
    console.log(`Form:     ${entry.optOutUrl}`);
    for (const u of entry.listingUrls) console.log(`Listing:  ${u}`);
    if (entry.listingUrls.length > 1) console.log('This site has several of your listings. The form may need one request per listing.');
    if (entry.requirements?.length) console.log(`It is known to ask for: ${entry.requirements.join(', ')}.`);

    const page = await context.newPage();
    const seen = new Set();
    const fill = async () => {
      const filled = await fillPage(page, match, entry.values);
      for (const f of filled) {
        const id = `${f.key}:${f.label}`;
        if (!seen.has(id)) console.log(`  filled ${f.key}  (${f.label || 'unlabelled field'})`);
        seen.add(id);
      }
    };
    // Multi-step forms load new pages; fill each as it arrives.
    page.on('load', () => void fill());
    let opened = true;
    try {
      await page.goto(entry.optOutUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await fill();
    } catch (e) {
      opened = false;
      console.log(`  The form did not open: ${String(e.message).split('\n')[0]}`);
    }
    if (opened && seen.size === 0) console.log('  No fields were recognised on the first page. Fill it in by hand; later pages are still filled.');

    const answer = (
      await rl.question('\nCheck the form, solve any CAPTCHA and press Submit in the browser.\nThen type  y  if you sent it,  n  if not,  q  to stop here: ')
    )
      .trim()
      .toLowerCase();
    await page.close().catch(() => {});
    results.push({ actionId: entry.actionId, broker: entry.broker, submitted: answer.startsWith('y'), at: new Date().toISOString() });
    if (answer.startsWith('q')) break;
  }
  await browser.close();
  rl.close();

  const outPath = `${resolve(planPath).replace(/\.json$/i, '')}.result.json`;
  writeFileSync(outPath, `${JSON.stringify({ results }, null, 2)}\n`);
  const sent = results.filter((r) => r.submitted);
  console.log(`\nSent: ${sent.length} of ${results.length}.${sent.length ? ` (${sent.map((r) => r.broker).join(', ')})` : ''}`);
  console.log('In TwinID, open Actions and mark those requests as sent. Brokers usually email a confirmation link: click it to finish.');
  console.log(`A record of this run is in ${outPath}`);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
