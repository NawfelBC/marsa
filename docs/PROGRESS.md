# Progress

This file is the resume point. A fresh session reads it top to bottom and continues from "Next concrete step".

## Current state

- **Current milestone:** **M3 — AI layer and Operator Console foundation** (in progress). M0–M2 complete.
- **Last verified state:** M2 gate passed; M3 tasks 1–4 merged into main and CI green. Live Gemini calls work (`pnpm ai:smoke --provider=gemini`, models and prices in B42); `pnpm fixtures:record` writes the recordings that offline mode replays (`AI_OFFLINE_MODE=true pnpm ai:smoke`), and a test replays every smoke case with the network blocked.
- **Next concrete step:** M3 gate verification (task 9) and the review ritual (task 10).

## M3 plan — AI layer and Operator Console foundation

Gate (11-milestones.md): a real Gemini call and a fake call both appear in the AI calls explorer with full detail; replay works; retry/backoff tested with MSW (429, 500, timeout, malformed JSON); offline mode works with the network disabled.

| # | Task | Where | Tests | Status |
|---|---|---|---|---|
| 1 | Provider interface, `LlmError`, `GeminiProvider` (`@google/genai` 2.28.0: structured output with zod 4 `toJSONSchema` + Gemini post-processing, inline files, timeouts, error mapping, usage), `FakeLlmProvider` (fixture key with anchor-normalised dates D21, replay / record / generic, latency, injected errors), factory (tenant `ai_config` → env tiers) | `packages/ai/src/provider/*` | unit + MSW (429, 500, timeout, malformed JSON, safety, MAX_TOKENS) | done |
| 2 | Prompt registry (front-matter validated, one active version per key, versions immutable), render (common system rules 06 §7.2, memory, inputs, files), schemas, cost table (`AI_PRICING_JSON`), budget guard (80/100/150 %, priority), evidence + number guard hooks, memory selection | `packages/ai/src/*` | unit | done |
| 3 | `callAi()`: validate → resolve → budget → memory → render → call with retries (3, backoff, retry-after) → parse + one repair → post-validate → escalate → persist `ai_calls` per attempt → memory usage → log; never throws provider errors | `packages/ai/src/call.ts`, `packages/db` repos for ai_calls/memory | integration (fake + MSW Gemini) | done |
| 4 | Smoke prompt `message.classify` v1 + schema + golden cases + recorded fixtures; offline mode (`AI_OFFLINE_MODE`, tenant `ai_config.offline`) | `packages/ai/prompts`, `packages/fixtures/recordings` | e2e of the pipeline with both providers | done: `createAiRuntime`, `pnpm ai:smoke`, `pnpm fixtures:record`, committed recordings, offline replay test |
| 5 | Observability writes: `request_log` (mutating requests and errors), `error_events` with fingerprints (route errors, action wrapper, job wrapper), `job_events` in the job runner, trace links | `apps/web`, `apps/worker`, `packages/db` | integration | done: `recordJobEvent`/`recordRequest`/`recordErrorEvent`, fingerprints (`@marsa/observability`), job wrapper (started/succeeded/retrying/failed), `tracedAction`/`tracedRoute` + `onRequestError`, user and tenant on the context |
| 6 | `/ops` console v1: header (tenant switcher, env badge, search by trace code / ref / quote / invoice / email), overview cards with thresholds, AI calls explorer + detail + replay with side-by-side diff, jobs (tabs, retry, cancel), trace view, errors, audit explorer, request log, worker heartbeats, `/ops/quality` shell | `apps/web/app/ops/*` | e2e | done: `opsConsoleRepo`, `@marsa/jobs`, `replayAiCall`, thresholds and health in `@marsa/core/ops`, all pages, `e2e/ops.spec.ts` |
| 7 | `ops.alerts_check` job (thresholds §5) with alerts through internalNotify; budget alerts | `apps/worker`, `packages/crew` or `apps/worker/jobs` | integration | done: `evaluateAlerts`/`planAlerts` in core, `ops_alerts` (migration 0007), `opsAlertsRepo`, worker job, alerts card on /ops, Mission Control attention chip (`crewNeedingAttention` + `crewOfJob`) |
| 8 | `pnpm eval` runner skeleton: suites from golden sets, scorers, `eval_runs`/`eval_results`, markdown report in `docs/evals/` | `packages/ai/src/eval` | unit + CI with fake | done: scorers, golden loader, runner + thresholds, markdown report, `pnpm eval`, 13 `message.classify` golden cases with recordings, CI step |
| 9 | Real Gemini call recorded (key in `.env`), visible in the explorer; replay on another version/model | | manual + e2e with fake | todo |
| 10 | Review ritual | | | todo |

