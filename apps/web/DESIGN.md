# TwinID web — design system

"Calm instrument": graphite near-monochrome surfaces, dark-first with a fully designed
light theme, ONE teal accent (primary action, focus, active nav, links). Severity colour
only on data, always with a glyph + word. Hairline borders, no card shadows, no
gradients, no glows, nothing that loops. One hero per screen; summary before detail.

Owner of everything in this file: the foundation engineer. Page engineers: use these,
do not fork them. If something is missing, build a local component in your page folder
(`app/app/<page>/_components/`) and say so in your report.

## Tokens

Defined in `app/globals.css` (HSL triples, themed by `<html data-theme="dark|light">`),
exposed by `tailwind.config.ts`. Never hard-code hex. Contrast is enforced by
`node apps/web/scripts/contrast.mjs` (both themes; run it after touching a token).

| Class | Use |
| --- | --- |
| `bg-background` | Page canvas behind the shell, sidebar |
| `bg-surface-1` (= `bg-card`) | Content area, cards, inputs |
| `bg-surface-2` (= `bg-muted`) | Raised panel (`<Card tone="raised">`), hover, popovers, dialogs |
| `bg-surface-3` | Selected item, tracks of bars, chips on surface-2 |
| `border-border` | Hairlines (cards, rows, dividers) — decorative only |
| `border-control` | Borders of interactive controls (≥3:1, WCAG 1.4.11) |
| `text-foreground` | Primary text, numbers |
| `text-muted-foreground` | Secondary text, descriptions |
| `text-subtle-foreground` | Tertiary: captions, timestamps, overline labels (still AA) |
| `text-primary` / `bg-primary` + `text-primary-foreground` | The accent. One primary button per view; links |
| `bg-primary-soft` | Accent tint (selected chip) |
| `text-critical` `text-high` `text-medium` `text-low` `text-resolved` | Severity — data only, via `SeverityBadge` / `StatusPill` |
| `bg-<severity>-soft` | Severity tints for soft pills (text on them stays AA) |
| `bg-overlay/60` | Scrim behind dialogs |
| `ring` | Focus ring (global: 2px accent outline, 2px offset — do not remove) |

Legacy aliases still resolve (`bg-card`, `bg-muted`, `text-destructive`, `bg-success`,
`text-warning`…) but prefer the names above.

Type (Geist Sans; Geist Mono via `font-mono tabular-nums` for numbers, dates, hashes):
`text-xs` 12/16 · `text-13` 13/20 · `text-sm` 14/20 (body) · `text-base` 16/24 ·
`text-title` 20/28 (page title) · `text-display` 28/34 (KPI numbers) · `text-score`
44/48 (score only) · `text-2xs` 11/16 + `.label-caps` (overline labels only).

Radius: `rounded-md` 6px controls · `rounded-lg` 10px cards · `rounded-xl` 14px dialogs ·
`rounded-full` pills only. Spacing: 4px grid (`gap-3`, `p-4`, `space-y-5`).

Motion: 100–250ms, `ease-out` / `ease-drawer`, transform and opacity only. Utilities:
`animate-fade-in`, `animate-pop-in`, `animate-slide-in-right|left|up`, `animate-toast-in`.
`prefers-reduced-motion` is handled globally. Nothing loops except `<Spinner>` while a
request is in flight.

Helpers: `.label-caps` (overline), `.hit-44` (44px hit area on a small control),
`.row-hover`, `cn()` and `safeHref()` from `lib/utils`.

## Primitives

Import from the barrel: `import { PageHeader, Kpi, Button } from '@/…/components/ui'`
(relative path, e.g. `'../../../components/ui'`). All are server-safe unless noted
"client".

