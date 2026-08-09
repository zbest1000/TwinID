/**
 * WCAG contrast harness for the "Quiet Confidence" tokens.
 *
 * Verifies that every text/background pair actually used in the UI meets WCAG AA
 * (4.5:1 for normal text, 3:1 for large/graphical). Tokens are alpha-blended onto
 * their real base (badges use e.g. `bg-success/15` over a white card) before the
 * ratio is computed, because alpha changes the effective background.
 *
 * Run: node apps/web/scripts/contrast.mjs   (exit 1 if any normal-text pair < 4.5)
 */

// --- colour math ---------------------------------------------------------------
function hslToRgb(h, s, l) {
  s /= 100;
  l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map((v) => Math.round(v * 255));
}
// Composite a foreground (with alpha) over an opaque background → opaque rgb.
function over(fg, bg, alpha) {
  return fg.map((c, i) => Math.round(c * alpha + bg[i] * (1 - alpha)));
}
function relLum([r, g, b]) {
  const lin = [r, g, b].map((c) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
function ratio(fg, bg) {
  const a = relLum(fg) + 0.05;
  const b = relLum(bg) + 0.05;
  return (Math.max(a, b) / Math.min(a, b));
}

// --- tokens (mirror globals.css) ----------------------------------------------
const T = {
  background: [240, 6, 98],
  foreground: [240, 7, 9],
  card: [0, 0, 100],
  muted: [240, 5, 96],
  mutedForeground: [240, 4, 40],
  primary: [174, 82, 26],
  primarySoft: [174, 52, 96],
  secondary: [240, 7, 11],
  destructive: [358, 70, 46],
  success: [152, 58, 28],
  warning: [36, 92, 46],
  warningForeground: [33, 90, 31],
  white: [0, 0, 100],
};
const rgb = (t) => hslToRgb(t[0], t[1], t[2]);

// Each check: label, foreground token, base token, alpha of an overlay tone on the
// base (1 = opaque base), and the minimum ratio required (4.5 normal / 3 large).
const checks = [
  // badges (text-xs = normal text → 4.5)
  ['badge neutral  (muted-fg / muted)', T.mutedForeground, T.muted, 1, 4.5],
  ['badge primary  (primary / primary@.10 on card)', T.primary, T.card, 0.1, 4.5, T.primary],
  ['badge success  (success / success@.15 on card)', T.success, T.card, 0.15, 4.5, T.success],
  ['badge warning  (warning-fg / warning@.15 on card)', T.warningForeground, T.card, 0.15, 4.5, T.warning],
  ['badge danger   (destructive / destructive@.10 on card)', T.destructive, T.card, 0.1, 4.5, T.destructive],
  // sidebar
  ['sidebar group label (muted-fg, solid, on card)', T.mutedForeground, T.card, 1, 4.5],
  ['sidebar inactive item (muted-fg on card)', T.mutedForeground, T.card, 1, 4.5],
  ['active nav (primary on primary-soft)', T.primary, T.primarySoft, 1, 4.5],
  // misc
  ['body muted text (muted-fg on background)', T.mutedForeground, T.background, 1, 4.5],
  ['inline success text (success on card)', T.success, T.card, 1, 4.5],
  ['dashboard warning text (warning-fg on card)', T.warningForeground, T.card, 1, 4.5],
  ['primary button (white on primary)', T.white, T.primary, 1, 4.5],
  ['destructive button (white on destructive)', T.white, T.destructive, 1, 4.5],
  ['secondary button (white on secondary)', T.white, T.secondary, 1, 4.5],
];

let failed = 0;
console.log('PAIR'.padEnd(52), 'RATIO', ' AA');
for (const [label, fgT, baseT, alpha, min, toneT, fgAlpha] of checks) {
  const base = rgb(baseT);
  const bg = toneT ? over(rgb(toneT), base, alpha) : base;
  const fg = fgAlpha ? over(rgb(fgT), bg, fgAlpha) : rgb(fgT);
  const r = ratio(fg, bg);
  const ok = r >= min;
  if (!ok) failed++;
  console.log(label.padEnd(52), r.toFixed(2).padStart(5), ok ? ' ✓' : ` ✗ (<${min})`);
}

// --- solver: for a fg token on a given (toned) bg, find the darkest-but-minimal L
// that reaches 4.5:1, keeping hue/sat. Helps pick corrected token values. ---------
function solve(name, fgT, baseT, alpha, toneT, min = 4.5) {
  const base = rgb(baseT);
  const bg = toneT ? over(rgb(toneT), base, alpha) : base;
  for (let l = fgT[2]; l >= 0; l--) {
    const fg = hslToRgb(fgT[0], fgT[1], l);
    if (ratio(fg, bg) >= min) {
      return `${name}: L ${fgT[2]}% → ${l}% (ratio ${ratio(fg, bg).toFixed(2)})`;
    }
  }
  return `${name}: no L reaches ${min}`;
}
console.log('\nSUGGESTED CORRECTIONS (darken fg L until AA):');
console.log(' ', solve('success text', T.success, T.card, 0.15, T.success));
console.log(' ', solve('danger text', T.destructive, T.card, 0.1, T.destructive));
console.log(' ', solve('inline success on white', T.success, T.card, 1, null));
console.log(' ', solve('muted-fg on card (sidebar)', T.mutedForeground, T.card, 1, null));

if (failed) {
  console.log(`\n${failed} pair(s) fail AA.`);
  process.exit(1);
}
console.log('\nAll pairs pass AA.');