## M2 plan — App shell and read-only core screens

Gate (11-milestones.md): with seed v2, Mission Control, Shipments and Shipment detail match the mockups (layout and fixed-point numbers, 09 §1.5) at 1440 and 390; empty-tenant versions show proper empty states; Playwright navigation passes on both viewports.

| # | Task | Where | Tests | Status |
|---|---|---|---|---|
| 1 | Pure helpers: periods (today from workdayStart, local day, ISO week, month, previous period), greeting, number words, relative time, durations, median, percent/delta; shipment presentation (mode/route/key-date labels, status chip, handled-by, urgency rank, docs counts); requirement generation from templates | `packages/core/src/{metrics,shipments,requirements}` | table tests incl. empty period, rejected-only, midnight boundary | done |
| 2 | `audit_log.feed` (activity-feed entries, B32); metric queries shared by UI, brief and seed:verify | migration, `packages/db/src/metrics/*` | integration: each metric against direct SQL; isolation cases | done |
| 3 | Screen repositories: Mission Control, shipments list (filters, sort, pagination, URL state), shipment detail (requirements, documents, linked emails, pending draft, parties, money, timeline) | `packages/db/src/repos/*` | integration + isolation | done |
| 4 | Seed v2: canonical fixed points (09 §1.5 for these screens) + deterministic generator (DEMO_SEED) for the background (customers, parties, 142 active + 60 closed shipments with requirements/documents/events, crew tasks, approvals history, quotes today, documents/invoices checked today, checks, messages); `pnpm seed:verify` through the same query functions; in CI | `packages/fixtures/src/demo/*`, `packages/db/src/seed/*` | seed:verify, determinism test | done |
| 5 | App shell: desktop top bar (pill nav with pending count, package gating, search placeholder, bell with unread dot, settings, avatar menu), mobile top bar + tab bar + `/app/more`, client-side link interceptor, placeholder pages for screens of later milestones | `apps/web/app/app/*`, `packages/ui` | e2e navigation both viewports | done |
| 6 | Mission Control desktop + mobile from the database; empty states | `app/app/page.tsx` | e2e fixed points + empty tenant | done |
| 7 | Shipments list desktop + mobile (KPIs, filters in URL, pagination, export to Excel, new shipment form generating requirements) | `app/app/shipments/*` | e2e filters/pagination/export, integration create | done |
| 8 | Shipment detail desktop + mobile (tracker, documents, linked emails, pending draft, parties, money with visibility rule, timeline) | `app/app/shipments/[ref]` | e2e KCS-10318 fixed points | done |
| 9 | Storage adapter (local, fake) + authenticated tenant-scoped `/api/files/[id]` | `packages/integrations`, `app/api/files/[id]` | integration + e2e (other tenant 404) | done |
| 10 | Review ritual: all checks, spec re-read, independent reviewer, walkthrough 1440/390, PROGRESS | | | done |

## M1 plan — Data model, tenancy, auth, audit

Gate (11-milestones.md): login, invite and password reset work for each role; tenant isolation integration suite passes (two tenants, every repo function); audit entries written for login, settings change, impersonation.

