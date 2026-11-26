# Dependency notes (overrides, accepted advisories, deferred upgrades)

JSON has no comments, so every entry under `pnpm.overrides` and
`pnpm.auditConfig` in the root `package.json` is explained here. **If you add,
change or remove one of those entries, update this file in the same PR.**

Audit remediation pass: 2026-11-26 (closes the F19 launch blocker in DEPLOY.md).
Toolchain: pnpm 9.0.0 (`packageManager`), Node 24 in CI.

## Before / after

| `pnpm audit` scope | critical | high | moderate | low |
| --- | --- | --- | --- | --- |
| `--prod`, before | 3 | 36 | 23 | 5 |
| `--prod`, after | 0 | 1 (accepted, see below) | 0 | 0 |
| all deps, before | 6 | 40 | 37 | 8 |
| all deps, after | 0 | 1 (same accepted one) | 1 (dev-only, see below) | 0 |

## Direct upgrades (no override needed)

| Package | Workspace | From → to | Why |
| --- | --- | --- | --- |
| next | apps/web | 15.5.23 → 15.5.29 (patch) | 3 critical RCEs (GHSA-p293-qw3h-jr36, GHSA-2xp9-vwfh-vxw4, GHSA-2464-fhr4-w9xw) plus 1 high and 5 moderate advisories. 15.5.29 also widens its optional `sharp` range to `^0.35.5`, so the lockfile now resolves **sharp 0.35.5** (3 high libvips/libheif/librsvg advisories). |
| fastify | apps/api | 5.11.3 → 5.12.8 (minor) | 4 high + 3 moderate advisories (GHSA-667r-xxjv-c9mm, GHSA-p68q-wchp-6fh7, GHSA-hwr6-493r-vm6h, GHSA-9q9j-q6p8-xq58, ...). **Behaviour change, see "Fastify trustProxy" below.** Lockfile also refreshes `fast-uri` to 3.1.9 / 4.2.3 and `@fastify/ajv-compiler` to 4.0.7 (12 high fast-uri advisories). |
| @fastify/multipart | apps/api | 10.1.0 → 10.1.8 | Refreshes `@fastify/busboy` 3.2.0 → 3.2.5 (2 high, 1 moderate). |
| @fastify/rate-limit | apps/api | 11.2.0 → 11.2.2 | Refreshes `ip-address` 10.4.0 → 10.7.6 (5 moderate). |
| mammoth | apps/api | 1.12.0 → 1.12.3 | Refreshes `@xmldom/xmldom` 0.8.13 → 0.8.15 (8 high, 2 moderate). |
| @simplewebauthn/server | apps/api | 13.3.1 → 13.3.3 | 1 low. |
| tsx (dev) | apps/api, packages/db | 4.22.4 → 4.23.15 | esbuild 0.28.0 → 0.28.2 (low, Windows dev server). |
| autoprefixer (dev) | apps/web | 10.5.0 → 10.6.2 | browserslist 4.28.2 → 4.29.x (2 high). |
| postcss (dev) | apps/web | 8.5.15 → 8.5.32 | 1 high, 1 moderate. |
| vitest (dev, **major**) | apps/api, packages/shared | 2.1.9 → 4.1.12 | 3 critical (vitest GHSA-5xrq-8626-4rwp, tinypool GHSA-5gmw-xhrv-c9v3 / GHSA-85c8-ppgw-ccpr) and the vite 5 / @vitest/mocker advisories. No 2.x/3.x line fixes all of them (vitest 3 still pulls vulnerable tinypool 1.x). The repo's usage (two tiny `defineConfig` files, `vi.fn/mock/hoisted/stubGlobal/useFakeTimers`) is unaffected by the 3.0/4.0 breaking changes; all 459 unit + 14 DB tests pass unchanged. vite now resolves to 6.4.5. |

Transitive packages were refreshed in the lockfile to the first patched
release that is at least two weeks old where one existed (e.g. busboy 3.2.5
rather than 3.2.6, fast-uri 4.2.3 rather than 4.2.4).

## `pnpm.overrides`

### `"next>postcss": "^8.5.23"`

- **Advisories:** postcss GHSA advisories fixed in 8.5.10 / 8.5.12 / 8.5.18 /
  8.5.23 (2 high, 2 moderate), plus the ones it drags in through its own
  dependencies: nanoid 3.3.12 (2 high, fixed in 3.3.16/3.3.18) and
  source-map-js 1.2.1 (1 high, fixed in 1.2.2).