| Component | Props (optional marked ?) | When |
| --- | --- | --- |
| `PageHeader` | `title`, `description?`, `actions?`, `eyebrow?`, `className?` | Top of every page. Renders the ONE `<h1>`. |
| `Kpi` (alias `Stat`) | `label`, `value` (use `"—"` when unknown, never 0), `suffix?`, `hint?`, `delta?: {value, direction:'up'\|'down'\|'flat', good?}`, `severity?`, `severityLabel?`, `bar?` 0–100, `barTone?`, `trend?` (a Sparkline), `href?` | Stat tiles. Grid: `grid grid-cols-2 gap-3 lg:grid-cols-4`. |
| `SeverityBadge` | `level: 'critical'\|'high'\|'medium'\|'low'\|'resolved'`, `children?` (word override), `suffix?` ("risk" → "High risk"), `variant?: 'plain'\|'soft'`, `iconOnly?` | The ONLY way to show risk. |
| `SeverityGlyph` | `level`, `size?`, `title?` (only when standing alone) | Glyph in legends / tight spots. |
| `ConfidenceMeter` | `score` 0–100, `variant?: 'bar'\|'inline'`, `showWord?` | "Is this really you?" Accent bar + shared band word. |
| `StatusPill` | `status` (RemovalStatus or API `displayStatus`, legacy spellings ok), `explain?`, `variant?`, `label?`, `detail?` | Removal / verification state. Precise: "Broker says removed" ≠ "Verified gone". |
| `ScoreRing` (client) | `score: number\|null`, `label?`, `band?`, `detail?` (aria words, e.g. "up 4 this week"), `size?` | The protection score hero. Higher is better. |
| `Sparkline` | `data: number[]`, `ariaLabel` (required: state the trend in words), `min?`, `max?`, `startLabel?`, `endLabel?`, `width?`, `height?`, `tone?` | Small trends inside a card or Kpi. |
| `ProgressBar` | `value`, `max?`, `label` (a11y name), `valueText?`, `tone?`, `size?` | Determinate, real counts only. No fake progress. |
| `Drawer` (client) | `open`, `onClose`, `title`, `description?`, `footer?`, `size?: 'md'\|'lg'`, `children` | Look closer without losing your place (finding detail). Bottom sheet on phones. |
| `ConfirmDialog` (client) | `open`, `onClose`, `onConfirm` (may be async; throw to show an error), `title`, `item`, `consequence`, `reversibility: {reversible, text}`, `next`, `confirmLabel` (a verb phrase), `cancelLabel?`, `tone?: 'default'\|'destructive'`, `children?` | Every consequential action. |
| `Tabs` + `TabPanel` (client) | Tabs: `items: {value,label,count?,disabled?}[]`, `value`, `onChange`, `label`, `id`, `variant?: 'segmented'\|'pills'`. TabPanel: `id`, `value`, `active` | Switch between panels. |
| `Segmented` (client) | same as Tabs minus `id`; default `variant='pills'` | Filter / sort the SAME view (radio semantics). |
| `useToast()` (client) | `toast({title, description?, tone?: 'success'\|'error'\|'info', action?: {label,onClick}, duration?})` | Result of something the user just did. Provider is mounted once in `app/layout.tsx`. |
| `Timeline` + `TimelineItem` | Item: `time?`, `dateTime?`, `title?`, `state?: 'done'\|'current'\|'pending'`, `children` | Evidence trail, request history. |
| `Kbd` | children | Keyboard hints. |
| `ThemeToggle` (client) | `showLabels?` | System / Light / Dark. Already in the account menu. |
| `Button` | `variant?: 'primary'\|'secondary'\|'outline'\|'ghost'\|'destructive'\|'link'`, `size?: 'sm'\|'md'\|'lg'`, `loading?`, native button props | One `primary` per view. `buttonClasses(variant, size, className)` styles a `<Link>` as a button. |
| `Spinner` | `className?` | Inside buttons only (Button `loading` does it for you). |
| `Badge` | `tone?: 'neutral'\|'primary'\|'success'\|'warning'\|'danger'`, `glyph?` | Counts, categories, generic states. Not for risk. |
| `Alert` | `tone?: 'info'\|'success'\|'warning'\|'error'`, `title?`, `label?`, `action?`, `children` | Inline messages, request errors with a Retry button. |
| `Card`, `CardHeader` (`action?`), `CardTitle` (`variant?: 'title'\|'label'`), `CardDescription`, `CardContent`, `CardFooter` | `Card`: `tone?: 'default'\|'raised'`, `lift?` | Panels. `tone="raised"` for the one hero panel. |
| `Field` | `label`, `id`, `hint?`, `error?`, input props | Labelled text input with error wiring. |
| `FieldGroup` | `label`, `htmlFor`, `hint?`, `error?`, `children` | Label wrapper for Select / Textarea / custom controls. |
| `Input`, `Textarea`, `Select`, `Checkbox` | native props | Bare controls (always label them). |
| `Switch` | `checked`, `onCheckedChange`, `disabled?`, `aria-label` | On/off settings (`role="switch"`). |
| `Table`, `THead`, `TBody`, `TR`, `TH` (`numeric?`), `TD` (`numeric?`) | native props | Dense data. Scrolls horizontally inside itself. |
| `Skeleton` | `className` | One static placeholder block. |
| `LoadingRows` | `variant?: 'list'\|'cards'\|'stats'\|'table'`, `rows?` | Standard loading state (announced). |
| `EmptyState` | `title`, `description`, `action?`, `icon?`, `bare?` | Empty lists: say what will appear and the next step. |

