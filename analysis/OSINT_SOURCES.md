# TwinID — OSINT & Removal Source Strategy

How TwinID sources footprint data and runs removals, mapped against the public OSINT
toolset (Recorded Future's OSINT tools list), the DeleteMe broker opt-out directory,
and Incogni's automated-erasure model — filtered through TwinID's own hard prohibitions
(brief §3). The guiding rule: **integrate hosted APIs that fit the consumer model;
keep recon frameworks staff/agent-side; never cross a §3 guardrail to claim a feature.**

## Three tiers

### Tier 1 — In-app runtime providers (consumer scan, behind interfaces)
| Source | Status | Notes |
|---|---|---|
| **Have I Been Pwned** (breach API) | ✅ Implemented | `shared/providers/hibp.ts` → `BreachProvider`. REST v3 `breachedaccount`. Returns breach metadata + data-class labels; **never passwords** (§3). Enable with `BREACH_PROVIDER=hibp` + `HIBP_API_KEY`. |
| **Commercial search API** (Bing/SerpAPI) | Interface ready (mock) | `SearchProvider`. Powers search/forum/blog sources. Now enriched with **Google-dork queries** (documents, paste sites, dev/social profiles) — `discovery/queries.ts`. Dorks run *via the search API*, never by crawling those sites. |
| **Data-broker directory** | ✅ Expanded (35, modeled on DeleteMe's 750+) | `packages/db/src/seed/brokers.ts`. Each broker carries a self-serve opt-out URL so the action workflow generates exact, broker-specific removal steps. Meant to grow toward full directory coverage. |
| **Screenshot capture** | Interface ready (mock) | `ScreenshotProvider` — before/after evidence. |

### Tier 2 — Staff / agent-side recon (NOT the consumer scan)
| Tool | Status | Why not consumer-scan |
|---|---|---|
| **Shodan** (infrastructure exposure) | ✅ Implemented, admin-gated | `shared/providers/shodan.ts` → `InfrastructureProvider`; staff endpoint `POST /osint/infrastructure` (audited). Shodan indexes *infrastructure*, not people — it only ties to an individual via a personal domain/IP, which the consumer identity model doesn't capture. No-op until `SHODAN_API_KEY` set. |
| **SecurityTrails** (DNS/domain history) | Recommended next (same pattern) | Useful only for users with a personal domain. |
| theHarvester · SpiderFoot · Recon-ng · Maltego · Nmap · OSINT Framework | Out of app (team/agent tooling) | CLI/frameworks, not hosted APIs. Embedding them in a consumer SaaS runtime is the wrong architecture and several would breach §3 (operating crawlers, doxxing-style aggregation). Fine for the internal security team or an agent's MCP toolbelt. |
| **HIBP MCP server** (`haveibeenpwned.com/mcp`, OAuth) | Optional, agent-side | Useful for *the developer/agent* to query HIBP interactively. The *app* uses the REST provider above at runtime. |

### Tier 3 — Prohibited by TwinID §3 (do NOT build)
- **Incogni-style automated submission.** Incogni auto-sends GDPR/CCPA erasure requests to 420+ brokers. TwinID's brief §3 explicitly forbids *automated submission of removal requests*: "MVP generates templates and instructions; the user sends them." **We deliberately do not replicate auto-submission.** What we *did* adopt from that model: (1) far broader broker coverage (DeleteMe-style directory), (2) **CCPA/CPRA + GDPR-aware request templates** (`actions/templates.ts` now cites the consumer's legal rights), and (3) status tracking (already present via action status + verification). The user stays in control and sends the request.
- Dark-web / breach-marketplace crawling; social-platform scraping or automated login; reverse-image / facial recognition; discovery on anyone but the verified account owner. All §3 prohibitions — none implemented.

## Recorded Future OSINT tool list — classification
hosted-API (integrate): Have I Been Pwned ✅, Shodan ✅ (staff), SecurityTrails (next),
BuiltWith / BGPView / Triage / RF Vuln DB (not relevant to personal footprint).
technique (apply in query gen): Google Dorks ✅.
framework/CLI (team/agent, not in-app): OSINT Framework, theHarvester, SpiderFoot,
Maltego, Nmap, Mitaka/extension tools.

## Recommended follow-ups
1. Add an optional **personal-domain / website** identity signal so Shodan + SecurityTrails
   have a real consumer input (today they're staff-only by design).
2. Implement the **SecurityTrails** provider (same interface pattern as Shodan/HIBP).
3. Grow the broker directory toward full DeleteMe-scale coverage; store per-broker
   removal *method* (form vs email vs CCPA portal) to tailor the generated steps.
4. Keep auto-submission **off** unless the §3 prohibition is formally lifted with legal sign-off.