| # | Task | Where | Tests | Status |
|---|---|---|---|---|
| 1 | Enums (single source), RulesSchema with AE country-pack defaults incl. requirement templates (03 §8), roles/permissions, approval-limit helpers (02 §2.2, 04 §7) | `packages/core/src/{enums,rules,country/ae,roles,approvals}.ts` | table tests: defaults, invalid values with field errors, limit boundaries (≤ limit allowed), below-floor → manager | done |
| 2 | Drizzle schema for **every** table in 05 + additions (locations, notifications, charge_codes, accounting_mappings, login_attempts, user_tokens), check constraints for enum columns, indexes incl. `(tenant_id, …)`, partial unique on approvals idempotency, pg_trgm/HNSW indexes, append-only trigger on `audit_log` | `packages/db/src/schema/*`, migration | integration: migrate, audit UPDATE/DELETE refused, unique constraints | done |
| 3 | Tenant scope + repositories (`TenantContext` required; no raw tenant access outside `packages/db`), sequences helper, audit writer + `withAudit`, settings repo (zod-validated, diff audit) | `packages/db/src/{scope,repos/*,audit,sequences}.ts` | integration: isolation suite over every exported repo function with two tenants; sequences under concurrency | done |
| 4 | SystemMailer (smtp → Mailpit, fake) and `internalNotify` (tenant users + operators only, D4/D5) | `packages/integrations/src/{mailer,notify}` | integration: external recipient refused; email + notification row | done |
| 5 | Auth.js v5: credentials (argon2id) + optional Entra, JWT sessions with per-request user check (`is_active`, role, tenant, `session_version`), 12 h sliding / 30 d max, login rate limit (5/15 min), audit `auth.login_*` | `apps/web/auth.ts`, `lib/session.ts`, `app/login/*` | unit + e2e | done |
| 6 | Invites (7 days) and password reset (1 h, single use, bumps `session_version`) through `internalNotify`; Settings › Team (owner): list, invite, change role/department/limit, deactivate | `app/invite/[token]`, `app/login/reset/*`, `app/app/settings/team` | e2e via Mailpit for each role | done |
| 7 | Operator impersonation: minimal `/ops/tenants` + detail with "View as", signed cookie (2 h), banner on every page, audit start/end, 404 for non-operators | `app/ops/*`, `lib/impersonation.ts` | e2e + integration audit | done |
| 8 | Seed v1: operator, Khaleej Cargo Services (growth, demo), its 6 users, crew rows, connections, organizations, a handful of shipments | `packages/db/src/seed/*`, identity in `packages/fixtures/src/demo/identity.ts` | `pnpm db:seed` twice = same result | done |
| 9 | Authenticated `/app` placeholder (shell arrives in M2) with sign-out | `app/app/*` | e2e | done |
| 10 | CI: Mailpit service; review ritual; PROGRESS | | | done |

### How to run (for a fresh session)

```sh
pnpm install
pnpm env:init                 # fills .env from .env.example, generates secrets (never overwrites)
docker compose up -d --wait   # postgres+pgvector (5432), postgres-test (5433, in memory), mailpit (1025/8025)
pnpm db:migrate
pnpm dev                      # web http://localhost:3000 (/dev/kit) + worker (health http://localhost:3001/health)
pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration && pnpm build && pnpm e2e
```

`pnpm test:integration` and `pnpm e2e` use the `postgres-test` service; the test database must be migrated first (`TEST_DATABASE_URL` is migrated automatically by the integration global setup).

## Notes carried into later milestones