Logic helpers (no JSX):
- `lib/severity.ts` — `SEVERITY[level]` (label, description, classes), `severityForRisk(score)`,
  `severityForRiskBand(band, score?)`, `severityForFinding(f)`, `confidenceFor(score)`,
  `confidenceWord(score)`, `confidenceWordForBand(band)`, `scoreBandFor(score)`,
  `severityForExposureBand(band)`, `RISK_BAND_LABEL`, plus the
  canonical bands re-exported from `@twinid/shared` (`EXPOSURE_BANDS`, `RISK_BANDS`,
  `CONFIDENCE_BANDS`, `exposureBandFor`, `riskBandInfo`, `confidenceBandInfo`,
  `confidenceLabelFor`, `riskLabelFor`). Import band logic from here — never re-type a cutoff.
- `lib/removal-status.ts` — `describe(status)`, `normalizeRemovalStatus(s)`, `REMOVAL_STATUS`, and
  `RemovalStatusView` (the API's `displayStatus/displayLabel/displayDetail/deadlineAt/dayOfDeadline/overdue…`
  fields). Render with `<StatusPill status={v.displayStatus} label={v.displayLabel} detail={v.displayDetail} />`.
- `lib/use-dialog.ts` — `useDialog(open, onClose)` for any custom modal (focus trap, Escape,
  scroll lock, focus return). Mark the first field with `data-autofocus`.
- `lib/theme.ts` — `useTheme()`, `setThemePreference()`.
- `lib/api.ts` — `DATA_CHANGED_EVENT`: the shell fires it on `window`; pages may listen and refetch.

## Page skeleton

The shell (`app/app/layout.tsx`) already provides the sidebar (with monitoring status),
the mobile top bar + drawer, the ⌘K / Ctrl+K command palette, skip link, `<main id="main">`,
max width (1240px), page padding, the unverified-email banner and toasts. Do not add your
own page-level max-width or outer padding. A page renders
only its content:

```tsx
'use client';
import { useCallback, useEffect, useState } from 'react';
import { PageHeader, Button, Alert, LoadingRows, EmptyState, Card, CardHeader, CardTitle, CardContent, Kpi } from '../../../components/ui';

export default function FindingsPage() {
  const [data, setData] = useState<Finding[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try { setData(await findingsApi.list()); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'We could not load your findings.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Findings"
        description="Everything we found that might be you, highest risk first."
        actions={<Button variant="outline" size="sm">Export</Button>}
      />
      {error ? (
        <Alert tone="error" title="Findings did not load" action={<Button size="sm" variant="outline" onClick={load}>Try again</Button>}>
          {error}
        </Alert>
      ) : data === null ? (
        <LoadingRows variant="table" rows={6} />
      ) : data.length === 0 ? (
        <EmptyState title="No findings yet" description="Run a scan and results appear here as sources answer." action={<Link href="/app/scan" className={buttonClasses('primary')}>Run a scan</Link>} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{/* <Kpi …/> */}</div>
          <Card>{/* rows */}</Card>
        </>
      )}
    </div>
  );
}
```

Rhythm: `space-y-5` between sections, `gap-3` between tiles, `p-4` inside cards.
Rows: `flex items-center gap-3 px-4 py-2.5 border-b border-border last:border-0`.

