# Broker directory runbook

The broker directory is TwinID's own, maintained list of data brokers: who to contact, how
to opt out, what they ask for, which sites one opt-out covers, and how sure we are. It
lives in `source_registry` (plus `directory_changes`, `directory_suggestions`,
`directory_checks`, `directory_imports`). Staff maintain it in **Admin → Broker
directory**; users read it at **/app/brokers** and in the "Who to contact" block on
findings and removal requests.

## What the states mean

| State | Meaning | Who sets it |
|---|---|---|
| Not yet verified | We hold details nobody has confirmed. Every import starts here. | import, edits |
| **Verified** | A person opened the opt-out page and confirmed the link, method, contact and requirements — or a user's real request sent with these details was confirmed gone by our own re-check ("a confirmed removal"). | staff, or a real removal |
| Needs re-checking (stale) | Verified more than `DIRECTORY_STALE_DAYS` (90) days ago. | derived |
| May have changed | The page redirects somewhere new or its text was rewritten, or a reference disagrees with us. | monitor, import |
| Link not working | The site itself failed `DIRECTORY_BROKEN_AFTER_FAILURES` (3) checks in a row. | monitor |

A page that loads never makes a record verified. Verified does not mean the broker will
comply, and TwinID never says so.

## Verify an entry

1. Open the record, then its opt-out link **in a normal browser**.
2. Check: does the page still take opt-outs? Is the method right? What does it ask for
   before accepting a request (listing link, email or phone confirmation, account, ID)? Is
   the contact address the one its privacy policy gives?
3. Fix anything wrong with **Edit** (a reason is required). Tick "I opened the opt-out page
   and these details are right" to save and verify in one step.
4. Otherwise press **Mark verified**. Your account and the date are recorded and the page
   as last seen becomes the baseline for future checks. Open suggestions must be decided
   first.

Start with priority 1 and with whatever **Needs attention** shows.

## Handle a flag

- **May have changed, with suggestions.** A reference lists something else. Open both links;
  *Use theirs* or *Keep ours* for each. A rejected value is not suggested again. Then verify.
- **May have changed, no suggestions.** The reason says what moved. If the page still works,
  Mark verified (accepts the new page). If the opt-out moved, edit the link.
- **Link not working.** Look for the new opt-out page (footer, privacy policy). Edit the link,
  or switch to the email route. If the broker is gone, set the method to "None known", turn
  scans off, and say why in the reason.
- **Could not check.** Our server got no answer (DNS, proxy, egress policy, timeout). It never
  counts against the broker. After 4 in a row the record appears under Needs attention:
  allow the host (below) or check by hand.
- **Refuses robots** (401/403/429 or a bot challenge). Common, and not a fault. Check by hand
  within the 90 days.

## Add a broker

**Add broker**: name, website and a reason are enough; it starts unverified and is not
scanned. If another site's form handles it, set *Handled by* and the method "Parent handles
it". Use company addresses only, never a named person's mailbox.

*Search this site in scans* adds **one paid search call to every scan of every user**. Leave
it off for the long tail.

Instructions are generated from the fields. Write your own only when the fields cannot say
it, in our words. The API refuses text that promises a removal or suggests a false ID.

## Re-import from the workbook

Reference: [IntelTechniques Data Removal Workbook](https://inteltechniques.com/workbook).

- **Admin**: *Re-import from workbook* reads the page, shows the difference, and applies it
  only when you confirm. If the page or the directory changed in between, it refuses and
  asks you to preview again.
- **CLI** (from the repo root; behind an HTTPS proxy add `NODE_USE_ENV_PROXY=1`):

```bash
pnpm --filter @twinid/db exec tsx src/seed/import-workbook-brokers.ts --dry-run   # diff only
pnpm --filter @twinid/db exec tsx src/seed/import-workbook-brokers.ts             # apply
#   --file page.html   read a saved copy     --snapshot         use the committed facts
#   --url <url>        another address       --write-snapshot   refresh the committed facts
```

Rules (`packages/db/src/directory/plan.ts`): gaps are filled; values the workbook supplied
earlier are updated; anything else that differs becomes a suggestion; fields staff edited
and records staff verified are never overwritten; property and business sources only ever get
suggestions. Running it twice changes nothing. Entries the workbook drops are reported, never
deleted. If the page's layout changes so it cannot be read, the import fails and changes
nothing. The other loaders (`brokers.ts`, `import-registry-brokers.ts`) use the same rules.

**Facts only.** We take names, URLs, contact addresses, and a method/requirement
classification. The workbook's notes and introduction are copyrighted: they are read in
memory to classify an entry and never stored or shown. Its suggestion to answer ID requests
with a random photo is not adopted: TwinID never tells anyone to submit a false document.
The page masks addresses from simple scrapers (Cloudflare); the importer decodes them the
way a browser does. Named people's and free-mail addresses are left out. See
`docs/LEGAL_REVIEW.md` §2 (items 11–12).

The page's own date matters: at the last import it said **October 2024**, so treat its
links as leads to verify.

## The monitor

`DIRECTORY_SWEEP_MS` (hourly) picks up to `DIRECTORY_SWEEP_BATCH` (25) due pages; each page
is looked at about every `DIRECTORY_CHECK_INTERVAL_DAYS` (7), spread out, or the next day
while something is failing. Sites that share one opt-out page cost one request, and requests
to one host are `DIRECTORY_HOST_DELAY_MS` (5 s) apart. It runs in the API (inline) or the worker
(redis), through the SSRF-safe fetcher, checking every redirect hop.

It records HTTP status, final URL and a similarity fingerprint of the text (markup, scripts
and numbers ignored). Pages drawn entirely by script have no text to compare; only their
status and redirect are watched.

**Network**: the API/worker must be able to resolve and reach the brokers' hosts directly
(outbound 443, a few on 80). The fetcher does not use an HTTP proxy. With an egress
allowlist, get the hosts from *Export CSV* (`optOutUrl`). Re-import also needs
`inteltechniques.com`; that request honours `NODE_USE_ENV_PROXY`.

`DIRECTORY_ALERT_EMAIL` sends one email per sweep that flags something. Without it, the count
on the Broker directory tab is the alert.

## Outcomes

Each record shows what happened to real requests: sent, replied, verified gone, median days,
came back, still there after 45 days. They are counts computed from actions and re-checks,
with no user named, and demo (simulated) checks excluded. Users see a figure only from 5
requests up.