- **M2+:** the crew "need attention" chip (failed jobs, M3); a full shipment timeline page (100 events per page) behind "All activity"; documents open the raw PDF until the viewer drawer (M6); relinking emails (M5); a searchable customer filter. `/api/health/ready` (07 §6: DB, migrations up to date, storage, pg-boss schema) is not built yet. Every server action is wrapped in `tracedAction` and every route handler in `withRequestContext` (B25); add `userId`/`tenantId` to the run context from the session. `job_events` writes belong in `apps/worker/src/job-runner.ts`. New foreign keys between tenant tables need a `(tenant_id, x_id)` twin (B21; the isolation suite fails otherwise). New tenant-scoped repository functions need an isolation case, and new root exports of `@marsa/db` must be classified (tenancy.int.test.ts).
- **M4:** an impersonating operator approving needs the extra confirmation (02 §2.1, B30).
- **M2:** `packages/ui` renders plain `<a>` links (it cannot import `next/link`); add a small client-side link interceptor in the app shell so internal navigation is client-side. Both layouts render in one response (B4): avoid duplicate form fields inside a single `<form>` across the two layouts. The Mission Control "Crew output" card uses the `m-span-2` utility.
- **M12/M13:** `X-Frame-Options: DENY` must be relaxed for `/addin/*` (Office hosts) together with the full CSP and HSTS. Docker images and Terraform are not started (`infra/` is empty). E2E is not sharded (suite runs in ~4 s).
- **Arabic font:** Manrope has no Arabic glyphs; Arabic content falls back to the system Arabic font. Consider adding an Arabic face before demos that show Arabic drafts (scenario 7).

## Needs Nawfel

- Nothing blocking. Pushing to GitHub is authorised (B8).
- **Operator alerts:** set `OPERATOR_ALERT_EMAIL` (and later `OPERATOR_ALERT_WHATSAPP`) in production; without it alerts are stored and shown on /ops but not sent.
- **Gemini paid tier:** live calls work with the key in `.env`. Confirm the AI Studio project has billing enabled before any real client data, then set `GEMINI_PAID_TIER_CONFIRMED=true` (06 §3; until then non-demo tenants are refused in production).

## Milestone log

### M2 — App shell and read-only core screens · completed 2026-10-25

**Built**

- `@marsa/core`: periods (today from workdayStart, local day, week, month, like-for-like previous periods), wording (greeting, "Seven", durations, ages, dates), shipment presentation (mode/route/equipment/key-date labels, status chip, needs wording, handled-by, urgency ranks B32, journey tracker, requirement lines, gross margin), requirement generation from templates, container/AWB check digits, display names.
- `@marsa/db`: metric queries (tasks, crew working, approved without edits, quote requests, checked today with money flagged vs VAT at risk, activity feed), approvals/shipment-views/files repositories, migration 0006, demo clock offset (B41), seed v2 with `seed:verify` (B33, B36).
- `@marsa/fixtures`: the deterministic generator (canonical shipments, background volume, approvals, quotes, invoices, checks, ~28k crew task rows) with invariant tests.
- `@marsa/integrations`: storage adapter (local, fake).
- `apps/web`: the app shell (desktop top bar with pill nav, pending count, package gating, search, notifications and account menus; phone top bar, tab bar, More), Mission Control (auto-refresh 15 s), Shipments (KPIs, URL filters, pagination, Excel export, new shipment), Shipment detail (tracker, documents, emails, chase, parties, money with the visibility rule, activity), `/api/files/[id]` (tenant-scoped, inline only for PDF/images, sandboxed), placeholders for later screens, link interceptor, business clock (`APP_NOW`, B36/B41).

**Verified (and how)**