## Protection plans (guidance pattern)

For what TwinID can find but cannot remove (an exposed government ID number, tax identity, public
property and business records), link to a plan at `/app/protect/<topic>` instead of offering
"Request removal". The plan page (`app/app/protect/[topic]`) renders the API's steps
(`GET /guidance/:topic`) as a checklist: title, detail, effort, optional tag, official link
(`target="_blank" rel="noopener noreferrer"`) and a "Mark done" / "Undo" control that updates
optimistically and confirms with a toast. A `ProgressBar` shows real steps done; "What this cannot
do" lists the API's `limits` verbatim; a finished plan gets one quiet "✓ Plan complete" line. Pages
that point at a plan use a primary "See what you can do" (or "Protect your identity" for
government ID) link. Wherever government ID comes up, say TwinID never asks for or stores the number;
for public records say "find it, show what it exposes, remove the copies that can be removed".

## Who to contact (broker directory pattern)

A broker's opt-out details always render through `components/broker-contact.tsx`
(`BrokerContactBlock`; `FRESHNESS` maps the five states to a glyph + word). Used by the finding
drawer, the actions drawer, `/app/brokers` and Admin. Rules: always show the freshness line;
"Nothing recorded" when we do not know what a broker asks for, never "nothing needed"; family
wording is "is meant to cover", followed by "we still re-check each listing"; "Scanned" and
"Opt-out info only" are stated in words. Where a broker asks for ID, say so, and never suggest
anything but the person's own real document. Instruction text is ours, generated by the API: do
not paste guidance from other sites.

## Copy rules

- Plain, specific, calm, from the user's side. Sentence case. No exclamation marks.
- Never promise removal. Banned: "erase", "disappear", "guaranteed removal", "delete
  everything", "we'll remove". Say "request removal", "we check and show you the result".
- Buttons are verbs naming the result: "Send request", "Mark as not me". Never "OK"/"Submit".
- Errors: what happened + what to do. "We could not load your findings. Try again." Never
  show zeros when a request failed — show the error state.
- Numbers: mono, tabular; unknown = "—". Dates: `25 Nov` / `2026-11-25` in mono.
- Severity always reads as glyph + word ("▲ High"). Confidence words come from the shared
  bands ("Very likely you"), never invented.

## Accessibility rules

- One `<h1>` per page (PageHeader). Headings in order; `CardTitle` is an `<h2>`.
- Every input has a visible label (`Field` / `FieldGroup`) or an `aria-label`.
- Status never by colour alone: use the glyph primitives.
- Visible focus everywhere (global ring; never `outline-none` without a replacement).
- Keyboard: everything reachable by Tab; custom widgets use the primitives (roving focus is
  built into Tabs / Segmented / ThemeToggle).
- Touch targets ≥44px on phones: Buttons and controls already grow on coarse pointers;
  use `.hit-44` for small icon buttons, `max-sm:min-h-11` for custom rows.
- 390px wide: no horizontal page scroll. Tables scroll inside `Table`; long URLs need
  `break-all` / `[overflow-wrap:anywhere]`.
- Live updates: `aria-live="polite"` for progress text; errors use `role="alert"` (Alert
  tone="error" does).
- Charts: `Sparkline` needs `ariaLabel` that states the trend in words.

## Imagery

The digital-twin artwork is **generated artwork** of a person whose far side becomes a glowing
blue data mesh, with data streams flowing into it. It represents a *digital twin* — the copy of
you the internet has pieced together from scattered data. It is not a scan and not face
recognition; never caption, alt-text or animate it as one (no scan lines, no "analysing face").

**Where it may be used:** marketing pages and the auth pages only.
- Landing (`app/page.tsx`): hero (`app/_components/twin-hero.tsx`), "Meet your digital twin",
  final CTA band.
- Auth (`components/auth-shell.tsx`): the right-hand pane, lg and up only. Phones get the form
  alone and download no image (the `<picture>` falls back to a 1px data URI).
- Social preview: `og.jpg` via the Open Graph / Twitter metadata in `app/layout.tsx`.
- **Never inside the signed-in app (`/app/**`).** It is a working tool; the imagery would
  compete with the user's own data.

