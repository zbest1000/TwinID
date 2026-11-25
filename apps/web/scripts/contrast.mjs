/**
 * WCAG contrast harness for the TwinID tokens, both themes.
 *
 * Reads the token blocks straight out of app/globals.css (between the
 * `tokens:<theme>:start/end` markers) so the values can never drift from the CSS.
 *
 * Checks, per theme:
 *  - the three text tiers and the accent ≥ 4.5:1 on every surface
 *  - every severity colour ≥ 4.5:1 on every surface and on its own -soft tint
 *  - solid buttons (primary / destructive / success) ≥ 4.5:1
 *  - the control border ≥ 3:1 on every surface (WCAG 1.4.11)
 *  - the two light blocks (media query + [data-theme]) are identical
 *
 * Run: node apps/web/scripts/contrast.mjs   (exit 1 on any failure)
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../app/globals.css'), 'utf8');

function block(name) {
  const m = css.match(new RegExp(`/\\* tokens:${name}:start \\*/([\\s\\S]*?)/\\* tokens:${name}:end \\*/`));
  if (!m) throw new Error(`globals.css: token block "${name}" not found`);
  const out = {};
  for (const d of m[1].matchAll(/--([a-z0-9-]+):\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/g)) {
    out[d[1]] = [Number(d[2]), Number(d[3]), Number(d[4])];
  }
  return out;
}

function hslToRgb([h, s, l]) {
  s /= 100;
  l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map((v) => Math.round(v * 255));
}
function relLum([r, g, b]) {
  const lin = [r, g, b].map((c) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
function ratio(fg, bg) {
  const a = relLum(hslToRgb(fg)) + 0.05;
  const b = relLum(hslToRgb(bg)) + 0.05;
  return Math.max(a, b) / Math.min(a, b);
}

// Foregrounds that are NOT in the parsed blocks (declared as aliases in globals.css).
const EXTRA = {
  dark: { 'destructive-foreground': [5, 60, 8], 'success-foreground': [99, 50, 8] },
  light: { 'destructive-foreground': [0, 0, 100], 'success-foreground': [0, 0, 100] },
};

const SURFACES = ['background', 'surface-1', 'surface-2', 'surface-3'];
const TEXT = ['foreground', 'muted-foreground', 'subtle-foreground', 'primary'];
const SEVERITY = ['critical', 'high', 'medium', 'low', 'resolved'];

let failed = 0;
function check(label, fg, bg, min) {
  const r = ratio(fg, bg);
  const ok = r >= min;
  if (!ok) failed++;
  console.log('  ' + label.padEnd(46), r.toFixed(2).padStart(5), ok ? ' ok' : ` FAIL (<${min})`);
}

const themes = { dark: block('dark'), light: block('light') };

for (const [name, T] of Object.entries(themes)) {
  console.log(`\n${name.toUpperCase()}`);
  const X = { ...T, ...EXTRA[name] };
  for (const fg of TEXT) for (const bg of SURFACES) check(`text ${fg} on ${bg}`, X[fg], X[bg], 4.5);
  for (const s of SEVERITY) {
    for (const bg of SURFACES) check(`severity ${s} on ${bg}`, X[s], X[bg], 4.5);
    check(`severity ${s} on ${s}-soft`, X[s], X[`${s}-soft`], 4.5);
  }
  check('primary on primary-soft', X.primary, X['primary-soft'], 4.5);
  check('foreground on primary-soft', X.foreground, X['primary-soft'], 4.5);
  check('button primary (primary-foreground on primary)', X['primary-foreground'], X.primary, 4.5);
  check('button destructive (fg on critical)', X['destructive-foreground'], X.critical, 4.5);
  check('solid success (fg on resolved)', X['success-foreground'], X.resolved, 4.5);
  for (const bg of SURFACES) check(`control border on ${bg}`, X.control, X[bg], 3);
  for (const bg of SURFACES) check(`focus ring on ${bg}`, X.ring, X[bg], 3);
}

// The light palette is declared twice; both copies must match.
const a = JSON.stringify(block('light'));
const b = JSON.stringify(block('light-attr'));
console.log('\nlight blocks identical'.padEnd(49), a === b ? '       ok' : '       FAIL');
if (a !== b) failed++;

if (failed) {
  console.log(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll pairs pass.');