| Check | Result |
|---|---|
| `pnpm format:check`, `lint`, `typecheck` | pass |
| `pnpm test` | core 283 (≥ 95 % coverage), fixtures 11, ui 63, web 28, db 15, observability 10, worker 4, integrations 2, architecture 40 |
| `pnpm test:integration` | db 105 (isolation incl. new repos and metrics, metrics vs hand-made rows: empty period, only rejected, midnight boundary, median, money vs VAT; documents complete vs direct SQL; createShipment with templates; seed + seed:verify + demo clock), integrations 6, worker 5 |
| `pnpm seed:verify` | every canonical value of the M2 screens matches 09 §1.5 at the canonical anchor (also run in CI after E2E) |
| `pnpm build`, `pnpm e2e` | 92 passing at 1440 and 390: Mission Control fixed points, period switch, navigation (pill nav, tab bar, More, avatar menu), Shipments KPIs and first page, filters combined in the URL, LIKE escaping, export = list rows, KCS-10318 detail, file download and cross-tenant 404, unknown ref 404, new shipment (check digits, own tenant), Core package gating, money hidden for operations staff, empty tenant, axe on the three screens |
| Walkthrough 1440 / 390 | `docs/screenshots/m2-{mission-control,shipments,shipment-detail,more}-{desktop,mobile}.png` compared with design/png; fixes made: crew chip wording, short customer names, document order and titles, phone search width and highlighted stat, tracker detail alignment, dialog-free More sign-out styling |
| Independent review | 9 MED + LOW + nits; all fixed or recorded (B32–B34, B38, B40, B41) |

**Review findings handled differently:** shipment primary actions other than chases, parties as links and a full timeline page wait for the screens they open (M4–M6); the approvals' spec priorities (§2.5.1) are reconciled in M4 (B34).

**Known limitations:** the Approve/Send buttons are disabled with a reason until M4; the top-bar search goes to the Shipments search until M12.

### M1 — Data model, tenancy, auth, audit · completed 2026-10-25

**Built**

- `@marsa/core`: every enum in one place; RulesSchema (strict, AE defaults incl. the 03 §8 requirement templates), settings diff and operator-only paths; roles and approval limits (inclusive limits, personal overrides, margin floor, unknown amount needs the owner, operators never approve); names, local time and demo-anchor helpers.
- `@marsa/db`: the whole 05 data model (54 tables, enum CHECKs, tenant indexes, pg_trgm and HNSW), audit log append-only by trigger and deletable only for demo tenants (B18, B23), composite tenant foreign keys (B21). Opaque handles: `forTenant` / `asSystem` / `asOperator` (B16), `tenantWhere`, sequences, `writeAudit` / `withAudit`, repositories for auth, tenants and settings (overrides, strict, tenant-derived defaults: B17, B29), users and team (owner lock, link revocation: B27, B28), organizations, shipments, notifications, audit, operator console. Seed v1 (09 §1.1–1.2): operator, Khaleej Cargo Services and its six users, crew, connections, organizations, four fixed-point shipments.
- `@marsa/integrations`: system mailer (SMTP to Mailpit, fake) kept private, `createNotifier()` / internalNotify as the only internal send path; in-app notifications only through it (B24).
- `apps/web`: Auth.js v5 credentials (argon2id, per-email lock under an advisory lock, timing equaliser) and optional Entra bound to one directory and oid (B26); JWT with a per-request DB check (active, role, tenant, session version, 12 h idle / 30 d max); sign-in, forgot / reset (after-response, rate-limited), invite acceptance, sign-out; Settings › Team and access (owner only: invite, resend, edit role/department/limit/WhatsApp, deactivate); operator console `/ops/tenants` with "View as" (signed 2 h cookie, banner on every page, audited start/end); 404 for pages a role may not use; traced server actions and trusted client IPs (B25).

**Verified (and how)**