**Dark-band rule.** The art is rendered on pure black (`#000001`), so any band that shows it
stays dark in both themes: use `components/dark-band.module.css` (`.darkBand`), which
re-declares the dark tokens locally so text, buttons and pills keep dark-theme contrast.
Text never sits on busy image areas: a black gradient shade sits between the art and the copy,
and text tiers on it are the normal dark tokens (all ≥ 4.5:1 on black). These bands are the
one place where gradients, glows and blur are allowed — and only as part of the artwork.

**Animation rules** (hero only; every other band is static):
- One orchestrated entrance, ≤ ~3s, then a very quiet idle. Timeline in
  `twin-hero.module.css`: portrait fades in → six example data cards stagger in → a line draws
  from each card into the hair → the mesh side glows up once.
- The resting frame is the finished picture and is what the server renders. The entrance runs
  only under `html[data-motion]`, set by an inline `<head>` script before first paint when the
  visitor does not prefer reduced motion — so no JS or reduced motion means a static final
  frame, and there is never a flash of the final frame before the sequence.
- Idle: a slow pulse along each line and a crossfade between the four portraits every 8s.
  Paused when the hero is off-screen (IntersectionObserver) or the tab is hidden; off entirely
  with `prefers-reduced-motion`. Portraits 2–4 are only fetched once the entrance is over.
- Animate opacity, transform and stroke-dashoffset only (the glow layer's filter is static;
  only its opacity moves).
- Cards and their numbers are example data: always keep the visible "Example data" tag, keep
  them `aria-hidden`, and keep the copy calm (counts, not scores; no "risk 89", no red).
- All artwork is decorative: `alt=""` / `aria-hidden`.

**Files** (`public/twin/`, all on `#000001`). Use the 960 file under ~700px of rendered width
(`srcSet`/`sizes` or `<picture>`).

| File | Size | Bytes | Use |
| --- | --- | --- | --- |
| `portrait-1-1672.webp` / `-960.webp` | 1672×942 / 960×540 | 106 / 36 KB | Hero, first frame (`fetchPriority="high"`) |
| `portrait-2-1672.webp` / `-960.webp` | 1672×942 / 960×540 | 83 / 27 KB | Hero crossfade (lazy) |
| `portrait-3-1672.webp` / `-960.webp` | 1672×942 / 960×540 | 100 / 33 KB | Hero crossfade (lazy); auth pane |
| `portrait-4-1672.webp` / `-960.webp` | 1672×942 / 960×540 | 85 / 29 KB | Hero crossfade (lazy) |
| `twin-mesh-1672.webp` / `-960.webp` | 1672×942 / 960×540 | 111 / 40 KB | "Meet your digital twin", below lg |
| `twin-mesh-tall-1024.webp` | 1024×1280 | 149 KB | "Meet your digital twin", lg and up |
| `streams-converge-1672.webp` / `-960.webp` | 1672×942 / 960×540 | 95 / 40 KB | Final CTA band |
| `og.jpg` | 1200×630 | 140 KB | Open Graph / Twitter card only (clean portrait, no baked-in text) |

All four portraits share one composition (face ~70–85% across, looking up-right, streams
trailing left), so the hero's cards and lines register with each of them. `twin-mesh` is a
different render and does not line up with the portraits — do not overlay the two.

## Do not

- Hard-code colours (`#…`, `text-red-500`, `bg-slate-900`), add shadows to cards,
  gradients, glows, blur, or looping animations (the only exception is the digital-twin
  artwork bands described under Imagery).
- Re-create Kpi tiles, page headers, badges, band thresholds or dialog focus logic locally.
- Use severity colours for chrome (buttons, headings, borders of non-data elements).
- Use more than one primary button per view.
- Add npm dependencies, CDN fonts/images or external URLs (CSP).
- Edit shared files (`components/ui/**`, `components/shell/**`, `lib/severity.ts`,
  `lib/removal-status.ts`, `lib/theme*.ts`, `app/globals.css`, `tailwind.config.ts`,
  `app/app/layout.tsx`) — ask the foundation engineer.