- **Why an override:** `next@15.5.29` (latest 15.x) pins `postcss` to the
  exact version `8.4.31`, so no Next 15 upgrade can fix it.
- **Why it is safe:** same major (8.x); postcss 8.5 is API-compatible with
  8.4 and Next only uses it to process the app's CSS at build time.
  `pnpm --filter @twinid/web build` passes and resolves the same postcss
  (8.5.32) as the app's own devDependency.
- **Remove when:** Next is upgraded to a release whose `postcss` dependency is
  `>=8.5.23` (check `pnpm view next@<ver> dependencies.postcss`), e.g. as part
  of a Next 16 upgrade. Delete the entry, `pnpm install`, re-run `pnpm audit --prod`.

## `pnpm.auditConfig.ignoreCves` (accepted advisories)

The CI `security` job fails on any high/critical advisory in production
dependencies **except** the CVEs listed here. pnpm 9.0.0 has no
`pnpm audit --ignore` flag and no GHSA-based ignore list, so the allowlist is
CVE-based (`auditConfig.ignoreCves`). Every entry needs an owner-visible reason
and a removal condition; review this list at least monthly.

### `CVE-2023-54404` — zod GHSA-mrhx-c7xc-m3w5 (high, CVSS 7.5, DoS)

- **What:** validating a large array accumulates one issue object per failing
  element with no cap. Every zod `<4.6.6` is in range; there is **no fixed
  3.x release** (repo uses zod 3.25.76 in apps/api, apps/web and
  packages/shared).
- **Measured exposure:** zod 3 keeps parsing every element even when `.max()`
  already failed, so existing `.max(50)` limits do not help. Fastify's default
  1 MiB `bodyLimit` caps one request at roughly 520k elements, about
  **160 MB heap and 350 ms CPU** per request in a local measurement. Many
  concurrent requests could exhaust a small container's memory. The routes
  sit behind per-IP rate limits and (mostly) auth.
- **Why not fixed now:** the only fix is zod 4, a major with breaking API
  changes (error customisation, string formats, `z.record`, inferred types)
  in the 16 files that import zod (API schemas, the shared package, and the
  shared types consumed by the web) plus every caller of their error output. That is
  too large to land safely right before launch.
- **Recommended mitigation (source change, not done here):** lower `bodyLimit`
  on JSON routes that do not need 1 MiB (e.g. 64 KiB), which reduces the worst
  case per request by about 16×.
- **Remove when:** zod is upgraded to `>=4.6.6` (or zod ships a fixed 3.x).
  Delete the CVE from `auditConfig.ignoreCves` in the same PR.

## Known, unresolved, not gating

### esbuild 0.18.20 via drizzle-kit (dev-only, moderate)

- **Path:** `packages/db > drizzle-kit@0.31.x > @esbuild-kit/esm-loader >
  @esbuild-kit/core-utils > esbuild@0.18.20`. GHSA-67mh-4wv8-2f99: CORS on
  esbuild's **dev server** (`esbuild serve`).
- **Why left:** drizzle-kit only uses esbuild's transform API to load
  `drizzle.config.ts` / schema files. It never starts esbuild's server, so the
  vulnerable code path is not reached. The latest drizzle-kit 0.31.11 still
  depends on the deprecated `@esbuild-kit/*` packages. Overriding them to
  esbuild 0.25 would cross several esbuild breaking releases for no real gain.
  The package is dev-only and absent from production images.
- **Remove when:** drizzle-kit drops `@esbuild-kit/*` (1.0 does, currently RC).

## Fastify trustProxy (behaviour change in fastify >= 5.12.1)

Fastify 5.12.1 (GHSA-3m5p-2c4r-xxw2) stopped honouring a **numeric** hop-count
`trustProxy`: it now fails closed and trusts nothing. With the previous
production default `TRUST_PROXY=1`, `req.ip` would have become the load
balancer's address, so every user would share one IP-keyed rate-limit bucket.
The types also no longer accept a number, which broke `tsc`.

Minimal compatibility change in `apps/api/src/config.ts` (`trustProxyValue`):
`TRUST_PROXY` is now a comma-separated IP/CIDR list or a proxy-addr preset
(`loopback`, `linklocal`, `uniquelocal`). The production default is
`uniquelocal` (a private-network load balancer). Numeric values and `true` are
rejected at startup. **DEPLOY.md (env table, `TRUST_PROXY=1`), SECURITY.md and
`.env.example` still describe the hop count and need updating by their
owners.** Set `TRUST_PROXY` to the LB subnet if it is not on a private range.