| Check | Result |
|---|---|
| `pnpm format:check`, `lint`, `typecheck` | pass |
| `pnpm test` | core 215 (≥ 95 % coverage enforced), ui 63, web 25, db 15 (static tenant guard, B22), observability 10, worker 4, integrations 1, architecture guards 40 |
| `pnpm test:integration` | db 78 (isolation over every repository function and top-level export, forged cross-tenant references refused, composite-key guard, settings, invites/reset/link revocation, concurrent owner removal, serialised login attempts, Entra oid binding, audit append-only and demo-only delete, constraints), integrations 6, worker 5 |
| `pnpm build` | pass |
| `pnpm e2e` | 70 passing (2 run on one width only) at 1440 and 390: sign-in for owner/manager/staff/operator, return to the requested page, audit rows, 404 rules, login lock, invites (staff, manager, owner) and resets (owner, manager, staff, operator) through Mailpit, single-use links, sessions ended by reset and deactivation, forged cross-tenant id refused by a server action, impersonation banner and audit |
| Gate: login, invite, reset for each role | covered by the E2E rows above |
| Gate: isolation suite | passes (two tenants, every exported function; root exports must be classified) |
| Gate: audit for login, settings, impersonation | integration + E2E assertions |
| Walkthrough 1440 / 390 | `docs/screenshots/m1-{login,team,edit}-{desktop,mobile}.png`; fixed: dialog text inherited table-cell alignment |
| Independent review | 19 findings + 6 nits; all fixed (B19 corrected, B21–B31) except as noted below |

**Review findings handled differently:** the invite form still says that an email "can't be invited" when it belongs to another tenant (emails are unique across Marsa, so some signal is unavoidable; the wording no longer says where). Impersonating operators keep Team powers; the extra confirmation applies to approvals in M4 (B30).

**Known limitations:** `/app` is a placeholder until the M2 shell; the Team table scrolls sideways at 390 px (the M2 shell brings the phone list layout); Entra sign-in is untested against a real directory (no app registration yet).

### M0 — Foundation and tooling · completed 2026-10-25

**Built**

- pnpm + Turborepo monorepo per 04 §3: `apps/web`, `apps/worker`, `packages/{config,core,observability,db,ai,integrations,crew,ui,fixtures}` (ai/integrations/crew/fixtures are documented skeletons). Shared tsconfig presets, Prettier, one ESLint flat config that enforces the dependency direction, allow-lists for `core` and `ui`, no cross-package relative imports, no IO/network/dynamic imports in `core`, no concrete adapters in apps, no `console` (B3, B12).
- `docker-compose.yml` (pgvector 0.8.7 on PG16, an in-memory test database, Mailpit), `.env.example` with every variable of 04 §10 (plus `STORAGE_LOCAL_PATH`, `WORKER_HEALTH_PORT`, `MARSA_VERSION`, `MARSA_COMMIT`, `TEST_DATABASE_URL`), `pnpm env:init`.
- `@marsa/core`: zod env loader that fails fast and lists every bad variable (conditional rules for Gemini, Azure storage, production mail, no fake AI in production — B13); ULID trace ids, `MR-XXXX-XXXX` short codes and parsing; money formatting in integer minor units (2/3/0-decimal currencies, bigint, parse round-trip) and number/percent formatting; crew catalogue with package gating and icons; clock; Result; `DATA_LOCATION_STATEMENT`.
- `@marsa/observability`: pino JSON logs with `ts`, `event`, service/env, redaction (camel/snake/Capitalised, 4 levels deep, HTTP-client error shapes), AsyncLocalStorage run context and the mixin that stamps traceId/tenantId/userId/job/crewRole.
- `@marsa/db`: Drizzle + `pg`, committed SQL migrations (extensions `vector` + `pg_trgm`; `worker_heartbeats`), `pnpm db:migrate`, `pnpm db:seed` entry point (seed v1 arrives in M1), heartbeat helpers.
- `@marsa/ui`: the kit CSS copied byte-for-byte (diff-tested) plus `marsa-app.css` (focus ring, reduced motion, fluid phone shell, safe areas, responsive switch, ≥ 44 px phone hit areas, select/textarea/file drop/dialog/toast/skeleton, empty/error/loading states) and every component of 08 §3: app frame (TopBar, PillNav, CountBadge, GlobalSearch, IconButton, Avatar, Breadcrumbs, PageHead), typography, Card/CardHeader/Inset/Divider, Button (variants, sizes, loading, accessible disabled reasons, link buttons), Segmented, Tabs (links or ARIA tablist), Switch, Chip/IconTile/Dot/CheckLine, Stat, Progress, ListRow, DataTable, FieldGrid/Field, Timeline, Label/Input/InputWithSuffix/SearchInput/Select/Textarea, FileDrop, Dialog, Toast, Skeleton, EmptyState/ErrorState/LoadingRows, the phone shell (MobileShell, MobileTopBar, MobileIconButton, MobileBody, MobileHello, MobileSection, MobileCard, StatGrid, MobileStat, FilterChips, MobileList/Item, GroupedList/Cell, KeyValue, StickyActionBar, TabBar), DesktopOnly/MobileOnly (B4), crew icons.
- `apps/web`: Next 16 App Router; kit CSS global; self-hosted Manrope/JetBrains Mono subsets that include "→" (B5); `/dev/kit` (every component, every variant; 404 outside development/test); `/api/health`; proxy assigning `x-trace-id` + `mr_trace` cookie (B10); `withRequestContext()`; env validated at start; `onRequestError` logging traceId + digest; kit-styled not-found and error boundary showing the MR- reference; baseline security headers.
- `apps/worker`: pg-boss 12, `worker.heartbeat` cron job through the queue, 30 s direct heartbeat, `/health` that fails when heartbeats stop (B14), migration check at start, graceful shutdown, job wrapper restoring the trace context; esbuild bundle with all dependencies (no node_modules needed at runtime).
- Playwright (desktop 1440×900, mobile 390×844) and GitHub Actions CI: install, format, lint + architecture rules, typecheck, unit, migrate, integration, build, bundle secret scan, E2E, dependency audit.

**Verified (and how)**

| Check | Result |
|---|---|
| `pnpm format:check`, `lint`, `typecheck` | pass (10/10 packages) |
| `pnpm test` | 207 unit tests (core 126 with ≥ 95 % coverage thresholds enforced, ui 63, observability 10, worker 4, web 4) + 28 architecture guard tests |
| `pnpm test:integration` | 9 tests against the real test database (migrations idempotent, extensions present incl. pgvector ≥ 0.8, heartbeat upsert/prune, worker processes a pg-boss job with the trace in its logs, refuses an unmigrated database) |
| `pnpm build` | web and worker build with no warnings; bundled worker started and answered `/health`, stopped cleanly on SIGTERM |
| `pnpm e2e` | 27 tests at 1440 and 390: every kit section and component renders, fonts and tokens load, no horizontal scroll, axe has no serious/critical violations, switches/tabs/dialog/toasts/segmented work, disabled reasons are focusable and announced, phone touch targets hit-test at ≥ 44 px, trace header kept/replaced correctly, not-found page, server error shows the matching MR- reference |
| Gate: `docker compose up` + `pnpm dev` | web served `/dev/kit` (200) and `/api/health`; worker healthy; the scheduled `worker.heartbeat` cron job ran through pg-boss |
| Gate: kit matches the mockups at both widths | side-by-side screenshot review against `design/png` (top bar, page head, stats, rows, table, chips, buttons, forms, tabs, phone shell); fixes made: route arrow glyph (font subset), button-tab underline clipping, native button appearance, loading-button opacity and name, wrapping top-bar tools. Records: `docs/screenshots/m0-kit-desktop.png`, `m0-kit-mobile.png` |
| Gate: CI green | GitHub Actions run on `main` green (all steps incl. E2E) |
| Independent review | a reviewer subagent with only the spec sections and the diff reported 20 findings; all fixed except the deferrals below |

**Review findings deferred, with reasons:** E2E sharding (suite takes ~4 s); Docker build in CI and `/api/health/ready` (no images or migration metadata yet: M1/M13); CSP, HSTS and the add-in frame exception (M13 security pass); `parseMoneyToMinor` returns `number` (amounts above 2^53 minor units are out of any realistic range and return null).

**Known limitations:** the landing page is a placeholder until M12; `/login` and `/app` do not exist until M1/M2; no Arabic font face yet.
