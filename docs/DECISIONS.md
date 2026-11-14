# Decisions

This file records decisions that resolve ambiguities. The entries below were made during the handover review and are **authoritative**: if any other document still says something different, this file wins. Add your own entries below as you build (date, decision, reason).

## Handover decisions (2026-10-25)

### Money and pricing
- **D1. Quote rounding.** Sell lines are computed in fils without rounding. Each option total is rounded to the nearest `roundSellTo` (default AED 1), half up. The rounding difference is absorbed into the base freight line so lines always sum to the total. Margin = rounded total − cost total. Q-1194: 5,102 × 1.14 = 5,816.28 → **AED 5,816** (margin 714); 5,870 × 1.14 = 6,691.80 → **AED 6,692** (margin 822).
- **D2. Two percentages.** `markup_percent = margin / cost` (quotes, margin floor). `gross_margin_percent = margin / sell` (shipment financials, reports). Screens always label which one they show.
- **D3. Q-1194 seed rows.** The DXB→FRA air rates are seeded exactly as listed in `09-demo.md` §1.5 (all weight breaks, so the break-point rule cannot pick a cheaper higher break). The only AEDXB air-export local charge is origin handling AED 350. There is no memory rule about the 350; memory examples in the seed concern wording/formatting only.

### Sending and approvals
- **D4. Two kinds of sending.** *External sends* (to customers, carriers, partners, suppliers, accounting systems, TMS) happen **only** in the approval executor. *Internal sends* (to the tenant's own users and to the operator: morning brief, weekly report, owner WhatsApp conversation, in-app notifications, invites, password resets, operator alerts) go through one module, `internalNotify`, and never reach external recipients. The guard test asserts: external adapter send/post methods are referenced only from the executor; `internalNotify` only accepts recipients who are users of the tenant or operators.
- **D5. System email.** A `SystemMailer` adapter (SMTP; Azure Communication Services Email in production; Mailpit in dev; fake in tests) with env `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`. Used only by `internalNotify`.
- **D6. Owner approval by WhatsApp** always needs a confirmation step: owner says "approve the Al Majid quote" → Marsa replies "Reply YES to send Q-1194 (AED 5,816) to Al Majid Trading" → only "YES" (within 10 minutes, within the owner's approval limit) approves it. Intent parsing is AI (`brief.parse_owner_reply`); the match to a specific approval and the limit check are code.
- **D7. Customer Service Officer replies are external sends.** By default each WhatsApp reply is an approval (fast approve from mobile). Operator-locked policies can unlock automatic replies per category: `concierge.autoReplyStatus` and `concierge.instantPrices` (both off and locked in v1; the demo shows them as locked).
- **D8. What is in the approvals queue at a time.** Fail-level mismatches create `resolve_mismatch` approvals; warn-level mismatches only appear on the Document check screen and shipment page. Clean supplier invoices are collected into **one** batch approval per day ("Post 14 checked invoices"), created at the tenant's `invoiceBatchTime` (default 16:00); flagged invoices get individual approvals. Dormant-customer check-ins are drafted on Mondays. The seed in `09-demo.md` §1.5 lists exactly the 7 pending approvals at the demo anchor and states what happened to everything else.
- **D9. Crew modes.** Clients (owner/manager) can switch a crew member between `off` and `draft_only`, or down from `normal`. Moving to `normal` requires the operator and a passing tenant golden test (`06-ai-layer.md` §14). Demo tenants (`is_demo`) are exempt. `draft_only`: approving marks the approval `copied` and sends nothing.
- **D10. Approval status `cancelled`** is added (e.g. a chase no longer needed because the document arrived, a reminder for an invoice that got paid). `expired` is only for time-outs.

### Metrics
- **D11. "Today".** The Mission Control hero number ("571 tasks since 07:00") counts from the tenant's `workdayStart`. Crew cards and "Checked today" count from 00:00 local. The Mission Control mockup labels say which.
- **D12. "Crew members working"** = hired (enabled, not `off`) crew members with at least one task in the last 60 minutes. Demo: 9 hired, 8 working. (Window widened to the local day by B107.)
- **D13. "Shipments needing attention"** = `status_flag ≠ ok` **or** has a pending approval tied to the shipment. Sorted by urgency; Mission Control shows the top 4.
- **D14. "Money flagged"** = sum over open invoice checks of the money at stake: arithmetic gap, overcharge vs expected cost, full invoice total for a suspected duplicate. VAT/TRN-format issues count separately as "VAT at risk", not in money flagged.
- **D15. Approved without edits** = approvals in `executed` or `copied` whose final payload equals the original payload, divided by all decided approvals (approved + rejected) in the period. One definition, used everywhere.
- **D16. Brief period.** Each brief covers everything since the previous brief's period ended (Monday's brief covers Friday to Sunday).

### AI layer
- **D17. Prompt keys, tiers and schemas** are defined only in `06-ai-layer.md` §10. Other docs refer to those keys. Added prompts: `invoice.map_charge_codes`, `quote.classify_outcome`, `brief.parse_owner_reply`, `knowledge.rewrite_query`, `mismatch.draft_correction`, `quote.draft_question`, `invoice.draft_supplier_query`, `tender.draft_cover`, `memory.propose_rule`, `document.ocr_text`.
- **D18. Confidence thresholds** are defined only in `06-ai-layer.md` §8.3 (≥ 0.85 accepted; 0.60–0.85 used but mismatches are `warn`; < 0.60 not used → `needs_review`).
- **D19. Evaluation sets and thresholds** are defined only in `10-testing.md` §4: critical fields (numbers, references, parties) ≥ 98%; classification and other fields ≥ 95%.
- **D20. Memory.** Examples from edits are active immediately (max 3 injected per call). Rules are proposed (by `memory.propose_rule` or manually) and need confirmation by a manager or the operator before becoming active.
- **D21. Offline fixtures survive date shifts.** Before hashing inputs for fixtures, anchor-relative dates are rewritten as offsets from the demo anchor (e.g. `{{anchor+2d}}`). A test replays every demo scenario after shifting the anchor by ±30 days.
- **D22. Budget.** At 80%: operator alert. At 100%: high-priority prompts continue, low-priority work is queued. At 150%: hard stop with an operator alert. (`06-ai-layer.md` §12.)

### Channels and auth
- **D23. Auth sessions.** Auth.js with the **JWT** session strategy (required for the Credentials provider). On every request the server loads the user by id and checks `is_active`, role, tenant and `session_version`. Incrementing `session_version` signs the user out everywhere.
- **D24. Outlook add-in auth** uses a token, not cookies. The Office dialog signs in at `/login?addin=1` and returns a short-lived signed token through `Office.context.ui.messageParent`. The task pane keeps it in memory and calls `/api/addin/*` with a bearer header. The token can be refreshed through the dialog. The main app cookies stay `SameSite=Lax`.
- **D25. WhatsApp brief template.** The approved Meta template has a fixed body with fixed lines. Variables are single-line values only (numbers, short decision titles, no line breaks). The AI may phrase only the short decision titles. Free-form follow-ups happen only inside the 24-hour session window after the owner replies.

### Data and names
- **D26. Document requirement templates** live only in `03-freight-domain.md` §8. They use valid shipment stages plus a `due_offset`. Added `doc_type` values: `booking_confirmation`, `road_consignment_note`, `insurance_certificate`, `shipping_instructions`, `export_declaration`, `permit`.
- **D27. Valid demo container numbers:** `MSKU4821930`, `MSCU6612083`. The mockup numbers `MSKU4821937` and `MSCU6612084` are negative test cases (they fail the check digit).
- **D28. Rate request subject tag** is `[RR-<id>]`. `MR-` is reserved for trace short codes.
- **D29. Names.** Integration test command `pnpm test:integration`. Fixture recording `AI_FAKE_MODE=record` via `pnpm fixtures:record`, stored in `packages/fixtures/recordings/`. AI cost table `packages/ai/src/cost.ts` (overridable by `AI_PRICING_JSON`). Reference parsers `packages/core/src/refs/`. Retention env `AI_CALLS_RETENTION_DAYS`. Tenant settings key `settings.baseline`. Data location sentence is one constant `DATA_LOCATION_STATEMENT` in `packages/core/src/copy.ts`: "Your data is stored in the UAE. We use paid AI services that don't train on your data." (wording changed in B166)
- **D30. Weekly report languages.** The weekly report is produced in English and Arabic (owner's choice of which to receive, both stored), as in the signed-off product description.
- **D31. Role wording.** Every crew member line in the UI says it *assists* a team. Core tenants see unbilled-cost hints as view-only (the action belongs to the Full-package Cost Controller).
- **D32. Vector search.** Use pgvector ≥ 0.8 with `hnsw.iterative_scan` enabled (or over-fetch then filter) so tenant-filtered searches return enough rows.

## Build decisions

Format: date · decision · reason · how to reverse.

- **B1 (2026-10-25) · Repository layout.** The handover pack was unpacked into `marsa-handover/` inside the git repo; its contents were moved to the repository root so the paths in `CLAUDE.md` (`docs/…`, `design/…`) resolve as written. · `04-architecture.md` §3 puts `CLAUDE.md`, `docs/`, `design/` at the root. · `git mv` back into a subfolder.
- **B2 (2026-10-25) · Tool versions.** Node 24 LTS (CI, Docker; local dev also works on Node 26), pnpm 10, Turborepo 2, Next.js 16.4, React 19.3, **TypeScript 6.0** (not 7.0: typescript-eslint supports `<6.1`), **ESLint 9.39** (not 10: `eslint-plugin-react`/`import`/`jsx-a11y` used by `eslint-config-next` declare ESLint ≤ 9), Vitest 5, Playwright 1.64, Drizzle ORM 0.45 with the `pg` driver (same driver as pg-boss, one connection library), pg-boss 12, zod 4, pino 10, lucide-react 1.x. Exact versions are pinned in `package.json` files. · Current stable releases that work together. · Bump in `package.json` once the ecosystem supports TS 7 / ESLint 10.
- **B3 (2026-10-25) · New package `packages/observability`.** pino logger with redaction, AsyncLocalStorage context (`runWithContext`, `getContext`) and the log mixin live here. Dependency order becomes `core ← observability ← db ← ai ← integrations ← crew ← apps`. · `core` must stay free of IO (`10-testing.md` §3.2), and both apps plus every server package need the logger; `07-observability.md` §1.2 puts types in `core` and wiring outside it. · Fold into `packages/db` if preferred.
- **B4 (2026-10-25) · Responsive rendering.** Pages render the desktop and the phone layout in the same response; CSS (`@media (max-width: 767px)`) shows exactly one (`DesktopOnly` / `MobileOnly` in `packages/ui`). · The server cannot know the viewport, user-agent sniffing is unreliable, and the spec requires one route per screen with different layouts below 768 px. Hidden layouts are `display:none`, so they are out of the accessibility tree and role-based Playwright selectors only see the visible one. · Replace with client-side switching if page weight becomes a problem.
- **B5 (2026-10-25) · Fonts self-hosted through `next/font/local`.** Manrope (variable, 200–800) and JetBrains Mono (variable) woff2 subsets built with fontTools from the upstream google/fonts variable TTFs (OFL) are committed in `apps/web/app/fonts/` (regeneration command in its README). The Fontsource subsets were rejected because they lack "→", which the routes use everywhere. · `next/font/google` downloads fonts at build time, which breaks a cold offline build for walk-in demos (`09-demo.md` §3.5); the variable Manrope also renders the kit's 650/750 weights exactly. · Switch to `next/font/google` by changing `apps/web/app/fonts.ts`.
- **B6 (2026-10-25) · CSS kit kept verbatim.** `design/css/marsa.css` and `marsa-mobile.css` are copied unchanged into `packages/ui/styles/`. Everything the kit lacks (global focus ring, reduced motion, fluid phone shell instead of the fixed 390 px mockup frame, safe-area padding, Select/Textarea/FileDrop/Dialog/Toast/Skeleton, empty/error/loading states, button loading/disabled) lives in `packages/ui/styles/marsa-app.css`, built only from kit tokens. · Keeps the kit the single source of truth (`04-architecture.md` §2); a diff test asserts the copies equal `design/css`. · n/a.
- **B7 (2026-10-25) · `Button` uses an `href` prop instead of `asChild`.** · Covers every use in the mockups (links styled as buttons) without a Slot dependency. · Add `asChild` with a small Slot if a case appears.
- **B8 (2026-10-25) · Pushing to GitHub.** Nawfel authorised pushing to `origin` at any time. `main` is pushed after commits so GitHub Actions CI runs on every step. · CI green is part of every gate. · Stop pushing; run CI steps locally.
- **B9 (2026-10-25) · Local env file.** All apps and scripts read the repository-root `.env` (Next.js via `@next/env` in `next.config.ts`, the worker and scripts via `node --env-file-if-exists`). `pnpm env:init` appends any variable missing from `.env` using `.env.example`, generating random `AUTH_SECRET`/`ENCRYPTION_KEY` values; it never overwrites existing values. · One file for the whole monorepo; no secrets in code. · Use per-app `.env` files instead.
- **B10 (2026-10-25) · Trace reference in the browser via a cookie.** The proxy sets a non-sensitive `mr_trace` cookie (the request's ULID, 1 h, `SameSite=Lax`, not httpOnly) alongside the `x-trace-id` header. The client error boundary reads it to show `MR-XXXX-XXXX`; `onRequestError` logs the same traceId with Next's digest. · 07 §1.3 requires the MR- reference on every user-facing error, and static pages cannot embed per-request data. · Replace with a header read in a dynamic layout if the cookie is ever unwanted.
- **B11 (2026-10-25) · Phone touch targets.** Below 768 px every kit control smaller than 44 px gets an invisible `::before` hit area (insets account for borders; the chip scroller gets offset padding so it does not clip them). The kit's visual sizes are unchanged. · 08 §4/§9 require ≥ 44 px while the mockups draw 32–40 px controls; mockups win for visuals, the spec for behaviour. · Remove the block in `marsa-app.css`.
- **B12 (2026-10-25) · Adapter export convention.** `@marsa/integrations` exports interfaces, the factory and `internalNotify` from its root; concrete adapters only from `@marsa/integrations/adapters/*`, which apps may not import (ESLint + architecture test). Relative imports across workspace packages are forbidden everywhere; `core` and `ui` use import allow-lists (`core`: zod; `ui`: React, lucide-react, `@marsa/core`). · Makes 04 §3's dependency rules enforceable instead of advisory. · Edit `eslint.config.mjs`.
- **B13 (2026-10-25) · The fake AI provider is refused in production.** `APP_ENV=production` requires a real `AI_PROVIDER` unless `AI_OFFLINE_MODE=true`. · A default of `fake` would silently give real client data stub answers. · Remove the check in `packages/core/src/env.ts`.
- **B14 (2026-10-25) · Worker health means "beating", not "started".** `/health` returns 200 only when the queue runs and the last heartbeat write is newer than 2 × interval + 5 s; the worker refuses to start before migrations ran, and the heartbeat job prunes rows older than 24 h. · A worker with a dead database must fail its probe (07 §6). · n/a.
- **B15 (2026-10-25) · Data-model refinements.** Enum columns are `text` with CHECK constraints generated from `packages/core/src/enums.ts` (adding a value is a migration that rewrites the constraint; no Postgres enum types). `documents.page_range int4range` is stored as `page_start`/`page_end` integers (simpler queries; uniqueness on (file, start, end)). The Auth.js Drizzle adapter tables (`accounts`, `verification_tokens`) are not created: sessions are JWT (D23) and Entra users are linked through `users.entra_oid`. New tables: `user_tokens` (hashed invite/reset tokens), `login_attempts` (sign-in lock), `error_groups` (operator triage state). Extra shipment columns support templates and lists: `current_location`, `is_insured`, `is_regulated`, `we_booked_main_freight`, `refs_normalized`. · Keeps the 05 concepts with fewer moving parts. · New migrations.
- **B16 (2026-10-25) · Tenant scoping through opaque handles.** `@marsa/db` exports only `connect()` → `Db`, and `forTenant(db, ctx)` / `asSystem(db)` / `asOperator(db, operator)` handles; the drizzle instance behind them is reachable only inside `packages/db` (repositories filter with `tenantWhere`). Raw access is `@marsa/db/admin` (migrations, seed, tests), forbidden in apps/ai/integrations/crew by ESLint. An isolation suite runs every exported tenant-scoped repository function with another tenant's scope and fails when a new function has no case. Postgres row-level security remains an optional later hardening (04 §6); the handle design allows adding `set_config('app.tenant_id')` per transaction without touching callers. · 04 §6 "no exported way to query a tenant table without a TenantContext". · n/a.
- **B17 (2026-10-25) · Settings stored as overrides.** `tenants.settings` keeps only what a tenant changed; RulesSchema fills defaults on every read, so improved defaults reach tenants that never touched a value. The audit diff compares the fully parsed rules before and after. · Avoids freezing defaults into every tenant. · Store the parsed object instead.
- **B18 (2026-10-25) · Audit append-only enforced in the database.** Triggers refuse UPDATE, DELETE and TRUNCATE on `audit_log`; a demo reset (only) may delete rows by setting `marsa.allow_audit_delete = on` with `SET LOCAL` in its own transaction. · 04 §11 "append-only (no update/delete in application code)" made impossible rather than conventional. · Drop the triggers in a migration.
- **B19 (2026-10-25) · Authentication details.** Auth.js v5 (`next-auth@5.0.0-beta.32`, the v5 line D23 refers to). The JWT carries user id, session version and timestamps only; `lib/session.ts` re-reads the user on every request. A DB-free `auth.config.ts` is shared with the proxy so the 12 h sliding expiry is refreshed on every request (the `lastSeen` timestamp moves at most every 5 minutes, but Auth.js re-signs and rewrites the session cookie on every `auth()` call; corrected 2026-10-25 after the M1 review); `auth.ts` adds the providers. Unknown emails are verified against a real argon2 hash so timing does not reveal accounts; failed attempts count per email (5 per 15 minutes; refused attempts during a lock are not counted, so the lock lifts 15 minutes after the first failure in the window). Password reset requests always get the same answer, at the same speed (the work runs after the response), and at most 3 links per account per hour. Pages a role may not use (`/app/settings/team` for non-owners, `/ops` for non-operators) return 404. The demo operator account is `nawfel@marsa.local` (fixtures identity), password from `DEMO_PASSWORD`. · Spec 02 §2.1 / D23. · n/a.
- **B20 (2026-10-25) · Demo seed anchor default.** `pnpm db:seed` without `--anchor` uses now, moved back to the latest Tuesday–Thursday when today is not one (the "pretend today is a working day" default for walk-ins, 09 §1.3); `--no-working-day` keeps the real day. Tests and E2E seed at the canonical anchor (27 Oct 2026 09:46 Dubai). · Mid-week volumes match the mockups. · Pass `--anchor`.
- **B21 (2026-10-25) · Tenant integrity enforced by composite foreign keys.** Migration 0004 gives every foreign key between two tenant-owned tables (tenant_id NOT NULL) a twin `(tenant_id, x_id) → (tenant_id, id)`, so a row can never point at another tenant's row, whatever the code does (M1 review: `createShipment` accepted another tenant's organization id). Exempt: `approvals.decided_by_operator_id` (operators have no tenant) and tables with a nullable tenant_id (audit_log, ai_calls, request_log, eval_cases, user_tokens). The isolation suite fails when a new key lacks its twin. · 10-testing #58 (forged ids) held by the database, not by every repository remembering a check. · Drop the `*_tenant_fk` constraints.
- **B22 (2026-10-25) · Static tenant guard.** `packages/db/src/tenant-guard.test.ts` scans tenant-scoped modules: every `unwrap(...)` query chain must use `tenantWhere(` or the scope's `tenantId`, or carry a `cross-tenant:` comment saying why (today: the global email-uniqueness check on invite, and system audit rows). · 10-testing §3.2 guard test, alongside the isolation suite. · Delete the test.
- **B23 (2026-10-25) · Demo-only audit deletion.** Migration 0005 narrows the B18 escape hatch: even with `marsa.allow_audit_delete = on`, only rows of an `is_demo` tenant can be deleted. `deleteTenantData` refuses non-demo tenants, and the seed refuses `APP_ENV=production`. · A real client's history can never be removed. · Revert 0005.
- **B24 (2026-10-25) · Mail stays inside integrations.** `@marsa/integrations` no longer exports the system mailer; apps get `createNotifier()`, whose only method is internalNotify's send. `nodemailer` may be imported only by the SMTP adapter, and in-app notifications are created only through `@marsa/db/notify-store`, importable only by internalNotify (ESLint, guarded by `scripts/architecture.test.mjs`). `MAILER_DRIVER=fake` is refused in production. · D4 enforced by structure rather than a regex. · Re-export the mailer.
- **B25 (2026-10-25) · Request trace ids and client IPs.** Server actions are wrapped in `tracedAction` (and the Auth.js route in `withRequestContext`), so every audit row and log line of a request carries the proxy's traceId, matching the MR- reference users see. Audit IPs are read from X-Forwarded-For counting `TRUSTED_PROXY_HOPS` (default 1) from the right; entries further left are client-supplied and ignored. · 07 §1.2; a forged header must not land in the audit trail. · Set `TRUSTED_PROXY_HOPS` to match the deployment (M13).
- **B26 (2026-10-25) · Microsoft Entra sign-in is bound to one directory and one object id.** `MS_TENANT` must be a directory id (multi-tenant values are refused at startup); tokens from any other directory are refused; the user is found by the email claim only on the first sign-in, which binds the Entra `oid`, and later sign-ins must present the same `oid`. There is no fallback to `preferred_username`. · Prevents an account that merely claims a user's email from taking it over ("nOAuth"). · Per-tenant directories, when real clients connect their own Entra, become a connection setting (M13).
- **B27 (2026-10-25) · Owner and login races are serialised with advisory locks.** Removing or demoting an owner takes `pg_advisory_xact_lock` on the tenant and re-checks "at least one other active owner" inside the same transaction; a sign-in attempt counts, verifies and records under a per-email lock. · The M1 review showed two owners could remove each other, and parallel attempts could bypass the 5-per-15-minutes lock. · n/a.
- **B28 (2026-10-25) · Email links are revoked together.** Using any link (invite or reset) revokes all of the user's other outstanding links, an invite stops working once a password exists, and deactivation revokes all links (so reactivation does not revive them). · An old invite must not set a password after a reset. · n/a.
- **B29 (2026-10-25) · Settings are strict and tenant-derived.** RulesSchema rejects unknown keys at every level (a typo is a field error, never saved). A save that changes nothing writes nothing and no audit row. `general.timezone` and `general.currency` default from the tenant row and are written back to it when changed (one source of truth). `brief.recipients` defaults to the tenant's first active owner until someone sets it (02 §2.2 `[ownerUserId]`). · M1 review findings 8 and 19. · n/a.
- **B30 (2026-10-25) · Impersonation end and expiry in the audit trail.** Ending "View as" and signing out while viewing both write `operator.impersonation_ended`; the start row records `expiresAt`, which stands for the end when the 2-hour cookie simply lapses (no request is guaranteed after it). An impersonating operator has the viewed user's full powers, including Team; the extra confirmation the spec asks for applies to approvals and arrives with them in M4. · 02 §2.1, 07 §4.8. · n/a.
- **B31 (2026-10-25) · Unknown amounts need the owner.** An amount-based approval whose amount is null requires the owner, and a personal limit never covers it. · Unknown never means "small". · n/a.
- **B32 (2026-10-25) · Activity feed, attention and list order.** "Live crew activity" shows crew audit rows marked `feed` (one per unit of work a person cares about: a drafted quote, a linked batch, a flagged mismatch, a posting, a brief), not every task row; otherwise 571 task rows since 07:00 could never leave the 07:30 brief among the latest six (09 §1.5). Shipment urgency: 1 blocking document missing, 2 failed cross-check, 3 pending approval, 4 overdue papers requested, 5 low-severity mismatch. "Needs attention" (list filter, phone section, chip count) is urgency 1–4; the KPI card counts `status_flag ≠ ok` (02 §2.6). The default list order is needs attention by urgency, then latest activity, 10 rows per page; it reproduces the canonical first page ("Showing 10 of 142"), where the on-track rows are not in key-date order (the seed makes the six on-track rows the latest touched, in the 09:40 email batch). A pending approval always qualifies, a flagged shipment with no explained issue falls back to urgency 4 ("Needs attention"), overdue papers on an unflagged shipment show as "… overdue" (urgency 5), and missing documents are ranked deterministically (overdue first, earliest due, document order). Mission Control's attention table (D13) ranks urgency, then the nearest key date. · 09 §1.5 page 1 and the activity list. · Change `compareRows` / the feed flag.
- **B33 (2026-10-25) · Seed reconciliations.** Today's 41 checked invoices = 3 flagged + 14 ready to post (AED 61,204) + 24 exact re-sends closed as duplicates (nothing at stake); today's quote numbers are Q-1171–Q-1193 without Q-1182 (Bluewave, 3 days old) plus Q-1194; the 24 "duplicate" invoices are a placeholder that M7 replaces with 09's October mix (389 posted, 23 flagged, 5 duplicates); approval titles are the 09 queue titles, used on Mission Control too; KCS-10318's latest linked emails include today's arrival notice (09's list predates its own arrival-notice resolution); canonical export shipments waive template rows the mockup counts leave out (telex release, customer's broker files the declaration, booked by the customer), and KCS-10318 lists the delivery order before arrival. · Contradictions inside 09 §1.5; the Invoices milestone (M7) revisits invoice states. · Edit packages/fixtures/src/demo.
- **B34 (2026-10-25) · Approvals: newest first within a priority.** 02 §2.4 says oldest first, but the mockups (Mission Control, Approvals) list the newest first within the same priority. The seed sets the priorities that reproduce the mockup order: the five shown items `normal`, the Horizon Foods draft and the Bluewave follow-up `low`. §2.5.1's priority rules (quotes, mismatches and VAT items `high`, a blocking document within 48 h of ETA `urgent`) cannot reproduce the mockup order under either tie-break; M4's engine will compute priorities and must keep the canonical seed's order (it will re-seed with the computed priorities and verify the top 5 in seed:verify). · Mockup order. · Flip the comparator in approvalsRepo.pendingForUser.
- **B35 (2026-10-25) · "All N crew members working".** The chip says "All" when every continuously working hired crew member had a task in the last hour; scheduled crew (the Chief of Staff) are hired but not counted for "all" (09: 9 hired, 8 working, "All 8 crew members working"). · Resolves D12 with the canonical chip. · Remove the role from SCHEDULED_ROLES.
- **B36 (2026-10-25) · Seed times and the business clock.** Every seeded time is stored as minutes from the anchor's "now", so a seed at another time of day shifts everything by the same amount (09 §1.3); the canonical values are defined at 09:46 and `seed:verify` warns otherwise. `APP_NOW` pins the business clock (screens, metrics, new shipments) for E2E and walkthroughs; it is refused in production, and sign-in, sessions, tokens and rate limits always use real time. · Deterministic screens in tests without faking the auth clock. · Unset APP_NOW.
- **B37 (2026-10-25) · Period comparisons.** "+12% vs last Tuesday" compares today since workdayStart with the same hours one week earlier, computed from rows (the seed puts 510 of last Tuesday's 571 tasks between 07:00 and 09:46); Week and Month compare the same elapsed part of the previous week/month. · Like-for-like deltas on partial periods. · n/a.
- **B38 (2026-10-25) · M2 interim behaviour.** Approve/Send buttons render disabled with a reason until the approvals engine (M4); approval pages are read-only; the top-bar search submits to the Shipments search until the command palette (M12); demo documents without a stored file are served as a watermarked sample PDF; the Azure storage driver arrives with deployment (M13); placeholder pages hold the screens of later milestones; the "{k} crew members need attention" chip (a failed job in the last 30 minutes) arrives with job events in M3; "Open in {TMS}" stays hidden until a TMS adapter provides deep links (a configured but disconnected TMS shows the disabled reason, 09 §1.5). Mission Control refreshes every 15 s while visible (02 §2.4). · Read-only milestone. · Each later milestone replaces its part.
- **B39 (2026-10-25) · Process-wide database handle registry.** The WeakMaps behind the opaque handles live on `globalThis`: Next bundles route handlers apart from pages, and a handle created by one copy of `@marsa/db` must be usable by the other. · Route handlers failed with "Unknown database handle". · n/a.
- **B40 (2026-10-25) · Creating shipments by hand.** Any client role may create a shipment (staff run day-to-day operations; roles gate decisions, not data entry). Container numbers are separated by commas or new lines (spaces inside a number are allowed, "MSCU 6612083"), carry the container type picked in the form (never assumed), and apply to sea shipments only; the arrival cannot precede the departure. Requirements come from the tenant's own templates (`documents.requirementTemplates`), which default to the country pack. · M2 review. · n/a.
- **B41 (2026-10-25) · Demo business clock.** A demo tenant's screens run at real time plus its seed's clock offset (the anchor's "now" minus the moment the seed ran, read from the `demo.seeded` audit row). A seed that "pretends today is a working day" (09 §1.3) moves the data to the latest working day; with the offset the app treats that day as today and time keeps moving. Non-demo tenants always use real time; `APP_NOW` (B36) still wins for tests. · The working-day anchor otherwise left Mission Control empty on weekends and Mondays. · Remove the offset in `businessNow`.
- **B42 (2026-10-25) · Gemini models and prices.** `AI_MODEL_FAST=gemini-3.5-flash-lite`, `AI_MODEL_SMART=gemini-3.8-flash`, `AI_MODEL_EMBED=gemini-embedding-2` (768 dimensions via `outputDimensionality`), chosen from the models the key lists on 2026-10-25: the newest stable (non-preview) Flash-Lite and Flash. The only Pro model available is `gemini-3.1-pro-preview`, and production should not depend on a preview, so the smart tier is Flash; a tenant or the operator can pin Pro through `ai_config.models.smart`. `DEFAULT_PRICING` holds the paid-tier list prices of that day (ai.google.dev pricing page): 3.8 Flash $0.75 / $3.75 per M tokens (cached $0.075), doubling on 2027-01-01; 3.5 Flash-Lite $0.30 / $2.50 (cached $0.03); 3.1 Flash-Lite $0.25 / $1.50; Embedding 2 $0.20 input. A live `message.classify` smoke run costs about $0.0007 per message. · 06 §5 asks for current production models at build time. · Change the env values; update `DEFAULT_PRICING` (or `AI_PRICING_JSON`) when Google changes prices, at the latest on 2027-01-01.
- **B43 (2026-10-25) · Operator console conventions.** Times in `/ops` are shown in Gulf Standard Time with seconds (the operator works from the UAE; tenants may later span zones, and debugging needs one clock). The header's tenant switcher is a cookie scoped to `/ops`; links between console pages carry `?tenant=`, which wins. Lists page with a `(created_at, id)` cursor; a malformed cursor shows the first page. Re-running a job always starts a new trace linked by `causedByTraceId`, keeps the job's tenant, and is refused for jobs marked `noRerun` (the approval executor). Retrying a failed `approval.execute` needs its approval id typed in; bulk retries need the count typed in. The queue registry (`@marsa/jobs` `JOBS`) is the single list of queues: the worker creates every queue at start, even before its handler exists, so the web app can send to it. `/ops/quality` starts with approval outcomes; each other signal is listed with the milestone that brings it. · 07 §4. · Edit `apps/web/app/ops/_lib`.
- **B44 (2026-10-25) · Fake AI calls cost nothing.** Calls answered by the fake provider (replays of recordings, generic stubs) are recorded with `cost_usd = 0`, so offline demos and tests never count against a tenant's AI budget or trip the spend alerts. · Seen in the M3 walkthrough: replayed calls were priced as if they had hit Gemini. · Remove the `isFake` branch in `callAi`.
- **B45 (2026-10-25) · Operator alerts.** Alert state lives in `ops_alerts` (one row per alert key and tenant): the check sends a new alert at once, a reminder at most every 30 minutes, a warning that turns critical at once, and "Resolved" when the condition clears. A send that fails (no `OPERATOR_ALERT_EMAIL`, mailer down) leaves the alert unsent and is retried on the next run; the alert still shows on `/ops`. `approval.execute_failed` holds for an hour after a final failure; `webhook.signature_failures` counts `error_events` of kind `webhook.signature`; `mail.sync_stalled` uses the newest of the sync job's success and the mail connection's `last_sync_at`. Delivery is email only until the WhatsApp adapter (M4) adds the operator's WhatsApp. Mission Control's "{k} crew members need attention" counts hired crew members whose jobs (by `crewRoleKey` in the job registry) failed in the last 30 minutes. · 07 §5, 02 §2.4. · Change `evaluateAlerts` / `planAlerts`.
- **B46 (2026-10-25) · M3 review resolutions.** Console lists order and page on `created_at` truncated to milliseconds (a JS cursor cannot hold microseconds). Budget holds are not AI errors in the overview, problems or `ai.error_rate`. Alert reminders follow 06 §12 for the budget (warning once, overrun hourly) and every 30 minutes otherwise; state is saved before sending and "Resolved" goes only to alerts the operator received. Queue age counts from when a job became due. In production without `GEMINI_PAID_TIER_CONFIRMED`, Gemini calls for non-demo tenants are refused (`auth`) and `/ops` shows a banner. A missing `monthlyBudgetUsd` means 150 USD. Fingerprints ignore frames inside Next's build output. Re-runs are for finished jobs only and use a singleton key. A model override applies to the first tier only, so escalation still changes model. Fake calls are priced at 0 only when the answer came from a recording or a stub (record mode is priced). · Independent M3 review. · Per item in the code.
- **B47 (2026-10-25) · Approvals engine choices.**
  - **Payloads:** one zod schema per kind in `@marsa/core/approval-kinds`. A draft holds message text and references only; prices and totals stay in their records (quotes, invoices).
  - **Edits and memory:** an edit is validated with the kind's schema. An edit, or a "wrong …" rejection, becomes an active memory example in the same transaction (D20), keyed by `evidence.promptKey` (falling back to `approval.<kind>`).
  - **Approve:** done under a row lock, and refused when the approval is no longer pending, has expired, is above the user's limit, or its subject changed since drafting. The subject's `updated_at` is captured as `evidence.subjectVersion` when the approval is created, for quotes, shipments, invoices, rate requests and tenders. A quote whose rates expired is refused with "Rates expired on … Re-price?".
  - **Draft-only crew:** a decision becomes `copied` and the page offers "Copy text".
  - **Repeats:** the same user approving twice is a no-op success.
  - **Rejecting:** "Other" needs a note. Rejecting needs the same authority as approving (B124 replaced "anyone who can see it may reject it").
  - **Operators:** an operator acting as a user confirms every decision in a dialog; Mission Control's quick approve then sends them to the detail screen.
  - **Executor:** sends each message once, keyed by approval id and message position (`outbound_messages.seq` with a unique index on sent rows), so retries and a stale `executing` claim never send twice. Errors a retry cannot fix (no mailbox, a deleted attachment, a kind that is not executable yet) fail at once; others retry 3 times. A final failure notifies the approver in the app and raises the operator alert (`approval.execute_failed` counts `failed` approvals).
  - **Demo tenants:** they only ever get the demo adapters.
  - **Who can send:** the adapter factory is the only way to an adapter, and an architecture test allows it only in the executor. `scripts/architecture.test.mjs` now runs in `pnpm lint`.
  - **Notifications:** go to the people of the approval's department who may decide it, or else the managers and the owner who may.
  - **Queue:** shows locked items with "Needs a manager", keeps the B34 order, and moves to the next item after a decision.
  - **Phone layout:** Edit and Approve in the sticky bar, with Reject and "Ask customer a question" under the draft, as in the mockup.
  - **Deferred:** "Ask customer" arrives with the Pricing Officer (M8). WhatsApp delivery of operator alerts, and of the brief, arrives with the WhatsApp simulator page (M10). Mentions arrive with comments (M12).
  - · 02 §2.5, 04 §5, 09 §1.5 and §3.7. · Per item in the code.
- **B48 (2026-10-25) · M4 review resolutions.**
  - **Edits:** `mergeEdit` takes only what a person may change from an edit: message recipients, subject, body and language; removing attachments, rate-request partners, invoices or costs; the chosen shipment among the candidates. Ids, `belowMarginFloor`, the sending mailbox and the thread always stay as drafted, so an edit cannot lift the margin rule or widen what is sent or posted.
  - **Checks before sending:** approve and Retry share one set of checks: role and limit, open failed checks (`checks` rows on the quote or invoices) confirmed with "Approve anyway?", rates still valid, subject unchanged, attachments still stored, and a chosen shipment for `link_message`. Retry also needs the operator's confirmation. Quick approve refuses what needs more than one click (failed checks, draft-only crew) and offers "Open to decide".
  - **Natural keys:** a key stays taken while its approval is live, executed, copied or failed. Only rejected, expired or cancelled approvals free it. An advisory lock serialises drafts of one key.
  - **Execution:** the crew mode is read at sending time (draft-only → copied, off → failed). Three attempts in all, 30 s then 60 s apart. Success updates the subject (quote sent, follow-up, chase and reminder counts, rate request sent) and writes a timeline event. Sent times use the tenant's business clock (`tenantsRepo.businessNow`, shared with the web app); expiry judges each demo tenant on its own clock.
  - **Recovery:** `approvals.recover` (every 5 min) re-queues approvals still `approved` after 15 minutes. It marks `executing` approvals older than 10 minutes failed with "check the outbox before retrying" and never re-claims them, because a message may already have gone out.
  - **Adapters:** a real tenant never falls back to demo adapters ("Reconnect Outlook" instead). Graph tags each message with our key (`x-marsa-approval-id` header and a named extended property) and looks in Sent Items before any later attempt. WhatsApp has no lookup, so an unclear outcome is final and left to a person. The Mailpit forward is best effort.
  - **Other:** an architecture test bans concrete adapters outside `@marsa/integrations`. Operators tick "I am deciding as …" to reject or retry. The breakdown matches option lines by label and highlights the recommended column. Element ids exist on the desktop layout only.
  - **Deferred:** the re-price suggestion for expired quotes (the Pricing Officer, M8); removing invoices from a batch on screen (M7; the payload already allows only removals). Edit state is not shared between the desktop and phone layouts, which never show at once.
  - · Independent M4 review (16 findings). · Per item in the code.
- **B49 (2026-10-25) · Operations Coordinator pipeline choices.**
  - **Thresholds:** they live in `@marsa/core/thresholds`: accepted 0.85, review 0.60, classification 0.70 (06 §8.3). The operator overrides them per tenant in `ai_config.thresholds`.
  - **Links:** a reference link (0.97) wins over the thread (0.98 when it decides alone). When several shipments tie at the top strength, the thread settles the tie if it names one of them; otherwise a `link_message` approval lists up to 10. A B/L or booking written without its keyword counts only when it equals a stored reference, which the lookup on `refs_normalized` enforces; booking-like tokens are looked up the same way.
  - **AI link fallback:** runs only for shipment-related classifications (booking, shipment update, document submission, supplier invoice, customer query, complaint) when code found nothing. Accepted at 0.85 or more; otherwise a `link_message` approval with the top 3 candidates, the AI's suggestion first and preselected when it is in the review band. A shipment-related email with no open shipment for the sender goes to needs review.
  - **Ignored messages** (auto-replies, Marsa's own sends, newsletters, ignored senders) skip the AI but keep their sender and deterministic link, so they show on the shipment.
  - **AI failures:** a retryable failure leaves the message `new` and the job retries 5 times (60 s doubling, about 30 minutes). After the last attempt it shows "Waiting for AI" (`processing_error`). A non-retryable failure sends the message to needs review with the error.
  - **Unknown senders:** one asking for a price creates a customer organization tagged `needs_review` (edge case 12).
  - **Follow-up work** (document extraction, pricing, invoices, rate replies) is queued only once its queue exists in `@marsa/jobs` (M6–M8).
  - **Crew off:** a coordinator switched off skips processing; draft-only does not matter, because linking sends nothing.
  - **Approved links:** an approved `link_message` links through `inboxRepo.linkManually`, which writes the timeline event and the memory example.
  - **Recovery:** it claims stuck approvals (oldest first, at most 100 per run, at most once every 15 minutes each).
  - · 02 §3.1, 06 §8.3 and §10. · Per item in `packages/crew/src/operations-coordinator` and `@marsa/core/linking`.
- **B50 (2026-10-25) · Mail ingestion choices.**
  - **Microsoft 365 by admin consent:** each client's administrator grants Marsa's multi-tenant Entra app the `Mail.ReadWrite` and `Mail.Send` application permissions once (Settings › Connections → Microsoft's admin-consent page). Marsa then uses app-only tokens for that directory (client-credentials grant), so no user password or refresh token is stored and shared mailboxes work. The same app as sign-in (`MS_CLIENT_ID` / `MS_CLIENT_SECRET`) must be multi-tenant. The connection stores only the client's directory id. The consent `state` is a nonce bound to the tenant and user by a signed httpOnly cookie, valid 15 minutes.
  - **Webhooks:** Graph `clientState` is an HMAC of the mailbox id with `AUTH_SECRET` (nothing stored per mailbox). A mismatch is refused and recorded as a `webhook.signature` error event (07 §5 alert). A notification only queues `mail.sync` for its mailbox (10-second singleton window), so redelivery never duplicates. Subscriptions last 3 days, are renewed every 12 hours when within 36 hours of expiry, and are recreated when Graph lost them. They are skipped when `APP_URL` is not https, in which case the 2-minute poll does the work.
  - **Sync:** the delta link (Graph) or history id (Gmail) moves only after the page is stored. An expired cursor starts over without duplicates. A run reads at most 5 Graph delta pages (250 messages) and queues itself again when more are waiting. Gmail starts from the current history id (no backfill) and has no connect screen yet; its refresh token is stored encrypted on the connection (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`).
  - **Storage:** attachments and the raw message go to storage under keys derived from the connection, the message's external id and the file hash, so a retried sync rewrites the same keys. The message and its files are stored in one transaction. Inline images under 10 KB and signature logos are skipped. `.ics` is skipped; an attached `.eml` (or Graph item attachment) is unpacked once, its text appended to the body and its files kept. HTML is sanitised to a small formatting allowlist; remote images are dropped. Text is capped at 1,000,000 characters (the AI reads 8,000).
  - **Broken connections:** a revoked consent or an unusable secret turns the connection to `error`. The owner and the operator are told once, separately, so a missing operator address never blocks the owner's notice. The cursor stays, and reconnecting resumes without a gap.
  - **Feed:** one `mail.batch_linked` entry per sync batch, written 90 seconds later ("Operations Coordinator linked 14 emails · 6 shipments updated"); per-message `message.processed` entries stay off the feed.
  - **Process-wide run context:** the run-context AsyncLocalStorage now lives on `globalThis`, as B39 did for database handles. Next bundles route handlers apart from pages, and a queue client created by one bundle lost the context set by another ("Jobs are sent inside a request or job context"). `queue.send` also reads the context before its first await.
  - · 02 §3.1, 04 §8, 07 §5, 11 M5. · Per item in `packages/integrations/src/inbound` and `apps/worker/src/jobs/mail-sync.ts`.
- **B51 (2026-10-25) · M5 golden sets and prompt versions.**
  - **Golden sets:** they are generated from data in `packages/fixtures/src/golden` by `pnpm fixtures:generate`, which writes the case folders and computes each input's regex references with the production extractor. `message.classify` has 122 cases (24 Arabic or mixed, 19.7%), `message.link_shipment` 41.
  - **Critical fields:** `classification` is no longer marked critical. 10-testing §4.3 sets 95% for classification and linking, and 98% for references, which stay critical.
  - **message.classify v2** sharpens the class boundaries by what the sender wants: a customer asking where a shipment is → customer_query; a booking change → booking; scams → other. On the live set, v1 scored 96.7% with customer_query at 81.8%; v2 scored 99.2%, and 100% once forwarded emails kept their forwarded text (10-testing §5 edge case 3), with references at 100% (docs/evals/2026-10-25-message.classify.md).
  - **message.link_shipment v2** lets a mistyped reference (one character off or missing) suggest its candidate with confidence 0.6–0.8, so a person confirms it (02 §3.1 edge case 6). v1 returned null for all five typo cases (87.8%); v2 scored 97.6% (docs/evals/2026-10-25-message.link_shipment.md).
  - **Versions and recordings:** v1 of both prompts is retired, and its recordings are removed. CI replays every suite offline (`pnpm eval --provider fake`), and the runner integration test does too.
  - · 10-testing §4, 06 §10, M5 gate. · Reactivate v1 by swapping the `status` lines and re-recording.
- **B52 (2026-10-25) · M5 review resolutions.**
  - **Microsoft 365 trust:** connecting has two steps. (1) A Microsoft sign-in; its code is redeemed at the token endpoint with our secret, and the id token's `tid` is the directory. Audience, nonce, expiry and issuer are checked; the signature is not, because the token comes straight from Microsoft over TLS (OIDC Core 3.1.3.7). (2) Admin consent for that directory only; the callback must return the same directory. The directory id is never taken from a URL. A unique index gives each directory to one tenant (migration 0011 disconnects any later claimant). The directory's verified domains (Graph `/organization`) bound which mailboxes may be added.
  - **Never lose a message:** sync queues `message.received` for every stored message still `new` (singleton key per message), not only for new rows. `messages.recover` (every 10 minutes) re-queues `new` messages older than 10 minutes, except those waiting for the AI after their last retry (a person retries those). With the coordinator off, a message shows "switched off" and is picked up when it is switched back on. Any final failure leaves a reason on the message.
  - **Isolation:** an attachment that cannot be downloaded is noted on the message (`ingest_notes`) and the email is still stored. A message Graph refuses with a 4xx is skipped, while outages fail the page and retry. Any sync error is recorded on the mailbox.
  - **Sync scope:** a first sync reads 7 days; a resync after an expired cursor reads from the last successful sync minus a day. A message already stored is not downloaded again. Gmail keeps its page token in the cursor (`historyId|pageToken`) and still starts with no backfill. Only the Inbox folder is read; mail that rules move into subfolders is not.
  - **Duplicates:** a copy of an email already stored from another mailbox (same Message-ID) is kept but ignored as `duplicate`. Copies of Marsa's own emails are ignored by their `x-marsa-approval-id` header. Delivery failures (mailer-daemon, "Undeliverable", …) and `Precedence: bulk/junk` are ignored. Ignored messages are classified `other`.
  - **Linking:** an AI pick is auto-accepted only when the shipment belongs to the sender's organization; otherwise it is preselected in a link approval. In a reply or forward, references in the new text beat one left in the subject (edge case 3). An unsure classification goes to needs review even when a reference placed the email. Only a confident AI `isAutoReply` hides an email.
  - **Draft-only:** applies only to approvals that send outside the tenant (`EXTERNAL_KINDS`); a link approval always applies.
  - **Concurrency:** processing writes only while the message is `new`, so a person's manual link or another run of the job wins. Timeline events are unique per email, shipment and kind. Relinking removes the old shipment's event.
  - **Bounds:** references are read in the first 100,000 characters, booking-like tokens are capped at 200, and empty matches of tenant patterns are dropped. A truncated body says so inside the AI text. A server without the provider's app credentials is logged for the operator; the client is not told to reconnect. Arabic Outlook reply headers ("تاريخ الإرسال") end the new text.
  - **Deferred:**
    - Link candidates from extracted entities (route, dates) beyond the sender's open shipments: M8, with quote extraction.
    - Outbound message rows for real Graph sends, so customer replies inherit their thread; quote linking by thread and `quotes.reply_received`: M8. The demo outbox already records a Message-ID.
    - A content-hash list of signature logos: 10-testing §5 edge case 2 is handled by size and name.
    - Unsupported formats and password-protected PDFs (edge cases 9 and 10): M6, with document processing.
  - · Independent M5 review (20 findings). · Per item in the code.

- **B53 (2026-10-25) · Document cross-check rules.**
  - **Sources:** every extracted document of the shipment plus the shipment record. The record gives only what people set at booking: containers, ports (origin and destination codes) and Incoterm. Booked weights and volumes are estimates made before the cargo was packed, so they never take part; comparing them would flag most shipments. The master B/L number is left out too: Marsa fills it from the first B/L read, so the record would only echo the document.
  - **Invoice and packing list shipping details:** export invoices often print the notify party, the vessel and the ports, and packing lists the ports. The extraction schemas read them when shown (null otherwise). This is how the KCS-10342 check reaches the 12 fields 09-demo §1.6 lists: shipper, consignee, notify party, container/seal, packages, gross weight, description, HS code, port of loading, port of discharge, vessel, Incoterm. The KCS invoice shows no net weight and the packing list no volume, so neither gives a row.
  - **Comparison:** a field shown on fewer than two sources gives no row. Weights pass within the larger of the tenant's percentage of the bigger value and its kilogram floor (0.5% / 5 kg by default); volumes the same with 1% / 0.05 cbm; packages, containers (as a set), HS codes (first 6 digits), B/L number, country of origin and invoice reference are exact; ports compare by UN/LOCODE across spellings (`@marsa/core/ports`), unknown ports by their normalised city. Names use token similarity after legal suffixes are stripped: at or above `nameMatch.matchAt` match, at or above `warnAt` warn. One name being the other plus extra words scores 0.9 (warn), because "Al Noor General Trading" may be another company. Description, vessel and currency only ever warn; the vessel compares by name, ignoring a printed voyage.
  - **Confidence (06 §8.3):** values below 0.60 are not used. A disagreement involving a value read below 0.85 is a warning asking to verify, never a hard fail.
  - **Suspect:** when the largest group of agreeing sources outnumbers a single dissenting document, that document is the suspect and the group's value the suggested fix. The shipment record is never the suspect. Equal digit multisets ("18,400" / "18,040") read "Digits swapped on B/L".
  - **Arabic names (02 §3.2 edge case 3):** the extraction keeps names in their script and has no `valueEn` yet, so an Arabic name compared with a Latin one is a warning ("Consignee is in Arabic on one document — please verify"), never a pass or a fail. Two Arabic names compare normally.
  - **Deferred:** per-container weight comparison (edge case 9; totals are compared) and VGM-labelled B/L weights (edge case 8) wait for an extraction field that tells them apart; until then a B/L that states VGM simply fails or passes on its total like any other.
  - · 03 §3.2, 02 §3.2 step 7, 09-demo §1.6. · `packages/core/src/crosscheck.ts`, `crosscheck-sources.ts`; change a rule there and in its table tests.
- **B54 (2026-10-25) · Documentation Officer pipeline.**
  - **One row per field:** a shipment's cross-check keeps one `checks` row per field (`checks_crosscheck_field_uq`), merged on every run (`@marsa/core/crosscheck-merge`). A mismatch is counted once however often the documents are checked. A newer document that fixes it resolves it as `corrected_document` and keeps the caught values on record; a difference a person accepted stays accepted until the values change; a correction already requested stays requested while open; fields no longer compared are dismissed. `details.currentResult` holds the latest comparison.
  - **Versions:** a new document of a type supersedes the previous one on the shipment (kept, `superseded_by_id`); the cross-check reads only the newest. A file with the same sha256 as one already read becomes duplicate documents with no new checks.
  - **The correction request:** one pending `resolve_mismatch` per shipment, keyed by the set of open failed fields and their values, so a re-check with the same values never drafts again and changed values withdraw the old request. It goes to the sender of the email that brought the suspect document, else the carrier (B/L, AWB, notices) or shipper (invoice, packing list, certificate) primary contact. With no majority (two documents disagree), the draft document's issuer is asked to confirm the right value, and no value is suggested. The approval's subject is the document (not the shipment), so routine shipment updates do not stop it. The AI words the email from code facts; when it is unavailable, code's own wording is used, so a mismatch never waits for the AI. The documents that agree are attached.
  - **Flag:** an open mismatch sets `attention`, or `blocked` when the next of ETD/ETA is within 48 hours; with none left the flag returns to `ok` unless another open failed check or an overdue required document remains.
  - **Shipment references:** a B/L or AWB number read at or above the accepted threshold fills the shipment's empty `mbl_no` / `awb_no` and its normalised references, so later emails link by code.
  - **Unreadable files:** a password-protected, damaged or unsupported file is a failed document with the reason, and a code-written `send_email` approval asks the sender to resend it (`resend_file:{fileId}`).
  - **Identification below the review threshold** leaves the document in `needs_review` without extraction; identified types without an extraction schema (export declaration, permit…) count for their requirement as `extracted`.
  - · 02 §3.2, §2.7, 03 §3.2. · `packages/crew/src/documentation-officer`, `packages/db/src/repos/documents.ts`.
- **B55 (2026-10-25) · M6 review resolutions.**
  - **Never a silent pass (H1):** a mismatch counts as corrected only when every document in it still gives a usable value. A newer version read too unclearly, or one without the field, leaves it open. Open mismatches are never dismissed because a field stopped being compared.
  - **Unsure document types (H2):** a document identified below the review threshold only gets its shipment. It never supersedes a version or satisfies a requirement until a person confirms it.
  - **Retry after an outage (H3):** documents left `failed` with the shared "Waiting for AI" note (`@marsa/core/copy`) are read again by a retry.
  - **Wrong shipment (H4):** a document whose references belong to another shipment never fills this shipment's references. The check flags it with a relink hint, and no one outside is emailed about it.
  - **Confidence (M1):** a value read below the accepted threshold softens only a disagreement it takes part in. If the clearly read values still disagree, the result is a fail.
  - **Shipment record (M2):** when the documents agree and only the record differs, the result is a warning ("the documents say …; the shipment record says …"), not a request to the carrier.
  - **One request per document to correct (M3):** each request goes to that document's issuer, keyed by shipment, document and the values. This refines B54's "one open request per shipment": a carrier is never asked to fix the shipper's invoice.
  - **Concurrency (M4):** `shipment.check_documents` runs on a `stately` queue keyed by shipment (one waiting and one running check). Sends while a check waits fold into it, so two checks never overlap and the last file is always checked. "Mark as correct" takes the same per-shipment lock as a check run. The worker recreates a queue whose policy changed.
  - **Versions (M5):** versions follow file arrival order. An older file read late becomes history at once.
  - **Mixed PDFs (M6):** a segment whose pages lack a text layer is treated as a scan, so the quote check is skipped.
  - **Flags (M7):** a check clears `attention`/`blocked` only when it resolved mismatches that were open before. An executed `accept_as_is` clears it too.
  - **No re-drafting (M8):** the AI is asked for the correction email only when no approval holds that request's key.
  - **Low-severity fixes:**
    - "Mark as correct" accepts only the mismatches the person saw.
    - In kilogram fields, a weight quoted in lbs or tonnes must be the converted number.
    - PDFs that only restrict printing or copying are read; only a password to open is refused.
    - A copy of a file already read, arriving on another shipment, is read from the first copy and counts there.
    - The request to resend a file names the actual problem.
    - One deadline rule everywhere (`documentDeadline`).
    - A warning that becomes a fail raises the event.
    - An accepted row that was set aside reappears as accepted.
    - Grouping requires agreement with every member of a group.
  - **Deferred:** splitting identification of files over 30 pages into chunks (06 §5). Files are capped at 60 pages and are identified in one call.
  - · Independent M6 review (4 high, 8 medium, 9 low). · Per item in the code and `pipeline.int.test.ts` ("review fixes").
- **B56 (2026-10-25) · Supplier invoice checks.**
  - **Charge codes:** the VAT category of a line comes from its charge code (country pack table `AE_CHARGE_CODES`, editable in `rules.invoices.chargeCodes`). The AI maps descriptions to codes among the tenant's codes only; confident answers are cached per supplier. A line with no code has no VAT-category check.
  - **Charged twice:** the same description and amount twice on one invoice is a totals problem (`invoice_arithmetic`), with the repeated line (and its VAT) as money at stake and the total without it as the correct total. This is how 09-demo counts INV-3307 among the "totals" flags.
  - **Expected cost:** until the Pricing Officer stores selected-option cost lines (M9), the quote option's `costLines` are the expected cost. A quote without cost lines gives no row. Above the threshold is a fail; a line not in the quote is a warning, with an unbilled-cost hint when its code is rebillable.
  - **Flag categories:** a flagged invoice counts under the first failing check in the order totals, VAT/TRN, duplicate, above quote (`flagCategory`). Money flagged (D14) sums `amountAtStakeMinor` of failed checks; VAT at risk sums `vatAtRiskMinor` of failed VAT/TRN checks.
  - **Month figures:** "checked" counts invoices whose `checked_at` falls in the period, including exact re-sends closed as duplicates (they were read and checked, as Mission Control's 41 today). "Posted" counts `posted_at` in the period, whenever checked. "Flagged" counts checked invoices with a failed check, whatever happened next.
  - **Low confidence:** an extraction whose confidence (`invoiceConfidence`, over the critical fields) is below the tenant's review threshold flags the invoice; nothing is posted on a guess.
  - **Proforma:** read, never posted (`rejected`, "Proforma invoice: not for payment").
  - · 02 §3.4, 09-demo §1.5. · `packages/core/src/invoices.ts`, `packages/db/src/metrics.ts` (`invoiceStats`).
- **B57 (2026-10-25) · Posting and the Invoices screen.**
  - **Accounting system:** the demo tenant posts to the simulated Zoho Books; a tenant with Zoho Books connected posts to it (charge codes must be mapped in Settings › Invoices first); everyone else gets the monthly export, which always works. Only the approval executor posts.
  - **TMS:** export (CSV and a CargoWise-style XML sample) and mock only; there is no write-back approval kind in v1, so nothing is pushed into a TMS.
  - **Needs review count:** the badge counts invoices still flagged (5 in the demo), not the month's 23 flags as the mockup shows: 18 of those were resolved (09-demo says so), and a list of 23 would contain items with nothing to do. The month's 23 stays on the "Flagged for review" card.
  - **Needs review order:** invoices waiting for a decision first (newest first), then those waiting for the supplier (longest waiting first). This gives the mockup's order: INV-20931, INV-5521, INV-77318, AEJEA-55120 (then INV-3307).
  - **Post all:** one click with a confirmation decides the day's batch. Before 16:00 it prepares the batch first (the spec's "Prepare now"), so the mockup's "Post all" works at 09:46. A batch that changed since the person saw it opens on the approval page instead.
  - **Ask supplier to correct:** declines the invoice's posting approval (reason "other", note "Asked the supplier to correct the invoice") and queues `invoice.ask_supplier`, which drafts a `send_email` approval with `invoice.draft_supplier_query`. The invoice stays flagged until the corrected invoice arrives. One email per click (request key).
  - **Post corrected total:** approves the invoice's own approval with `corrections` set to the total code computed and the person's note; the executor refuses any other total.
  - **Unbilled cost (D31):** below the Full package the hint is view-only ("Your Cost Controller would bill this", no button). The Full-package action (`bill_unbilled_cost`) arrives with the Cost Controller (M10).
  - **Prompts without database ids:** supplier candidates reach `invoice.extract` as `s1`, `s2`… and are mapped back in code; `invoice.map_charge_codes` no longer receives an organisation id. Prompt inputs stay the same across tenants, so recorded answers replay, and an invented id cannot match anything.
  - · 02 §2.8, §3.4; D8, D14, D31. · `apps/web/app/app/invoices`, `packages/crew/src/accounts-payable`.
- **B58 (2026-10-25) · M7 review resolutions.**
  - **Lump-sum lines:** a line without a printed quantity or rate is kept as unknown (never 1 × 0); it posts as 1 × its amount.
  - **Posting what was decided:** the posted lines and their VAT always add up to the posted total. Approved as it is, the bill is for the printed total with a "Difference to the invoice total" line; posted with the corrected total, a line charged twice is left out. VAT printed only in the total is carried by the first standard-rated line. For Zoho Books, a standard-rated line with VAT needs a mapped tax code; the total Zoho reports is compared with the approved total and a difference is written in the audit line. Amounts use the currency's own decimals (KWD 3). References are `marsa-` plus 24 hex characters (Zoho's field holds 50).
  - **One invoice at a time:** an approval posts each invoice on its own; one that cannot be posted fails the approval with every reason after the others went through ("1 of 2 posted. …"), and a retry posts only what is left.
  - **Batches never strand invoices:** a batch approval that is rejected, withdrawn, fails for good or loses invoices in an edit puts them back to "ready to post". Preparing a batch claims its invoices in one statement, so two batches never hold the same invoice; a retried failed batch re-claims them and refuses if a newer batch holds some. The 16:00 job counts only batches prepared at or after the batch time, so a morning "Post all" does not hold back invoices that become ready later.
  - **Supplier-invoice emails:** every attachment is identified by the Documentation Officer first (`document.extract`); files identified as supplier invoices go on to `invoice.process`. A POD or B/L sent with an invoice reaches the shipment and is never read as a bill (refines B56's routing).
  - **Upload:** Server Actions accept 26 MB (Next's default is 1 MB), tested with a 1.5 MB file.
  - **Checks:** a missing invoice number fails (`invoice_duplicate`, "No invoice number: ask the supplier for one") and posting refuses it; posting also refuses an invoice whose supplier is not matched. A supplier not on file counts as UAE when the document is a tax invoice or charges VAT in AED, so a missing TRN is never "not needed". When the printed subtotal, VAT and total agree but the lines fall short, the check says a line may be missing and offers no corrected total. A real total gap is reported before a repeated line. A currency without an exchange rate fails the currency check, and conversions respect minor-unit sizes. Credit notes: the TRN and VAT rules apply to the size of the VAT, and they are not compared with the quote. Arabic-Indic digits normalise in TRNs, invoice numbers and dates, and the number guard reads Arabic separators.
  - **Approvals:** a flagged invoice's approval amount is in the base currency (limits are). A flagged invoice left without an approval by a crash gets one on the retry, never after a decision. A corrected copy from the supplier (same supplier and number, another file) closes the flagged original as replaced and withdraws its approval. "Ask supplier to correct" first checks that a check failed. Posting resolves the invoice's open checks (corrected or accepted).
  - **CSV exports:** cells never start a spreadsheet formula; the export finds a bill in last month's file too.
  - **Not changed, with reasons:** the "charged twice" rule stays (09-demo needs INV-3307 flagged although its total matches its lines), limited to the same description and amount, which per-truck lines with container numbers do not share. Month figures count resolved checks too ("flagged before it was paid", B56); Mission Control's "today" counts open ones (D14).
  - **Deferred:** per-line shipment matching for invoices covering several shipments (lines keep their printed refs in the extraction; the invoice is then matched to no shipment and not compared with a quote); a printed AED equivalent on foreign-currency invoices (the configured rate is used); checking customer invoices before the unbilled-cost hint and its Full-package action (M10, Cost Controller); Zoho vendor lookup by TRN and multi-currency bills (verify with the sandbox, "Needs Nawfel"); concurrent writes to one export file (one worker posts at a time today); two jobs reading the same new file at the same moment (the approval is still created once).
  - · Independent M7 review (5 high, 13 medium, 8 low). · `apps/worker/src/post-invoices.int.test.ts`, `packages/core/src/invoices.test.ts` ("review fixes").
- **B59 (2026-10-26) · Shipment Controller.**
  - **Who is asked:** transport documents from the carrier; commercial papers from the shipper (the customer on an export), or on an import from the partner agent when one handles the origin. The contact is the person at that organisation who last wrote about the shipment, else the primary contact, else any contact with an email, else the organisation's own address; WhatsApp only when the contact has no email but a WhatsApp number.
  - **When:** a missing document is chased inside the lead time (72 h before arrival for imports, 48 h before departure for exports, or its own due time). The next chase follows 24 business hours after the last chase or the party's last reply, whichever is later: a reply such as "will send tomorrow" restarts the wait and never brings a chase forward. Requirements can also be snoozed to a date (`snoozed_until`); extracting a promised date from the reply is left for later.
  - **Limits:** one open chase per requirement; two chases a day per address across shipments, with a contact's missing documents combined into one chase (`send_chase.alsoRequirementIds`); the most urgent first; after three chases a person takes over. A party with no address is also handed to staff (an approval cannot go to nobody, and the email schema needs a recipient). Escalation marks the requirements (`escalated_at`), raises `attention` and notifies the shipment's owner, else the operations team, once.
  - **Withdrawal (D10):** a chase waiting for approval is cancelled ("document received") when every document it asks for has arrived; a combined chase still asking for another stays.
  - **Flags:** missing documents needed within 48 hours block the shipment, within the lead time it needs attention. The controller raises flags and never lowers one another check raised.
  - **Business time:** approvals record the business time they were proposed at (`created_at`), like every age and "today" computed from it; the daily chase limit counts from local midnight in that time.
  - · 02 §3.3. · `packages/core/src/chases.ts`, `packages/crew/src/shipment-controller`, `packages/db/src/repos/chases.ts`.
- **B60 (2026-10-26) · Morning brief and owner replies.**
  - **Brief figures:** `metrics.briefFigures` over the brief period (D16): distinct shipments with a stage change (`shipment_events.to_stage` records the stage reached, so "delivered" is counted, migration 0015), quote requests and the median first reply (the Mission Control functions), quotes won with outcome in the period and their selected option's value in the base currency, documents and invoices checked, money flagged. The gate test checks the brief's numbers against the Mission Control functions for the same day.
  - **Decisions:** up to three approvals the recipient can decide, by priority, then amount (largest first), then newest. This gives the mockup's three (Al Majid quote, KCS-10318 chase, Desert Logistics invoice) rather than the queue's order. The AI phrases only the titles (`brief.write`); a title with a number missing from its facts falls back to the facts.
  - **When:** the job runs every 5 minutes and sends once the tenant's local brief time has passed, once a day per recipient. It is skipped on days not in `brief.days`, on public holidays, after 11:00 local, and when nothing happened (the operator is alerted). The demo's "Send brief now" overrides the guards (logged), rewrites the day's brief, and shows today's figures so far under "Yesterday" (09 §1.5).
  - **Channels:** `internalNotify` gains a WhatsApp channel for tenant users with a number: a pre-approved template (simulator in the demo, Cloud API otherwise), or free text inside the 24-hour window. It falls back to email when the user has no number or the send fails. Internal WhatsApp has its own sender factory in the notify module (the outbound adapters stay executor-only, D4).
  - **Owner replies (D6):** the AI reads the intent (`brief.parse_owner_reply`); code maps the number to today's brief decisions (or what is pending now), checks the allow-list (send_quote, send_chase, send_followup, post_supplier_invoice) and the limit, and asks "Reply YES to send …". The pending confirmation is kept on the latest brief for 10 minutes. Only a YES from the same owner in time, with the approval still pending and within the limit, approves it ("via WhatsApp", checks confirmed, nothing edited); anything else cancels it. The executor answers "Done. …" once it has really sent, or "I couldn't send it: … It's still waiting in Marsa."
  - **Owner limit on WhatsApp:** owners have no amount limit in the app. On WhatsApp the owner's personal limit applies when set, else `brief.whatsappApprovalLimitMinor` (default AED 50,000); larger amounts are decided in Marsa.
  - **Rejections and questions:** a rejection is never done from WhatsApp (the app asks why, so the crew learns); the owner is pointed to Marsa. Questions are answered from the metrics (arrivals today or tomorrow, money flagged this month), or the reply says who can help.
  - · 02 §2.16, §3.5; D6, D16, D25. · `packages/crew/src/chief-of-staff`, `apps/worker/src/jobs/brief.ts`, `packages/integrations/src/notify`.
- **B61 (2026-10-26) · Results reports, the brief template and the WhatsApp simulator.**
  - **Figures:** `metrics.reportFigures` counts crew task audit rows in the period (per day, per crew member), hours freed from `timeSaved.minutesPerTask` (rounded to whole hours, "~N h, estimated"), and "errors caught before payment" as the money at stake (D14) on failed supplier-invoice checks resolved in the period as corrected or amendment requested (an invoice replaced by a corrected copy has its checks resolved as corrected, so rejected invoices count). Document errors caught = failed document cross-checks created in the period. "Quotes followed up" counts quotes sent in the period that stayed without an answer for two days; 100% when every one was followed up. The table compares with `settings.baseline` (09 §1.5): reply time as "N× faster", percentages in points, a measure without a baseline as "new".
  - **When:** weekly on Mondays from 06:00 local for the last full ISO week, monthly on the 1st; once per period (a manual "Write it now" rewrites it). The narrative (en + ar, D30) is written by the AI from the formatted figures only; without it the page shows the figures alone.
  - **PDF:** pdf-lib with the standard fonts, English only (the Arabic narrative needs an embedded Arabic font and shaping; deferred, the page itself shows Arabic). Characters outside Latin-1 are replaced.
  - **Phone layout:** the before-and-after list and "Send to owner on WhatsApp" at the end, above the tab bar with More lit, as in the mockup (a back button and the tab bar together: `tabBar` on the mobile screen).
  - **Seeded history (09 §1.5):** the reports are computed by the seed through the same metric functions over the seeded rows (weeks 40–43, September), week 43 with a stored narrative; 30 days of briefs from `metrics.briefFigures`. Quote history (September and October) is generated by outcome so every month figure holds; six quotes are won this morning (AED 18,400, Al Noor's LCL to Mombasa first) and 41 shipments moved today (3 delivered), so "Send brief now" at the demo moment reads like the mockup without a figures override. `seed:verify` checks the week 43 report, its table and today's brief figures.
  - **Brief template variants (D25):** a template has a fixed number of lines, so there are four approved templates: three, two and one decision (`marsa_morning_brief`, `_2`, `_1`) and the quiet one; never "3. —". Money in the brief is in whole currency units (rounded half up), "AED 18,400".
  - **Simulator:** `/ops/demo/whatsapp` (operators, demo tenants) lists the demo number's conversations, the brief recipients first; briefs show as template cards with their buttons. Typing as a contact goes through `receiveWhatsApp` (stored once by its id; a tenant user's number goes to the Chief of Staff as an owner reply; other senders wait for the Customer Service Officer, M9). "Send brief now" queues the normal brief job with the demo override. Kiosk mode and the short-lived demo link come with the `/ops/demo` controls (M12).
  - **Jobs from operator actions:** a job's tenant always comes from the run context; operator actions that queue tenant work set it with `runWithContext`. Scheduler payloads accept a null tenant (all tenants).
  - **System emails:** a relative app link in an email button is made absolute with `APP_URL`.
  - · 02 §2.12, §3.5; 09 §1.5, §3.4, §3.8. · `packages/core/src/reports.ts`, `packages/db/src/seed/reporting.ts`, `apps/web/app/app/reports`, `apps/web/app/ops/demo/whatsapp`.
- **B62 (2026-10-26) · M8 review resolutions.**
  - **The brief goes out once:** the brief row is claimed (`sending`) before anything is sent, so an overlapping run or a retry finds it taken; a send that fails before anything went out marks it `failed` and the next run tries again. The WhatsApp key is stable per tenant and day (`brief:<tenant>:<date>:daily`, the demo's "Send brief now" adds its time). A quiet day stores a `skipped` row, so the operator alert goes out once a day, and the other recipients are still looked at (migration 0016). A brief time set after 11:00 gets two hours of slack instead of never going out. Template variables are cut at a space, never inside a number.
  - **Scheduled jobs:** the brief, reports and requirements jobs run tenant by tenant; one tenant's failure is logged and the others continue (the job fails, and is retried, only for a single-tenant run or when every tenant failed).
  - **Owner replies (D6):** the confirmation waits in its own table (`whatsapp_confirmations`, one per user, migration 0017), so a YES works with or without a brief that day and a new brief never drops it. A plain "YES" (or نعم) is read by code, so a retry or the AI being down never loses a confirmed decision; an unclear reply keeps the confirmation until its 10 minutes are up. The approval is queued before the confirmation is cleared, so a retried job re-queues it (the executor sends once). Only the brief's recipients (owners by default) approve on WhatsApp; others can ask questions. An item with a failed check is never approved from WhatsApp ("please look at it in Marsa"), and the approval itself refuses a check that failed after the question was asked. An amount in a currency without an exchange rate is decided in Marsa. In draft-only mode the owner hears that nothing was sent, at decision or at execution.
  - **Chases:** a chase a person turned down covers the document for 72 hours, one copied to send by hand for 24 hours (no immediate re-draft). Only a reply from someone a chase for that document was sent to restarts the 24-hour wait; a carrier's tracking email on the shipment does not.
  - **Reports:** the scheduled weekly and monthly reports go to the brief's recipients once (keyed by the report), in `brief.weeklyReportLanguages`; the "Send to owner" button keys by report and minute, so a double click sends once; "Write it now" accepts only a real period named by its slug and queues once per tenant and period. A missed report day is caught up during the rest of the week (the first week of the month for monthly reports). Week slugs use the ISO year (Monday 29 December 2025 is `2026-W01`).
  - **Not changed, with reasons:** "errors caught before payment" counts money at stake per failed check in the base currency (D14, as Mission Control); an invoice replaced by a corrected copy has its checks resolved as corrected, so rejected invoices count. A missing contact still escalates to staff (B59) rather than an approval with an "Add a recipient" blocker.
  - **Deferred:** extracting a promised date from "will send tomorrow" to snooze a requirement (the snooze exists, B59); queueing `requirements.scan` on document, stage and ETA changes (hourly today, and document arrivals withdraw chases at once, D10); "Advance time" and the simulator's kiosk link (with the `/ops/demo` controls, M12); customer WhatsApp messages wait for the Customer Service Officer (M10); a shorter brief when one metric query times out.
  - · Independent M8 review (5 high, 8 medium, 6 low). · `apps/worker/src/brief.int.test.ts`, `packages/crew/src/chief-of-staff/owner-reply.int.test.ts`, `packages/db/src/chases.int.test.ts`.
- **B63 (2026-10-26) · Pricing, procurement and Settings › Pricing.**
  - **Engine:** chargeable quantity, rate lookup, surcharges, local charges, margin rules and the D1/D2 rounding are pure functions in `@marsa/core/freight`; the newest rate sheet overlapping the ready date wins per carrier and routing, then the cheapest. Over the seeded rates the engine gives Q-1194 exactly (`pricing.test.ts`, `seed:verify`).
  - **Handed to a person:** hazardous cargo, oversize, a request for several FCL container sizes in one quote, and anything the engine cannot price go to a person with the reason; the quote gets a notification to the sales team, not an approval (there is no draft to approve).
  - **Procurement:** the rate request's deadline is set when it is drafted (business hours from `procurement.responseDeadlineBusinessHours`), so the approval shows it. `rates.parse_reply` runs on the fast model tier and escalates to the smart tier only when the fast answer fails validation (the smart tier timed out on long replies). Partner prices are compared in the tenant currency with the configured exchange rates; a currency without a rate is left out of the comparison and named.
  - **Rate sheet import:** the column mapping is proposed by code from the headers (a header table per field, weight breaks from "+45"-style headers), not by the AI: sheets are one row per lane ("Format A") and the person confirms each column. A confirmed mapping is saved as a template under the header signature, so the next sheet in that format is mapped the same way. A row that fails (unknown place, currency, a price that is not a number, prices rising with the weight, validity backwards) is reported with its spreadsheet row number and the rest import. "Format B" (one column per destination) is deferred. Words in a price cell ("TBA") fail the row; only a currency code in front of a number is dropped.
  - **Settings forms:** a refused form shows what the person typed (React resets a form after its action; the action returns the submitted values and the form remounts with them). Settings tables are rows on a phone (`st-rows`), the section title is in the top bar.
  - · 02 §2.11, §2.11.2, §3.6, §3.7; D1–D3. · `packages/core/src/freight`, `packages/crew/src/pricing-officer`, `packages/crew/src/procurement-officer`, `apps/web/app/app/settings/{pricing,rate-sheets,local-charges}`.
- **B64 (2026-10-26) · The Quotes pipeline.**
  - **Columns:** Drafted (extracting, pricing, needs rates, draft, waiting for approval), Sent, Followed up (a follow-up sent, one drafted and waiting, or the customer's message in the quote's thread after it went out), Won and Lost for the period. Lost is the card under Won, as the mockup draws it (02 lists five columns). Expired and cancelled quotes only count in the figures. Columns show the latest five cards and "View all" (02 §2.9), not the mockup's two.
  - **Counts are computed, not copied:** 09 §1.5 gives "Sent 18, Followed up 9", but it also fixes 21 quotes sent today (23 drafted, 2 pending), so the seed shows Sent 24 and Followed up 4. The rows win (09: lists need real rows; today's counters are computed live). Every story card is as 09 says: Al Majid (Air · DXB → FRA · 480 kg · AED 5,816, waiting for approval), Horizon Foods (3 of 4 rates in), Zenith (USD 4,960, sent 2 h ago), Desert Rose (AED 3,140, sent yesterday), Bluewave (follow-up drafted, no reply in 2 days), Gulf Steel (asked for a 2nd option), Al Noor (booked today, AED 2,480); `seed:verify` checks them.
  - **Figures:** the month so far is compared with the whole previous month ("+9% vs September" is 386 against all 354 of September), the week so far with the whole previous week. Win rate = won ÷ (won + lost + expired) of the quotes decided in the period; a reply-speed band with fewer than 5 quotes says "Not enough data". "Customers gone quiet" waits for the Sales Coordinator's dormant-customer scan (M10) and is not shown until then.
  - **Card wording:** air lanes read as people write them: the home country's airports by code, short foreign city names in full and long ones by code ("DXB → FRA", "Shenzhen → DXB"); other modes by place names, "door" for door delivery, "Breakbulk" from the cargo. Weights from 1,000 kg in tonnes to one decimal, half up. A quote waiting on a decision opens that decision in Approvals.
  - **Outcome:** "Mark won" and "Mark lost" (with a reason: price, transit time, service, other) are for the owner, management and sales, on sent, expired and person-priced draft quotes; a draft waiting for approval or partner rates is decided there first. Won links the quote's own job, a typed shipment number, or opens a new booking with its document requirements. A follow-up still waiting is withdrawn. Two people deciding at once: the second is told it is decided already.
  - **New quote:** typed requests are stored as the customer's request in the quotes mailbox (classification `quote_request`, external id `manual:<form key>`) and priced by the same `quote.price` job; the quote's source is `manual`. A double submit finds the first request (the form key is unique per mailbox). The reply goes out as a new email, never as a provider reply (there is no provider message).
  - **Seed:** the Horizon Foods rate request RR-1001 (four East Africa partners, three replies, best USD 2,840) is seeded, so scenario 6's fourth reply completes it. Two open history quotes became the Desert Rose and Gulf Steel story cards; history totals are whole dirhams (D1); Q-1194's option B is marked recommended (Al Majid's usual pick).
  - · 02 §2.9, §3.8; 09 §1.4, §1.5. · `packages/core/src/pipeline.ts`, `packages/db/src/repos/pipeline.ts`, `apps/web/app/app/quotes`.
- **B65 (2026-10-26) · M9 review resolutions.**
  - **Jobs:** a job queued from a job carries that job's tenant and trace (`sendInContext`). `rates.request` from the Pricing Officer failed its payload check before. When procurement is off or drafts only, an unrated quote goes to a person ("No rate for this lane") instead of waiting.
  - **Engine:** the freight quantity follows the rate's unit (a truck rate once, a per-kg road rate on the chargeable kg; road requests carry kilograms). Per-container local charges use the container sizes (a 40′ HC takes the 40′ amount when it has none). Settings › Local charges edits the 40′ and 40′ HC amounts. Currencies convert through major units (KWD, BHD and OMR have 3 decimals, JPY none). A rate in a currency without an exchange rate is left out, and only a lane with no other rate fails. Rates without a known carrier stay separate options. The floor check uses the exact margin, and the floor is the one of the rule that prices the quote. An air volume stand-in piece is never "oversize". A UN number, or dangerous-goods words in the request ("lithium", "DG", "UN3480", "class 3"), goes to a person whatever the model said. Sizes or weights of zero or less are asked again. FCL weights over the containers' payload are flagged.
  - **Partner path:** the chargeable kg and the volume from the pieces are stored with the request, so partner prices per kg or per cbm use them. A per-unit price on a quantity we do not know is not ranked (never "free"). A request's deadline starts when the requests are sent; this supersedes B63's deadline at drafting. Partners the approver unticked are removed from the recipients. A turned-down request closes and hands the quote to a person. One reminder per silent partner at `chaseNonRespondersAtPercent` (a `send_email` approval). Nobody answering is told to sales when the deadline is extended, and the quote goes to a person when the request closes. A rate arriving while the draft waits withdraws the draft and prices again with every reply (scenario 6). A reply with only questions notifies sales and the partner stays asked; only a real "no" is a decline. A reply with nothing usable goes to a person. Attachments are read (sheets and Word as text, PDFs by text layer) for partner replies and customer requests. A reply in an `[RR-n]` thread from one of its partners is a rate reply, whatever the classifier said (D28). A reply to a request never sent, or closed, changes nothing. The same message is stored once. Pricing from partner rates claims the quote first, so two jobs never price it at once.
  - **Retries:** a quote left in `pricing` by a failed run is priced again by the retry. A rate request drafted without a live approval is drafted again.
  - **AI values:** weights, sizes, counts and volumes below the "review" confidence (06 §8.3) count as not given, and the customer is asked. A partner total below it is dropped; the lines stand. The reply's numbers must stay with their options (option A's price next to option B fails the guard). The "all-in" setting reaches the reply as a style rule. The code's fallback reply and question are in Arabic for Arabic customers.
  - **Rate import:** row numbers are the file's (blank rows count). One delimiter per CSV file. A semicolon file reads decimal commas; "9,20" in a comma file fails the row. Dates are checked: day/month/year as the Gulf writes it, month/day when the second number cannot be a month, and a date that does not exist fails the row. Currencies must be ISO codes and use their minor-unit exponent. A negative minimum or a non-numeric surcharge fails the row. Surcharge columns are per W/M on LCL and per container on FCL. The header row is the one with words, not numbers. A sheet cut at 5,000 rows says so. Two columns mapped to one field are refused, and the carrier must be the company's. A sheet that cannot be saved is marked failed. A new sheet ends older sheets of the carrier and mode the day before it starts, and they stay active until then; a backdated import never shortens a newer sheet.
  - **Quotes and settings:** "Mark won" opens the booking inside the outcome's transaction, so two clicks open one shipment. A second "New quote" submit opens the first quote. Margin rule changes are audited, deleting one needs the operator's confirmation, and its customer must be the company's.
  - **Deferred, with reasons:** several routes in one email (one quote per route, edge case 7) and repeat requests referencing an earlier quote (edge case 9) need extraction changes and new golden sets; they come with M10's work on replies. "Can you do better" (edge case 11) is a reply to a sent quote, which the Sales Coordinator's reply classification (M10) routes. An approver editing prices (edge case 14): the approval edit keeps prices as drafted (the engine refuses edits that change what is priced, M4); repricing from an edited approval is not built. Requested door services are not added to a port-to-port rate: the reply states the assumption; combining a main-leg rate with a partner's door rate is not built. Picking an email attachment as a rate sheet, AI suggestions for unknown places, and an override for the header row are deferred. VAT is not shown on quote lines (freight is zero-rated; standard-rated local charges show their category in the breakdown).
  - · Independent M9 review (6 high, 15 medium, 10 low). · `packages/db/src/procurement.int.test.ts`, `packages/db/src/pipeline.int.test.ts`, `packages/crew/src/procurement-officer/deadlines.int.test.ts`, `packages/crew/src/procurement-officer/procurement.int.test.ts`, core freight tests.
- **B66 (2026-10-26) · The Sales Coordinator.**
  - **Follow-ups:** `quotes.followup_scan` runs hourly and drafts only on working days from 09:00 tenant time. A sent quote is due when no customer message arrived in its thread since sending and `followupAfterBusinessDays` working days have passed since it was sent or last followed up (public holidays skipped). Due also means: under the follow-up limit, still valid, the latest revision, and not snoozed. A quote past `valid_until` is marked expired by the same scan. Each follow-up is a `send_followup` approval in the quote's thread, worded by `followup.draft`; code's own wording is used when the AI is down.
  - **Replies:** a customer message in a quote's thread (or naming its Q-number, or from the same organisation within 14 days) goes to `quotes.reply_received`. Pending follow-ups are withdrawn. The outcome (`quote.classify_outcome`) is applied at 0.85 confidence or above: won with the option chosen, which opens the booking; lost with its reason. Below that it is stored as a suggestion that a person confirms or dismisses on the quote page ("Not right"). Any recorded outcome clears the suggestion. "We'll confirm next week" snoozes follow-ups for 7 days. "Can you do better", or another option, notifies sales: a person revises the quote, and repricing is not automated. Code picks the option, never the AI on its own: an option is only taken for a win.
  - **Customers gone quiet:** `customers.dormant_scan` runs Monday from 05:00. A customer is regular at two shipments a month, counted over the six months up to their last shipment, with an interval known from the median gap. They are quiet after `max(30 days, 2 × usual interval)`. FCL customers are counted in containers; others in shipments ("4 air shipments / month"). Lost volume is high from 4 shipments a month or for a top-20% customer, medium from 2. **Top 20% means by invoiced revenue over 12 months**; with no receivables, it falls back to shipments a month among the regular customers. One check-in per customer per 30 days; "seasonal" snoozes 60 days.
  - **Check-ins are suggestions (D8):** the scan writes a drafted check-in to `checkin_suggestions`, not to the approvals queue. On the "Review check-ins" page a salesperson puts it up for approval: a `send_followup` approval with no quote id, sent from quotes@. They can also dismiss it ("not now" or "seasonal"). This keeps the 7 pending approvals of 09 §1.5 intact.
  - · 02 §3.8; 09 §1.5; D8. · `packages/core/src/sales.ts`, `packages/crew/src/sales-coordinator`, `packages/db/src/repos/sales.ts`, `apps/web/app/app/quotes/checkins`.
- **B67 (2026-10-26) · The Customer Service Officer.**
  - **Pipeline:** an inbound WhatsApp message from a number that is not a tenant user queues `concierge.reply` 21 s later. The job of the last message in a burst answers every unanswered message together after 20 s of quiet. "Unanswered" means not yet taken up by the assistant, so messages whose draft waits for approval are not answered twice. Every reply is a `send_whatsapp` approval (D7); the auto-reply policies stay locked.
  - **Who answers is code's call:**
    - complaints, requests for a person, out-of-scope questions and booking requests go to a person;
    - so does an intent below 0.85, an unknown number asking about a shipment, a question naming someone else's shipment, and the model asking for help;
    - price requests go to the Pricing Officer (`quote.price`) with a holding reply to approve.
    - When code decides the handover, the draft is code's holding message, never the model's words, so nothing the customer wrote about another company's shipment is echoed back. The model's own words are kept only for a known sender talking about their own shipments.
    - The handover notifies `concierge.handoverUserIds` and sets the conversation to `needs_review`.
  - **Facts by code:** shipment facts (stage, ETA or arrival, last event, what the customer still has to send) are written by code in the customer's language, with Western digits. The model only phrases them. Arabic is chosen from the contact's organisation or the message script.
  - **Document copies:**
    - Which shipment and which papers is code's call: the invoice or final B/L is named in the message, in English or Arabic, and must belong to the sender's own shipment.
    - The latest current copy is attached only when no other document was read from the same file, so a combined PDF never leaks other papers. A draft B/L is "not issued yet". The delivery order is answered by its status.
    - Anything else goes to a person, and the words are code's.
    - A WhatsApp draft carries the attachments (only removable in an edit). The executor sends them as WhatsApp documents, the text as the first caption. The simulator shows "Attached: file"; the Cloud adapter uploads, then sends.
  - **Media:** photos and documents go to `document.extract` on arrival, and the customer gets code's thank-you draft. A voice note goes to a person with a "please type your question" draft; 09 §1.7 lists it as unsupported → handover, and 02 §3.9 suggests the draft, so both are done. A file the Documentation Officer cannot open is asked for again on WhatsApp.
  - **24-hour window:** the executor measures it on the business clock. After 24 hours, text goes out as the `marsa_customer_update` template ("Hello, this is {company} with an update: {text}", lines joined with " · "). Documents fail with a clear reason, since no template carries a file. Approving the template in Meta is a go-live step (Needs Nawfel).
  - **Opt-out:** "stop" (or its Arabic) on its own marks the contact opted out and closes the conversation. Nothing is drafted.
  - · 02 §3.9; D4, D7. · `packages/core/src/concierge.ts`, `packages/crew/src/customer-service-officer`, `packages/db/src/repos/concierge.ts`, `apps/worker/src/jobs/{concierge,approval-execute}.ts`.
- **B68 (2026-10-26) · Customers screens and the M10 demo seed.**
  - **Customers (not designed):**
    - `/app/customers` is a kit table on desktop and grouped cells on a phone, with a search on name, city and country. The detail shows shipments moving, quotes with the win rate (won ÷ won + lost), the balance per currency with unpaid invoices, contacts (opted out shown), and what the crew knows (margin rules, confirmed rules scoped to the customer, knowledge sources). It also shows the WhatsApp conversation, matched by the contacts' numbers.
    - Owner, management and sales edit the basics (name, emails, phones, language, payment terms); changes are audited.
    - Reached from More on the phone, from "Customers" next to "All quotes" on desktop, and from the quiet-customers table. The nav pills stay as designed.
  - **Approvals:** a "WhatsApp replies" filter shows only while Customer Service Officer replies wait, or while it is chosen. Every draft shows its attachments.
  - **Seed (09 §1.6):**
    - Every customer has a contact with a WhatsApp number, 41 numbers in all. Today's 38 chats are real inbound and outbound messages behind the 38 executed approvals, 4 of them handed over.
    - Al Fajr, Oasis and Pearl have 57 closed shipments behind their rhythm and none since. Their check-ins are computed by the scan's own rules over the seeded rows (fixtures test and `seed:verify`); the background shipments never go to them. The receivables make Oasis and Pearl smaller accounts, so only Al Fajr is a top-20% customer.
    - 452 customer invoices: 40 overdue, 3 disputed, paid ones at zero balance.
    - 25 memory items: the four Pricing Officer rules, one waiting for confirmation; two other customer rules; 19 examples from edits.
    - 2,851 decisions in October, with the Pricing Officer at 84% unedited.
    - 312 emails linked today and about 2,500 messages over 30 days, on background shipments only.
    - 120 days of metric snapshots, rolled up by the same `metrics.dailySnapshot` the nightly job uses.
    - "60 closed in 90 days" counts the quiet customers' recent shipments.
    - The demo FAQ is in `concierge.faq`.
  - **Deferred:** knowledge sources (8 SOPs and 12 customer rules) arrive with the Knowledge Officer's ingestion in M11, since sources without chunks would show as unanswerable. The crew card figures are seeded and checked by `seed:verify`; their screen is M12.
  - · 02 §2.13; 09 §1.4–1.6; 08 "Designing the undesigned screens". · `apps/web/app/app/customers`, `packages/db/src/repos/customers.ts`, `packages/fixtures/src/demo/{customers,emails,approval-history}.ts`.
- **B69 (2026-10-26) · M10 review resolutions.**
  - **Follow-ups:** a step's follow-up blocks that step whatever its state (waiting, rejected, copied or failed); only an executed one moves the quote to the next step. A rejected follow-up no longer returns every hour, and no AI call is made for a step that is already drafted. A quote requested on WhatsApp gets no email follow-up (its sender is a phone number) and a follow-up never replies to a WhatsApp message. Expiry runs every hour, weekends included.
  - **Quote replies:** a WhatsApp answer to a quote reaches `quotes.reply_received` when it names the quote, or is a booking-like message and the customer has exactly one quote sent in the last 14 days (02 §3.8 edge case). This refines B66, which said "the same organisation within 14 days": that rule is for WhatsApp only, never for email in another thread. A new request written in an old quote's thread is priced unless it names the old quote. **"Can you do better?"** (02 §3.6 edge case 11) now runs the Pricing Officer's revision: the options are priced again at the margin floor (`reviseToFloor`, costs unchanged, total rounded as D1) as a new quote whose parent is the sent one, so the parent gets no more follow-ups. It is drafted for approval like any quote, with the margin before and after in the evidence. With no room above the floor, code's polite hold is drafted in the thread instead. Looking for a cheaper rate that appeared since is not done. Questions and unclear replies notify sales; drafting an answer for them is deferred, since it needs a prompt and a golden set. "We'll come back to you" snoozes 7 days; the classifier gives no date.
  - **Customer Service Officer authorisation:**
    - Numbers are matched by a normalised key, so the local "050…" and "00971…" match WhatsApp's international number (tenant country code).
    - A number held by contacts of two organisations is treated as unknown.
    - A shipment ref in the message is read by code as well as by the model.
    - A shipment is "theirs" whatever its stage: closed ones count, and there is no 10-shipment cap.
    - Our invoice goes only to the customer we billed, never to the shipper or consignee on the other side. "Commercial invoice" means the shipper's document and goes to a person.
    - A copy request code cannot resolve (which paper, which shipment) goes to a person.
    - The recipient of a WhatsApp draft with documents cannot be edited.
  - **Opt-out:** "stop" opts out every contact with that number and withdraws replies still waiting. The executor refuses any WhatsApp to that number until the customer writes again; a template after 24 hours is proactive and is refused too. One opt-out covers proactive messages on every channel (05: "outbound limits"; 02: "never message proactively").
  - **Conversation handling:**
    - The 20 s of quiet is measured on the wall clock, since the demo's business clock is pinned. A job that comes too early queues itself again for the remaining seconds.
    - A handover notifies `concierge.handoverUserIds`, else the named (or open) shipment's assigned user, else the sales escalation user.
    - A conversation that needed a person is `handed_over` once a person's reply goes out.
    - After 3 off-topic chats in a day the assistant stops answering that number and tells staff once.
    - With the Customer Service Officer off, inbound WhatsApps stay in the inbox and a warning is logged; there is no notification.
  - **Executor:** a WhatsApp message with documents is one outbound record per part (the text, then each document). A retry after a partial failure sends only what did not leave.
  - **Customers:** the win rate counts expired quotes as not won (02 §3.8 step 4), as the pipeline does (B64). A non-customer id does not open the customer page. Revenue for "top 20%" is summed in the tenant's currency only.
  - **Kept as they are:**
    - `perMonth` divides by six, per the spec's "average over the previous 6 months".
    - A check-in draft's "N days ago" is as of the scan.
    - The number guard for concierge dates is mitigated by the approval.
    - "Won after follow-up" is computed with the Crew page (M12).
  - · Independent M10 review (15 findings). · `packages/core/src/{concierge,freight/quote}.ts`, `packages/db/src/repos/{concierge,sales,customers}.ts`, `packages/crew/src/{customer-service-officer,sales-coordinator}`, `packages/crew/src/pricing-officer/revise.ts`, `apps/worker/src/jobs/{approval-execute,concierge,sales}.ts`.
- **B70 (2026-10-26) · M11 back-office prompts, embeddings and the Cost Controller.**
  - **Eval minimums:** each suite's golden set has a minimum case count, asserted in `runner.int.test.ts`, so a golden file cut by mistake fails CI instead of passing with fewer cases.
  - **Embeddings:** `embedTexts()` goes through the same recording as `callAi()` (prompt key `embed`, one `ai_calls` row per batch). The fake provider replays recorded vectors per text and falls back to a deterministic pseudo-vector, so offline search still ranks identical text first.
  - **Cost Controller:**
    - What a shipment cost is every supplier invoice for it except rejected and duplicate ones. Flagged invoices count: the cost is real even while its total is disputed. Credit notes net against it.
    - Lines without a charge code are mapped per organisation (cache first, then the AI). The mapper moved from Accounts Payable to `crew/shared/charge-codes.ts`, and the cache is keyed by source kind.
    - A quote's engine codes are mapped to charge codes (`quoteLineCode`: FRT and surcharges become FREIGHT), so an all-in quote that priced storage in never makes a false unbilled item.
    - Each unbilled item is proposed once (idempotency key `bill_unbilled_cost:{shipment}:{code}`). A rejected or withdrawn one is not proposed again.
    - Executing the approval adds a line to the month's customer billing CSV (`exports/{tenant}/customer-billing-YYYY-MM.csv`) and notifies finance; nothing is written to the accounting system. A retry adds no second line. Its `unbilled_cost` check is resolved as `requested_amendment`.
    - The daily scan runs at 06:00 local. "Check money now" on the shipment page queues the same review for one shipment, throttled to once per 30 s. It is shown only to people who may see the money.
    - Making the seeded unbilled cost (KCS-10305, AED 600) visible is part of the Full package switch (M11 task 8).
  - *Reverse:* change `COUNTED_COSTS` in `packages/db/src/repos/cost-control.ts`, or the export target in `BillingInstructionExport`.
- **B71 (2026-10-26) · The Credit Controller.**
  - **Where its state lives:** a promised payment day and the hand-over after the final reminder are kept on the customer (`organizations.flags.paymentPromisedUntil`, `collectionsEscalatedAt`); there is no new table. The last reminder is read from the approvals queue: the latest `send_payment_reminder` for the customer that covered one of the invoices now overdue, whether waiting, sent or copied. Rejected and withdrawn ones do not count. Debts settled long ago do not hold back reminders for new ones. Once nothing is overdue, the hand-over is cleared and the cadence starts again.
  - **Cadence:** the step is the highest one reached by the oldest overdue invoice (02 §3.11 step 2), so a customer first seen 12 days late gets a firm reminder, not a friendly one. One reminder at a time: nothing new is drafted while one waits for approval.
  - **Sync:** `AccountingAdapter.invoiceBalances(numbers)` refreshes balances before the scan and again at sending. Zoho Books implements it: per number for up to 10 invoices, otherwise by paging through the invoices. The demo and the export adapter return null, so Marsa's own records stand. A dispute recorded in Marsa stands when the accounting system still shows the invoice as open.
  - **Re-check at sending (D10):** the executor withdraws a reminder when its invoices were paid ("Paid on 29 Oct — reminder not sent"), are now disputed, or their balance changed since the draft (a new reminder is drafted on the next scan for what is still owed). If the balance cannot be checked, the reminder is not sent and the queue retries.
  - **Replies:** a new prompt `payment.read_reply` (17 golden cases, 100% live) reads an email classified `payment`. It returns dispute, promise, paid, question or other, with the invoice numbers, the promised day and the quote that shows it. Code keeps only open invoice numbers that the email names, and a promised day from today to 120 days ahead. A low confidence, a question, or a dispute naming no invoice (with more than one owed) goes to finance as it is. "We paid" never changes a balance: finance is asked to check. Pending reminders are withdrawn on a dispute, a promise or "paid". WhatsApp replies stay with the Customer Service Officer.
  - **Channel:** the first channel in `collections.channels` that the contact can be reached on. Email goes from the accounts@ mailbox, else general@. The reminder is signed by the finance escalation user.
  - **Statement:** a PDF made with pdf-lib in Latin script (Arabic needs an embedded font, as for the report PDF, B61). It is stored as a generated file and attached.
  - **Escalation:** after the final reminder and 5 working days, finance and the sales escalation user are told by in-app and email, with the credit limit when it is exceeded. No more drafts are made.
  - **Deferred:** listing excluded customers in the weekly report (the scan returns them; the report gets them in M12). The overdue-invoices screen is the Customers page's job (Full screens, task 8).
  - *Reverse:* move the flags to a `collections` table if more per-customer state is needed. The prompt is retired by setting `status: retired`.
- **B72 (2026-10-26) · The Tender Analyst.**
  - **Lanes and sheets:** a lane is identified by its sheet and its row, so a tender with one sheet per mode keeps both (migration 0019: `tender_lanes.sheet`, plus per-column `prices`, `carrier`, `transit_days`, `rate_valid_to`, `duplicate_of_row`; `tenders.strategy`, `currency`, `error`). Hidden rows are not lanes. Hidden columns are blank to the AI and to the mapping. A sheet is offered for pricing when it has rows several cells wide; an instructions sheet is not.
  - **Mapping:** `tender.map_columns` runs once per lane sheet (up to five). Its suggestion becomes the mapping a person reviews with a confidence per column. Without a suggestion the sheet is still offered, with every column to choose. With no mode column, container sizes in the equipment column mean sea FCL; otherwise the headers decide (weight bands mean air, W/M means LCL, trucks mean road), else a person chooses. The currency is read from the price header ("Your rate USD"), else a currency column, else the tenant's.
  - **Places:** code first (the `locations` table by mode). For a text code cannot name, it gets up to five LOCODE candidates (country hint from a country column), and `tender.normalize_locations` chooses among them in batches of 50, accepted at 0.85 (06 §8.3). Below that, the lane is a "Location unclear" gap. The LOCODE table gained CNTXG (Tianjin Xingang, replacing CNTSN) and FRMRS to match the rate sheets; the location eval was re-recorded (100%).
  - **Pricing:** per unit and per price column, from the cheapest rate valid today. A container is priced from its size's rate (a sheet with a column per size uses each size's rate). Air is priced per kg at the band's break ("Min" is the minimum charge; "-45" is the normal rate). LCL is per W/M; road is per truck of the type asked. Freight and the surcharges charged per unit are included. A per-shipment surcharge on a per-unit price, or a surcharge in another currency, is left out and named in the notes. Local charges are not included: the tender asks for freight. Container and truck prices are rounded to `roundSellTo`; per-kg and per-W/M prices keep cents. The markup is the tender's own, else the margin rules (lane, customer, mode, default), lowered by the volume discount but never under the floor. Duplicate lanes (same sheet, lane, equipment and price columns) are priced once and filled in every row. Re-running pricing replaces what the crew wrote, never a price a person typed.
  - **Output:** a copy of the customer's file is written with exceljs. The price cells get major units and keep their own format; transit days go in when a column asks; a cell with a formula is never overwritten; a "Marsa notes" column goes right of the header and a "Marsa summary" sheet is added. The file is keyed by a hash of what goes into it, so the same lanes give the same file (a rebuilt zip's bytes differ by timestamps). It is rebuilt after an edit and before every download. Generated files upsert by storage key, which also fixes a second statement on the same day.
  - **Gaps to partners:** lanes with no rate or an expired rate, whose places are known, are grouped by the country partners are chosen in (the origin's for an import into the UAE, otherwise the destination's). Each group is one rate request and one `send_rate_requests` approval, with an email per partner listing every lane. A country with fewer than two partners stays with a person, as for quotes. A partner's priced reply fills its lane when the group has one lane (at the tender's markup, source `rate_request`); for a larger group a person types the prices from the reply. The lanes' notes say they were asked, so the button never asks twice.
  - **Submission:** `submit_tender` goes from quotes@ to the customer's primary contact, with the filled file attached and the cover drafted by `tender.draft_cover`. A manager decides it, by the existing rule. Executing it completes the tender.
  - **Screens:** a "Tenders" pill appears in the top bar when the package has the Tender Analyst (Full only, so the Growth mockups are unchanged), and a cell under More on phones. On a phone the columns can be confirmed as suggested; changing them needs a larger screen. An email's .xlsx attachment offers "Start tender".
  - **Deferred:** a zip code mapped to the nearest port (it is treated like any unknown place: "Location unclear"); XLS conversion (the user is asked for .xlsx); one price per band for road and LCL weight bands.
  - *Reverse:* the strategy fields and gap grouping are in `crew/tender-analyst`; pricing rules in `@marsa/core/tender`.
- **B73 (2026-10-26) · The Knowledge Officer.**
  - **Ingest:** a source's text is what was typed, else its file. A PDF uses its text layer. A Word file goes through mammoth. A text or Markdown file is read as is. A scan is read by `document.ocr_text` ten pages at a time. The text is chunked by `chunkText`, embedded with `embedTexts` (document task) and stored as a whole, replacing the source's old chunks. A source past 2,000 chunks keeps the first 2,000 and is audited. Settings › Knowledge (the owner and managers) adds a source (typed or uploaded), reads it again or removes it; the worker's `knowledge.ingest` does the reading.
  - **Search:** cosine similarity on the HNSW index with `hnsw.iterative_scan = relaxed_order` and `ef_search = 100`, set inside the query's transaction (D32). The 24 nearest chunks of the tenant's ready sources go through `selectPassages` (the named customer's chunks boosted, top 8, the 0.55 threshold). Below it, the answer model is not called.
  - **Stable prompts:** the model sees customers as `c1…c20` and passages as `p1…p8`, mapped back by code. The same question over the same sources gives the same prompt, which makes it recordable for the offline demo, and the model has less to copy. A named customer's record (its flags, its payment terms) is passed as one more passage, so an answer may cite "Oasis Medical Supplies (customer record)".
  - **Answers:** citations are validated as before. A shipment ref is answered with a link to the shipment and never from documents. Anything ungrounded or uncited gets "I couldn't find this in your company's documents. {operations escalation user} usually knows." (Arabic for an Arabic question) and appears under "Questions we couldn't answer" for the owner and managers. Only the person who asked rates an answer. A removed source's chips say "Source removed". `/app/ask?q=` pre-fills the box (demo scenario 9).
  - **Embeddings fix:** the Gemini adapter sent a batch as a list of strings, which the embedding model read as the parts of one content and answered with a single vector. It now sends one content per text, and falls back to one call per text if the counts still differ.
  - **Demo seed:** the 20 sources and their chunks are seeded with the embedding recorded for each chunk's text, read by the same key the AI layer uses (`embedFixtureKey` in `@marsa/db`, pinned to `fixtureKey` by a test). seed:verify expects 8 procedures, 12 customer rules tied to their customers, and no chunk without an embedding.
  - **Screens:** an "Ask" pill when the package has the Knowledge Officer (Full only), and a cell under More on phones.
  - *Reverse:* the candidate count and search settings are in `knowledgeRepo.searchChunks` and `crew/knowledge-officer/ask.ts`.
- **B74 (2026-10-26) · Rule proposals.**
  - **Where they live:** a proposal is a `memory_items` row of kind `rule` with `active = false`, the AI's instruction, the evidence ("3 of the last 4 similar edits") and the corrections it came from. `memoryForPrompt` only uses active rules, so nothing a person has not confirmed reaches a prompt (D20). "Make it a rule" activates it with the person's wording, which must still pass `ruleAllowed`: no prices, margins or VAT (D3). "Ignore" dismisses it.
  - **Quiet groups:** a group (crew member, prompt, customer) is not searched again while it has a rule (confirmed or waiting) or a dismissal from the last 30 days. When the AI finds no rule, or proposes one about money, a dismissed "No rule" row is written, so the same group is not asked every night.
  - **The nightly pass:** `memory.detect_patterns` runs hourly and acts at 02:00 local for every tenant where a crew member works, at most 10 proposals a night. It reads the corrections of the last 90 days. The prompt gets the changed fields on both sides as text ("message.body: …"), not the whole payloads.
  - **Actions:** `confirmRuleAction` and `ignoreRuleAction` (owner, managers, operator) are ready for the crew page's "What it learned · n to confirm" (M12).
  - *Reverse:* the limits are in `crew/memory/propose.ts`.
- **B75 (2026-10-26) · The Full package switch.**
  - **What it does:** "Show Full package" (/ops/demo, operator only, demo tenants only) sets the package to `full` and hires the four Full crew in normal mode (D9 exemption). Their first work runs at once and offline. Al Fajr's tender is read from the committed file, its suggested columns are confirmed, and it is priced (138 of 150, 12 gaps). The Cost Controller reviews KCS-10305 and proposes the AED 600 waiting time. The procedures and customer rules are already seeded. A second click adds nothing. "Back to Growth" lets the four go and withdraws what they left waiting, so the Growth queue matches the mockups again. A demo reset also restores Growth.
  - **Not done on the switch:** payment reminders are not drafted (the Credit Controller's scan runs at 10:00 on working days, or from the demo console in M12), so the queue is not flooded mid-demo.
  - **The top bar:** with more than the mockups' seven pills (Full adds Tenders and Ask), the bar uses a dense variant (tighter pills, a narrower search) and stays on one row at 1440. The Growth bar is unchanged.
  - **Labels:** in Mission Control's waiting list, a billing proposal says "Review billing", a submission "Review submission", a reminder "Review reminder". Ask's suggestions are two procedures and two customer rules, with the possessive written correctly ("Al Fajr Building Materials' rules").
- **B76 (2026-10-26) · M11 review resolutions** (an independent review of the M11 diff, plus my own re-read of 02 §3.10–3.13 and §4.1).
  - **Fixed:**
    - **Submissions:** a `submit_tender` approval could not be approved after a download (the tender's `updatedAt` moved on every output build and recount). The tender now changes only when its file is a different one; recounts are derived and change nothing. "Prepare the submission" withdraws a waiting submission that attaches an older file and drafts a new one.
    - **Prices into the file:** prices typed on gap lanes, or filled from a partner, now reach the file: a price without a column takes the mapping's column for its position. `editLanePrice` takes only a lane of that tender and an existing price position (or the first, for a gap), gives a gap lane the tender's currency, and copies the price to the rows that repeat the lane. Partner prices are rounded by unit (cents per kg and per W/M), and a lane with several price columns waits for a person.
    - **Disputes:** a balance from accounting no longer clears a dispute recorded in Marsa; only a full payment ends it.
    - **Billing decisions:** the Cost Controller counts an executed billing proposal as billed, so the finding does not come back and the margin includes it. A rejected one is no longer a finding. Proposals withdrawn by "Back to Growth" count as never made, so Full again shows the AED 600 again. These replace the "ever proposed" test.
    - **Gaps to partners:** the lanes are claimed in one statement before drafting, so a double click asks once. A request rejected or withdrawn frees its lanes to be asked again.
    - **Crew checks:** Ask and every tender action check that the crew member is in the package and working (no AI spent, and no tender stuck in "uploaded", on Growth).
    - **Smaller fixes:** reminder spacing runs from when a reminder went out, not when it was drafted. A shipment invoiced while still moving is not due for review until delivered. Tender markups and average markup follow the operations money setting. "Above quote" findings are stored and shown. The monthly report shows "unbilled costs recovered" on Full. A lane's own currency column is priced in that currency. The column review lets a person choose the header row.
  - **Deferred to M12:** rules applied by code (option order and quote currency per customer, 02 §4.1). They belong with the crew page's "Make it a rule" and the demo's re-draft that puts Option B first, which are M12. Confirmed rules are free text in prompts until then.
  - **Kept as they are:**
    - DEMURRAGE and DETENTION are aliases of STORAGE in the AE taxonomy, which is watched.
    - The download route rebuilds the file on GET; it is idempotent now and writes only when the lanes changed.
    - Two concurrent "Show Full package" clicks could make two demo tenders: it is an operator-only demo control.
    - Editing a billing proposal's cost list does not recompute its amount: the amount is what the person edits.
    - A payment reply's retry may notify finance twice, and invoice numbers beyond a customer's first 30 open invoices are not matched.
- **B77 (2026-10-26, M12 Crew page).**
  - **Groups follow the packages**, as in the mockup: Operations is Core, Sales is Growth, and "Finance and extras" is Full (the Knowledge Officer included). This differs from the departments in `@marsa/core/crew`. To reverse, group by `department` in `apps/web/app/app/crew/_lib/view.ts`.
  - **Operator name:** a new optional `operator.name` setting, seeded from `DEMO_OPERATOR`, gives "Nawfel · your Marsa operator". Without it the card says "Your Marsa operator". Operators have no tenant, so no user row could supply it.
  - **Status chips:** a hired member in Drafts only mode still shows "Working". Paused means mode `off`. "Needs attention" means a failed job in the last 30 minutes, the same test as Mission Control.
  - **Glow:** the one glowing card (and the phone's highlighted row with the only chevron) is the first crew member with learned rules to confirm, plus a "1 learned rule to confirm" line. This is the Pricing Officer in the demo, as in the mockup.
  - **Figure windows:**
    - Pricing's "Approved without edits" counts this month (84%, as in 09), not 30 days.
    - The median partner reply covers 30 days.
    - Knowledge questions cover 7 days.
    - The monthly figures count the calendar month in the tenant's time zone.
  - **Other wording:**
    - The Chief of Staff's weekly report label comes from `brief.weeklyReportDay` ("Mondays").
    - The phone summary's big number counts hired crew members not paused.
    - Not-hired cards show a short pitch (`CREW[role].pitch`), matching the mockup's lowercase lines.
    - "Talk to your operator" opens WhatsApp to `operator.whatsappSupportNumber`, with a short message. It is hidden when there is no number or when every member is hired.
- **B78 (2026-10-26, M12 crew member page).**
  - **Rules applied by code (02 §4.1, closes B76's deferral):**
    - A confirmed Pricing Officer rule gets a structured action from its wording (`actionFromInstruction`): "cheapest/fastest … first" sets the option order, and "quote … in USD" sets the quote currency.
    - The action follows the words the person confirmed. A rule worded otherwise stays a prompt rule.
    - Option order moves the options but keeps their letters, so "Option B · via Doha" is still Option B when listed first (09 §1.5: "puts Option B first").
    - The quote currency applies on the rate-sheet path, only when the tenant has an exchange rate. The partner-rates path stays in the tenant currency.
    - To reverse, drop the `action` in `confirmRuleAction`.
  - **Re-draft:**
    - Confirming an order rule queues `quote.redraft_for_rule`.
    - That customer's waiting `send_quote` drafts are drafted again in the new order, with the same approval and the same prices.
    - Only drafts nobody edited are touched (`payload = original_payload`). A currency rule does not re-draft, because it would need repricing.
    - The demo's Q-1194 re-draft recording is made with M13's demo recordings (the integration test records its own company's).
  - **Mode switch (D9):**
    - The switch has three segments: Active, Drafts only, Paused. Changing mode asks for confirmation and is audited (`crew.mode_changed`).
    - Choices a person cannot make stay focusable and say why: "Ask your operator to activate".
    - The golden test is `pnpm eval --suite <key> --tenant <id>`. Active needs every suite in `CREW_PROMPTS[role]` passed for that company in the last 30 days. Demo companies are exempt.
  - **Rate sheet status:**
    - 02's rule ("Renew soon" within 7 days) beats 09's value, so at the canonical anchor "Air rates, October v3" (valid to 31 Oct) shows "Renew soon · expires in 4 days" rather than "Current".
    - The mockup's "Current" contradicts the rule, which also applies on Settings › Rate sheets.
  - **Overview figures:**
    - Pricing Officer: drafted = October requests − quotes handed to a person (the seed now splits the 34 handovers: 8 hazardous, 6 oversize, 20 no rate). The median time to draft is measured from the request's arrival to the drafted `send_quote` approval (41 s).
    - Other crew members: tasks this month, approved without edits this month, and their two card figures.
  - **Learned rules:**
    - The shown title is the short rule ("Put the cheapest option first for Al Majid Trading"). The prompt wording is editable under "Change the wording", and the title follows it only when the person changes it.
    - Decisions are reported in a toast, because the decided row leaves the list.
- **B79 (2026-10-26, M12 Settings).**
  - **Saving:** each section keeps its own Save changes and Discard, which sit at the bottom of the section and stick to the bottom of the screen on phones. The mockup's single page-level Save would mix sections that different managers own (02 §2.2).
  - **The settings home:** `/app/settings` is now "How your crew works", a list of every section. The phone reaches it from More, because the section nav is hidden on phones; before this, only Pricing could be reached on a phone.
  - **Approvals:**
    - "Every quote to a customer" is locked on.
    - The below-floor approver is a choice between a manager and the owner, with their names shown under it.
    - The four policies stay off and disabled for clients, with the note "Available after your go-live review with your operator". The operator switches "Allow policy approvals" first, then each policy.
    - "Document chases …" on means a person reviews chases (the policy `autoSendRoutineChases` is its opposite).
    - Limits are typed in AED and stored in minor units.
  - **Invoices and VAT:** the "or above %" field is `expectedCostThreshold.percent`. Exchange rates are editable by the operator only (`invoices.fx` is operator-only) and shown read-only to clients.
  - **Documents:** the requirement templates (checklists) are shown read-only and changed with the operator. Editing the template structure in the UI is not built in v1.
  - **Crew:** the section lists every crew member with its mode and links to its page for the mode switch (D9). The Operations Coordinator's ignored senders and free-mail domains are editable (audited as `crew.settings_changed`).
  - **Data and security:**
    - The data location statement (D29), then "Every action is logged."
    - Retention is read-only for clients and editable by the operator.
    - The "View audit log" page is `/app/settings/audit`, for owners, managers and the operator.
    - "Export all data" is for the owner and the operator acting as the owner. It is a same-origin POST that streams a zip: every company table as CSV and JSON, without password hashes or connection credentials, plus files up to 250 MB. It is audited as `data.exported`. CSV cells that start with = + - @ are prefixed with `'`.
  - **Setup:** the onboarding checklist (08) has these steps: mail connected, rate sheets, margin rules (02 §3.6 edge case 16 flags "no margin rule"), golden test per hired crew member (not needed for the demo), team signed in, crew Active. Each step's state is computed from data.
  - **Numbers:** typed numbers accept thousands commas ("50,000") and a decimal comma ("1,5").
- **B80 (2026-10-26, M12 global search).** Search lives in three places:
  - **`searchRepo.search`** looks up:
    - shipments by any stored reference (prefix match on the normalised references, so "msku48" or "MSKU 482-1930" find the container), their ref, or the customer;
    - quotes by number or customer;
    - supplier invoices by normalised number or supplier;
    - companies by name, tax number or email domain (an address finds its company);
    - inbound emails and messages by subject or sender.

    LIKE wildcards are literal, and fewer than two characters searches nothing.
  - **The top bar's field** is a GET form to `/app/search`, which works without JavaScript. With JavaScript, focusing it or pressing Ctrl K / ⌘K opens a combobox palette: debounced, five results per kind, arrow keys, and Enter opens the selected result or the full results page. Phones get a search button on top-level screens.
  - **Result links:** only customers open a company page (the customer page). Other companies show without a link.
- **B81 (2026-10-26, M12 Outlook add-in).**
  - **Sign-in dialog:** the dialog opens `/addin/outlook/sign-in`, which shows the token to a signed-in user and sends everyone else to `/login?addin=1`. `/login?addin=1` returns to the same page, so D24's flow is unchanged. Only `/addin/*` pages may be framed, by the Outlook hosts; every other page stays `X-Frame-Options: DENY`.
  - **Manifest:** a route at `/addin/manifest.xml` built from `APP_URL`, instead of a static file under `public/` (02 §2.15). A static file could not follow the deployment's address.
  - **Insert into reply:** marks the approval "copied" through `approveApproval(asCopy)`, which runs the same role, limit and check rules as approving. Nothing is sent by Marsa.
  - **Escalate:** sets `assigned_user_id` with a note, is audited as `approval.escalated`, and notifies the chosen manager or owner through `internalNotify` (in-app and email).
  - **Process now:** queues `mail.sync` for the company's own mailboxes. The adapters have no fetch-by-id, and a company's request no longer fans out to every company.
  - **Demo data:** seeded emails now carry Internet message ids (`<demo-N@mail.kanzaracargo.ae>`) so the pane can find them. Q-1194's request is 41 s before its draft, matching the median time to draft, and the quote has its ready date (Thu 29 Oct).
  - **Icons:** PNG icons for the add-in (and the PWA) are rendered from the logo by `pnpm brand:icons` into `apps/web/public/brand/` (B174).
- **B82 (2026-10-26, M12 landing page).**
  - **Layout:** one responsive page built from the desktop mockup's markup, with the mockup's `l-*` classes moved to `marsa-app.css` on kit tokens. Below 768 px it follows `landing-mobile`: smaller type, stacked hero buttons, and a `<details>` menu that works without JavaScript.
  - **Copy corrections (02):** "Data stored in the UAE"; the Security tile is "Stored in the UAE" with `DATA_LOCATION_STATEMENT`.
  - **Contacts:** `SITE_WHATSAPP_NUMBER` (the WhatsApp button shows only when it is set), `SITE_CONTACT_EMAIL` (default `contact@usemarsa.com`) and `SITE_FOUNDER_PHOTO_URL` (a placeholder until set). The page renders per request, without database access, so these are runtime settings rather than baked in at build.
  - **Open Graph:** the image `/og.png` is rendered by `pnpm brand:icons` (B174), and `metadataBase` comes from `APP_URL`.
  - **Sign in:** a "Sign in" link in the footer, which the mockup does not have.
- **B83 (2026-10-26, M12 installable app and phone polish).**
  - **Manifest:** `app/manifest.ts` starts at `/app`, standalone, dark, with 192/512/maskable icons and shortcuts to Approvals and Shipments. Apple touch icon and app name are in the root metadata.
  - **Service worker:** `public/sw.js` caches nothing, because screens show live data and decisions. When a page request fails offline it serves `offline.html`. It registers in production builds only.
  - **Installability check:** Lighthouse no longer has a PWA category, so the gate's "installable" is checked with Chrome's own `Page.getInstallabilityErrors`, which must be empty (`e2e/m12.spec.ts`).
  - **Phone polish:** `e2e/m12-phone.spec.ts` opens every client screen at 360 px and fails on anything outside the screen (screen-reader-only text excepted). All screens passed on the first run, so no layout changes were needed.
- **B84 (2026-10-26, M12 leftovers).**
  - **Customers left out of automatic reminders:** customers flagged "no automatic reminders" are listed in the weekly and monthly report, with what they owe overdue today, so a person follows them up (02 §3.11 edge case). The list uses `excludedFromReminders` in core and shows whenever the Credit Controller is in the package. The demo flags Golden Sands Textiles as a key account.
  - **`pnpm demo:screenshots`:** builds the app, records the milestone screenshots (`RECORD_SCREENSHOTS`), and saves every designed screen of `design/README.md` next to its mockup, at 1440 and 390, in `docs/screenshots/compare/` (mockup left, Marsa right).
- **B85 (2026-10-26, M12 review resolutions).** The independent reviewer's findings on the M12 diff:
  - **High:**
    - **Quote currency:** a customer's quote-currency rule now:
      - converts fixed markups and minimum margins into the quote's currency (`marginRulesIn`);
      - keeps the quote row in the tenant currency until options are priced, then gives it the options' currency, so the partner-rates path never disagrees;
      - checks the approval against limits at its value in the tenant's base currency (`amountForLimits`);
      - counts the rule as used.

      `roundSellTo` applies in the quote's currency (round to USD 1, 5…). There is a recorded integration test.
    - **"Process now" fan-out:** not a defect. The queue always takes the tenant from the request context, which the add-in token sets, and ignores any tenant in the payload. So the sync is the caller's company only, with the worker filter added in B81.
  - **Medium:**
    - `frame-ancestors` now includes `outlook.cloud.microsoft`.
    - "Insert into reply" sends escaped HTML that keeps paragraphs and line breaks.
    - The add-in decides `send_quote` approvals only, and `asCopy` refuses approvals that are not outgoing messages.
    - A copied quote is marked sent (in draft-only mode too), so follow-ups and reply times count it.
    - The data export streams its zip instead of building it in memory.
  - **Low:**
    - Escalation goes only to a manager or the owner other than the person asking.
    - Rule wording: a negated rule gives no action, and the order word must sit right before "first".
    - Re-draft orders each quote with its own customer's rules.
    - The operator's exchange-rate list replaces the stored one (`updateSettings(…, replace)`).
    - CSV guards tab and carriage return too.
    - Export is for the owner (the operator acting as the owner confirms), with the origin checked against `APP_URL`.
    - A company name that normalises to nothing ("LLC") does not match every company.
    - Enter never opens a result of an earlier query.
    - A one-person company can finish "Train your team".
    - Audit and activity pages page by (time, id).
    - The offline page uses 02's wording.
    - The audit view has 02 §2.13's filters (dates, who, crew role, person, action, subject) and a CSV export (audited, at most 10,000 rows).
- **B86 (2026-10-26, M13 demo reset and dates).**
  - **Reset:**
    - "Reset to canonical state" re-seeds the canonical demo company at the chosen anchor: today as a working day (default), now, the mockups' Tuesday 27 Oct 09:46, or a custom moment. It then runs `seed:verify` and shows green or red with the differing values.
    - It takes about 5 s, so it runs inside the action and needs no job. `pnpm demo:reset` does the same from a terminal.
    - Through the console the operator's account keeps its own password (`keepOperatorPassword`). The command-line seed still sets it from `DEMO_PASSWORD`.
  - **Make it today:**
    - Moves the demo company's data from its anchor to now: every timestamp column by the exact gap, every date column by the days between (in two steps, so dates in unique keys never collide), and a quote's ready date inside its JSON.
    - The audit trail moves too, through migration 0020's narrow exception: demo companies only, `created_at` only, behind a session flag. Real companies stay append-only, which is tested.
    - A `demo.shifted` row records the new anchor, which puts the demo clock back on real time.
    - Other dates kept inside JSON (an approval's evidence) do not move.
- **B87 (2026-10-26, M13 demo scenarios).**
  - **Where scenarios live and how they enter:**
    - The nine scenarios of 09 §3.3 are data in `packages/fixtures/src/demo/scenarios/`. Their attachments are committed under `packages/fixtures/committed/scenarios/` (made by `pnpm --filter @marsa/fixtures scenarios`, kept once made because recordings are keyed by file hashes).
    - The attachments are: INV-20977 (AED 450 above its lines and VAT), the KCS-10336 documents (B/L 46,500 kg against 45,600 kg on the packing list and invoice), and Rift Valley's rate for RR-1001 (USD 2,760, 23 days, the best of four).
    - `/ops/demo` › Scenarios injects each one through the demo mailbox (`deliverDemoEmail`, then `message.received` as the mailbox sync queues it) or the WhatsApp simulator's inbound path. Each run has its own external ids, so a scenario can run again. Each click is audited as `demo.scenario` with a run id.
  - **Status:**
    - It follows what the crew wrote on the run's trace: a "done" audit action per scenario, a job that failed, or a message that failed.
    - A missing offline recording shows "Not recorded" at the first attempt, not after the retries.
    - Elapsed time uses real time.
  - **Follow-up steps:** two scenarios need a second step, which unlocks once the first has landed. Scenario 5 gets "Reply YES" once Marsa has asked for it (D6). Scenario 8 gets "Start tender", which confirms the suggested columns as a person would (`priceTenderFile`, shared with the Full switch).
  - **Scenario 1's variant says "ready tomorrow", not 09's "ready Sunday":**
    - Sunday falls after the air sheet's 31 Oct validity (anchor + 4 days), so the Pricing Officer rightly asks partners instead of drafting Q-1195.
    - "Tomorrow" stays inside the validity whatever day the demo runs.
  - **The owner can name what came in after the brief:**
    - "Approve the Al Majid quote" must work with the seeded 07:30 brief (09 §3.3 scenario 5), but Q-1194 arrived at 09:41.
    - The decisions the owner can refer to are now the brief's, then up to eight in all of what is pending for them (with the approval summary, which names the customer), numbered after the brief's.
  - **`pnpm demo:check`:**
    - Runs every scenario from `/ops/demo` through the built web app and worker, on its own database (`marsa_scenarios`, prepared before the servers start) and ports, so the main E2E suite keeps the canonical state.
    - Offline, it proves the recordings cover the demo. With `SCENARIO_RECORD=1` (and the Gemini key), it records them. With `SCENARIO_SHIFT_DAYS=±30`, it is D21's shifted replay.
  - **Local storage:** a relative `STORAGE_LOCAL_PATH` now resolves from the repository root. The web app (run from `apps/web`) and the worker (run from `apps/worker`) used to write to different folders, so a file stored by one was "missing" for the other.
  - **Offline pacing (09 §3.5):**
    - Recordings keep the real latency.
    - Offline mode answers after `AI_OFFLINE_LATENCY_FACTOR` (0.6) × that latency, never sooner than `AI_OFFLINE_MIN_LATENCY_MS` (1,500 ms). Recordings older than M13 have no latency and get the minimum.
    - A missing recording fails at once.
  - **Live vs offline switch:**
    - `/ops/demo` › AI mode sets `tenants.ai_config.offline` on demo tenants only, audited as `demo.ai_mode`. Live needs `GEMINI_API_KEY`. `AI_OFFLINE_MODE=true` forces offline and hides the switch.
    - The operator sees "Offline demo mode" in the `/ops` header, and a 4 px dot on the app avatar while viewing a demo tenant as one of its users.
  - **Determinism for offline replay (found by the shifted and offline runs):**
    - Rates are ordered down to carrier, service and routing, and local charges by their natural key. Seeded rows share a `created_at` and have random ids, so the order reached AI inputs differently on each seed.
    - "Advance time" jumps to N hours after the data's anchor (or after the last jump), not after the current business time. The minutes a demo has run no longer change what the scans see.
    - Outside the brief, the owner can name pending quotes only. Chases and follow-ups from the hourly scans wait for the next brief, so scenario 5's input does not depend on the hour.
    - `WORKER_SCHEDULES=false` (used by `demo:check`) runs no scheduled jobs.
    - Recordings store the input as hashed. `AI_FIXTURE_MISS_DIR` writes the input of any call with no recording, to compare with the nearest recording.
  - **seed:verify on another day:** data moves by whole days with the anchor (09 §1.3), so values tied to a calendar period ("this month", "week 43", "October", the weekly report, the weekday-dependent brief) differ with the day of the month. On a non-canonical anchor they are listed as date-dependent, not differences. Every other value must still match, which is tested at canonical + 30 days. The Reset result says how many values were not compared.
- **B88 (2026-10-26, M13 security pass and deployment).**
  - **Authorization matrix:** `apps/web/security/authz-matrix.ts` lists every server action and route handler with its guard: public (with why), app (plus the role rule the action applies), operator, add-in, kiosk or webhook.
    - The static test fails on an unlisted action, on one that does not reach its guard, or on one that drops its role rule.
    - `e2e/authz.spec.ts` calls every route handler as signed out, staff, manager, owner, operator and another company's owner.
    - Server actions get no generated runtime matrix: invoking them needs their build-time ids. Their role rules are covered by the static check, by `@marsa/core/roles` tests and by each milestone's flows.
  - **Headers:** one CSP for every page (`lib/security-headers.ts`, tested).
    - Scripts from the app only, with `'unsafe-inline'` because Next.js inlines its bootstrap.
    - No framing, except the add-in, which only Office hosts may frame and which may load Office.js.
    - Forms may post to the app and to Microsoft sign-in.
    - HSTS is always sent. Next.js fixes headers at build time, the same image serves the local demo over http, and browsers ignore HSTS there. For the same reason there is no `upgrade-insecure-requests`.
  - **Rate limits:** a fixed window per web process (`lib/rate-limit-core.ts`) on Ask (20 a minute per user), the kiosk link (30 a minute) and the add-in API (120 a minute per user, then 429). Sign-in keeps its database lock and password reset its own limit.
  - **Images:** one Dockerfile (`infra/docker/Dockerfile`) with `web`, `worker` and `tools` targets. It keeps the workspace layout, because the seed and the offline replay find `packages/fixtures/{recordings,committed}` from the working directory. pnpm is fetched at build time, so the images run with the network off. Slimming them with Next standalone output is a later optimisation.
  - **`pnpm demo:local`:** docker compose with Postgres, Mailpit, the web app and the worker from those images, the AI offline. The first run makes `.demo-local.env` (secrets and the demo password made on the machine, never committed).
  - **Terraform** (`infra/terraform`, validated):
    - Resources: resource group, Log Analytics, ACR, Container Apps environment, web (ingress, 1–3 replicas) and worker (exactly one replica), a manual migration job, PostgreSQL 16 Flexible Server (Burstable, `VECTOR,PGCRYPTO`, Azure services only, TLS), ZRS storage with a private `files` container, Key Vault (RBAC) and one managed identity.
    - Generated secrets are written to Key Vault. Third-party secrets are set by hand so they never reach the state. Backups are not geo-redundant, to keep data in the UAE.
  - **Deploy workflow:** manual only. It builds and pushes the images, runs the migrations with the new image while the old revision serves, then `terraform apply` with the new tag, then a readiness check. Migrations must stay compatible with the previous release. Nothing was deployed (Needs Nawfel).
  - **Dates written for people (D21, found by scanning the recorded inputs):** code puts dates like "Thursday 29 October", "Sat 31 Oct" or "27 October 2026" into prompt inputs (chase key dates, quote validity, invoice dates, the brief's titles).
    - In keys, those dates are written as days from the anchor and bare weekday names as one placeholder (`packages/ai/src/text-dates.ts`). Without that, offline replay worked only on the recording's own date.
    - Fields with what a customer or a document wrote (`bodyText`, `attachmentsText`, `message`, `quote`, …) are hashed as written, because a PDF says 27 October whatever the demo's day.
    - Replayed answers move their ISO dates and their text dates ("Valid until Sat 31 Oct" becomes "Mon 30 Nov" 30 days later) by the days between the recording's anchor and the demo's, in the same style. Evidence quotes are not moved.
    - Recordings made before these rules are still found by the older key.
    - Limitation: weekday-relative words in a customer's own text ("ready Sunday") are answered as on the recording's day.
- **B89 (2026-10-26, M13 independent review).** The reviewer's 20 findings on the M13 diff, with what was done:
  - **Fixed:**
    - Outbox clear cutoff: compared on `messages.created_at`, real time like the clear, not the demo-clock `sent_at`.
    - Make it today: no longer moves `demo.advanced` rows, nor `user_tokens` and the other real-time tables.
    - Pause crew: also stops the scheduled fan-out scans (`crewTenants`/`activeTenants` skip a paused demo tenant).
    - Held jobs: re-sent with a key of their own and a warning if refused, so a queue with one job per key cannot drop them.
    - Reset: drops the demo tenant's waiting queue jobs.
    - Offline replay leaves an extracted value whose evidence names a date as the document says. Only relative ones ("tomorrow") move.
    - Key datetimes are hashed by calendar day, not minutes, so a reset at another time of day hashes the same. Nightly runs `demo:check` at 15:30 as well as ±30 days.
    - CI runs the offline `demo:check`, including the 20-minute walk.
    - Terraform: Postgres on a private network (delegated subnet, private DNS, no public access). The apps connect as `marsa_app`, made by `pnpm db:roles`: data rights only in `public`, owner of `pgboss`, unable to alter tables or disable the audit trigger (tested). Only the migration job uses the administrator. `prevent_destroy` on the encryption key.
    - `.dockerignore` keeps machine secrets, tfvars and state out of images.
    - The CSP is strict: a nonce per request with `'strict-dynamic'` set in `proxy.ts`, no inline scripts, images from the app and the configured founder-photo origin only. Every page renders per request.
    - The seed no longer re-activates an operator. A deployed demo (`APP_ENV=demo`) keeps the operator's password.
    - Kiosk links carry their issue time and end when revoked ("Revoke kiosk links") or when their operator is no longer active.
    - A scenario's second step claims itself before acting, so a double click cannot send YES twice.
    - Deploy workflow: main only, a green CI for the commit, secrets through the environment, apply from a saved plan.
    - A custom reset anchor must name a real date and time.
    - Nightly opens an issue when it fails.
    - Scenario 1 offline must finish under 15 s (10 §6.1).
    - The offline check asserts that every AI call came from a recording (09 §5 #2).
  - **Kept, with reasons:**
    - seed:verify's date-dependent list on non-canonical anchors (B87). Computing 09's values for any anchor would mean a second seed model; the list only applies off the canonical anchor, which CI uses.
    - Advance time runs the three scans 09 §3.4 names, not every scheduled job.
    - Dates inside approval payloads (a drafted quote's validity) do not move with "Make it today". The demo re-drafts on reset, and a shift during a session is rare.
    - Kiosk is a separate page `/demo/whatsapp?k=` rather than `?kiosk=1` on `/ops`, so the phone never holds an operator session.
    - There is no runtime matrix for server actions (B88).
    - The readiness report is Playwright's list output; `pnpm demo:check` exits non-zero on any failed check.
    - The time-of-day rule assumes resets in the Gulf's daytime: a reset between 00:00 and 04:00 Dubai time falls on another UTC day and can miss recordings.
- **B90 (2026-10-26, final whole-product review).** An independent review of the whole product against 02 found 23 gaps. All were dealt with before closing M13:
  - **Built as the spec says:**
    - Scan-drafted chases stayed approvable: a shipment is no longer a frozen subject.
    - Outbound kill switch in the executor and the operator page.
    - WhatsApp Cloud inbound webhook.
    - Operator tenant page (create, package and crew, settings, connections, AI budget, users).
    - Settings › Owner's brief and Your profile.
    - "Ask customer" on quotes.
    - A rejected or expired quote releases its quote, and an expired batch releases its invoices.
    - `ai_calls` input retention and raw email retention.
    - Outbound limits: 60 emails an hour per tenant; proactive WhatsApp only 08:00–20:00 local. Held sends are queued again, not failed.
    - A bounced email fails its approval and tells the person who approved it.
    - The brief's fallback to email alerts the operator.
    - Priority ages every 15 minutes (`approvals.reprioritise`): a quote request older than two business hours, or a chase now needed within 48 hours, becomes urgent. It never goes down.
    - Shipment notes with @mentions. A full name wins; a first name two people share notifies nobody.
    - Crew members needing attention notify managers and owners, once in six hours per crew member.
    - Activity at 100 to a page.
    - "History" on shipment, quote, invoice and approval pages.
    - The document viewer: file beside the values read, with confidence and source words, and "Mark verified". "Not needed" with a reason withdraws a chase waiting only for that document.
    - Invoices can be taken out of a batch before approving.
    - "Approve several chases at once" (`bulkApproveKinds`): each chase is still its own decision.
    - `pricing.manualDestinations`.
    - TIFF scans: one page goes to the model as a PNG, a multi-page fax as a PDF of its pages.
    - The evals console and the `eval.run` handler (shared with `pnpm eval`), and every signal on the quality page.
    - Re-price for a quote that expired before it was sent: the sales team is told, and the quote page prices it again from its request.
    - Repeat requests within 7 days name the earlier quote, in code's words.
  - **Policies (02 §2.5.3):** off and locked by default, and they work once the operator allows them.
    - An approval a policy covers is created `approved` with `decision_note 'policy:<name>'` and no person. The audit actor is `system`, and the executor is queued at once. The "Done by policy" tab lists 30 days.
    - `autoSendRoutineChases`: a first chase to a contact on file at their own address.
    - `autoPostCleanInvoices`: the clean batch, within the staff limit.
    - `concierge.autoReplyStatus`: a status question from a verified contact about exactly one of their shipments, answered from a code template (no model words).
    - A crew member in draft-only mode never sends by policy.
    - A failed policy send notifies the people who could have decided it.
    - `concierge.instantPrices` stays locked, even for the operator: v1 has no owner-approved lane list, so there is nothing safe to price from. The settings schema refuses it.
  - **Settings that had no effect now act:**
    - `general.languages`: reply in the customer's language when known, else the tenant's default. A customer's unknown language now falls back to the default instead of English.
    - `display.digits`: Arabic messages get Arabic-Indic digits in prose. References, codes, links, emails and phone numbers stay as written.
    - `general.signatureByUser`: the approver's name replaces the colleague's above the company name when they approve. It is not counted as their edit, and the draft says so. When off, drafts are signed by the company alone.
    - `concierge.officeHoursOnlyHandover` off: the holding reply says "shortly" at night too.
    - `operator.debugLogging`: the operator switches it on for 24 hours on the tenant page. That tenant's requests and jobs then write debug lines, through a debug-level logger chosen per context.
  - **Refused by the settings schema rather than stored without effect:**
    - `display.bilingualDrafts`: needs bilingual prompts and recordings for every draft prompt.
    - `concierge.regularRoutesInstantPrice`: tied to the locked instant-price policy.
    - Reverse: build them, then drop the refinement in `rules.ts`.
  - **Several routes in one email (02 §3.6 edge case 7):**
    - The extraction prompt reads one route. A v2 prompt reading all routes would mean re-recording every pricing test and eval.
    - Instead, code finds the routes the request names: known places joined by "to", an arrow or a dash, with "and" for further destinations. The first is priced. Each other route becomes its own quote for the same email, handed to a person ("Another route in the same request: DXB → RUH"), and the approver is told.
    - Reverse: a v2 `quote.extract_request` with `routes[]`, pricing each.
  - **Partner selection (02 §3.7 step 1):**
    - A partner covers a destination by its own country, a tag with the country code, or one of the country's regions. GCC and Middle East regions were added.
    - Service tags (`customs`, `door_delivery`, `trucking`) must cover what the request needs. A partner with no service tags is a general agent, as the seeded ones are.
  - **Document viewer:** the browser's own PDF viewer in a same-origin frame, not react-pdf. No new library.
    - `/api/files` is outside the page CSP (the proxy skips it). It is framed only by Marsa's pages (`frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN`). PDFs are not sandboxed, because browsers refuse to show a sandboxed PDF.
    - Pages may frame only their own origin.
    - On a phone the viewer offers "Open the file".
  - **Independent review of these changes (13 findings, all fixed):**
    - Bulk chase approval uses the one-click path: a draft-only chase is refused, never counted as sent, and the panel is hidden then.
    - The executor cancels a chase whose documents are no longer missing (one held for 08:00, or approved by a policy).
    - "Not needed" withdraws a combined chase too; the next scan drafts it again for the documents still missing.
    - Bounces are matched most-specific id first (the quoted Message-ID, In-Reply-To, then the rest), only within the window, with addresses compared exactly.
    - Other routes of an email get their quotes even when the first route goes to a person or back to the customer.
    - The settings this version cannot honour are read as off (a company that stored them stays readable), and a change switching one on is refused.
    - A WhatsApp number is refused when a colleague or a contact has it.
    - One WhatsApp business number belongs to one company. A number on two companies (set up before the check) routes to neither.
    - Recovery leaves sends held by the outbound limits alone for 13 hours (they have their delayed job).
    - The re-price notice is sent only when the quote really expired and its lane has rates valid today.
    - Crew-attention notices give a trace code, not the error text.
    - "Mark verified" and "Not needed" need the operator's confirmation when an operator acts as a user.
    - A policy send is signed by the company alone.
    - Partner reminders may go under the routine-chase policy (02 §3.7 step 4).
    - A batch with an invoice in a currency without a rate is never posted by policy.
  - **Replay on another day and at another time (D21), after the final recordings:**
    - The shifted replay moves ±28 days, keeping the weekday. Working days, office hours and chase windows really do differ on a weekend, so a shift onto one is not a replay fault. A demo reset on a Friday-Saturday weekend may replay some answers live (or miss them offline).
    - Seeded timestamps keep the local day they have at 09:46: a reset later in the day no longer pushes an evening event past midnight. Times that would cross midnight stop at that day's edge, and at 09:46 nothing moves (`@marsa/core/anchor` `at`).
    - The Nairobi partner's PDF is valid until 31 January 2027, so the quote's validity is the same across the shifted runs.
    - The 20-minute walk passes end to end, live and offline, on desktop and phone.
- **B91 (2026-10-27, confirmations before risky actions).** One `ConfirmButton` (`packages/ui`) asks before a button whose effect is hard to take back. The dialog sits inside the form and confirming submits that form. Focus starts on Cancel, and the dialog opens only once the form is valid.
  - **Asks first:** sending ticked chases in bulk; Mark won / Mark lost; "Not about a shipment" (the email leaves review and its link approval is cancelled); ignoring a learned rule; deleting a margin rule, a local charge, a saved column mapping or a knowledge source (this replaces a `window.confirm`); pausing a mailbox; saving retention periods (the nightly purge then deletes for good). Operator console: reset the demo, advance time, disconnect a connection, cancel a job, revoke kiosk links.
  - **Already asked:** Post all, post corrected total, ask supplier, reject, Approve anyway, deactivate a user, crew mode, mark correct.
  - **Left one click on purpose:**
    - A single "Approve & send": the approval screen is the decision (quick approve takes one click unless checks failed; see "Checks before sending" above).
    - Draft-creating buttons whose result still waits for approval: send gaps, prepare submission, put a check-in up for approval.
    - Switches that are reversed with one click: pause/resume crew, switch a rule off or on, resume a mailbox.
    - "Clear demo outbox", which deletes nothing.
    - Bulk job retry, which already needs the count typed.
    - "Mark not needed", which already needs a typed reason.
  - Reverse: replace `ConfirmButton` with `Button type="submit"` at the call site.
- **B92 (2026-10-27, demo company renamed).** The demo tenant "Khaleej Cargo Services" shared its name with a real company, so it is now **Kanzara Cargo Services** (slug `kanzara-cargo`, domain `kanzaracargo.ae`). "Kanzara" is an invented word; no company of that name turned up. The ref prefix stays `KCS`, so every shipment, quote and invoice number is unchanged. The two names are the same length.
  - The name is in prompt inputs and in some generated PDFs, so recordings are keyed on it. The 44 PDFs that show the name were rendered again: house B/Ls, supplier invoices to the company, the two scenario PDFs and the four scanned OCR pages. The other PDFs keep their bytes, because Chromium output is not byte-stable and new bytes would change their recording keys.
  - Every recording with the old name was re-keyed: its input and answer carry the new name, and its key is computed with the new PDF hashes and sizes. Nine stale recordings that no suite used were removed: eight of `quote.draft_question` v1 and one old B/L.
  - The mockup PNGs in `design/png` still show the old name. They are reference images only; the HTML mockups use the new name.
  - Reverse: rename back in `packages/fixtures/src/demo/identity.ts` and the text, then restore `packages/fixtures/recordings` and the PDFs from the commit before this one.
- **B93 (2026-10-27, near-free demo deployment on Azure).** The `demo` environment costs close to nothing on a new Azure account. Only variables change it; `production` keeps its shape, and Terraform refuses `production` with `worker_enabled = false` or `web_min_replicas < 1`. Details and the upgrade path are in `docs/DEPLOY.md`.
  - **Domains:** `usemarsa.com` serves the marketing site, `www` redirects to it, and `app.usemarsa.com` serves the app, `/ops`, the add-in and the webhooks. `marsa.ae` is not ours and was replaced everywhere, including `SITE_CONTACT_EMAIL`'s default (`nawfel@usemarsa.com`). Host routing lives in the proxy (`lib/host-routing.ts`) and runs only when `MARKETING_URL` is set, so development, tests and `demo:local` are unchanged. Unknown hosts get the marketing site. The Container App's own address (`CONTAINER_APP_NAME`.`CONTAINER_APP_ENV_DNS_SUFFIX`) counts as the app host, so the app works before DNS is bound. `/api/health` answers on every host because probes come by IP. Auth.js cookies stay host-only, so sessions exist only on the app host; `AUTH_URL` is set to `app_url`.
  - **Worker inside the web container (`RUN_WORKER_IN_WEB`).** The brief asked for the worker in the Next.js process. It runs as a **child process** of the Next.js server instead (`lib/embedded-worker.ts`, started from `instrumentation-node.ts`), running the worker's own bundle `apps/worker/dist`, which is already in the web image. Reasons: no duplicated code and no worker native modules in the Next.js bundle; job work (PDFs, workbooks) stays off the request thread; a worker crash is restarted after 5 s without taking the web down. On SIGTERM the web stops the worker gracefully (pg-boss graceful stop, killed after 20 s) and then exits. `NEXT_MANUAL_SIG_HANDLE=true` (set by Terraform with the flag) keeps Next.js from exiting first. Limitation: scheduled and queued jobs run only while a web replica is awake. The web container gets 0.75 vCPU / 1.5 GiB in this mode. Reverse: `worker_enabled = true`.
  - **Scale to zero:** demo `web_min_replicas = 0`, `web_max_replicas = 1`, with an HTTP scale rule (20 concurrent requests), so the worker's polling never keeps a replica awake. `/api/health` was already dependency-free; the readiness probe checks the database.
  - **No ACR in the demo (`use_acr = false`):** images live on `ghcr.io/<owner>`. The deploy workflow pushes them with its `GITHUB_TOKEN`; the apps pull with `GHCR-TOKEN` from Key Vault. That is a **classic** token with only `read:packages`, not the fine-grained token the brief asked for, because GitHub's container registry may not accept fine-grained tokens. Reverse: `use_acr = true` (the ACR and its AcrPull role come back through `count`).
  - **Database pools:** B1ms allows about 35 user connections. Each web replica now uses 5 + 2 (queue) instead of 10 + 2, and the worker 5 + 4 instead of 5 + pg-boss's default 10. Production at 3 web replicas uses 30.
  - **Demo mail:** `MAILER_DRIVER=fake` in the demo, so no `SMTP-PASSWORD` is needed. The env check now asks for `SMTP_HOST` in demo/production only when the mailer is SMTP (production still refuses the fake mailer). Demo users get no invite or reset emails; the operator sets the demo password.
  - **Seed job:** `pnpm db:seed:demo` (the seed for "now"; not `seed:verify`, which passes only for a seed at the canonical 09:46 on a Tuesday, and so would fail a reset at any other time) runs in a manual Container Apps job `caj-marsa-demo-seed-demo` as the app role, because the database is private. It exists only in `demo`, and the seed refuses `APP_ENV=production`.
  - **Budget:** a subscription-wide `azurerm_consumption_budget_subscription` (USD 5 in the demo), with emails at actual 50/80/100% and forecast 100%. Its start date is the first apply's month, kept with `ignore_changes`. It is made only when `budget_alert_emails` is non-empty.
  - **Deploy identity scoped to the resource group:** OIDC (federated credential on the GitHub `demo` environment). Its roles are Contributor and Role Based Access Control Administrator on `rg-marsa-<env>`, Storage Blob Data Contributor on the state account, and Cost Management Reader on the subscription (read only, so plans can read the budget). Consequences:
    - Terraform no longer registers resource providers (`resource_provider_registrations = "none"`); they are registered once by hand.
    - The budget is created by the person in the staged first apply.
    - Key Vault "Secrets Officer" goes to a stable set (whoever runs Terraform + `key_vault_secret_officers`), so an apply by the workflow no longer removes the person's access, and vice versa.
  - **First deploy:** the workflow reads the registry from the configuration (`terraform console`), not from outputs. When the migration job does not exist yet, it migrates right after the apply. The `terraform_wrapper` is off so captured outputs stay clean.
  - **Custom domains** are bound by hand with free managed certificates (`docs/DEPLOY.md` lists the Spaceship records). They are not in Terraform: binding needs DNS to resolve first, and the managed certificate takes a second step.
  - **Region:** UAE North was checked on the new subscription (B1ms with zones 1–3, Container Apps offered). The `westeurope` fallback is documented for the demo only.
  - **Found on the first real deployment (2026-10-27).** Six issues that CI could not show, because CI runs as a database superuser on a plain Postgres:
    - Azure now creates Container Apps environments with workload profiles. Their subnet must be delegated to `Microsoft.App/environments`, and the Consumption profile is declared so plans do not drift.
    - Azure Postgres only allows listed extensions. `azure.extensions` now includes `PG_TRGM`, which the search migration needs.
    - pg-boss starts with `create schema if not exists pgboss`, and Postgres checks the database's CREATE privilege first. `marsa_app` now has CREATE on the database. It still cannot alter `public`'s tables, so the append-only audit rule holds. `roles.int.test.ts` revokes the privilege first, so it fails without the grant.
    - Azure's administrator is not a superuser, so `ensureAppRole` could not restate `NOSUPERUSER …` on a later run. It now refreshes only the password; the attributes are set at creation.
    - That failure logged the statement, password included, to Log Analytics. The error now carries only the server's reason, with the password masked (`roles.test.ts`). The `marsa_app` password was rotated (`terraform apply -replace=random_password.app_db`), so the logged one no longer works. The old line ages out of Log Analytics with the 30-day retention.
    - The readiness probe reads `drizzle.__drizzle_migrations`, which the app role could not see, so it reported "no migrations applied" and no revision ever became ready. `marsa_app` now has read-only access to that one table. The test reads it as the app role and checks a delete is refused.
    - Follow-up worth doing: run one CI job (integration or end to end) with the apps connected as `marsa_app` instead of a superuser, so privilege gaps like these show up before a deploy.
  - GitHub's OIDC token presented the subject with numeric ids (`repo:NawfelBC@79513906/marsa@1432585437:environment:demo`), so the federated credential needs that form too (`docs/DEPLOY.md`).
- **B94 (2026-10-27, before the first sales meetings: private demo link, crawlers, legal pages).**
  - **Private demo sign-in.** "Sign in as Faisal (demo)" shows only on `/login?demo=<DEMO_LOGIN_KEY>`. `demoLoginAction` checks the key again (sha-256 of both, then `timingSafeEqual`), so a request without it is refused even if someone rebuilds the form (`lib/demo-login-core.ts`, unit tests; `e2e/site.spec.ts` forges the hidden field). It is off when `DEMO_LOGIN_KEY` or `DEMO_PASSWORD` is unset, and always off when `APP_ENV=production`. Unlike before, it is not limited to `APP_ENV=demo`: development and test may use it with a key, which lets E2E cover it. Limits: 10 sign-in tries per IP an hour (`demoLogin`), and 30 page openings with a `?demo=` key (`demoLink`), so the key cannot be guessed through the page. The limiter is in memory per process: with N replicas the limits are N times higher, and with no `X-Forwarded-For` header every client shares one bucket. Each sign-in writes `auth.demo_login` to the demo tenant's audit log; refusals only go to the log (`auth.demo_login_refused`, `auth.demo_login_limited`), so strangers cannot fill the tenant's audit log. To reverse: show the button again for `APP_ENV=demo` in `app/login/page.tsx` and drop the key check in the action.
  - **Demo AI cap.** `callAi()` holds a demo tenant's call once it has made `DEMO_DAILY_AI_CALL_LIMIT` (default 200) live calls since 00:00 UTC. It counts rows in `ai_calls` that are neither replays (`fake%` providers) nor holds, so retries count, because each one is billed. The hold reuses `budget_hold` (retryable), so no enum migration is needed. Jobs held this way use up their retries and park as "Waiting for AI". They do not restart by themselves the next day: retry them from `/ops/jobs` or reset the demo. The message is `DEMO_AI_LIMIT_REACHED`, which promises no automatic restart. Ask shows it inline. Any other `/app` server action that hits the cap goes back to its page (`tracedAction`) rather than the error page, and every `/app` screen shows a banner while the cap is reached (`demoAiLimitReached`). The count-then-call check is not atomic: parallel jobs can overshoot the cap by a few calls, which is acceptable for a spend guard. Failed calls, repair attempts and embeddings count too. The tenders download route is not covered and shows the error page at the cap. The log event is `ai.demo_limit_reached`. Offline demos are never capped. UTC days rather than Dubai days keep the query simple; the reset falls at 04:00 Dubai, outside demo hours. `0` turns the cap off.
  - **Crawlers.** `app/robots.ts` and `app/sitemap.ts` read the host (`hostKind`): the marketing host allows everything and names its sitemap (`/`, `/privacy`, `/terms`, dates in `lib/site-pages.ts`). The app host, and a single-host server (development, tests, the local demo), answer `Disallow: /` and an empty sitemap. Every response the proxy sends for a non-marketing host carries `X-Robots-Tag: noindex, nofollow`, and so do files from `/api/files`. The root layout sets `<meta name="robots" content="noindex, nofollow">`, and the marketing pages override it with `index, follow` and a canonical link on `MARKETING_URL`. Next.js prints the root canonical as `https://usemarsa.com`, without the slash; for the root that is the same URL. `/robots.txt`, `/sitemap.xml`, `/favicon.ico` and `/manifest.webmanifest` are never redirected by host. `app/favicon.ico` is built from the existing 16 and 32 px icons (PNG entries).
  - **Legal pages.** `/privacy` and `/terms` live on the marketing host; the app host sends them there with a 308. They are drafts for a UAE lawyer (comment at the top of each file). Each statement was checked against the code and Terraform: the region is `uaenorth`, the database is private (delegated subnet, no public access), logs are kept 30 days, there are no analytics or third-party scripts, and the cookies are `mr_trace`, the session cookie and the Microsoft 365 connection cookie. Sentry and Langfuse are not configured in the demo, so they are not listed as sub-processors. The contact address is `SITE_CONTACT_EMAIL` (nawfel@usemarsa.com), the same as the landing page. The brief asked for hello@usemarsa.com, but that mailbox does not exist (Nawfel, 2026-10-27). The claims on the landing page that need checking are listed in PROGRESS › "Claims to verify". The page copy itself was left as it is.
- **B95 (2026-10-27, GitHub Actions minutes).** The account used its 2,000 included minutes in October: 142 CI runs at about 30 billed minutes each (eight jobs, each with its own runner, install and rounding up to the minute; three separate Next.js builds). Changes:
  - `ci.yml` has three jobs instead of eight: static checks with Terraform format and validate; integration tests and the recorded-answer evals on one Postgres (the evals migrate again, because some integration tests drop the schema); and one Next.js build for E2E at both widths, `seed:verify` and the offline demo scenarios (their own database and ports). Expected about 18 minutes a push instead of 30.
  - Docs-only pushes (`docs/`, `design/`, `*.md`) don't run CI. The Deploy workflow accepts such a commit when the last commit with a CI run passed and only docs changed since.
  - The Docker image build moved to `images.yml`, which runs only when the Dockerfile, dependency manifests, the lockfile, `.nvmrc` or `next.config.ts` change, or on demand. This departs from 10-testing §7 stage 6 (images built in CI). A break caused by application code alone shows up at the deploy, which builds the images before it migrates or changes anything.
  - The nightly run skips itself (one short job) when there was no commit in the last 25 hours.
  - To reverse: restore the jobs from git history (`git show 46ae9aa:.github/workflows/ci.yml`) and drop `paths-ignore`.
- **B96 (2026-10-27, sign-in on Azure; deploying from a laptop).** On app.usemarsa.com, signing in showed the sign-in page again under `/ops` until a refresh. A server action's redirect makes Next.js fetch the target from itself on the server, and on Azure that fetch came back as the sign-in page. Making the redirect relative was not enough, and the cause could not be reproduced locally (secure cookies, `x-forwarded-proto: https` and host routing all work). Sign-in (the form and the private demo link) now returns the target and the browser loads it with a full page load. Sign-out keeps a relative redirect, because `/login` needs no session. While Actions minutes are out, `infra/scripts/deploy-local.sh` runs the Deploy workflow's steps from a laptop (docs/DEPLOY.md). The Dockerfile's build stage runs on the builder's platform: under Docker's Rosetta emulation Node gets `--no-opt`, which Next.js copies into its workers' `NODE_OPTIONS`, where Node refuses it.
- **B97 (2026-10-27, "tasks since 07:00" depended on the time of the reset).** Every seeded timestamp is an offset from the anchor, so a reset at another time of day moved today's tasks by the same amount. At 14:24 the night's tasks (00:10–06:59 at 09:46) slid past 07:00 and Mission Control counted 602. At 04:19 everything slid before 07:00 and it counted 0. Now today's tasks before 07:00 are placed by the clock (`atClock`, flagged `clock` in the fixtures), and any that is still later than "now" is left out. The day's tasks still move with "now", so the feed and "crew working" stay fresh. From 09:46 on, every reset gives 571 and +12%, and `seed:verify` passes. Before 09:46 the counts since 07:00 are smaller by design, and `seed:verify` lists them with the date-dependent values instead of as differences. "Make it today" still moves every row by the same amount and keeps the old behaviour: use Reset. To reverse: drop the `clock` mapping in `fixtures/demo/build.ts` and the `MORNING_ITEM` split in `seed/verify.ts`.
- **B98 (2026-10-27, the 50-second demo video in `video/`).** A silent-friendly demo video in 16:9 and 9:16, made with Remotion from real screenshots of the seeded demo. No product code changed. `video/README.md` has the commands.
  - **Licence.** Remotion's licence is free for individuals and for-profit companies with up to 3 employees (the "Free License" in `LICENSE.md`, checked 2026-10-27); Marsa qualifies. Buy a Company License at remotion.pro before a fourth employee joins, or before anyone else renders the video for a company over that size.
  - **Screenshots: all recaptured, none reused.** The ones in `docs/screenshots/` failed the checks: the milestone shots are 1× (1440 px wide, too soft for a 1920 px video with zooms), `compare/` holds side-by-side composites with the mockup, and the UI has changed since (38 UI commits after 26 Oct, plus the ⌘K palette). `video/scripts/capture.mjs` builds the committed HEAD in its own git worktree (another session rebuilding `apps/web/.next` broke the first attempt), seeds a dedicated `marsa_video` database at the canonical anchor (27 Oct 2026, 09:46 Dubai), serves it with AI on recordings only, and shoots each screen at 1440×810 DPR 2 and 390×844 DPR 3. It records the box of every element a scene zooms to in `public/screens/manifest.json`, with the app commit (`366336f`). The phone shots use DPR 3, not 2, so the 390 px layout is 1170 px wide and stays sharp in the 1080 px portrait video. The camera never zooms past the capture's own pixels.
  - **9:16 uses the app's own phone layout** (the same routes at 390 px), framed per scene, instead of cropping the desktop layout.
  - **Substitutions, closest real screen, nothing invented.**
    - Scene 2 "inbox filling up" uses Mission Control's "Waiting for your decision" list and the live crew activity, revealed row by row. `/app/inbox` is empty in the seed, because it lists only emails the crew could not place.
    - The Pricing Officer's "41 s" is a chip over the approval page. The page shows "received 09:41" but no draft time; the seed has Q-1194 received at 09:41:20 and drafted at 09:42:01.
    - The Procurement Officer uses the Horizon Foods quote (Q-1173) page with its partner rates table.
    - The Customer Service Officer and the Chief of Staff use the operator's WhatsApp simulator (`/ops/demo/whatsapp`), the only web view of those chats.
      - It is shown from its 390 px phone layout, in a centred column in the landscape video. That keeps the contact list, with its demo phone numbers, out of frame. The simulator shows the Marsa logo, not WhatsApp's.
      - The brief is the seeded 07:30 brief to Mr. Khalid, framed on "Needs a decision today" only. Its "Yesterday" lines read "0 quotes won, AED 0 of business" and "AED 0 flagged on 0 supplier invoices", which contradict the scenes before it.
      - "Send brief now" is not used: its recorded answer assumes demo scenario 1 has already run (24 quote requests, not 23).
    - The Sales Coordinator uses "Customers gone quiet" (`/app/quotes/checkins`), on the English Oasis Medical check-in. The first check-in is in Arabic, and the video makes no Arabic claim. The pending Bluewave follow-up was dropped: its draft says the quote was "sent on Saturday", but it was sent on Sunday 25 Oct.
    - The Credit Controller uses Al Barsha Spices' customer page, on its Balance card (AED 93,000 overdue). The customer list shows 0 active shipments and 0 open quotes for every customer, even Al Majid Trading with Q-1194 open. The Credit Controller's own page shows AED 0 everywhere.
    - The Knowledge Officer uses Settings › Knowledge (its sources), with no answer shown. Its recorded answers were made after demo scenario 8, which adds a second "Al Fajr Building Materials" customer to the AI input, so a fresh seed has no matching recording.
    - The Cost Controller, Credit Controller, Tender Analyst and Knowledge Officer are shot after "Show Full package" on `/ops/demo`.
  - **Captions.** The brief's second caption, "Your team copies, checks and chases all day", is 8 words. It became "Your team copies, checks, chases all day" to keep the 7-word limit. No caption claims data location, Arabic or setup time, and no third-party logo appears.
  - **Sound.** Pixabay refuses automated downloads (403 and a bot check), so nothing was fetched from it.
    - **Music.** At Nawfel's request, the background music is our own: `scripts/music.mjs` composes it note by note. It is a 120 BPM Am–F–C–G bed with a pad, an arpeggio, a soft kick, off-beat bass and hats, and a lift for the montage. Beat 0 is at 0 s, so the cuts in `src/timeline.ts` land on the beat. No third-party audio and no AI.
    - **Effects.** The three effects are synthesised with ffmpeg (`scripts/sfx.mjs`).
    - **Replacing them.** A Pixabay track or effects dropped in with the same file names replace ours (`video/README.md`).
    - **Mix.** `render.mjs` normalises the mix to −14 LUFS in two passes (AAC, 160 kb/s).
  - **Found on the way, not fixed (product code untouched).**
    - The seeded 07:30 brief says 0 quotes won and AED 0 flagged yesterday.
    - The customer list counts 0 active shipments and 0 open quotes for every customer.
    - The Credit Controller page shows AED 0.
    - The Bluewave follow-up draft says "Saturday" for Sunday 25 Oct.
    - Scenario 8 appears to leave a second "Al Fajr Building Materials" customer.
    - On phones, the partner rates table on a quote is cut off inside its card, and the suggested questions on Ask run off the screen.
    - The tender page shows "Send 7 gaps to partners" next to "12 gaps".
    - The Knowledge settings use "batha" in lower case.
  - To reverse: delete `video/`. Nothing else depends on it.
- **B98 (2026-10-27, a deploy said "Deployed" while the old code still served).** Both deploy paths waited only for `/api/health/ready`. The old revision answers that while the new one starts (about 6 minutes on the demo), so a demo reset clicked right after "Deployed" ran the old code. `infra/scripts/wait-for-version.sh` now waits until `/api/health` reports the deployed commit three times in a row (so old replicas no longer take traffic), then for readiness, for up to 10 minutes. The laptop script and the Deploy workflow both use it. To reverse: put back the readiness loop in both.
- **B99 (2026-10-27, the seeded 07:30 brief said "0 quotes won, AED 0" and "AED 0 flagged").** Seeded wins and losses landed 1–2 calendar days after sending, so Friday's fell on the weekend and Monday had none. They now land on working days, before today, Al Majid's history included. The brief counted only flags still open, so any past day whose flags were settled since read AED 0. `metrics.briefFigures` now counts every failed money check of its period, whatever happened next, as the month figures do (B56); Mission Control's "today" still counts open ones (D14). The AED 3,416.10 duplicate is checked and closed yesterday, outside week 43's money caught. The report's "quotes followed up" counted two calendar days, so a quote sent Friday and won Monday read as a missed follow-up. It now uses the Sales Coordinator's `followUpAfterBusinessDays` on the tenant's working days. To reverse: `checkedStats(..., { flagged: 'open' })` in `briefFigures`, and the calendar lag in `quote-history.ts`.
- **B100 (2026-10-27, Credit Controller at AED 0, customer list at 0).** The customer list's and the operator tenant list's counts were correlated subqueries in the select list, where drizzle writes a column unqualified (`"id"`), so the column bound to the inner table: every customer showed 0 active shipments and 0 open quotes, and every tenant 0 users. The outer columns are now written out. The Credit Controller had no history (no invoice ever reminded). The seed now gives every overdue or disputed invoice one reminder per cadence step passed (3, 10, 20 days) and marks every fourth invoice due in the last six weeks as paid two days after its first reminder (`updated_at` = paid time, which "collected after reminder" reads). No reminder approvals are seeded, which keeps October's decided-approval count canonical; the first live run starts each customer's cadence again. To reverse: drop `withReminders` in `fixtures/src/demo/customers.ts`.
- **B101 (2026-10-27, new packages and pricing).** The commercial model is now the "Marsa — Packages and Pricing" sheet of 27 Oct 2026, replacing the diagnostic / fixed build / retainer model in `01-product.md`.
  - 30-day pilot: AED 7,500 one time, one crew member (usually Documentation or Pricing Officer), live within 7 days, one target agreed on day one; 100% credited toward setup.
  - Core: AED 15,000 setup + 6,000/month, 5 crew, up to 1,500 documents/month. Growth (recommended): 25,000 + 12,000/month, 9 crew, 2,500 documents and 1,000 quote requests. Full: 40,000 + 20,000/month, all 13 + system connection (CargoWise, Logi-Sys, Zoho Books), 5,000 documents and 3,000 quote requests. Extra volume AED 2 per document or quote request.
  - Terms: prices excl. 5% VAT; 12 months billed monthly in advance; year upfront = 2 months free; setup 50% at signing, 50% at first go-live; payment within 7 days. Founding clients (first three): 50% off setup for a case study and two introductions.
  - Pricing is never shown publicly: the landing page's Packages section lists crew members only, no prices, limits or terms. Prices live in this entry and `01-product.md` as context for the build. Package-to-crew mapping is unchanged.
  - To reverse: restore the commercial paragraph in `01-product.md` from git.
- **B102 (2026-10-27, email forwarding intake for pilots).** A pilot client's staff forward emails to their alias (e.g. `khaleej@usemarsa.com`) on one shared Spacemail mailbox, `pilot@usemarsa.com`. No IT approval on the client's side, and it works with any email system. Microsoft 365 stays the intake for full clients.
  - **One reader, the existing ingestion.** `forwarding.sync` (every 2 minutes, `stately`, plus "Check forwarded mail now" on `/ops`) reads INBOX above the stored UID over IMAP (`imapflow` 2.4.0 behind the `ForwardingMailbox` interface; tests use `MemoryForwardingMailbox`). It turns each message into the usual `InboundEmail` with the existing MIME parsing and calls `ingestEmail`, then queues `message.received` and the batch summary exactly like `mail.sync`. Messages have `mailbox_id = null` and the `forwarding` connection as `connection_id`.
  - **Cursor.** `forwarding_mailbox_state` (not tenant-owned) keeps UIDVALIDITY and the last UID handled, saved after every message, so a restart resumes at the next one. A new UIDVALIDITY reads INBOX again from UID 0. The external id is a hash of the forward's Message-ID (the UID only when there is none), so re-read messages are recognised and nothing is stored twice. The same forward delivered twice is also stored once.
  - **Never deleted.** A handled message is moved to `Processed`, a refused one to `Rejected` (created on first use). A message removed in webmail between listing and fetching is skipped.
  - **Routing.** Delivered-To, X-Original-To, To, Cc are read in that order; the first that names a known alias gives the tenant. A message that names the aliases of two tenants *anywhere* is rejected ("several"), even if the first header names only one: that is the "never guess" reading. No alias → rejected. The alias is unique across tenants (partial unique index on `lower(config->>'address')`), and the operator form refuses one another tenant holds.
  - **Allowed senders.** The forwarder (outer From) must match `allowedSenderDomains` exactly (no subdomains) or `allowedSenderAddresses`. Otherwise the message is rejected.
  - **Anti-spoofing.** The trusted `Authentication-Results` headers are the topmost one and every one directly below it with the same server id: Postfix-style servers add one header per check, so reading only the top one could miss a DMARC failure. The first header from another server ends the run, because it came with the message and could be forged. A header with no server id (Microsoft 365's internal style) keeps its first method. A message is accepted only on a positive, aligned pass and a missing header is refused (B120 replaced the original fail-open rule). Spacemail's authserv-id is pinned to `asp-relay-spacemail.jellyfish.systems` (`SPACEMAIL_AUTHSERV_ID`, seen on a real delivery on 2026-10-27; `FORWARDING_AUTHSERV_ID` overrides it). A topmost header from any other server is not trusted, and the message is treated as having none. On that delivery `Delivered-To` was the shared mailbox itself and the alias was only in `X-Original-To` and `To`, which routing handles.
  - **Rejections** are written to `forwarding_rejections` (not tenant-owned, alias kept as text, no tenant id), so nothing of a refused email reaches a tenant. The operator gets one in-app + email alert per message through `internalNotify` (`operatorAlert`), and `/ops` lists the latest.
  - **Rate limit.** 300 forwarded emails per tenant per rolling 24 hours (`DAILY_FORWARD_LIMIT`). Past it, messages are rejected (reason `rate_limited`), with about one operator alert a day. To process them later, move them back to INBOX in webmail: they get new UIDs and are read again.
  - **One reader at a time.** The queue is `stately`, and every send (cron, "more", the /ops button) carries no singleton key, so two readers never race on the same UIDs.
  - **A message that keeps failing.** A message that fails to process three runs in a row (`MAX_MESSAGE_ATTEMPTS`, counted in `forwarding_mailbox_state.failed_uid/failed_attempts`, migration 0022) is moved to Rejected as `unreadable`, and the operator is alerted. It cannot block every client's intake. IMAP failures (connection, fetch) belong to the mailbox, not the message, and are never counted. A database or storage outage longer than about six minutes can therefore reject a good message: move it back to INBOX to read it again.
  - **The shared mailbox is never an alias.** `pilot@usemarsa.com` (`FORWARDING_IMAP_USER`) is on every message's Delivered-To, so the operator form refuses it.
  - **Size.** Messages over 30 MB are rejected before download. Every other existing limit (attachments, protected files, prompt-injection handling, AI input truncation) applies unchanged, because ingestion and `message.received` are the same.
  - **Unwrapping** (`packages/core/src/forwarding.ts`, `integrations/inbound/forwarded.ts`):
    - Outlook desktop and web (the `____` rule, or `-----Original Message-----`, then From/Sent/To/Subject), Gmail (`---------- Forwarded message ---------`) and Apple Mail (`Begin forwarded message:`), with the Arabic labels (من / تاريخ الإرسال / إلى / الموضوع) and Arabic Gmail/Apple markers.
    - A forward of a colleague's forward is unwrapped again while the sender is still one of the client's allowed senders, at most 4 levels.
    - The stored body is the staff note(s) plus the original body, without the header block. This keeps `stripQuotedHistory` from cutting the original once the subject no longer starts with "FW:".
    - The original's date is used when it parses (no zone → UTC+4) and is not after the forward. A demo tenant's received time is never after its business clock.
    - **Forwarded as an attachment:** exactly one attached `.eml` is the original. mailparser already flattens it into the outer text and attachments, so both are de-duplicated. Several `.eml` files stay attachments for the usual unpacking.
    - **`.msg`:** not parsed (mailparser cannot read Outlook's OLE format, and a new parser was not added in this session). The file is stored and the message carries an ingest note saying a person needs to read it. The document then fails as an unreadable Office file, with the "needs a person" chip. To reverse it, add `@kenjiuno/msgreader` and unwrap like `.eml`.
    - When nothing can be unwrapped, the forward is kept as received, with the staff member as sender. A subject starting with Fw:/Fwd: adds the note "The original email could not be found inside this forward". The message is never dropped.
  - **Forwarded by.** `messages.forwarded_by_address/name` are shown on the email page ("Forwarded by Imran Qureshi") and on Settings › Email. The tenant's audit gets `message.forwarded_in`.
  - **Replies.** A tenant is *forwarding-only* when it has a connected `forwarding` connection and no connected `outlook`, `gmail` or `demo_email` one.
    - Approving an approval whose messages are all emails makes it `copied` with `execution_result.handSend = {reason:'forwarding', sentAt:null}`. The page stays on the approval and shows "Ready to send from your mailbox" with Copy text, Open in email app (a `mailto:` with to, cc, subject and body) and Mark as sent.
    - **Mark as sent** (`approvalsRepo.markHandSent`) moves it to `executed`, applies the usual success effects (quote sent, follow-up and chase counts) and audits `approval.sent_by_hand` with `manualSend: true`. A second click does nothing. A quote's follow-ups count from when it is marked sent, not from approval.
    - As a guard, the executor never gives an email of a forwarding-only tenant to an email adapter: such parts are left for a person (`markReadyForHandSend`), and WhatsApp parts go out as usual. Quick "Approve & send" from a list is refused for these approvals.
    - Attachments cannot travel in a `mailto:`. The ready state lists them ("Attach before sending: …"), and the person attaches them from the approval page. The `mailto:` uses CRLF line breaks (RFC 6068). Some email apps cut very long `mailto:` bodies: use Copy text for those.
    - An approval that holds both a WhatsApp and an email message sends the WhatsApp part, keeps its result, and offers the email part for hand-sending.
    - The owner's WhatsApp approval answers "ready in Marsa to send from your own email", not "draft-only mode".
    - Known limits:
      - An Outlook inline forward whose `From:` line has a name but no address (internal Exchange senders) is not unwrapped. It falls back to the staff member as sender, so a colleague's forward inside a forward often stays as it is.
      - A demo reset puts the demo alias's allowed senders back to the seed's values.
  - **Settings › Email** (new section) shows the alias, who may forward, the last email received and the instruction to copy for staff. Clients see the allowed senders read-only; the operator changes them on `/ops/tenants/[id]` ("Email forwarding (pilots)"), which also creates the connection. The alias must be on `usemarsa.com`.
  - **Demo.** The seed adds `demo@usemarsa.com`, allowing `nawfel@usemarsa.com` and `nbacha59@gmail.com`. The demo keeps its demo mailbox, so it is not forwarding-only and its outbound safety is unchanged (tested). A demo reset deletes and re-seeds the tenant's connections, so the alias is recreated once, never duplicated.
  - **To reverse:** remove the `forwarding.sync` job and its handler, and drop the `forwarding` kind (migration 0021). Approvals are then sent as before.
- **B103 (2026-10-27, changing rate sheets after import).** 02 §2.11.2 only covered importing. Rate sheets stay immutable once imported: a price change is a new version, so quotes keep pointing at the rates they were priced from. On `/app/settings/rate-sheets`, each active sheet now has **Replace**, which opens the import wizard with the sheet's name, carrier, mode and currency filled in. When the new sheet goes live, the replaced sheet ends the day before the new one starts, or stops right away if the new one starts on the same day or earlier. This also works for sheets with no carrier, which the automatic carrier and mode rule never touched. Each active sheet also has **Stop using**: it asks first, sets the sheet to `expired`, and leaves quotes already drafted or sent as they are. The upload step now lists spreadsheets from email that the Documentation Officer read as `rate_sheet` (the "pick an email attachment" option in step 1), and the server checks the type and extension again. People without `canEditSettings(user, 'sales')` see a note saying who can make changes, in place of the import card. There is still no editing of single rates. **To reverse:** remove the actions column and `expireRateSheetAction`; `replacesId` is optional in `activateRateSheet`.
- **B106 (2026-10-27, quote states seen on the first live forwards; numbered after B105, B103 was taken).**
  - **French forwards.** Nawfel's Gmail in French writes `De :` with English `Date:`/`Subject:`/`To:` and a French date ("mar. 27 oct. 2026 à 19:52"). Unwrapping now reads French labels (De, Envoyé, À, Objet), Apple Mail's "Début du message réexpédié" and Outlook's "Message d'origine", and French dates.
  - **Asking the customer.** A quote waiting on the customer for missing details (02 §3.6 step 3) showed "Draft ready" in the header and "Being drafted" in the timeline. It now reads:
    - "Question for the customer · Waiting for approval" while the question is waiting;
    - "Waiting for the customer’s details" once the question is sent.

    This applies on the quote and in the pipeline (`customerAskedFrom`: a `send_email`/`send_whatsapp` approval on the quote). A pipeline card links to the pending question.
  - **Weight as written.** Before a request can be priced, Weight shows the customer's own figure "480 kg as written", taken from the extraction evidence (`grossWeightUnit` is now kept with it). It is not stored as cargo weight, because partner pricing falls back to that field and an unchecked AI number must never be used as a fact.
  - **Waiting for partner rates.** The chip said "With a person" while partners were asked. The rate request stores its reason ("Rates for this lane expire Sat 31 Oct") in `handed_to_person_reason`, and a real hand-over always sets the quote back to `draft`. The chip now says "With a person" only outside `needs_rates`.
  - To reverse: revert the commit.

- **B104 (2026-10-27, approvals queue: newest first, its own scroll).** Nawfel asked for the queue in time order: 02 §2.5.1 sorted by priority then oldest first, and B34 by priority then newest, so items of different ages interleaved. `approvalsRepo.pendingQueue` now sorts by `created_at` descending only (the canonical seed order in 09-demo is already newest first, so the demo is unchanged). Mission Control's "Waiting for your decision" (`pendingForUser`) keeps priority first, as a top-5 of what matters most. On desktop the queue is now a sticky pane under the top bar with its own scroll (`.ap-split`, `.ap-queue`), rows held to one line for title and summary, an item count, and the open row scrolled into view; below 1080px it sits above the approval with a 360px scroll. **To reverse:** restore the priority comparator in `pendingQueue` and the flex-wrap row in the two approvals pages.

- **B105 (2026-10-27, unverified forwarded senders; a rate request not yet sent).**
  - **Unverified sender.** The original sender of a forwarded email is read from the header block the staff member's email app wrote. That block is plain text and can be edited, so a client's own staff could make an email look like it came from a customer or partner. The staff member is verified (allowlist and authentication); the original sender is not. Wherever such an email's sender is shown (the email page, the quote's conversation, an approval's "Original request" and "The email", Settings › Email), it reads "Forwarded by Imran Qureshi · sender not verified" (`forwardedSenderNote`). Linking and pricing still use the original sender: blocking them would defeat forwarding.
  - **Rate request not sent.** A partner rate request is drafted as one `send_rate_requests` approval, and nothing goes out until someone approves it. The quote's "Partner rates" card used to show every partner as "Waiting", with a deadline taken from the draft. While the request is `drafted` it now says "not sent yet", each partner "Not sent yet", and that it goes out (and its deadline starts) when approved in Approvals.
  - To reverse: revert the commit.
- **B107 (2026-10-27, "crew members working" counts today, not the last hour).** Mission Control showed "0 crew members working" whenever the tenant had a quiet hour (or the demo seed was over an hour old), while the Crew page showed every card "Working". Nawfel picked widening the window: a hired crew member (enabled, mode not off) is working when it has at least one task since 00:00 in the tenant's timezone, the same "Today" as the Crew page (D11). Scheduled crew (the Chief of Staff) stay hired but are never counted as working (B35), so the demo still reads 9 hired, "All 8 crew members working". Supersedes D12's 60-minute window; `crewWorking` takes the day period and no longer returns `continuousWorking`. A tenant can still read 0 just after midnight before any task. · To reverse: pass a last-60-minutes period to `metrics.crewWorking` from Mission Control, More and `seed:verify`.
- **B130 (superseded by B214)** (2026-10-27, readiness review: Gemini paid-tier check on the demo environment).** The check that refuses client tenants' AI calls until `GEMINI_PAID_TIER_CONFIRMED=true` applied only to `APP_ENV=production`, but the first pilot may run on the `demo` environment, which would have sent its data to whatever tier the key is on. `paidTierRequired` (packages/ai `runtime.ts`) now applies on `production` and `demo`; demo tenants stay exempt inside `callAi()`, so the sales demo is unchanged. The `/ops` banner uses the same rule. · To reverse: restrict `paidTierRequired` to production again.
- **B131 (2026-10-27, touch devices keep the native select picker).** On phones a tap on a field's label, or focusing the select during a tap, opened the phone's own picker under the kit listbox, so both showed. `Select` now enhances only with a fine, hovering pointer (`(hover: hover) and (pointer: fine)`); touch devices get the kit-styled field and the platform picker (iOS wheel, Android sheet), which is also the better control on a phone. Without `matchMedia` (jsdom) the kit list is used. · To reverse: remove `prefersNativePicker` in `packages/ui/src/select.tsx`.
- **B132 (2026-10-27, a demo reset keeps sessions and the AI mode).** A reset re-created the demo users with new ids, signing out the presenter's laptop and phone and ending any "View as", and it wrote `aiConfig` without `offline`, so an offline demo went back to live Gemini. The seed now re-creates each demo user with its previous id and session version (matched by email), and keeps `offline: true` when it was set. · To reverse: drop `kept`/`keepOffline` in `packages/db/src/seed/demo.ts`.
- **B133 (2026-10-27, pilot onboarding without email or a terminal).**
  - **Invite link from /ops.** The demo environment has no mailer (B93), so an invite could never reach a pilot's owner. The tenant page marks users without a password as "Invited" and gives the operator a fresh invite link to send by WhatsApp (`inviteLinkAction`: `reissueInvite`, so earlier links stop working, audited). Shown once in the form's answer, never stored in the page.
  - **Forwarding counts as the mailbox.** Settings › Setup counts a `forwarding` connection for "Connect a mailbox", and Connections shows the alias and no longer offers a disabled "Connect Microsoft 365" when the server has no Microsoft app.
  - **Golden test from /ops.** The tenant page queues every golden suite of the hired crew on the live model under the company (`runGoldenTestAction`; the queue takes the tenant from the context). `goldenTestPassed` now ignores runs on recordings (`provider like 'fake%'`): they prove the recordings, not the model the company gets. The worker refuses a company run that is not live.
  - **Customers and carriers.** "New customer" (owner, management, sales) adds a customer with its emails and payment terms before it ever emails. A rate-sheet import creates the carriers its rows name that the company does not have yet (at most 30 per sheet; more is taken for a wrong mapping and the names stay notes on the rates).
  - To reverse: revert the commits.
- **B108 (2026-10-27, Mission Control reads for an owner).** Nawfel's review of the demo: "0 crew members working" next to "584 tasks handled" looked like Marsa was off; the Pricing Officer's "found no rate for Q-1196 (Rates for this lane expire Saturday)" read as a contradiction; three identical "Chase" rows put four orange buttons on one screen; and "tasks", "median" and a small "AED 3,120 flagged" chip did not tell an owner what he gets. Changes: (1) the crew chip (`crewStatus` in core) never says 0: before `workdayStart` it reads "Crew on standby · back at 07:00", later it is hidden; "1 crew member working" is singular. (2) A lane whose rates do not cover the ready date says why, against that date: "No rate for the ready date: this lane's rate expires Sat 31 Oct, before the cargo is ready on Mon 2 Nov" (or "start … after"), and the feed line reads "Pricing Officer found no rate it could use for Q-1196: …"; the "no rate" wording also files these hand-overs under "no rate" on the Pricing Officer page. (3) Two or more waiting chases group into one row, "3 shipments missing documents", with a secondary "Send all chases" through the existing bulk chase approval (same switch, same per-chase locks and audit; not for draft-only Shipment Controllers or an operator acting as a user). (4) "≈ N staff hours saved" under the task count (`metrics.hoursSaved`, the report's minutes-per-task estimate). (5) "Typical reply time" instead of "Median first reply" on Mission Control (reports keep "median", where the table is about measurement). (6) Money flagged is a large warn-coloured line linking to Invoices. The task count stays the hero number: it is the mockup's and the demo script's figure. · To reverse: revert the commit.

- **B120 (2026-10-27, forwarding authentication must pass, not merely not fail; security review).** B102 rejected a forward only on DMARC `fail`, or SPF `fail` and DKIM `fail` together, and accepted a message with no trusted Authentication-Results. Routing is by the alias (guessable) and the allowlist checks the outer From, so anyone could spoof an allowlisted forwarder whose domain has no DMARC or `p=none`. `authVerdict` now needs one positive result across the trusted headers (the pinned authserv-id run is unchanged): DMARC `pass` naming the From domain; or, when DMARC did not fail, DKIM `pass` with `header.d` aligned to the From domain, or SPF `pass` with `smtp.mailfrom` aligned (alignment: the same domain, or one a subdomain of the other, `domainsAligned`; DMARC's relaxed alignment uses the public suffix list, which `packages/core` cannot import, so sibling subdomains such as `sales.x.ae` and `bounce.x.ae` are not treated as aligned; a parent is safe because nobody can pass DKIM or SPF for a public suffix like `co.ae`). SPF on the HELO name alone, `softfail`, `none`, `temperror` and `neutral` are not a pass, and DMARC `fail` always rejects. No trusted header is rejected as `auth_missing` ("No authentication results" on `/ops`); anything else as `auth_failed`, with the reason as detail. Real Gmail and Outlook.com forwards (`dkim=pass header.d=gmail.com`/`outlook.com`, `spf=pass`, `dmarc=pass`) pass. A client domain with neither DKIM nor SPF can no longer forward until IT adds one (LEARN-MARSA says so). This is about the outer forwarder only; the inner original sender stays "sender not verified" (B105). **To reverse:** restore the old `authVerdict` and the `auth_results_missing` log in `forwarding-sync.ts`.
- **B121 (2026-10-27, an attached original's headers; security review).** For a forward-as-attachment, `unwrapForwarded` merged the attached `.eml`'s kept headers over the forward's, so whoever wrote the original could set `In-Reply-To`/`References` to thread it onto an existing quote, or `X-Marsa-Approval-Id` to have it dropped as Marsa's own copy. B102 documents no threading from the original, so the message now keeps only the forward's own headers, exactly like an inline forward. The original's Message-ID is still used as `internetMessageId` (dedupe of the same email forwarded twice). **To reverse:** restore `{ ...outer.headers, ...inner.headers }` in `forwarded.ts`.
- **B122 (2026-10-27, attachment count and zip bombs; security review).** Only compressed sizes were limited (30 MB a forwarded message, 25 MB a file), while exceljs and mammoth unpack an Office file fully in memory, and an email could carry any number of attachments.
  - **25 attachments per email** (`MAX_ATTACHMENTS_PER_MESSAGE`, counted after noise is skipped and an attached `.eml` is unpacked). The rest are not stored and the message gets an ingest note ("15 more attachments were not read … A person needs to open the original email"), the same pattern as an attachment that cannot be downloaded (B52). The raw message is still kept.
  - **Office zips are checked before they are opened** (`files/zip-guard.ts`, used by `preprocessFile` for .xlsx/.docx, `readTables` and `readTenderWorkbook`). The central directory is read and each part inflated in 4 KB slices with `fflate` (0.8.2, already in the lockfile), counting the bytes and keeping none, because declared sizes can lie. A file is refused above 200 MB unpacked in all, above 100× its own size once past 10 MB, with more than 10,000 parts, or when it needs Zip64. The refusal reads "The file is too large to read once unpacked; a person will look at it": a failed document with the usual "needs a person" state, or the import wizard's error. A zip the guard cannot parse gets the reader's existing "damaged" message.
  - **To reverse:** remove the cap in `ingest.ts` and the `checkOfficeZip` calls.
- **B123 (2026-10-27, sign-in lock per email and IP; security review).** The lock (02 §2.1: 5 failures in 15 minutes) was counted per email and checked before the password, so anyone who knew an email could keep that person locked out indefinitely. It now counts the failures for that email *from the same IP* (`authRepo.countFailedLogins(…, { ip })`; a request with no IP shares the `null` bucket). A correct password from another IP still signs in while one IP is locked. Spraying many emails from one IP has its own limit: 30 failed sign-ins per IP per 15 minutes across all emails (`LIMITS.loginFailures`, the in-memory limiter used by the demo sign-in, checked without counting via `spent()` and counted only on a failure, so an office behind one address is never slowed by its successful sign-ins). Both refusals show the same "Too many attempts" as the lock, and an unknown email is still counted and timed like a real one, so nothing reveals which emails exist. Limits: the per-IP limit is per web process and restarts forgive it; an attacker with many IPs gets 5 tries per IP per email. **To reverse:** drop the `{ ip }` scope and the `loginFailures` checks in `auth.ts`.
- **B124 (2026-10-27, rejecting needs the authority to approve; security review).** This supersedes "Rejecting: anyone who can see an approval may reject it" in the M4 approvals entry above. Any staff member holding an approval's id could turn down an owner-level quote or a finance batch. `approvalsRepo.rejectApproval` now applies `canDecide` exactly as approving does (role for the kind and amount, the personal approval limit, the margin-floor role, operators only while acting as a user), and refuses with `not_allowed` and the same reason ("Above your approval limit. Needs the owner."). Approvals are routed by role, not department (`canDecide` has no department rule), so neither decision checks one. The Reject button is disabled with that reason at both widths; a draft that is incomplete can still be rejected by someone who may decide it. There is no "requester withdraws" for people: drafts come from the crew, and the system withdraws them with `cancelApproval`. **To reverse:** remove the `canDecide` check in `rejectApproval` and the `rejectable` prop.
- **B125 (2026-10-27, two small consistency fixes; security review).** **Mark as sent** (B102) now needs `operatorConfirmed` when an operator is viewing as a user, like approve, reject and retry: it marks a quote sent and starts its follow-ups, so it is a decision on the user's behalf. The ready-to-send form shows the "I am sending as …" tick box. **Settings › Owner's brief** refused managers in management with "Only the owner can change the brief", although `canEditSettings(user, 'management')` lets them save it; the message now reads "Only the owner or a manager in management can change the brief." **To reverse:** remove the check in `markSentAction` and restore the message.

- **B150 (2026-10-27, sea quotes: mixed container sizes, per-kg and per-cbm charges).** A pilot review found three silent mispricings on sea quotes.
  - **Mixed container sizes.** The Pricing Officer used to hand a request with more than one container size to a person. Now each size is priced at its own rate (`containerLegs`, `bundlesOf`, `bundleCostLines` in `core/freight/quote.ts`), for example 2 × 20′ + 1 × 40′ HC. An option uses one carrier and routing for every size, because sizes are never split across carriers. Each size gets its own freight line and surcharges. A per-shipment surcharge (a B/L fee, say) is charged once, and the local charges are charged once. The option is valid until the earliest rate end and takes the longest transit time. The options keep every rate row in `rateRefs`. A size with no valid rate goes down the existing no-rate path: partners are asked when the Procurement Officer is on, otherwise a person prices it ("No rate for 40′ HC on this lane"). A size is never priced at another size's rate. If no carrier has rates for every size, or a rate charges per kg across several sizes (the weight cannot be split by container), a person prices it.
  - **Per-kg charges by sea.** A per-kg surcharge or local charge on an LCL or FCL quote was charged on the W/M or on the number of containers. It is now charged on the gross kg: `chargeableFor` returns `chargeKg`, which is the chargeable kg by air and road and the gross kg by sea. When there is no weight it is a `PricingError`, so the quote goes to a person and nothing falls back silently. `chargeableKg`, the stored "chargeable weight", stays empty by sea. Partner-rate quotes follow the same rule.
  - **Per-cbm local charges on LCL.** These are now charged on the revenue ton (W/M). 03 §5.2 makes W/M the LCL pricing unit, and the rate surcharges per cbm already used it. FCL and other modes keep the volume.
  - To reverse: revert the commit. Restoring the `Several container sizes in one request` hand-over in `price-quote.ts` brings back the old mixed-size behaviour.

- **B151 (2026-10-27, quote rounding never crosses the minimum margin or the floor).** `applyMargin` rounds the option total to the nearest `roundSellTo`. After a minimum-margin top-up, or with a markup equal to the floor, that rounding could fall back under the minimum. Example: cost 1,000 with a minimum margin of 20, rounded to 50, came out at 1,000. Now, when the nearest step would break a minimum margin or margin floor that the exact price meets, the total rounds up instead. A markup that is already under the floor is still rounded to the nearest, so the margin check still warns. `buildOptions`, partner-rate pricing and "Can you do better?" (`reviseToFloor`) pass the floor. They also pass the quote currency's own minor units, so KWD, BHD and OMR (3 decimals) and JPY (0) round correctly; before, they always used 100. The Q-1194 demo numbers are unchanged (a 14% markup over a 10% floor). A floor revision of 510,200 at 10% now gives 561,300 rather than 561,200, which was 9.996% and so under the floor. To reverse: drop the `floorPercent` argument from `applyMargin`.

- **B152 (2026-10-27, a quoted cost is paid once).** The Accounts Payable Officer used to compare every supplier invoice with the quote's full cost lines. So the same freight, billed again under an unrelated invoice number, passed as "As quoted" twice.
  - **Netting.** Before an invoice is compared with the quote, the lines of the shipment's other supplier invoices that pass, wait for posting or are posted (`ready_to_post`, `pending_approval`, `posted`; any supplier) come off the quote (`billedOnShipment`, the new `billed` input of `checkExpectedCost`). Flagged, rejected and duplicate invoices are not counted, because they are not paid. Credit notes and proformas are not counted either. What is left on a quoted line is what the next invoice is compared with. A line fully billed already, or with only the tolerance (`expectedCostThreshold`) left, gets the verdict `already_billed`. That is a fail ("Ocean freight was already billed on INV-5521"), with the line's amount at stake. The invoice screen shows "Already billed" on the line and the check's message as the issue.
  - **Same shipment, same total.** The same supplier billing the same total for the same shipment, whatever the invoice number or date, is now a duplicate warning (`warn`, not a fail). Two containers can legitimately cost the same. The earlier-invoices query includes the supplier's invoices for the shipment outside the duplicate window.
  - **No chosen option.** When no option was chosen, the expected cost is the recommended option's, and the first option only when no option is recommended.
  - To reverse: drop the `billed` argument in `process-invoice.ts` and the same-shipment branch of `checkDuplicate`.

- **B153 (2026-10-27, evidence reads European and grouped numbers).** The evidence check (`numbersIn` and `valueInQuote` in `packages/ai/src/evidence.ts`) read "EUR 1.200,50" as 1.2 and 50, and "1 200,50" as 1 and 20050. A correct 1,200.50 was marked "value not in quote", and a wrong 1.2 was accepted.
  - **How numbers are read now.** When both a dot and a comma are present, the last one is the decimal mark. Spaces, no-break spaces, narrow no-break spaces and apostrophes group thousands. A plain space only counts as a separator in the form "1 200,50", so that "3 120 cm" in a message stays two numbers. A separator used more than once groups thousands.
  - **Ambiguous numbers.** A lone dot or comma followed by exactly three digits could be read either way. `valueInQuote` accepts both readings. `numbersIn`, which the draft number guards also use, keeps the English reading first ("18,400" is 18,400; "1.855" is 1.855).
  - **Not grouped numbers.** Numbers that are not grouped ("27.10.2026") are read part by part, as before.
  - **Pounds.** `valueInQuote(…, { kilograms: true })` and `checkField(…, { kilograms: true })` accept, for a weight quoted in lb/lbs/pounds, only the converted weight (to the kilogram). "2,205 LBS" is not evidence for 2,205 kg. Document extractions, where every `…Kg` field lives, already applied this rule through `numberInQuote` in `document-checks.ts`. No quote or rate-reply field is in kilograms (the request keeps the weight as written, with its unit), so no caller passes the flag yet.
  - To reverse: restore the one-line regex in `numbersIn`.

- **B154 (2026-10-27, invoice currencies as printed).** The Accounts Payable Officer used to take the first three letters of the currency the AI read. So "US$" crashed the job with an invalid currency code and it retried for ever, "Dhs" became "DHS", and a missing currency silently became AED. Now `normalizeCurrency` (`core/format/currency.ts`, table-tested) maps the forms printed in the Gulf to ISO codes:
  - Dhs, DH, Dirhams, د.إ and درهم → AED
  - $, US$ → USD
  - € → EUR
  - £ → GBP
  - SR, ر.س → SAR
  - ₹, Rs → INR
  - QR → QAR
  - RO → OMR
  - KD → KWD
  - BD → BHD

  Any other three-letter code is kept as it is; the FX check flags one with no exchange rate. A currency that is missing or not recognised ("Dollars") is never assumed. The invoice is stored in the base currency only so that its amounts have a unit, and the currency check fails ("Currency "Dollars" not recognised: check it on the invoice"), so a person reads it. To reverse: restore the `slice(0, 3)` line in `process-invoice.ts`.

- **B155 (2026-10-27, Accounts Payable without false criticals).** A pilot review found three cases where a correct invoice was flagged as critical.
  - **Repeated per-unit lines.** Two lines with the same description and amount stay a critical "charged twice" (INV-3307, the delivery order extension, is unchanged). The exceptions are a charge billed per container, truck or day (FREIGHT, THC, INSPECTION, TRANSPORT_LOCAL, PORT_FEES, STORAGE, WAITING; 03 §9), and two lines with different quantities. Those are now a warning: "Haulage JEA to DIP appears twice (AED 850.00): one per container or truck?". The tile reads "Line repeated". A real arithmetic error on the same invoice is still reported first.
  - **Unit prices finer than one fils.** 480 × 1.855 is stored with the unit price rounded to 1.86, so the line check allows half a fils per unit (at least one fils) before it calls the amount wrong.
  - **VAT only in the total, with an uncoded line.** It used to take 5% of every line, freight included. The expected VAT now runs from 5% of the standard-rated lines to 5% of the standard-rated plus uncoded lines. A printed VAT inside that range passes. One outside it is a warning, not a critical, while some line's VAT category is unknown. With every line coded, the check is exact, as before.
  - To reverse: drop `PER_UNIT_CODES` and the `repeated` branch, the per-unit tolerance, and the `uncertain` branch in `checkVat`.

- **B156 (2026-10-27, package counts compared with their unit).** The cross-check used to compare package counts as bare numbers. So a B/L reading "3 PLT STC 120 CTNS" against a packing list of 120 cartons was a critical mismatch. Counts are still compared exactly when both documents use the same unit or one of them gives none. "CTNS" and "cartons", or "BDLS" and "bundles", are treated as the same unit. A generic "packages", "pkgs" or "units" counts as no unit. When the units differ, the row is a warning: "Packages counted in different units: 3 plt, 120 cartons". To reverse: compare `packages` with the exact comparator again.

- **B157 (2026-10-27, "1.450" in a rate sheet).** In a file that writes decimals with a dot, "1.450" was read as 1.45. Its European author may have meant 1,450. Now a lone dot followed by exactly three digits, with a non-zero integer part, fails that row: "Price 1.450 is unclear: 1,450 or 1.45? Write it as 1450 or 1.45". The rest of the sheet still imports. "1.450" stays a plain number in two cases: the currency has three decimals (KWD, BHD, OMR), or the file is a semicolon (decimal-comma) file, where it reads as 1,450 as before. "0.125" is never ambiguous. To reverse: drop `ambiguousDot` in `rate-import.ts`.

- **B158 (2026-10-27, Accounts Payable reads the engine's quote lines).** `supplierInvoicesRepo.expectedCost` used to read only an option's `costLines`, which only seeded and imported quotes have. Quotes priced by the Pricing Officer store the engine's `lines` (code, label, `costMinor`) instead. So on a real pilot quote, supplier invoices were never compared with the quote, and the B152 netting never ran. The expected cost now comes from `expectedCostOf` (`core/cost-control.ts`). An option's `costLines` are used as they are when present, so the demo is unchanged. Otherwise the engine's lines are used, mapped the way the Cost Controller maps them (`quoteLineCode`): freight and its surcharges (FRT, FSC, SSC, BAF…) are summed as one FREIGHT line, local charges are grouped by their tenant charge code, and any other line (a partner's price) is kept by its label. All lines are in the option's currency. The tenant's charge codes and base currency are now required arguments of `expectedCost`. To reverse: read `costLines` only in `expectedCost` again.
- **B140 (2026-10-27, wide tables: hidden columns, wrapping cells, an edge cue).** A visual review at 1440, 1024, 768, 390 and 360 found tables scrolling sideways inside their cards with no sign that columns were cut off; on the approval the recommended option was entirely out of view. The kit's `DataTable` now has three column options: `hideBelow: 1200 | 1024` drops a secondary column on narrow desktops (the shipments list's Mode, Documents, Handled by; Mission Control's Mode and Handled by; the customer list's City and Open quotes), the cell that then ends the row takes the rounded end; `wrap` lets a long name or description wrap (min 140px) instead of widening the table; `label` feeds `data-label` for tables that turn into rows. Where the browser has scroll-driven animations, `.m-tablewrap` fades the edge that has more to see, only while it overflows (CSS mask; no fade when the table fits, nothing in browsers without support). The approval's price breakdown shows each line's basis under the line instead of in its own column, and each option's routing under its name ("Option A" / "direct, 1 day"), as does the quote page; on a phone the quote's options are one block per option. To reverse: drop the column options and the mask rules in `marsa-app.css`.
- **B141 (2026-10-27, approvals queue rows, refines B104).** Queue titles wrap to two lines as in the mockup (then ellipsis); the summary keeps one line. The keyboard hint is shortened to "j / k move · a approve · e edit · r reject · / filter" and no longer inherits the rows' ellipsis. Below 1080px, where the queue sits above the approval, the list's lower edge fades out instead of slicing a row in half, and the keyboard hint is hidden. To reverse: restore the one-line clamp on `.ap-queue .m-title`.
- **B142 (2026-10-27, narrow desktops 768–1199px).** Below 1200px the top bar's search is a round button like its neighbours (focusing it opens the palette as before; Ctrl K unchanged) and the pills tighten, so the bar keeps one row at 1024; below 1024px brand and tools share the first row and the pill nav takes the second, full width (nine pills: below 1280px). Stat-card rows (`.m-kpis`: shipments, invoices, crew member) are one row of equal cards from 1024px and two per row below, a last odd card taking the full row; Mission Control's "Today at a glance" puts the crew output card on its own row below 1200px with the two others beside each other; the invoice check tiles are four across or two by two. Settings tables turn into rows below 1100px (was: phones only), and Connections and Team and access now use the settings frame with the section nav like every other section. To reverse: the media queries under "Narrow desktops" in `marsa-app.css`.
- **B143 (2026-10-27, empty History hidden).** The "History — Nothing recorded yet." card at the foot of approval, invoice, quote and shipment pages is not rendered until the subject has its first audit entry. A verified document with no fields read says "It was verified without fields read from it." instead of "Nothing was read from this document yet". To reverse: return the empty state from `HistorySection`.
- **B144 (2026-10-27, small consistency fixes).** Container numbers in the document check's table use the same display format as everywhere else ("MSKU 4821930", `formatContainerNumber`). Invoice lines keep their printed unit with the quantity ("4 h"): `SupplierInvoiceLine.unit` is optional and filled by the seed; the live extraction schema does not read units yet, so live lines show the bare quantity as before. Hyphenated words in displayed drafts ("all-in") never break at the hyphen (a nowrap span, the text itself unchanged), and descriptions use `text-wrap: pretty`. The landing's phone menu dims the page behind it. The Quotes page shows "New quote" (and the phone "+") and "Review check-ins" only to people who can use them (`canRecordQuoteOutcome`). The settings button in the top bar is lit on settings pages. To reverse: revert the commits.
- **B145 (2026-10-27, operator console and remaining polish).** The operator bar always puts its twelve sections on a second, full-width row (brand, chips and tools on the first; on a phone the search on its own line, then tenant, avatar and Sign out); the section pills tighten below 1200px and scroll with an edge fade if still too wide. The app bar's search-to-button collapse is limited to the palette search (`m-search--palette`); the operator search stays a field. Inline operator forms keep the select at a fixed width beside its Set button. Tenant detail shows labels, not stored keys: package "Growth", weekdays "Thursday", baseline "Not measured" / "Spot checks" (the action accepts the words and the keys); the forwarding placeholders are generic ("company@usemarsa.com", "company.ae") rather than a company name. The demo outbox cuts long subjects with an ellipsis and `dir="auto"`; the WhatsApp simulator's contact list scrolls on its own beside the phone; demo dates read "27 Oct 2026, 09:46"; scenario rows stack their controls on a phone; Quality shows words ("Quote request", "Not classified yet"). On phones, the kit's suffix inputs take the whole box (a tap on the unit focuses the field), and breadcrumbs, footer links, row and timeline links and the Reports tip get the invisible 44px hit area the buttons already had. Other: the phone chip scroller fades its cut edge, customer quote rows show lane and price, the phone inbox's empty state sits in a card, the search page drops its redundant top-bar search button, legal pages get room under the header, the owner's brief date is "27 Oct", and the rate sheet's disabled "Read the sheet" says why. To reverse: revert the commit.
- **B159 (2026-10-28, live work counts on a demo whose clock runs behind).** After a reset to an earlier anchor (the default working-day anchor, or a custom 09:46 reset in the afternoon), a demo tenant's "now" runs behind real time (09 §1.3), but everything the crew writes during the demo is stamped with the real time. Mission Control, More, the Crew figures and the Invoices figures cut their "so far" periods at the demo's "now", so live work fell in the future: "0 tasks since 07:00", "0 quote requests" and "Crew on standby" while the activity feed showed work minutes old. `untilReal` (core metrics) extends a current period's end to the real time when that is later. Comparison periods keep the demo clock's length. For client tenants the two clocks are the same, so nothing changes. · To reverse: drop the `untilReal` calls.
- **B160 (2026-10-28, seed:verify after a reset just after midnight).** The default working-day reset at 00:34 reported 2 differences: the live crew feed's order and the Zenith quote's "Sent 2 h ago" ("Sent 34 min ago"). The seed is right: the morning's work and a quote sent two hours earlier cannot be placed before the day starts, so both follow "now". Before 09:46 these two checks are listed as time-dependent, like the morning task counts, instead of as differences. To reverse: drop them from `MORNING_ITEM` in `packages/db/src/seed/verify.ts`.
- **B161 (2026-10-28, Crew page agrees with "All 8 crew members working").** Mission Control said "All 8 crew members working" while the Crew page showed nine "Working" cards and "9 crew members working today" on the phone: the ninth is the Chief of Staff, which works on a schedule and is left out of "working" (B35). Nawfel picked giving it its own state: its card (Crew, crew detail, Settings → Crew) reads "Scheduled" (a failure still reads "Needs attention", mode off "Paused"), and the phone header reads "9 crew members hired · 8 working today", the 8 from the same `metrics.crewWorking` as Mission Control. The desktop header ("Nine crew members assist your teams today.") is unchanged. · To reverse: drop the `scheduled` branch in `crew/_lib/view.ts` `crewStatus` and show `hired.length` with "crew members working today" again.
- **B162 (2026-10-28, "View as" on Azure).** On app.usemarsa.com, "View as" landed on the sign-in page, and signing in there showed the error page. Same cause as B96: the action set the `mr_imp` cookie and then redirected, and Next.js's server-side fetch of `/app` did not see the new cookie. "View as" and the banner's "End" now return the target, and the browser loads it with a full page load (`app/_components/use-page-load.ts`, shared with the sign-in form). Server-action redirects that set no cookie are unaffected and stay. · To reverse: put `redirect()` back in `startImpersonationAction` / `stopImpersonationAction` and plain `<form action>` in `ViewAsButton` / `ImpersonationBanner`.
- **B163 (2026-10-28, a page for each knowledge source).** Settings › Knowledge listed sources with no way to see what they say; the only view of the text was a citation chip on Ask. Nawfel asked for one. Each title now opens `/app/settings/knowledge/[id]`: status, kind, customer, the uploaded file (or "Typed text"), parts, added and updated, then the parts word for word in reading order (first 100 of up to 2,000; a source with no parts yet shows its text as added). Owners and managers get Read again and Remove there too; Remove from this page redirects to the list in the server action, because revalidating would re-render the deleted source's page as "not found". Everyone who can open the list can open a source, as before. · To reverse: delete `knowledge/[id]`, the title link in `knowledge/page.tsx`, `sourceDetail` / `sourceChunks` in `repos/knowledge.ts`, and the `parent` prop of `SettingsFrame`.
- **B164 (2026-10-28, visitor analytics on the marketing site).** Nawfel asked to see who visits usemarsa.com. PostHog EU cloud (Marsa's own project, not the Ecomflow one) loads from the site footer, so it runs on `/`, `/privacy` and `/terms` only, never in the app, `/ops` or the add-in, and only when `POSTHOG_KEY` (the public `phc_…` project key) is set. It runs cookieless (`cookieless_mode: 'always'`): nothing is written to cookies or browser storage, and PostHog counts unique visitors with a daily server-side hash, which has to be switched on in the PostHog project settings. Pageviews and autocaptured clicks only: no session recording, surveys, feature flags or extra scripts. Events go to `/ingest` on our own host, which `next.config.ts` rewrites to `eu.i.posthog.com`. The CSP stays `connect-src 'self'` and ad blockers don't drop them. PostHog's paths end in a slash, so Next's trailing-slash redirect is off and `proxy.ts` does it for every other path (same 308, e2e-tested). `/ingest` skips the proxy (no session, trace or CSP). posthog-js ignores automated browsers (`navigator.webdriver`, HeadlessChrome), so the e2e tests only check that nothing is sent without a key. The privacy policy says the site uses an analytics service that sets no cookies and does not identify visitors. · To reverse: unset `POSTHOG_KEY`, or remove `SiteAnalytics`, the rewrites and `skipTrailingSlashRedirect`.
- **B165 (2026-10-28, telling our own visits from real ones).** With cookieless analytics and IPs discarded, PostHog can't tell Nawfel's visits from a prospect's. Opening any marketing page with `?internal=1` marks that browser (`marsa_internal` in localStorage, `lib/internal-visitor.ts`); every event from it then carries `internal: true`, and the PostHog project's internal-and-test filter drops events where `internal` is set, with the filter on by default. `?internal=0` clears the mark, and the parameter is removed from the address bar before the first pageview. Only browsers that opened the link get the flag, so real visitors still get no cookies and nothing in storage. Marked visits are still sent, so turning the filter off shows whether tracking works. Each browser and device is marked separately, and again after its site data is cleared. · To reverse: drop the `before_send` in `SiteAnalytics` and the project filter.
- **B166 (2026-10-28, site claims match the product).** The landing page implied direct connections Marsa doesn't have. Nawfel asked that every integration and trust claim be checked against the code and infra:
  - The logo row reads "Runs alongside the tools your team already uses" and lists only Outlook, WhatsApp and Excel. There is no CargoWise, Logi-Sys or Zoho Books logo: those systems have no direct connection, and a CargoWise logo can read as a WiseTech partnership. Gmail is dropped because it has a mailbox reader but no connect flow.
  - The "change our system" answer names CargoWise, Logi-Sys, Zoho Books and Excel in plain text only, as systems Marsa runs alongside.
  - `DATA_LOCATION_STATEMENT` no longer says the providers "don't keep" data (Google keeps prompts a while for abuse checks): "We use paid AI services that don't train on your data." The Trust card title is "Not used for AI training". Nawfel decided the Gemini paid-tier confirmation shouldn't gate the wording.
  - The Arabic answer claims reading only (tested in the golden sets). Arabic replies are "available on request" until writing is checked live.
  - Storage ("Data stored in the UAE"), "Every action logged" and "leaves with you" (Export all data) were checked and kept.
  - To reverse: edit `apps/web/app/page.tsx` and `packages/core/src/copy.ts`.

- **B167 (2026-10-29, sign-in page shown under the new page's URL after a server action).** After creating a tenant on app.usemarsa.com, `/ops/tenants/<id>` showed the sign-in page until a refresh: the same fault as B96, which fixed only sign-in and "View as". A server action's `redirect()` makes Next fetch the target from itself with the action's headers; when the proxy answers that fetch with a redirect to `/login`, the fetch follows it and Next streams the sign-in page back as the new page. Every `redirect()` in an action (about 50 of them) was exposed, not just the two that were fixed.
  - **Fix, in one place:** `proxy.ts` answers a signed-out GET with `Accept: text/x-component` (`lib/action-follow-up.ts`: the header Next forwards from the action) with a plain 401. Next then drops the shortcut and the browser loads the URL itself with its own cookies, which is what a refresh did. Page loads still redirect to `/login?next=`. The `rsc` header cannot be used: Next removes it before the proxy runs.
  - **Not found:** why the forwarded fetch was seen as signed out on Azure (not reproducible locally). The 401 fallback makes the cause harmless; sign-in still returns its target (B96).
  - **Left as it is:** `requireAppUser`'s own redirect to `/login`, which only fires for a deactivated user or a changed session version, where the sign-in page is the right answer.
  - Tests: `lib/action-follow-up.test.ts`, `e2e/signed-out-rsc.spec.ts`. To reverse: remove the first branch in `proxy.ts`.
- **B168 (superseded by B214)** (2026-10-29, Gemini paid tier switch in /ops). Nawfel asked to turn `GEMINI_PAID_TIER_CONFIRMED` on and off from the operator console instead of redeploying with a new env value. A new `platform_settings` table (not tenant-owned, migration 0023) holds `gemini_paid_tier_confirmed`; once the operator sets it, it wins over the env var, which stays the default while no row exists. The "Gemini paid tier" card on `/ops` shows the state and where it comes from, and flips it behind a confirmation; each flip is audited as `operator.gemini_paid_tier_set`. `callAi()` reads the switch through `paidTierCheck` (packages/ai `runtime.ts`), cached 30 s per process, so web and worker follow a flip within 30 s without a restart. Local development and tests never read it. · Tests: `packages/ai/src/runtime.test.ts`, `runtime.int.test.ts`. · To reverse: drop the card and the action, and pass `paidTierRequired(env)` to the runtime again.
- **B169 (2026-10-29, the redesign replaces Harbour dark).** Nawfel approved a new design for the whole product (`design/screens/*.dc.html`, contract `design/IMPLEMENTATION.md`) and asked for it to replace the old one completely, with no "v2" naming and no deprecated code left behind.
  - **Kit:** `packages/ui/styles/marsa.css` (tokens on `:root[data-theme]`, class names as in the design files) plus the components in `packages/ui`. Still plain CSS: no Tailwind, no other UI library. Geist and Geist Mono replace Manrope and JetBrains Mono (self-hosted, OFL).
  - **Gradients:** decorative gradients are allowed only where the landing page uses them (hero grid and glow, waves, call to action), never in the app.
  - **Light and dark:** one preference per person, in the `marsa-theme` cookie and `users.theme` (migration 0024); the root layout renders `<html data-theme>` on the server, so there is no flash. Without a choice, the marketing pages open light and everything else dark. The switch saves to the profile; sign-in copies the profile's choice to the cookie.
  - **Shell:** the top bar with pill navigation is replaced by a sidebar (company menu, notifications link, search palette, grouped navigation, settings, help, account menu, theme switch). The bell links to `/app/notifications` (Mark all as read is there); the avatar menu moved to the user row at the foot of the sidebar.
  - **Old files:** `design/css`, `design/png` and the Harbour `design/screens` are deleted (git history keeps them). While screens move, the old kit lives in `packages/ui/styles/legacy/` and `packages/ui/src/legacy/` (`@marsa/ui/legacy`); both are deleted when the last screen has moved.
  - **Reference tooling:** `pnpm design:render` renders the design files into `design/reference/` (both themes); `pnpm design:serve` and `pnpm design:shots` capture real routes and compare them.
  - To reverse: revert the `redesign-v2` branch.
- **B170 (2026-10-29, "End" on the operator banner lands on the tenant again).** Ending "View as" landed on `/ops` instead of the tenant's page (e2e `auth.spec.ts` failed on main too). Clearing the impersonation cookie makes Next re-render the current `/app` page after the action; that render sees an operator who no longer views as anyone and redirects to `/ops`, which wins over the `redirectTo` the action returned (B162). `stopImpersonationAction` now calls `redirect()` to the tenant page: that page does not depend on the cleared cookie, and B167's 401 fallback covers the server-side fetch. · To reverse: return `{ redirectTo }` again.
- **B171 (2026-10-29, the Inbox lists every message, not only the unsure ones).** The new design (`Inbox`, `PhoneInbox`) turns "Emails to sort" into an inbox of every inbound email and WhatsApp message, newest first, with what the crew did with each. Resolved as:
  - **Views:** desktop All / Needs a person / Linked / Unlinked, phone All / Emails / WhatsApp / Needs a person (`inboxRepo.listInbox`, `inboxCounts`; 25 a page, Newer/Older). Needs a person is the old review list (needs review, failed, waiting for the AI). Unlinked is an email of a shipment kind (`ABOUT_A_SHIPMENT` in core: booking, update, documents, customer question, complaint, supplier invoice) the crew processed without a shipment, or one waiting for a person without one; quote requests and rate replies live on a quote, and WhatsApp on its conversation, so they are never unlinked.
  - **"Not about a shipment"** now sets the email to `ignored` with the reason `not_about_a_shipment` (it was `processed`), so it does not reappear under Unlinked; it stays visible under All as "Ignored · not about a shipment".
  - **What the crew did** comes from data, never from the AI: the shipment link and its method, documents read from the email (`documents.message_id`), the quote it started (`quotes.request_message_id`), a supplier invoice from its file, and, for WhatsApp, a reply sent to the same number afterwards. "Read from the document" shows the first document's extracted fields; values that also appear in the email's plain text are highlighted.
  - **Layout:** on a desktop `/app/inbox` opens the newest message of the view beside the list and `/app/inbox/[id]` keeps the view; on a phone the list opens from More (no tab bar) and a message opens on its own page. Home's "Sort them in Inbox" opens Needs a person. A linked message's header has "Link to another shipment" (a dialog); an unplaced one shows the link form in the aside.
  - Supersedes B-era note "`/app/inbox` is empty in the seed": it now shows the seeded day's mail. · To reverse: revert the commit; the old `dismissReview` set `processed`.
- **B172 (2026-10-29, Settings in one frame, Save in the header).** The new design (`Settings`, `PhoneSettings`, `Onboarding`) draws one settings page: the header "Settings" with Discard and Save changes, the section list inside the main panel, and each section as rows (explanation left, control right). Applied to every section:
  - **One h1:** every section's h1 is "Settings" (as designed); the section's name is the lit entry in the section list, the page title and the phone's top bar, and each part of a section is an `h2` region. Pages inside a section (one knowledge source) put their title in the first `h2` with a link back.
  - **Save in the header:** the section's settings form registers with the header (`_components/save-bar.tsx`); its buttons submit it through the `form` attribute. Save is disabled until something changes; Discard remounts the fields, so switches and selects go back too, and drops a refused save's message. On a phone the header's Save is pinned to the bottom. Forms that add one thing (a margin rule, a charge, a mailbox, an invite, a knowledge source, the account mapping) keep their own button, as the design's "Add a rule".
  - **Pricing rules repeats what needs a person** and the locked "Sending without approval" switches, read-only, with a link to Approval limits where they are changed (only the operator unlocks them, D7). "Add a rule" and "Add a charge" open the form on demand (`?rule=new`, `?charge=new`); the first five margin rules show, "Show the other N" lists all.
  - **Names:** sections use the design's names (Pricing rules, Approval limits, Onboarding, Team); the old "Setup" page is Onboarding ("Getting started" steps from the same data).
  - **Phone list:** `/app/settings` is PhoneSettings on both widths (profile, Appearance, sections by group with "3 connected", "1 expires in 6 days", "14% default margin" from data).
  - Not built: the design's "5 / 8" count beside Onboarding in the section list (it would load the checklist on every settings page). To reverse: revert the commit.
- **B173 (2026-10-29, "Piece counts must match exactly" now does something).** The Documents setting `rules.documents.pieceCountExact` was saved but never read: a different package count was always a mismatch. The packages comparator (`core/crosscheck.ts`) now honours it: on (the default) a different count in the same unit fails as before; off, it is a warning to check. Found by the Settings review (B172). Test: `crosscheck.test.ts`. To reverse: drop the `!t.pieceCountExact` term.
- **B174 (2026-10-29, the Breakwater logo replaces the wave mark).** Nawfel picked a new logo: a sea wall seen from above, open at the lower right, with the orange dot inside; the wordmark is lowercase `marsa` in Geist 600, and the bilingual lockup adds مرسى in IBM Plex Sans Arabic 600. Spec and rules in `docs/08-design-system.md` §12; they win over the mockups, which still draw the old mark.
  - **Components:** `Logo`, `LogoMark`, `LogoTile`, `LogoAvatar` in `packages/ui/src/logo.tsx` (flat kebab-case like the rest of the kit, not `brand/Logo.tsx`). The old `LogoMark` (orange square, two waves) and the `--on-logo` token are gone; the legacy kit's `Brand` renders the new logo until the legacy kit is deleted.
  - **Phone Home top bar:** `LogoTile`, not the `Logo` lockup, because it sits before the company name like the desktop company switcher. The phone sign-in pages show `Logo size={18}` above the heading, where the mockup had the 40 px mark; desktop sign-in, error and not-found pages show `Logo size={24}` in the header.
  - **Arabic font:** `apps/web/app/fonts-arabic.ts` loads the Arabic subset of IBM Plex Sans Arabic 600 (from `@fontsource/ibm-plex-sans-arabic` 5.3.0, OFL), imported only by the marketing pages and `/dev/kit`, so the app never downloads it.
  - **Static files:** `pnpm brand:icons` (`scripts/brand/export-icons.mjs`, sharp + HarfBuzz) renders `app/icon.svg`, `app/favicon.ico`, `app/apple-icon.png`, `public/brand/*` (PWA, Outlook add-in and WhatsApp icons, outlined SVG logos) and `public/og.png` (same layout, new logo, text now outlined in Geist). `public/icons/` and `apps/web/scripts/make-icons.mjs` are deleted; the add-in manifest points at `/brand/icon-*.png` (Outlook caches icons, so an installed add-in shows the new ones after it reloads the manifest). The offline page draws the mark inline and the service worker's cache is bumped to v2.
  - **Not changed:** the `design/screens` mockups and `design/reference` PNGs keep the old mark (they are the designer's files); expect small pixel differences at the logo in `pnpm design:shots`.
  - To reverse: revert the commits; `pnpm brand:icons` regenerates the static files from the script.

- **2026-10-29. Data location sentence removed (Nawfel's request).** "Your data is stored in the UAE. We use paid AI services that don't train on your data." is gone from the sign-in footer, the landing Security tile and Settings (Data, Pricing, Setup); the `DATA_LOCATION_STATEMENT` constant is deleted. Settings keep "Every action is logged."; the landing tile "Stored in the UAE" goes back to the mockup's original body "Your emails and documents stay in a UAE cloud region." The sign-in footer now holds only the links, so it is hidden on a phone (the links already were). The hero tick "Data stored in the UAE" and the "Not used for AI training" tile are unchanged. This supersedes the D29 sentence. The `design/screens` mockups still show it. To reverse: revert the commit.

## Wow features (FEATURES-WOW, 2026-10-29)

- **B175 (2026-10-29, no staff-time figures anywhere).** FEATURES-WOW §4 and Nawfel's brief: no time-saved or
  hours figures, no minutes-per-task settings, no staff-time estimates. Removed: the `timeSaved.minutesPerTask`
  setting and `DEFAULT_MINUTES_PER_TASK` (core rules), `hoursFreed` (core reports), `metrics.hoursSaved` and the
  report figures' `hoursFreed` (db), Home's "≈ N staff hours saved", the weekly report's "~186 h of staff time
  freed (estimated)" with its tooltip (page, phone, PDF), the owner's WhatsApp report line, the seeded minutes
  table and the narratives' hours sentence. The Reports KPI takes the design's "median first reply to quote
  requests" instead. A `timeSaved` key stored in a tenant's settings before is dropped when the settings are read
  (`RETIRED_KEYS` in `parseRules`), so old data never fails validation. The weekly WhatsApp report keeps linking to
  its own report page (Results shows the period so far, not the past week the report is about). The `report.write_narrative` golden set lost its hours input and was re-recorded on
  Gemini (15/15). To reverse: revert the commit (the narratives would need re-recording again).
- **B176 (2026-10-29, design v2 lives in `design/`).** The v2 screens replaced the old ones in `design/screens` (no
  `v2` names, per the no-versioned-design rule); `Foundations`, `OutlookPanel`, `OwnerBrief` and `States` were
  kept because v2 did not redraw them. References are rendered with reduced motion and animations disabled so a
  design's timers never leave a half-finished frame in the PNG. To reverse: restore the old screens from git.
- **B177 (2026-10-29, milestone sources and times).** Transport milestones use the DCSA T&T vocabulary. When two
  sources report the same milestone, a document (arrival notice, delivery order) wins over an email, and among
  equals the newer report wins; the ETA follows the same rule. A carrier time written without an offset is read
  as written in the tenant's zone (the Gulf carriers' habit); a delivery order "released" carries no time, so it
  is dated when it was received. Stage only moves forward. To reverse: `sourceRank`/`preferred` and
  `parseEventTime` in `packages/core/src/tracking/milestones.ts`.
- **B178 (2026-10-29, free time: no assumptions, no "fees avoided").** Free days come from the arrival notice,
  then the customer's agreement, then the tenant default (Settings › Tracking); the source is shown with the
  clock. When none is known the clock is "unknown" and the assignee gets a notification asking for it (the
  "task" FEATURES-WOW §6 asks for; a `-1` marker in `free_time_alerts` keeps it once). Costs are shown only in
  AED with a known per-day rate. Demurrage avoided is not added to "money protected": nobody can prove a fee
  that was never charged, so only linked catches (overcharges, unbilled costs) count. To reverse:
  `packages/core/src/tracking/free-time.ts` and `moneyProtected` in `packages/core/src/home.ts`.
- **B179 (2026-10-29, Document X-ray: text layer first; model only for scans).** Field boxes come from the PDF's
  own text layer (`locateInPdf`, unpdf): exact, free and deterministic. Only quotes on pages without a text layer
  go to the model (`document.locate_fields`, smart tier = `AI_MODEL_SMART` = `gemini-3.8-flash`, about
  $0.008 a page in the eval runs), and a model box is kept only at confidence ≥ 0.6. The answer lists pages whose
  text is not upright; boxes there are dropped because the model's drifted 1–6 % of the page on the sideways
  eval case, and a mark in the wrong place is worse than "location not found". Boxes are stored with the
  document (`documents.field_locations`, keyed by evidence quote). Golden set: 5 scans with truth from the text
  layer, IoU ≥ 0.5 (5/5 on Gemini). To reverse: drop the call in `locate-fields.ts`; text-layer boxes remain.
- **B180 (2026-10-29, free time: when it "needs attention").** Two or more free days left is shown (the chip on
  Shipments, the Free time row, Home's "Coming up": "MSKU… free time ends in 2 days") but does not count in
  "needs attention"; one day left does (it needs someone today), and the last free day or later ranks with a
  blocker. The design's Home shows exactly that (4 need attention, a container's free time ending in 2 days under
  Coming up). The demo seeds it on KCS-10232 (three Maersk containers discharged at Jebel Ali, 6 free days and
  AED 350 a day from the arrival notice, the 3-day heads-up already sent) and "free time unknown" on KCS-10340;
  departures on KCS-10233/10237/10238/10241 (10237 transhipped at Salalah), each milestone quoting a seeded
  carrier email. To reverse: the `ending` urgency in `packages/core/src/shipments.ts`.
- **B181 (2026-10-29, milestones count where they happened).** An arrival, discharge or gate-out moves the
  shipment to "arrived", sets its ATA, starts or stops its free time, or places it at its destination on the map
  only when it happened at the destination: a different port code never counts; without a code the place name
  must match; a report that names no place at all counts (transhipment reports name their port). Conflicting
  actual reports of the same event take the document over the email, then the newer report (§6.1), not the
  earliest. Found by the independent review (a "discharged at Colombo for transhipment" email started
  demurrage). To reverse: `atPlace` in `packages/core/src/tracking/milestones.ts`.
- **B182 (2026-10-29, free-time alerts after review).** One note to the customer per container and clock (at
  the first alert reached); later thresholds tell the assignee, so the customer is not mailed three times about
  the same container. A clock already past its free time (a late discharge report) says "N days over free time"
  and drafts nothing for the customer (asking to collect "by" a past date makes no sense). Results says
  "Customer told" only when that note was sent, "waiting for you" while it waits, and "Team warned" otherwise.
  The weekly report keeps linking to its own report page and the brief to Home: Results shows the period so
  far, not the past week a report is about (FEATURES-WOW §4 asks for Results links; see PROGRESS "open").
- **B183 (2026-10-30, X-ray: pinch to zoom, drag to pan).** At Nawfel's request the desktop X-ray stage zooms
  by trackpad pinch (ctrl + wheel in Chrome/Firefox/Edge, gesture events in Safari) anywhere from 100% to 250%,
  keeping the spot under the cursor in place, and pans by click-and-drag; a press that moves under 4px stays a
  click, so boxes can still be picked. The −/+ buttons step through 100–250% (the design's steps from 100%
  plus 200 and 250) around the middle of the view; never below 100%, at Nawfel's request. The stage caps its height at the viewport (minus 140px)
  so a zoomed page scrolls inside it; at 100% on a 1440×900 screen it still fits without scrolling. Pages
  render sharp up to 250%. The phone layout is unchanged (the browser's own pinch zoom applies there). To
  reverse: drop the `pan` class and the pointer/wheel handlers in `xray-view.tsx`.
- **B184 (2026-10-30, Home: "Today at a glance").** The new Home replaces the dot field and the money tile
  with one panel (FEATURES-WOW §7): three headline numbers, the money chips and one caption, and one card per
  shipment that needs attention. Decisions taken while building it:
  - *Desktop design.* The phone file and §7 were updated, but `design/screens/Main.dc.html` arrived unchanged
    (still the dot field). The desktop panel was added to Main from the phone's own classes (`.bcard`, the
    route line, `.g3` numbers) and §7's words, then rendered; the references are that render. To reverse:
    replace Main.dc.html with a designer's version and re-render.
  - *Same rule as the tab.* "On track" and "need you" are computed over the Shipments rows with
    `needsAttention`, and the cards are the "Needs attention" tab's first four rows in its order; an
    integration test asserts the counts and refs agree on the demo. The split: urgency 3 (an approval tied to
    the shipment) is "waiting on you", crit is "urgent", the rest "to check" (`needYou` in core `home.ts`).
  - *Route badge.* The position is the Map's (`mapPosition`: the latest real milestone, else the schedule
    estimate, clamped), so Home and the Map always agree; the line's title says "estimated position". Labels
    come from code (`routeBadge` in core `geo/route-badge.ts`): "Sailed/Departed/Left <date>", "Loading" only
    after a real gate-in or loading report, "At <place>" for a stop reported on the way or a truck's current
    location, a dashed line while quoted. Dates within six days read "Thu 29", others "12 Oct".
  - *Free-time fees avoided* stays a chip that sums `free_time` catches only. Nothing produces one yet:
    a fee that was never charged has no invoice or amount to link to, and "what it would have cost" is an
    estimate (B178 stands). A future source is demurrage or detention billed inside the free days, caught on
    the supplier invoice. To reverse: emit `kind: 'free_time'` catches from that check.
  - *"Quote requests answered today"* counts quotes whose first reply was sent in the period (21 on the
    demo; 23 requests arrived and three drafts still wait), not requests received.
  - *Captions* name the supplier ("flagged INV-20931 · Gulf Line Haulage"), as the design does, in the stored
    list and the live event alike.
  - *Data the design drew by hand and the seed does not repeat:* badge positions (KCS-10318 sits near 90%
    from its real dates, the design draws 72%), "Left Sun 25" (the seeded departure; moving it to Monday
    would change week 43's recorded report), today's split between the chips (AED 3,120 overcharges, AED 0
    unbilled: INV-3307 is an overcharge, B178), "Weight mismatch on B/L" (the shared mismatch wording).
    KCS-10342 gained a real gate-in carrier email (Mon 16:10) so its card reads "Loading".
  - *After the independent review:* a shipment not reported as departed stays at the start of its line even
    when its ETD has passed ("Was due to leave 17 Oct"); a past ETA without an arrival reads "Was due Mon 26";
    a stop is shown only until a later departure; an arrival is dated only by an ATA or a destination report,
    never the ETA. Kept as designed: the badge's soft pulse (both design files draw it; reduced motion stops
    it) and "All n →" beside four cards (the phone design shows "All 4"). The owner's order stays tied to the
    owner role (as built in §7's first pass), and "waiting on you" counts the shipment's open approvals as the
    Needs attention tab does, whoever may decide them.

## Light theme: warm paper instead of white (2026-10-30)

- **Decision:** the app's light tokens move off pure white. Page and sidebar `--bg #EBEAE5`, panels and inputs
  `--surface #F7F6F2`, with stronger lines (`#DDDBD4` / `#CBC9C1`), darker secondary text (`--text-2 #36383D`,
  `--muted #5E616A`) and status tints deepened to stay visible on the off-white. Updated in `marsa.css`,
  IMPLEMENTATION.md §4, 08-design-system.md, `kit-css.test.ts` and the browser `THEME_COLOR`.
- **Reason:** Nawfel found light mode hard to read: white panels on a near-white page glared and their edges
  (`#E8E7E3`) disappeared, so nothing separated. Every text/background pair still passes WCAG AA.
- **Not changed:** the dark theme, the landing page's own `.site` tokens, and the emails (mail clients set
  their own surroundings).
- **To reverse:** restore the previous light values from git (`git log -S "#f7f6f2" -- packages/ui/styles/marsa.css`).

## Light theme: three levels with lifted cards (2026-10-31, supersedes "warm paper")

- **Decision:** the app's light tokens become a light grey shell (`--bg #F2F1EE`), white panels and cards
  (`--surface #FFFFFF`), `--subtle #F7F7F5`, `--hover #ECEBE7` (a deeper `#E7E6E1` inside the sidebar so the
  selected nav item shows on the shell), lines `#E6E5E0` / `#D6D5CF`, `--text-2 #3E4045`, `--muted #64676F`
  and lighter status tints. A new `--card-shadow` (light only, `none` in dark) lifts `.panel`, `.group`, the
  home cards, the approval flow, the landing packages and the main panel. The landing page's light hero gets a
  lit globe with darker land dots, an amber rather than pink glow, and stronger shadows under its floating
  cards. Light landing clips were re-recorded. Tables updated in IMPLEMENTATION.md §4 and 08-design-system.md,
  `kit-css.test.ts` and `THEME_COLOR`.
- **Reason:** Nawfel found the warm-paper light mode looked bad next to dark: shell, main panel and cards were
  one greige tone, so nothing separated and the page read dull. The original complaint (white panels vanishing
  on a near-white page) is still met: the shell is darker than the design's `#F6F6F4`, and cards separate by
  edge plus shadow rather than fill. Every text/background pair passes WCAG AA (lowest: `--muted` on the sidebar hover, 4.5:1).
- **To reverse:** restore the warm-paper values from git (`git log -S "--card-shadow" -- packages/ui/styles/marsa.css`).

## Dark by default everywhere (2026-10-30)

- **Decision:** without a stored choice, every page opens dark, the landing and legal pages included (they
  opened light before). A cookie or the profile's saved theme still wins. `lib/theme-core.ts` drops the
  per-route default for one `DEFAULT_THEME`.
- **Reason:** Nawfel wants new visitors and users to start in dark mode.
- **To reverse:** give `themeFor` a path again and default `/`, `/privacy` and `/terms` to light (git history
  of `apps/web/lib/theme-core.ts`).

## Home: three doors (2026-10-30)

- **B185 (Home replaced by three doors, FEATURES-WOW §7).** Home is now a greeting, three doors (Decide →
  Approvals, Watch → the Needs attention tab, Protected → Results), Coming up and Just finished. The decision
  bar, the glance panel and its attention cards, the stats row, the crew cards, Waiting for you, the period
  switch, the R shortcut and the LIVE tag are gone with their components and CSS (B184 is superseded).
  - *Design files.* The design update was committed on its own (`bcc01c3c`). A later copy of the folder
    brought the desktop `Main.dc.html` with the doors but also rolled 60 other screens back to the
    grid background and the landing back to the CSS-3D globe; only its `Main.dc.html` was taken (`f6aca99b`).
    The reference renderer never repeated `<sc-for>` lists (they rendered empty); it does now (`2c7e2226`).
  - *Same rule as the tab.* Watch counts with `onTrack` over the Shipments rows' `needsAttention`, and its
    route is the Needs attention tab's first row; `seed.int.test.ts` asserts Home, the tab list and the tab
    count agree (4 of 142, the same four refs).
  - *Owner first.* A per-role order in core (`doorOrder`): the owner sees Protected, Decide, Watch.
  - *Quiet states* (core `decideDoor` / `watchDoor`, unit tested): "All caught up" with a check, "All 142 on
    track" with a check, "AED 0" in the muted colour with the month figure, and "Your crew is quiet right now
    · last task 08:55" when nothing finished in the last hour (`crewQuiet`; a task from another day reads
    "last task Mon 26 16:10"). No active shipments at all reads "0 shipments · no active shipments".
  - *Coming up order* (core `comingUp`): red first (free time over or on its last day, movements of a
    shipment whose attention tone is red), then free time ending (orange), then movements of other shipments
    that need attention, then cargo-ready dates of shipments still being quoted (named by their newest
    quote, `latestQuoteByShipment`), then every other arrival or sailing; soonest first within each, by ref
    on a tie; next 7 days only. This reproduces the design's four lines on the demo.
  - *"MAEU8731518 free time ends"*, not the design's "MSKU4821930": that number is KCS-10342's export
    container (D27, still at Jebel Ali), so it cannot be the one whose free time runs out; the seeded
    clock is KCS-10232's MAEU8731518. *"Al Majid"*: `shortOrganizationName` drops a generic tail
    ("Trading", "Group", …) when two words remain.
  - *Just finished lines* are built by code from the task's kind and title (`finishedLine`: "drafted Q-1194 ·
    Al Majid Trading · Air DXB → FRA", "checked supplier invoice · INV-20931 · Gulf Line Haulage"); the
    finish events now carry the task `kind` (optional in the schema, so older events still parse). The
    design's own example lines are not seeded: they would be invented work.
  - *Motion, transform and opacity only.* The design glides the ship along the whole line for ever and draws
    the sparkline with `stroke-dashoffset`; here the glyph glides once from the origin to the shipment's
    real position (the Map's `mapPosition`) and then only its ring pulses, and the sparkline is revealed by
    two counter-moving layers (`translateX`). The quiet check settles in (scale and opacity) instead of
    drawing its stroke. Reduced motion shows the final state (the global rule stops every animation; the
    resting styles are the final frame).
  - *Sparkline:* the month to date as a running total, one point a day, scaled so today's point is the top.
  - *Money protected:* unchanged sources (supplier overcharges, unbilled rebillable costs); free-time fees
    avoided still only from linked catches, of which there are none (B178 stands).
  - *Kept:* the "crew member needs attention" and "unsure about n emails" notices and "Connect a mailbox"
    for a new company; they appear only when something is wrong or missing.
  - *Not changed (shell, not Home):* the phone top bar is ~10 px taller than PhoneHome's and shows the
    tenant's full name; the bell dot, the Live dot and the Invoices count follow real data.
  - **To reverse:** restore `apps/web/app/app/page.tsx`, `_home/` and the Home block of `marsa.css` from
    `8b5d3906`, and `home.ts` in core.
- **B186 (2026-10-30, light `--warn` #A9430A).** The warm light palette (`a3d19ae8`) left the warn badge at
  4.49:1 on its tint (`#FAE6D8`), under WCAG AA; the /dev/kit axe check failed. `--warn` moves from
  `#B54708` to `#A9430A` (4.97:1 on the tint, 5.56:1 on panels), still orange, never yellow. The landing's own
  `.site` tokens keep theirs. To reverse: restore `#B54708` in `marsa.css`, `kit-css.test.ts`,
  IMPLEMENTATION.md §4 and 08-design-system.md.

## Landing hero: higher, globe still (2026-10-31)

- **B187 (Nawfel's request).** The hero copy sat too low on a laptop screen: `.site-hero-row` top padding
  goes from 88 px to 24 px, and the globe's `top` from −84 px to −20 px so it stays just under the nav
  instead of sliding behind it. The globe no longer turns (FEATURES-WOW §11 had a 140 s turn): the view is
  fixed on the Gulf (lon 55°, tilt 8°), so Jebel Ali and its lanes are always in view; the hub pulse, ships
  and planes still move, and reduced motion still draws one still frame. To reverse: restore `TURN_SECONDS`
  and `START_LON` in `globe-engine.ts` and the two values in `marsa.css`.

## Landing clips: current UI, one per theme, no player (2026-10-31)

- **B188 (Nawfel's request).** The "Inside Marsa" clips were recorded before the three-doors Home and the
  dark default, so they showed a Home that no longer exists. They are re-recorded (the quote clip now opens
  the queue through the Decide door) once per theme, `clip-<name>-dark|light.mp4` + `.webp`, and the page
  shows the one matching its theme, switching with the toggle. The native controls are gone so the clip
  reads as part of the page: it plays while on screen, and the whole clip is a transparent button that
  pauses or resumes it (WCAG 2.2.2 still met; the focus ring sits on the frame). A visitor's pause survives
  scrolling away and back; reduced motion holds the poster until clicked. The poster is the frame a second
  in, once Home's doors have risen. To reverse: restore `controls` and the single files in `site-clip.tsx`,
  drop the theme suffix in `site-clips.spec.ts`, and re-record.

## Outlook pane: Outlook's white, no second logo (2026-10-31)

- **Nawfel's request.** In light mode the task pane now sits on white (`--bg #FFFFFF`, scoped to pages holding
  `.olk`) so it matches Outlook around it, not the app's warm paper; the pane's own surfaces keep their light
  tokens. The Marsa logo and name are gone from the pane's top bar, because Outlook already shows the add-in's
  icon and name right above it; the bar keeps the theme toggle and "Open in Marsa", aligned right. This
  departs from design/screens/OutlookPanel on purpose. To reverse: restore `.olk-brand` in `pane.tsx` and
  `marsa.css` and drop the `:root[data-theme='light']:has(.olk)` rule.
- **B189 (2026-10-31, Microsoft 365 app for the demo, Nawfel's request).** The multi-tenant Entra app "Marsa" (client id `6690a090-97fa-4cb0-8509-3c212216c724`) is registered in the Default Directory of the Azure subscription, with redirect URIs for the connect callback and Auth.js sign-in. Its application permissions add `Organization.Read.All` to B50's `Mail.ReadWrite` and `Mail.Send`: the connect callback reads the client's verified domains (B52) from Graph `/organization` with an app-only token, which needs it. The secret is in Key Vault (`MS-CLIENT-SECRET`, expires 2028-10-30). The publisher is not verified yet, so client consent screens say "unverified" (DEPLOY.md). · To reverse: drop `MS_CLIENT_ID`, `MS_TENANT` and `MS_CLIENT_SECRET` from the tfvars, apply, and delete the app registration.
- **B190 (2026-10-31, Marsa's own emails through Spacemail, Nawfel's request).** The demo environment moves from the fake mailer to SMTP on Spacemail (`mail.spacemail.com:465`, mailbox `no-reply@usemarsa.com`, password in Key Vault `SMTP-PASSWORD`) so a pilot's invites, password resets, brief and the operator's alerts are delivered (D5). It costs nothing more: the domain's Spacemail plan already exists. Azure Communication Services stays the option if volume outgrows it. Because the demo tenant's users have invented addresses (`@kanzaracargo.ae`), `internalNotify` now holds their email unless the mailer cannot reach the internet (the fake mailer or a local catcher such as Mailpit, where E2E reads invites); their in-app notifications still arrive, and the result lists them as `heldDemo`. Operators and other tenants are unaffected. · To reverse: `MAILER_DRIVER = "fake"` in the tfvars; drop `deliverDemoEmail` and the hold in `internal-notify.ts`.
- **B191 (2026-10-31, the demo operator's real address, Nawfel's report).** The seed creates the operator as `nawfel@marsa.local`, which no email can reach, so a password reset never arrived. `DEMO_OPERATOR_EMAIL` (optional) gives the seed and the /ops demo reset a real address: the operator found under it, or still under the default, is renamed to it, so no second operator is ever created (seed int test). Unset, nothing changes: local development, the tests and E2E keep `nawfel@marsa.local`. Removing the variable later would make the next seed create a fresh default operator; rename the account back first. · To reverse: drop `DEMO_OPERATOR_EMAIL` from the tfvars and set the user's email back in the database.

## M14: rate memory, history import and the shadow run (2026-10-31)

- **B201 (past emails never act).** `messages.source` (`live` | `history` | `upload`, default `live`, indexed) decides who reads a message. `message.received` routes `history`/`upload` to the history reader (classification only, with the coordinator's own prompt, no Live trace) and may queue `rates.observe`, nothing else; `processMessage` and `priceQuoteRequest` refuse past mail; every downstream send checks `mayQueueFor`. No organization is created from history (a new sender stays unknown). Past mail is outside the inbox, its counts, the outbox, the outbound limits, linking stats and the ops quality page (`LIVE` filter). A live message already stored is never turned into history: the backfill's Inbox stops where the live sync's first window started (mailbox creation minus 7 days), and an existing message is never re-stored. To reverse: drop the `source` checks.
- **B202 (only a partner's price is a cost).** A `sold` observation already carries the forwarder's margin: pricing from it would add a second one. Memory prices a quote only from a `bought` observation; `sold` ones are context lines and the edge-case-9 reference. The preference order (bought, newest, most-used partner) is otherwise as briefed. To reverse: let `pricingObservation` return a sold one and price it with a zero markup.
- **B203 (.msg not read).** The only maintained Outlook .msg parser (`@kenjiuno/msgreader` 1.29) is Apache-2.0, not MIT/BSD as the brief requires; `msgreader` (ISC) has not changed since 2022. Uploads take a .zip of .eml files or an .mbox; a .msg in a zip is reported per file ("Outlook .msg files cannot be read: save the folder as .eml or export it as .mbox"), and the upload screen says so. A .pst is converted by Nawfel with `readpst` (LEARN-MARSA). To reverse: add a parser and read .msg like .eml in `inbound/archive.ts`.
- **B204 (where things live).** Graph Sent Items is the well-known folder `sentitems`, read with the existing `Mail.ReadWrite` application permission (B50 grants it for every mailbox of the directory; confirming it on a real tenant is under Needs Nawfel). Gmail lists history by `messages?q=after:<epoch>&labelIds=INBOX|SENT`. Uploads sit on one `mail_import` connection per tenant (never sends, hidden from the cards). The upload goes through a route (`POST /api/files/imports`, Origin-checked, owner or sales manager, or the operator for a chosen tenant) because an export may be 200 MB and Server Actions take 26 MB; `/api/files/` is outside the proxy. Archives are read 50 emails a run, each inflated in 4 KB slices and capped at 30 MB (B122's approach), at most 20,000 emails; mbox separators need an asctime date so an unescaped body line starting "From " does not split an email; 8-bit bytes are kept exactly.
- **B205 (direction and threads of past mail).** A Sent folder (any of "Sent", "Sent Items", "Sent Mail", Arabic names) or a Gmail `Sent` label is outbound, an Inbox inbound; without either, a sender at one of the tenant's own addresses or business domains (mailboxes, users, forwarding senders) is outbound. A colleague's forward found among received mail is unwrapped to the outside sender (B102's rules). Past mail is threaded by the root of its References (else In-Reply-To, else its own Message-ID), so the shadow run finds the quote sent in reply.
- **B206 (attached rate sheets).** A spreadsheet whose header matches a saved mapping (`rate_mapping_templates`) is read by the rate-sheet import's own parser (`parseRateRows`), each row an observation code read (confidence 1), but only when the mapping has a currency column (otherwise the AI reads it). It is not imported into an active sheet: the brief's rule that a remembered price prices only after a person confirms it wins over "go through the existing rate-sheet import", which needs a person anyway. To reverse: activate a sheet in `sheetObservations`.
- **B207 (the prompt).** `rates.extract_observations` v1, fast tier escalating to smart below 0.75. Gemini refused (400 INVALID_ARGUMENT) a response schema with `maxItems`, so code keeps the first 40; evidence (`F`) only on price, currency, origin, destination and validity, the rest plain. A sold quote's price is its stated total when there is one (per_shipment), else per unit. Eval 13/13 (12 live, the 13th added after review recorded with `AI_RECORD_ONLY_MISSING`; docs/evals/2026-10-31-rates.extract_observations.md). The shadow run on the 30-day export scored 100% precision and 100% recall live (58 of 58), recorded for offline replay. Thresholds: 10-testing §4.4 (precision 90%, recall 80%).
- **B208 (screens without mockups).** Rates › Rate memory is a second tab on Settings › Rate sheets (the Rates page), built from the rate-sheet table's structure in the kit: a search form, a compact `DataTable` on desktop, `MobileListItem` cards on a phone, `StatusDot` status and a `Badge` "Low confidence"; Confirm and Dismiss per row and "Confirm selected". The approval shows the banner as a kit `Notice` (warn) above the draft with the "I confirm this rate" tick and "Ask partners for fresh rates"; context lines as a quiet "Rate memory" section under the price. The email page highlights an observation's quoted spans in the text when opened with `?evidence=` (text view even for HTML mail) and says "A past email, read for rate memory only". /ops gets a "Past emails and rate memory" section. No tokens or classes beyond `rm-*`, `imp-*`, `ap-memory*` and `ops-ctl-actions`, all on existing tokens.
- **B209 (confirmation is the engine's).** `approveApproval` refuses a `send_quote` whose drafted payload has `rateMemory` without `rateConfirmed` (code `confirm_rate`), so quick approve, bulk, the Outlook add-in and the owner's WhatsApp "send it" cannot send a remembered price unchecked: those quotes are approved in the app. Approving confirms the observation (validity: its own, else from the day seen to the end of its usable age) onto `rate_sheets.system_key = 'rate_memory:<mode>'`. "Wrong rate" (a reject reason shown only on such quotes) dismisses it; a confirmed price is never dismissed. Rate memory confirmations from the tab need the same rights as rate sheets.
- **B210 (dry run).** The shadow run prices each past request with `dryRunQuote`: the pipeline's extraction, completeness, hand-to-person rules and `priceLane` (shared with the live path), inside a `SET TRANSACTION READ ONLY` transaction, with no Live trace, no queue and `callAi({ readOnly: true })` (memory read, its use not counted). Only `ai_calls` is written (on its own connection). It prices as of the day the request arrived, with only memory seen before that day. "What they sent" is the first sold price in the same thread, made comparable in code (a total, or a per-unit price times the quantity Marsa priced when the units agree), both in the tenant currency through `invoices.fx`; anything else shows "-".
- **B211 (fixtures and the demo).** `pnpm fixtures:export` writes `storage/generated/shadow-export/kanzara-cargo-30d.{zip,mbox,answer-key.json}`; the brief names the zip `khaleej-cargo-30d.zip`, but the company exported is Kanzara Cargo and the other two files are named after it, so all three are. 139 emails (91 Inbox, 48 Sent Items): 32 quote requests (Arabic, mixed, incomplete, three multi-route, five WhatsApp forwards), the replies (body, PDF, one .xlsx), 35 partner emails both ways from six agents and a co-loader, three carrier bulletins, two "we will revert", one revised rate, customer replies, 29 noise. `.xlsx` attachments are re-packed with fixed times so the export is byte-identical run to run (recordings key on attachment sizes). The demo seed adds 39 observations on `upload` messages from a finished "kanzara-cargo-90d.zip" import, none confirmed (a confirmed one would add a fourth rate sheet and move the canonical "3 rate sheets"). Scenario 10 "Quote on a lane with no rate sheet (rate memory)": Crescent Auto Parts asks Shekou → Khor Fakkan, 40HC; run after scenarios 1 and 7 it drafts Q-1197 from Pearl River Pacific's USD 2,960 emailed 12 days before the anchor. `AI_RECORD_ONLY_MISSING` (and `SCENARIO_RECORD_MISSING=1` for demo:check) records only prompts without a recording, so a new scenario is recorded without changing the others'.
- **B212 (independent review of M14, resolutions).** Numbering: the M14 entries moved to B201–B211 (B189–B191 were taken by another change the same day).
  - **Fixed:**
    - A sold observation can no longer be confirmed into a rate (`reason: 'sold'`, no tick or Confirm on sold rows).
    - Approving a memory-priced quote re-checks its observation: dismissed, gone or not bought → `changed` ("re-price").
    - "Re-run extraction" keeps an observation a pending draft was made from.
    - The backfill window is fixed from the import's start, so a Gmail page token keeps its query.
    - The last failed attempt on a past email leaves a reason on it, so `messages.recover` stops retrying it.
    - A past email's page offers no link, relink, tender or dismiss, and `linkManually` and the tender start refuse it.
    - Context lines and the 7-day repeat read every unit; only the price itself must match the FCL size.
    - The upload route checks rights and `content-length` before reading the body and answers `Origin: null` with 403.
    - "Ask partners for fresh rates" needs the right to decide the quote, and the operator's tick.
    - Global search, the add-in lookup, the quote's conversation and pipeline replies read live mail only.
    - A live email is never a duplicate of a past copy.
    - A validity the email does not show is dropped.
    - An uploaded email's date is clamped to when it was stored.
    - Past-mail AI calls do not count memory use.
    - Upload pages are 250 emails.
    - Mixed FCL sizes are not compared in the shadow report.
    - `pricing.rateMemory` is editable at the foot of Rates › Rate memory, not on Settings › Pricing, whose layout is the designed one.
  - **Kept, as limits:**
    - In an export without folders from a company on free mail, sent mail is told only by its own users' and mailboxes' addresses. Wrongly read mail stays behind "I confirm this rate".
    - The shadow report compares the forwarder's price with Marsa's all-in recommended total: the report says "Marsa drafted", and local charges are part of what Marsa would send.
    - Two "Read the last 90 days" clicks at the same moment can start two backfills. Both store each email once (dedupe), so the cost is duplicated reading, not data.
    - `observeCandidate` reads an unknown sender's `customer_query`; a customer's competitor price can become a bought observation, which is used only after confirmation.

## Phone tabs that answer at once (2026-10-31)

- **B213 (Nawfel's report: phone tabs felt slow).** Every tab tap waited for the whole next page on the
  server before anything changed: the kit's links are plain `<a>` turned into `router.push`
  (`LinkInterceptor`), nothing was prefetched, and there is no `loading.tsx` (the shell is drawn by each
  page, so a loading file would have to redraw the frame without its data). Measured at 390 px: 100–240 ms of
  no response locally, 220–420 ms with 150 ms of added latency, then the whole page at once. Now:
  - `LinkInterceptor` runs the push in a transition and publishes the tapped destination until its page is
    on screen (`app/_components/pending-navigation.ts`); back/forward clears it, and a second tap on the
    same destination within 2 s is not sent again.
  - The phone tab bar is a client component (`app/app/_shell/nav-tab-bar.tsx`, the kit's `TabBar` with a
    new `pendingKey`): the tapped tab lights in the next frame (`aria-current` stays on the page actually
    shown). If the screen is not there 90 ms later, the kit's `MobileScreenSkeleton` draws its real title
    (and the look of the search and bell buttons where the screen has them) with grey blocks shaped like
    the screen (home cards, list under chips, search field, segmented control, More menu), from the
    operator bar down to the tab bar, until it arrives. The 90 ms keeps a prefetched screen from flashing
    grey. The outline is a picture only (`aria-hidden`, nothing to focus or press); a live region that is
    always in the tab bar says "Loading Approvals". A second tap retitles an outline already up instead of
    hiding it. Tapping the screen already shown (for example Approvals with a department filter) draws
    nothing.
  - Once a phone screen is idle, and when the phone comes back to the app, the other tabs' pages are fetched
    whole (`router.prefetch` with kind `full`); a finger on a tab refetches it if stale. Only below 768 px
    and not with Data Saver on: the desktop fetches nothing ahead. Measured: the tab lights in 6–12 ms, a
    prefetched screen is on screen about 30 ms after the tap; a cold tap with 400 ms of latency shows the
    outline at about 105 ms.
  - `experimental.staleTimes.static` is 30 s (Next's floor; default 5 min). A tab opened from what was
    fetched ahead, or from a visit in the last 30 s (the router reuses it), is at most 30 s old. This is the
    accepted trade-off for instant tabs: work done meanwhile by the crew or a colleague shows on the next
    tap after that, as it already did on any page left open. To tighten it, refresh a tab on arrival when
    its copy is older than a few seconds.
  - The person's own changes never show old: every server action under `/app` calls
    `revalidatePath('/app', 'layout')` in `tracedAction`, so its response tells the browser to drop every
    page fetched ahead, including actions that end in `redirect()` (approve, reject, retry). The proxy's
    `mr_trace` cookie already had that effect (Next counts cookies the proxy sets as changed by the
    action); this makes it deliberate. It costs one extra render of the current page for the actions that
    neither revalidated nor redirected (settings saves, the theme, sending results). The regression test
    approves on a phone and checks Approvals and Home; it failed with both removed and passes with either.
  - Checked before turning prefetching on: rendering Home, Approvals, Shipments, Invoices and More only reads
    (no "seen" marks, audit rows, jobs, AI calls or analytics). One round of prefetches costs about 150 read
    queries; there is no timer, a round happens only when a screen opens or the app comes back, and fresh
    copies are not fetched again. A prefetch counts as activity for the 12-hour idle timeout, like returning
    to the app does.
  - Kept as limits: the error page's MR- reference reads the `mr_trace` cookie, which a prefetch also
    overwrites, so an error reached through a prefetched tab can show a later request's reference (the
    server still logs the error digest with its own trace); other requests on a page could already do this.
    The screens reached from More, and detail screens, still wait for the server as before (no outline);
    the desktop sidebar is unchanged.
  - To reverse: render the kit's `TabBar` in `screen.tsx` instead of `NavTabBar`, drop `staleTimes` and the
    `revalidatePath` in `tracedAction`, and remove the transition and the pending-navigation calls from
    `link-interceptor.tsx`.
- **B214 (2026-11-01, the Gemini key is always on a paid tier; no switch).** Nawfel asked to remove every
  constraint around the paid tier: the key Marsa runs with is always billing-enabled, so client tenants'
  AI calls are no longer refused. Removed `GEMINI_PAID_TIER_CONFIRMED`, `paidTierRequired`/`paidTierCheck`
  and `requirePaidTier` in `callAi()`, the "Gemini paid tier" card, banner and action on `/ops`, and the
  `platform_settings` table (migration 0030; it held only this switch). The rule stays in 06 §3 as an
  operating rule: never deploy a free-tier key. Supersedes B130 and B168. The demo tenant's daily call cap
  (B94) is unchanged.
  - To reverse: revert the commit and add a migration re-creating `platform_settings`.
- **B215 (2026-11-01, an import is done when its prices are read; the past-emails panel in order).**
  Nawfel's local test: the import said "done" with "Rates 1" while 61 emails were still queued for
  `rates.observe`, which reads as a failure. `imports.status` stays the archive reader's state, and each
  past email now gets `messages.rates_read_at` (migration 0031, backfilled from `created_at` for past mail
  already sorted) when rate memory is finished with it: ignored, sorted with nothing to read, or read by
  `rates.observe` (any outcome; a passing AI outage throws and retries). Core `importProgress` turns that
  into "Reading emails", "Reading prices · n of N", "Done", or "Stopped · n of N read" after 15 minutes
  with no email read (a job that gave up). Duplicates set aside on storing are not waited for. "Re-run
  extraction" clears the marks it re-queues. The lists refresh every 4 s while reading; the Setup step
  counts an import once it is done. On the /ops company page the steps read top to bottom (upload, imports,
  then Shadow run as the primary action with Re-run beside it); both wait, with the reason shown, until an
  import is done, and `shadowRunAction` refuses the same on the server. The upload uses the kit's
  `FileDrop` on both pages.
  - To reverse: revert the commit and add a migration dropping `messages.rates_read_at`.
- **B216 (2026-11-01, one shadow run at a time per company).** Nawfel asked to see a running shadow run
  and to stop a second one starting. The queue's own job is the lock: `rateMemoryRepo.shadowRunState`
  reads the company's latest `shadow.run` job in pg-boss (queued, running, failed, or nothing), so a retry,
  an expiry or a crash shows as it is and no state of ours can drift. pg-boss has no "one queued or running
  per key" policy (`stately` lets one wait behind one running), and a queue's policy is fixed when it is
  created, so the check is ours: `shadowRunBlock` (web `ops/_lib`) gives the reason the /ops page shows
  under the disabled Shadow run and Re-run extraction buttons and the actions refuse with ("A shadow run
  is in progress (started 19:58)…"). Re-extraction waits too: it would change rate memory under the
  report. The page refreshes every 4 s while a run is under way, so the report appears on its own; a
  failed last run is said with its reason and a link to Jobs. The 60-second singleton throttle stays as
  the backstop for two clicks in the same instant.
  - To reverse: revert the commit.
- **B217 (2026-11-02, the shadow run prices with the forwarder's own margins; report fixes).** Nawfel's
  review of a shadow run: Marsa drafted well under the forwarder's quotes because the company had no
  margin rules (default 14%, while their emails showed about +55% on Jebel Ali → Nhava Sheva and +70% on
  Jebel Ali → Dammam LCL), and the report read that as "Marsa would have lost you money". Decisions:
  - Learned margin (core `learnedMargins`): each sold price is paired with the latest bought price on
    the same lane, unit and equipment, seen on or before it, within 45 days and still valid; the lane's
    margin is the median markup (pairs outside 0–300% are not the same service). It is learned as of each
    request's day (only sold prices before it), so no request is priced with its own answer, and passed to
    the dry run as lane margin rules above every configured rule. Elsewhere the tenant's settings apply.
    Live quoting is unchanged: margins there stay the tenant's rules.
  - Currency (`shadowCurrency`): the currency the forwarder answered in, else the one they usually quote
    the lane (then the mode) in before that day, else the customer's as usual.
  - The table: a Shipment column ("1 × 40HC", "7.2 W/M", "480 kg"), totals where comparable, the margin
    each draft carries ("54% (learned)", "14% (settings)"), "Marsa vs you" as "USD 186 lower" / "higher",
    accent only beyond 5%. "No bought rate yet" replaces "No price in memory".
  - Why not priced: a section listing the hand-over reason or the details asked for.
  - Summary: what Marsa did, reply times (median) against Marsa's, whose margins, how many within 5%, the
    biggest gaps, and lanes with a bought rate (sold prices alone are none). Lines wrap, not cut.
  - Parties: a sold price is named after the customer of its thread (the name the table shows), then the
    recipient, never the first name its email greeted. Rate book totals say "(total)".
  - Audit before the first clients (same day): every priced row of Creammi's report recomputed by hand
    from its rate book. Fixed: (1) one reply can price several lanes, and "You sent" took the cheapest
    price in the thread whatever its lane (Zenith's Frankfurt request shown with the London price): it is
    now the first quote on the lane asked (`sentForLane`), and without a lane only when the thread priced
    one lane; (2) "Biggest gaps" listed a price within 5% of theirs: now only real gaps; (3) a sold and a
    bought price on the same day are ordered by time, so a rate that came in after the quote is not its
    cost; (4) "›" was dropped from the PDF; (5) currencies with no exchange rate are named first in the
    summary; (6) the table says it compares with the first quote in the thread (a later revision is
    negotiation). `shadow.run` may run 4 hours (a busy forwarder's 90 days), and a run with no AI call on
    its trace for 10 minutes counts as stopped and no longer holds the B216 lock.
  - To reverse: revert the commits.
- **B218 (2026-11-02, CI runs when we deploy, not on every push; checks run locally before a push).**
  After the Actions minutes reset, one day of pushes (11 CI runs) used about 330 of the month's 2,000
  minutes: a CI run bills about 35 minutes (static 2, backend 11, browser 22). Nawfel's call: run CI only
  when deploying, run the checks locally before every commit and push, and fix what a deploy finds.
  - `ci.yml` has no push or pull-request trigger: it runs when the Deploy workflow calls it
    (`workflow_call`) on the commit it deploys, or by hand. Deploy runs the whole of CI first and deploys
    only if every job passes, so nothing reaches an environment without the full suite on that commit.
  - `images.yml` runs by hand only: the deploy builds the same images before it migrates or changes
    anything. The nightly keeps its performance budgets and live evals (days with new commits only).
  - Before every push: `pnpm format:check lint typecheck test`, plus `pnpm test:integration` when
    `packages/db`, the worker or the jobs change and the affected e2e specs when a screen changes. A red
    main is found at the next deploy at the latest.
  - CI's concurrency group carries the caller and the environment, so a hand-run CI doesn't cancel a
    deploy's checks, nor a demo deploy a production one's.
  - The seed integration tests get a 120 s timeout: a demo seed takes 13–16 s on a runner and several
    tests seed two or three times, so the suite's 30 s failed them on slow runs.
  - To reverse: give `ci.yml` back its `push` trigger (and `images.yml` its paths), and have Deploy check
    the commit's push run instead of calling CI.
- **B219 (2026-11-02, pilot readiness: only our server's topmost Authentication-Results counts).** An
  independent review found that a sender could add "Authentication-Results: asp-relay-spacemail…;
  dmarc=pass header.from=<client domain>" to their own email: `trustedAuthHeaders` trusted every header
  with our pinned server id directly below the topmost one, so on a client domain with no DMARC record a
  spoofed sender passed B120. Spacemail writes one combined header (the real delivery of 2026-10-27), so
  with the server id pinned (always in production: `FORWARDING_AUTHSERV_ID` or the Spacemail default)
  only the topmost header is trusted. Unpinned (tests, another server) keeps the per-check run.
  - To reverse: drop the `if (pinnedServId) return [top]` line. If Spacemail ever splits its checks into
    several headers, pin and trust them by their position in the full header list instead.
- **B220 (2026-11-02, pilot readiness: an edited quote reply may not state a new price).** B-entry M9 says
  "the approval edit keeps prices as drafted", but only the structured fields were kept: the text the
  customer reads could be edited from "AED 5,816" to "AED 4,900", below cost, and approved by a staff
  member, with the quote, its margin check and the approval limit still saying 5,816. `mergeEdit` now
  refuses a `send_quote` edit whose body states an amount (an ISO currency code next to a number) that the
  drafted body did not; removing an amount is allowed. The approver sees "AED 4,900 is not on the quote.
  Prices change on the quote (re-price it), not in the text". Pilots that send from their own mailbox
  (B102) can still change their copy there; Marsa's record stays what it priced.
  - To reverse: drop the `newAmounts` check in `mergeEdit`.
- **B250 (2026-11-02, `pnpm verify`: a laptop run of the whole of CI lets a deploy skip CI).** With CI only
  at deploy time (B218), every deploy waited about 31 minutes and billed about 44 Actions minutes, most of
  it the free runner's speed (the e2e suite takes 22 minutes there and 2–3 on a Mac). Decisions:
  - `pnpm verify [commit]` (`scripts/verify.sh`) runs every CI step on a clean worktree of the commit:
    UTC, CI's dummy environment, no `.env`, its own databases (`marsa_verify`, `marsa_verify_scenarios`)
    and ports (3130/3132, 3230/3232), Azurite in Docker. On success it pushes the tag `verified/<sha>`.
  - Deploy: a first short job looks for that tag. Found, CI is skipped and the deploy starts (about 9
    minutes). Not found, or `full-ci` ticked, the whole of CI runs first as in B218. A deploy never runs
    without the full suite passing on that exact commit, on a laptop or on GitHub.
  - The tag is the laptop's word, not GitHub's: a Mac can pass where a Linux runner fails (fonts, timing),
    as the Home pixel test and the zip-bomb timeouts showed. Run with `full-ci` before an important demo.
  - To reverse: delete the `verified` job in `deploy.yml` and its condition on the `ci` and `deploy` jobs.
- **B221 (2026-11-02, pilot readiness: new companies are AED companies for now).** Two independent reviews
  found that a company created with another currency keeps AED money defaults: `invoices.fx.base` stays
  AED with only a USD rate, so every SAR invoice fails "No exchange rate for SAR"; personal approval limits
  are parsed as AED (a KWD limit of 50,000 becomes 5,000); the brief and reports print base-currency
  amounts with the company's label; VAT stays 5% with UAE charge codes; the brief's days stay Mon–Fri
  whatever the working week. Pilots are UAE forwarders, so `/ops` › New tenant refuses a currency other
  than AED with the reason, rather than create a company whose numbers are wrong. Quote currencies per
  customer (USD, EUR…) are unchanged. Making a tenant's currency the base of every money setting is the
  work to do before the first Saudi or Kuwaiti client.
  - To reverse: drop the `.refine` on `currency` in `NewTenant` (apps/web/app/ops/tenants/actions.ts).
- **B222 (2026-11-02, pilot readiness: past-email exports up to 100 MB until imports stream).** The
  upload route holds an export about three times in memory (form data, array buffer, the storage put and
  its hash), and every page of `history.import` reads the whole archive from storage again. The web
  container is 1 GiB on demo and production (on demo it also runs the worker), and a peak of 805 MiB was
  measured (marsa-4e, 2026-11-02): a 200 MB export could restart the app for every company. The limit
  is 100 MB in the reader, the route, the browser and the docs; a bigger export is split by weeks.
  - The fix that lifts it: stream the upload to storage and hash it on the way (a raw-body upload, not
    multipart), and read the archive's central directory once and each entry by range.
  - To reverse: set `MAX_ARCHIVE_BYTES` back to 200 MB and the hints with it.
- **B223 (2026-11-02, the marketing site is static files on Static Web Apps).** The demo's web container
  scales to zero, and every request to `usemarsa.com` woke it for at least 5 minutes: the request log
  (`web.request`, `wake`) showed 34 cold starts in 8 night hours, almost all `/wp-admin` probes, crawlers
  and link previews on the marketing host, with the app awake about 15 hours a day (about USD 25 a month,
  most of the demo's bill). Decisions:
  - Every deploy renders `/`, `/privacy`, `/terms` and the 404 page with the new web image, as the
    marketing host, and uploads them with Next's built files and `public/` to an Azure Static Web App on
    the free plan (`apps/web/scripts/export-site.ts`, `infra/terraform/site.tf`). Same code, no second site
    to keep in step. The export fails if a page uses a file or links to a page the copy does not have.
  - The content security policy keeps scripts strict without a nonce: each inline script is allowed by its
    sha256 hash (`contentSecurityPolicy({ scriptHashes })`), without `strict-dynamic`.
  - Sign-in links on the marketing pages go to the app host whenever `MARKETING_URL` is set; app paths on
    `usemarsa.com` redirect to the app host without the rest of the path (Static Web Apps cannot carry it).
  - The marketing analytics go straight to PostHog EU on that host (the CSP allows it there): going through
    `/ingest` on the app host would wake the app for every crawler that runs scripts. Ad blockers drop some.
  - The saved light/dark choice is applied by a small script in `<head>` on the marketing host, since the
    HTML is the same for everyone.
  - Static Web Apps is not offered in UAE North; the site holds no customer data, so it runs in East Asia: West Europe refused new Static Web Apps customers (`RequestDisallowedByAzure`, November 2026), and Hong Kong is about as far from the Gulf.
  - To reverse: point `@` (A record, `terraform output static_ip`) and `www` back at the web container,
    bind them there (DEPLOY.md history), and remove the publish step and `site.tf`.
- **B224 (2026-11-02, "Delete company" in /ops, Nawfel's request; its immediate deletion is replaced by
  B225's 7-day wait, the rest holds).** There was no way to remove a company:
  `deleteTenantData` cleared demo tenants only and the audit trigger refused a real company's rows (B18,
  B23). A pilot that ends, a test company on the live app, or a client's right to deletion need it.
  - **Where:** the company page's Danger zone (now shown for every company), operator only. The operator
    types the company's exact name, then confirms in a dialog. The canonical demo company is refused (it
    is reset, not deleted); other demo companies may be deleted.
  - **What goes:** every row the company owns (the demo reset's order), its users, its audit trail, its
    AI calls and its request log, then the company row, in one transaction that locks the company first
    (a second click finds it gone). Its waiting queue jobs are dropped. Its stored files and raw emails
    are deleted from storage after the commit, best effort (a failure is logged, `ops.tenant_file_left`).
    Signed-in users of the company lose their session at once (the session's user no longer exists).
  - **Audit lock:** migration 0032 adds one exception to the append-only trigger: a transaction that
    names a company in `marsa.delete_tenant` (transaction-local) may delete that company's audit rows and
    no other's. The deletion itself is recorded as `operator.tenant_deleted` with no tenant, the company
    id as subject and its name in the summary, so it outlives the company.
  - **Outside the tenant:** sign-in attempts by its users' emails and mail refused at its forwarding alias
    are deleted in the same transaction. An operator still "viewing as" one of its users can stop viewing
    and sign out (that audit row then names no tenant).
  - **Known limits (independent review):** files written without a `files` row (accounting and TMS export
    files under `exports/<tenant>/`, bytes stored before an ingest failed) stay in storage; storage has no
    list or prefix delete yet. Files are deleted one by one inside the request, so a request cut short
    leaves the rest unlogged. A job already running for the company is not stopped: it fails on the missing
    company and retries until its retries run out. Rows written without a tenant (some `ai_calls`,
    `error_events`, `job_events`) are kept. Fix when a client asks for deletion: a queued prefix delete.
  - **Not done:** an export of the company's data before deletion (no client has asked; add a download
    step to the card when one does).
  - To reverse: revert the commit and migration 0032 (re-create the 0020 trigger function).
- **B225 (2026-11-02, a company is never deleted by mistake: a 7-day wait the database enforces, Nawfel's
  request).** B224 deleted at once on a typed name. Nawfel wants a mistake to be impossible, and chose a
  7-day wait with the company locked out meanwhile.
  - **Delete company** (Danger zone) now only schedules: the operator types the company's name and their
    own password, then confirms. Its users cannot sign in from that moment (the auth lookup treats them as
    inactive: password, Entra, sessions, add-in tokens, password reset), its crew is held (its jobs wait,
    looked at every 10 minutes, so nothing is sent; the scheduled scans skip it), and nothing is removed.
    The page shows "Deleting after <date>" and the tenants list "Deleting". **Cancel deletion** puts it
    back as it was; held jobs then run.
  - The nightly `retention.purge` deletes each company whose 7 days have passed (B224's transaction,
    recorded as `system.tenant_deleted` without a tenant), then its stored files. One that fails is logged
    (`tenant.purge_failed`) and tried again the next night.
  - **The database holds the rule** (migration 0033; the app's role cannot change triggers, B88): the
    scheduled moment is always the database's `now()` (the app cannot backdate it); a company row can be
    deleted only if it is a demo company or was scheduled at least 7 days ago; its audit trail opens only
    for that due deletion; and a real company can never be turned into a demo company. So no bug, script
    or stray statement in the app can delete a company that was not scheduled a week earlier. The demo
    seed now creates the demo company as demo from its first row.
  - To reverse: revert the commit and migration 0033 (drop the two tenant triggers and restore 0032's
    audit function).

- **B226 (2026-11-03, a missed brief alerts once, Nawfel's request).** `brief.missed` holds from 15 minutes
  after the brief was due until local midnight, and as a critical alert it was re-sent every 30 minutes all
  day (six emails for Altys on 2026-11-03, whose brief was due while the scale-to-zero demo was asleep, B93).
  A missed brief cannot be un-missed that day, so `refireMinutesFor` now sends it once; the console still
  shows it active, and "Resolved" follows when it clears. Not changed: waking the app for scheduled jobs.
  - To reverse: drop the `brief.missed` line in `refireMinutesFor`.

- **B227 (2026-11-03, "Ask partners for fresh rates" works offline, Nawfel's request).** In the local offline
  demo the button did nothing: the Procurement Officer's `rates.draft_request` input holds a clock deadline
  ("reply by 18:21 today") and a counter (`[RR-1002]`), so no recording can ever match a person's click, and
  the job retried on "No recording" forever. `callAi` takes `fallbackWhenNotRecorded`: offline, a missing
  recording then fails like a provider error (written to `ai_calls` with its "No recording for …" message)
  instead of throwing, and the officer sends its written request (as when the AI fails). 09 §3.5's "fails
  loudly" still holds: `/ops/demo` reads those `ai_calls` too, and "Not recorded" now wins over "Done". The
  button gives way to "Asked. The Procurement Officer is drafting the requests …" and the page refreshes a
  few times so the new approval shows up. Also fixed the same day: the worker image bundled `sharp`, which
  could not find its native part on Apple Silicon (`da41a395`).
  - To reverse: drop `fallbackWhenNotRecorded` from `request-rates.ts`.

## Royal Cargo meeting (2026-11-03)

- **B228 (2026-11-03, more dangerous-goods words in code, Nawfel's approval of ROYAL-CARGO-PLAN).** Royal
  Cargo handles DG of every class, and a Dubai air desk ships perfume (class 3), batteries, aerosols and
  paint every week. The code's list (`HAZARD_WORDS` in `core/freight/request.ts`) only had UN numbers,
  lithium, DG, hazardous, flammable, IMO class, "class n", MSDS/SDS; anything else depended on the model's
  `isHazardous`. Added: hazmat, IMDG, perfume/parfum/fragrance, battery/batteries, power banks,
  e-cigarettes/vapes, aerosols, paint(s), dry ice, magnets/magnetised, (gas) cylinders, compressed gas,
  corrosive, explosives, fireworks, toxic, radioactive, "UN-1266", and Arabic phrases (مواد خطرة، بضائع
  خطرة، قابل/قابلة للاشتعال، بطاريات، بطارية، ليثيوم، عطور) without `\b`, which JavaScript does not apply to
  Arabic. A match hands the quote to a person ("Possibly hazardous: “perfume” in the request"), so a false
  match costs a person's look, a missed one a wrong quote: "battery chargers" and a customer named
  "… Perfumes" go to a person. "paintings", "painted" and "magnetic" do not match. Known limit: the text
  checked includes quoted history, so a forwarder's own signature that lists "DG, class 1–9" makes every
  reply in that thread a hand-over (true before this change for "class n"). No scenario or shadow-run
  fixture contains the new words (`shadow-run:check` unchanged, 16 drafted).
  - To reverse: drop the added alternatives from `HAZARD_WORDS`.

- **B229 (2026-11-03, the company's own domains tell sent from received in a past-emails export).** An
  export without a Sent Items folder (a flat folder of .eml, readpst's default .mbox) is told apart by the
  sender: an email from one of the company's own addresses or domains was sent by it (B205). Before a
  shadow run the company has no users or mailbox in Marsa, and `ownAddresses` read only addresses (users,
  mailboxes, forwarding senders), so the forwarding settings' allowed *domains* were ignored and every email
  of such an export counted as received. `rateMemoryRepo.ownAddresses` now also returns domains: the
  forwarding connection's `allowedSenderDomains`, a Microsoft 365 connection's `verifiedDomains`, and the
  operator's new "Company email domains" (`companyDomains` on the `mail_import` connection, set on `/ops` ›
  the company › Past emails and rate memory, audited `import.company_domains_saved`). Free-mail domains are
  refused on the form and dropped by the repository, as for forwarding (`0d1949b2`). Tests: worker
  integration (flat export, domain from forwarding and from the operator's list), tenancy cases for the new
  functions, e2e `rate-memory.spec.ts`.
  - To reverse: drop `domains` from `ownAddresses` and the /ops form.

- **B230 (2026-11-03, `pnpm export:prepare`: a .pst made ready for "Import past emails").** A .pst holds
  every folder and every year, readpst writes calendars as .ics and contacts as .vcf, the upload has no date
  filter and a 100 MB limit (B222), and a Drafts folder would be read by sender, so a quote never sent
  would count as a sold price. `pnpm export:prepare --input <readpst -e folder> [--days 90] [--until
  YYYY-MM-DD] [--include "Folder,…"] [--out <folder>] [--part-mb 95]` (`apps/worker/src/export-prepare.ts`,
  pure and unit-tested; the CLI in `scripts/export-prepare.ts`) keeps the `.eml` of Inbox and Sent Items
  (the importer's own `folderOf`, Arabic names included) and of folders named with `--include`, within the
  last N days of the newest email (or before `--until`), leaves out emails over 30 MB and undated items,
  and writes zips under the limit, oldest first so each part holds both folders of its weeks (the import
  reads each part's Sent Items senders as the company's people). It prints what it kept by folder and
  month, what it left out and why, and warns when there is no Sent Items mail. Attachments are kept whole:
  rewriting MIME to drop them would lose the rate PDFs that matter; parts carry the size instead. The
  shadow run reads every import of the company, so several parts make one report.
  - `pnpm shadow-run:check --input a.zip,b.zip` scores other files of the generated export against its
    answer key. On the fixture export as a .pst (`storage/generated/shadow-export/kanzara-cargo-30d.pst`),
    read back with `readpst -e` (libpst 0.6.76) and prepared: 58/58 precision and recall offline, the same
    16 of 32 drafted, as one zip and as four parts. readpst kept Message-ID, In-Reply-To and References on
    every email of that file. Not proven: a .pst exported from a real Exchange mailbox, whose sent items
    have no transport headers (libpst rebuilds them).
  - To reverse: delete the two files and the `export:prepare` scripts; drop `--input` from shadow-check.

- **B231 (2026-11-03, a door request priced port to port says what it leaves out).** The extraction reads
  `serviceScope` (door to door, port to door, door to port), but pricing never used it: a door-to-door
  request was quoted airport to airport, plus origin charges, plus destination charges only for DAP/DPU/DDP
  and only where the forwarder had entered them, and the reply listed only "Duties and taxes" as excluded.
  Now `doorScopeNotes` (core, `freight/quote.ts`) checks each door side the customer asked for against the
  local charges the price really adds on that side (`chargeSides`, the mode, active charges): a charge
  named for pickup, collection, delivery, trucking, haulage, transport or door counts as the door work
  ("Delivery order" does not, it is a document fee), one named for customs, clearance or declaration as the
  clearance. What is missing becomes a plain line in the quote's assumptions ("Customs clearance and
  delivery at destination are not included: this price ends at the destination airport."), so the drafted
  reply, the code-only template and a redraft all say it; the price is unchanged and no number is added
  (the number guard is untouched). Road is door to door already. Kept to drafting, not handed to a person:
  a person approves every quote anyway, and handing every door request over would stop most of an air
  desk's quotes. Partner rates (the Procurement Officer's door-delivery replies) are not affected. The demo
  recordings are unchanged: no scenario asks for a door service that a sheet prices (`demo:check` 7/7 with
  the worker rebuilt).
  - To reverse: drop `doorNotes` from `priceLane` and its use in the assumptions.

- **B232 (2026-11-03, Settings › Partners: a client's agent list for the Procurement Officer).** The
  Procurement Officer picks partners from organisations of kind `partner_agent` (02 §3.7 step 1), but only
  the demo seed made them: a real company's no-rate quotes always ended "Fewer than two partners set up
  for XX". Settings › Partners (no mockup; built from Local charges with the kit's `DataTable` on desktop
  and `MobileListItem` rows on a phone) lists them with country, what else they cover, services, the first
  email and their reply rate, and adds, changes and removes them; "Import a list" reads a spreadsheet saved
  as CSV (comma or semicolon, quoted cells, a template to download) and names each refused row with its
  line. Rights as for rate sheets and local charges (owner, sales manager; the operator ticks "As …").
  - **Stored as `selectPartners` reads it**: country on the organisation; covered countries (codes),
    regions (`gcc`, `ksa`, `east_africa`, `europe`, `india`…), services (`customs`, `door_delivery`,
    `trucking`; none = a general agent) and `preferred` as tags, other tags kept. Pure parsing and
    validation in `core/partners.ts` (country names through `Intl.DisplayNames` and the locode table,
    region words before country names so "KSA" and "India" are regions). The list reuses
    `partnerCandidates`, so what the page shows is exactly who can be asked.
  - **Names**: the same name as another partner is refused; a supplier of that name (the Accounts Payable
    Officer makes one from a partner's first invoice) becomes the partner and keeps its supplier role; a
    customer, carrier or shipper of that name is refused rather than turned into an agent. An import
    updates known partners by name and adds the rest, in one transaction. Removing archives (past requests
    and replies keep the name).
  - **Honest about the mode**: when the Procurement Officer is not `normal` the page says quotes without a
    rate go to a person instead (new companies start in draft-only, D9).
  - A refused save keeps what was typed (the action returns it; the form is keyed on it), found by the e2e.
  - The phone list is a plain group, not a labelled list: `MobileListItem` rows are links, which a
    `role="list"` may not hold (axe), and wrapping each would break the kit's row separators.
  - Tests: core table tests (`partners.test.ts`, including a row that `selectPartners` then picks), repo
    integration (`procurement.int.test.ts`) and tenancy cases, e2e `partners.spec.ts` at 1440 and 390 in
    both themes with axe, the add/edit/remove flow and the import checked against the stored tags.
  - Not done: the request still asks a door-to-door partner for "port to door" (origin pickup is not
    requested); an Excel file must be saved as CSV first (no .xlsx reader here, unlike rate sheets).
  - To reverse: remove the section from `SECTIONS`, the page folder and the three repo functions.

- **B233 (2026-11-03, independent review of B228–B232, resolutions).** A reviewer given only the spec and
  the diff, and a separate visual pass of Settings › Partners.
  - **Fixed:**
    - **Country names to retired codes** (High): `Intl.DisplayNames` also names retired and grouping codes,
      so "France" became FX, "United Kingdom" UK and "Russia" SU, and `selectPartners` (which compares with
      FR, GB, RU) never picked the partner while the page showed the right name. Retired codes, groupings
      and reservations are left out (`NOT_COUNTRIES`), common spellings mapped (UK, Great Britain, USA,
      Korea, Hong Kong, Ivory Coast, Czech Republic, Turkey, Holland…), and a test checks that every
      country shown reads back as the same code, so an edit never changes a partner's covers.
    - An import without some optional columns wiped a known partner's covers, services, preferred flag
      and language: `parsePartnersCsv` reports its columns and `importPartners` keeps the stored values for
      the others.
    - Two saves of one new name at once made two partners (and two rate requests): `savePartner` takes a
      transaction advisory lock on the tenant and normalised name.
    - A supplier made a partner kept only the partner's emails: its invoice addresses (and domains) now
      follow the partner's.
    - DG check: negated words ("non-DG", "non-hazardous cosmetics", "non toxic", "not dangerous goods") are
      skipped; "cylinder" only with a gas (a cylinder head is an auto part); quoted history and old replies
      are not read (`stripQuotedHistory`, so the forwarder's own "rates exclude DG" in a thread does not
      hand the next reply over); added powerbanks, e-cigs, eau de toilette, cologne, EDP, oud oil, body
      spray, deodorant, nail polish, lighters, hand sanitizer, Li-ion, and Arabic عطر، بخاخ، دهان، طلاء with
      the text normalised (إأآ → ا, ة → ه) so "قابلة للإشتعال" and "مواد خطره" match. The check reads only
      code's text, never an AI input: recordings unchanged.
    - Door notes: charges named "Bill of entry", "BOE", "Export documentation", "Exit certificate" and
      Arabic (تخليص، جمارك، توصيل، نقل) count; a price from rate memory, which may already have been door
      delivered, says only "… are not included unless stated otherwise".
    - CSV: a header after blank lines, "Name <address>" emails, the database's name rule for duplicates
      ("Acme Ltd" and "Acme LLC"), and a file that is not UTF-8 (Excel's plain "CSV" garbles Arabic) is
      refused with "save it as CSV UTF-8".
    - `export:prepare`: Drafts and Outbox (and المسودات، علبة الصادر) are never kept, even with `--include`
      (the importer reads "Outbox" as sent); the Date header is read from the first 64 KB; an earlier
      run's parts are removed; the window is exactly N days.
    - Screen: the table no longer runs past the card (name and email in one cell, country and covers in
      another), the services are a labelled group in the kit's field style, the form keeps its inset and
      the list is its own section, a name placeholder, "India · India" shown once, an "Edit" cue on phone
      rows.
  - **Kept, as limits:** a company name in a signature ("… Paints LLC") still hands a request to a person
    (a person's look, not a wrong price); "Tanzania, United Republic of" splits on its comma (refused
    visibly); the Arabic DG phrases are a short list; door notes still read charge names, not a structured
    flag; saving company domains creates the (hidden) upload connection before the first import; the
    importer itself still reads an "Outbox" folder as sent (B205).

- **B234 (2026-11-03, `pnpm demo:local` could not store an attachment).** Found while walking the Royal
  Cargo demo on the local stack: injecting scenario 6 (the partner's PDF rate) failed in the web app with
  `EACCES mkdir /data/files/tenants`, and scenarios 2 and 3 (attachments) and any upload would have failed
  the same way. The `files` volume is created by Docker as root, and the images run as `node`; `demo:check`
  never saw it because it runs outside Docker. The runtime image now creates `/data/files` owned by `node`
  (a new volume takes that owner), and the compose `setup` step runs as root to `chown` the volume first
  (a volume made before this keeps root otherwise). Seeded documents (the KCS-10342 X-ray pages) are
  served from the repository and were never affected. Checked by rebuilding `pnpm demo:local`, reseeding
  and running scenarios 7, 1, 10, 6 and 2 from `/ops/demo` (all Done), Q-1197's "I confirm this rate",
  Settings › Partners and the X-ray's three pages. Azure uses Blob Storage and does not write there.
  - To reverse: drop the `RUN mkdir` line and the setup's `user: root` and `chown`.

## UI polish pass (2026-11-03)

Nawfel's brief: a presentation-only polish pass so a new operations user understands every screen at once,
on the branch `ui-polish`, merged to main on 2026-11-04 as `c697d4cc`. The audit folder `ui-audit/` (AUDIT.md
with the S/D numbers cited below, capture scripts, highlights) was removed after the merge; read it with
`git show c697d4cc:ui-audit/AUDIT.md`. Its open follow-ups moved to `docs/PROGRESS.md`. Nawfel decided
(2026-11-03): consistency wins over the mockups, Home's large greeting is the one exception, every departure
from `design/` is logged here, and the header glow goes. Entries are numbered UI1… so they cannot collide
with B-numbers added on main meanwhile.

- **UI1 (2026-11-03, scale tokens and one frame for every page).** `marsa.css` had colour tokens only; every
  size was a raw value (about 1,300 spacings, 520 font sizes in 30 values, 264 weights, 203 radii), and each
  screen's mockup brought its own title size and padding, so the title sat at 10 x positions and 9 sizes.
  Now: a 2/4 px spacing scale (`--space-*`), ten type sizes (`--fs-caption` 11.5 … `--fs-hero` 56), three
  weights, five radii, two control heights (28/32, 36/44 on phones), and the page frame
  (`--page-pad-*`). A one-off script (`ui-audit/scripts/tokenise-css.py`) moved every rule outside the
  landing page onto the scale; values between steps snapped to the nearest (ties: paddings up, gaps down),
  550 weights became 500, every page title 22 px. The main panel's per-screen paddings (`tight`, `sd`,
  `crew`, `reports`, `home`: 20/32 … 52/64) are gone; split views put their headers on the same inset.
  Departures from the mockups: per-screen title sizes and paddings, Home's padding (its 34 px greeting
  stays), the large button size (36 → 32; phones 48 → 44). The landing page keeps its own values.
  - To reverse: revert the commit; the script is idempotent only on the old file.
- **UI2 (2026-11-03, no glow in the app).** The main panel's top-right radial glow and the hero glow behind
  Live, Results and Replay were decorative gradients in the app, which the design rules keep for the
  landing page. Both are flat surfaces now; `--pg-glow` is removed. Home's pixel test
  (`home-design.spec.ts`) no longer matches `design/reference` (desktop 2.7 %, phone 2.9 %); the
  reference is re-rendered only after Nawfel has seen Home before/after.
  - To reverse: restore the two gradients and the token.
- **UI3 (2026-11-03, phone tap targets, focus, wide tables).** On phones, text links and switches get a
  44 px tall hit area from a pseudo-element (nothing moves); tab focus rings are drawn inside the tab, so
  clipped list headers no longer cut them; a table wider than its box shows a soft edge on the side that
  scrolls (all tables already scroll inside `.tbl-wrap`).
  - To reverse: remove the three rules.
- **UI4 (2026-11-03, feedback while a page loads, field errors under the field).** Screens draw their own
  frame (AppScreen), so a route `loading.tsx` would blank the sidebar on every click; instead NavProgress
  (in the `/app` layout) draws a 2 px bar along the top and dims the old page once a click's screen is
  still on its way after 150 ms, from the pending-navigation store the phone tab bar already uses.
  InlineValidity cancels the browser's validation bubble and writes the same verdict under the field
  (the rules stay the fields' own: `required`, `type`, `min`…; nothing new is checked); sign-in, forgot
  and reset dropped `noValidate` to use it, so their banner is left for server errors (wrong password).
  - To reverse: remove the two components from the layouts and restore `noValidate` on the auth forms.
- **UI5 (2026-11-03, a list with no data at all shows only its empty state).** Nawfel decided: hide views,
  filters, column headers and the pager when a list has no data at all, not when a filter matches
  nothing. Shipments (`!filtered && total === 0`), Quotes (no quote in the period), Customers, Tenders,
  Inbox (All view empty) and Approvals (nothing waiting in any team). Invoices is left as it was: it counts
  only two of its four views, so "no invoice at all" is not known without a new query. `DataTable bare`
  renders the empty state alone. Home's empty-company card links to Settings › Setup ("Get set up"), with
  "Connect a mailbox" next to it; no checklist on Home.
  - To reverse: drop the `nothingYet` conditions and the `bare` prop.
- **UI6 (2026-11-03, Settings pages are titled by their name).** Every Settings sub-page's h1 was
  "Settings"; it is now the section's name under a small "Settings" eyebrow, with a line saying what the
  page is for (the generic "Change rules here…" line moved to the Settings index, which now has a visible
  header on desktop). Inner headings that repeated the new title were renamed ("What is connected",
  "Charges by port and airport", "Your partners", "Uploaded sheets"); `auth.spec`, `forwarding.spec` and
  `m5.spec` follow the new names.
  - To reverse: restore `<h1>Settings</h1>` and the four headings.
- **UI7 (2026-11-03, one look per action).** Reject and Ask customer on an approval are outlined buttons,
  not text; a destructive dialog's confirm is solid red (Reject, Deactivate, Remove, Post anyway's own
  button); row triggers (Deactivate, Remove) stay neutral and turn red only where the action happens.
  `ConfirmButton destructive` gives a quiet trigger a red confirm. The approval evidence ring (a number ↔
  its source) is kept: it is the link, not decoration. Results' biggest catches show their currency;
  their cents stay, as on the invoice pages (the audit's "AED 12,064.37" was a count-up mid-frame).
  - To reverse: the variants in workbench, ask-customer, team-forms, knowledge forms and confirm.tsx.
- **UI8 (2026-11-03, Home's design reference follows the polish).** Nawfel approved, having seen Home
  before/after: `design/screens/Main` and `PhoneHome` now use the page frame's padding (24/32/48 instead of
  52/64/44), have no glow, and their CSS is snapped to the app's scale by the same rules as UI1
  (`ui-audit/scripts/snap-mockup.py`: spacings, font sizes, weights, radii, as px). The references were
  re-rendered (`pnpm design:render --only Main,PhoneHome`); `home-design.spec.ts` passes at its unchanged
  limits (1 % desktop, 2 % phone).
  - To reverse: revert the two mockups and their four reference PNGs.
- **UI9 (2026-11-03, audit D9: New shipment asks for places before codes).** Origin before Origin code,
  Destination before Destination code (the tab order follows); placeholders read "e.g. Ningbo" so they
  no longer look filled in; Create shipment and Cancel sit right after the last field instead of in the
  side card (a row on desktop, full width on phones).
  - To reverse: swap the four labels back and move `.form-submit` into the aside.
- **UI10 (2026-11-03, audit D12: two switchers).** Tabs switch between views of the same thing (lists,
  Inbox, Notifications, every phone view bar, the phone Shipments views); chips filter a list (the
  Approvals team filter at both widths, FilterChips, and the filter menus' buttons, now pills, solid ink
  when set). Segmented controls stay only for choosing a value inside a page (X-ray boxes and view, the
  map's toggles, a crew member's mode, Replay's speed, form fields, the theme).
  - To reverse: the `seg` class on those navs and the chip/fbtn rules.
- **UI11 (2026-11-03, audit D11 + D7: one status map; links blue). Pilot, waiting for Nawfel's
  before/after check.** `STATUS_COLOUR` in `packages/ui/src/status.tsx` is the only place a status gets
  its colour; StatusDot and Badge apply it on every page. Pages pass what the state means (core's
  ChipTone): blocked → red, needs you (`accent`) and warnings → orange, done → green, on track or waiting
  on others (`info`) and not started → grey. The app's `dotTone` (which turned "needs you" blue, the old
  "orange is only the person's own count" rule) is removed. States that wait for the person's decision
  but were marked `info` now say `accent`: a customer's quote awaiting approval, an invoice line "Not in
  quote · bill to customer?", an invoice waiting for approval, a tender ready for review. Links and focus
  rings use the new `--link` token (blue, the info values), so orange is left for "needs you" and
  warnings and blue means "you can click this".
  - To reverse: map `accent` → `accent` and `info` → `info` in STATUS_COLOUR, and `--link` back to
    `--accent-text`.
- **UI12 (2026-11-03, audit D6: header action rows). Pilot on check, X-ray and invoice detail.** A
  header row shows at most three actions: one filled primary, the rest outlined, a destructive one in
  danger; the rest go into the kit's `MoreMenu` ("More actions", the shipment page's "…" is the same
  control now). Check detail: X-ray, Mark as correct, Send correction request, More (Edit request).
  Invoice detail: Post corrected total, Post anyway, Ask supplier to correct, More (Open the approval;
  on the phone it stays a button under the bar). One name for one action: "Mark as correct" replaces
  "Mark B/L as correct", "B/L is correct" and "Not a mismatch" (the dialog still names the document).
  - To reverse: restore the labels and the inline buttons.
- **UI13 (2026-11-04, Settings opens on its first section on desktop).** The sidebar's Settings link went
  to Pricing rules (the Settings mockup happens to show that page) and the company menu's "Rules and
  settings" to `/app/settings`, the phone's Settings menu, which on a desktop is a phone-width list. Both
  now open Profile, the first section, in the frame with the section list. `/app/settings` stays the
  phone's menu (More › Settings).
  - To reverse: the two hrefs in `_shell/screen.tsx` and `_shell/sidebar.tsx`.
- **UI14 (2026-11-04, `/app/settings` on a desktop opens Profile).** Nawfel: the Settings list looked like a
  phone screen on a desktop. It stays the phone's way into Settings (More › Settings, where the section
  list is hidden); from 768 px `DesktopOpensProfile` replaces it with the first section, Profile, in the
  frame with the section list, so a typed URL, a bookmark or Back never shows the phone list on a desktop
  (it is hidden there until the switch). `m12.spec` checks both widths.
  - To reverse: remove the component and its CSS rule.
- **UI15 (2026-11-04, a shipment's tabs each mean something).** Nawfel: Documents did nothing (Overview
  already showed the whole list) and Activity opened another page. Now every tab sits under the shipment's
  own header: Overview is the summary (the documents that need attention, missing or in but not checked,
  with "See all N documents →", and the latest emails with "See all N emails →"); Documents and Emails are
  the full lists; Activity (`?tab=activity`) is the note form and every event, with the shipment's
  history on top of the right column. The events come from the same `shipmentsRepo.activityPage` the
  phone's activity screen uses (`activity-view.tsx`, shared). `/activity` stays the phone's screen; on a
  desktop it opens the tab (`DesktopReplace`, also used by Settings since UI14). Every "All activity"
  link on the desktop opens the tab. Tests follow (`m2`, `shipment-documents`).
  - To reverse: drop `activity` from TABS and the overview filter; point the links back to `/activity`.
- **UI16 (2026-11-04, editing a draft happens where the draft is).** Nawfel: Edit draft sat at the top,
  the text far below, and Done editing back at the top. Now Edit draft scrolls the draft into view with
  the cursor in the message, and the editor has its own Done editing and the decision (Approve & send,
  or the page's label) right under the text on desktop; the header's buttons stay (and keep the E and A
  keys). The phone already has both in its action bar. Kit: `Textarea` takes a ref. `m4.spec` checks the
  focus and uses the editor's Done editing.
  - To reverse: remove the effect and `.ap-edit-bar` in workbench.tsx.

## Rate procurement, Disruption Watch, landing, demo prep (M15–M18, 2026-11-04)

Nawfel's brief of 2026-11-04 (Peeraj and Royal Cargo demos on Tue 10 Nov). The M9 Procurement Officer is
extended, not duplicated. Decisions B251+.

- **B251 (supplier directory and ranking).** The suppliers asked are the partner list (Settings ›
  Partners, now with a type: shipping line, airline, NVOCC, overseas agent, trucker, stored as a tag)
  plus any carrier or supplier organisation that has sent the company a price (a bought observation in
  rate memory) and has an email. `rankSuppliers` (core) scores each for the request: lane quoted before
  (rate replies and rate memory, exact lane ×3, same country ×1), coverage of the work country, the
  preferred flag, reply rate, median reply hours and how often they were cheapest; agents and truckers must
  cover the country, shipping lines, NVOCCs and airlines may be asked on a lane they never quoted (scored
  low). Each pick carries a one-line reason ("Quoted Jebel Ali → Rotterdam sea 4 times, usually replies in
  3 h"), stored on the recipient. Default count stays `procurement.partnersPerRequest` (4). A person can
  untick a supplier (as before) or add one: the job `rates.add_supplier` drafts their request and
  `addToPendingBatch` appends it to the approval's payload and original payload, so the edit check still
  holds. Not done: reusing an old thread with the supplier. A new request is a new email with `[RR-n]` in
  the subject (D28), because a reply buried in an old thread would not be found; the tone of the last email
  to that supplier is passed to the prompt instead (`styleSample`).
  - To reverse: `requestRates` back to `selectPartners` and `partnerCandidates`.
- **B252 (the offer, its evidence and the comparison).** `rates.parse_reply` v4 reads each priced line
  with a kind (freight, surcharge, origin or destination charge), its basis and its exact words, plus
  "local charges included", validity, transit, transshipment port, trucking leg, free days, conditions and
  exclusions. `checkRateReply` drops a line whose amount is not in the reply (as before), and now also
  clears a transit time or free days the reply does not show ("not stated", never a guess); a screenshot
  skips the text search like a scan. Code (`offerFromParse`, `compareOffers`) turns it into an offer,
  totals it all-in in the company currency with the FX table (its date shown), and flags: no base freight
  (crit), no local charges, a charge without a basis (counted once), validity missing, before the ready
  date (crit) or shorter than our quote validity, transit or free days not stated, routing via
  Fujairah/Khor Fakkan or with a trucking leg, emergency/war-risk/disruption surcharges by name, outliers
  (30% from the median of three or more offers, or from the lane's last bought price in rate memory), and
  a currency without a rate (crit). The recommendation is the cheapest complete offer usable on the ready
  date (faster on a tie), with a plain reason naming any cheaper incomplete one. The comparison is stored
  on the request and each reply (`all_in_minor`, `flags`, `recommendation`). A person can pick another
  offer (`rates.use_offer`): the waiting draft is withdrawn and the quote priced again; a quote already
  sent is not changed there. Replies from before B252 (and the seed's) have only price lines: each is read
  as freight, local charges included, as the agents were asked for all-in door prices. The parse input
  no longer carries the `RR-n` number (a counter), so recordings replay whatever number a reset gives.
  - To reverse: prompt v3 active, `priceFromPartnerRates` back to `compareReplies`.
- **B253 (follow-up and the second no-reply).** A silent supplier gets one follow-up (an approval, fixed
  words, no AI) `procurement.followUpAfterBusinessHours` (4) working hours after the request, on the
  company's working days and hours (`general.workingDays`, holidays). Still silent that long after the
  follow-up, they become "no reply" and the sales team is told once. Nobody is chased once the quote went to
  the customer or ended. A request closed at its deadline still follows up its silent suppliers while its
  quote is open (their late price is welcome, B256). `chaseNonRespondersAtPercent` stays in the schema so
  stored settings validate, and is no longer read.
  - To reverse: `chaseSlowPartners` back to the percentage of the deadline.
- **B254 (supervision mode).** `procurement.supervision` accepts only `copilot`: every batch is approved
  by a person. Settings shows supervised and autonomous as not available yet.
- **B255 (the pass-through clause).** `procurement.surchargeClause` (default "Carrier surcharges announced
  after the date of this quote are passed on at cost.") is added to the assumptions of every quote priced
  from a supplier offer, with the offer's exclusions and its east-coast routing, so the reply says them.
  The quote validity is never past the supplier's (`quoteValidUntil` with the offer's validity, as before).
- **B256 (late replies and "Better rate arrived").** Every supplier offer, on time or late, is written to
  rate memory as a bought observation (`partner_reply`, confidence 1 as code checked every amount against
  the reply) when it has one freight line in one unit code can name; local charges stay with the offer. A
  reply is late when its request closed or the quote already went to the customer; a reply while the draft
  waits re-prices it (as before). A late offer cheaper all-in than the one the quote used, with no blocking
  flag, while the quote is waiting or sent and still valid, sets `quotes.better_rate_response_id` and tells
  the sales team.
- **B257 (special cargo and the customer's answer).** Dangerous goods, out-of-gauge pieces and special
  equipment, reefers and project cargo ("project cargo", "breakbulk", "heavy lift", "OOG") used to go
  straight to a person. With the Procurement Officer in normal mode they now go to suppliers for a fresh
  price (the quote shows why); otherwise to a person as before. A destination or customer priced by hand
  stays with a person. DG class and packing group are read by code from the customer's words ("Class 3",
  "IMO 3", "PG II"), never by the AI, so the extraction prompt and its recordings are unchanged. For special
  cargo only, what suppliers need and the customer did not give (UN number and class for DG, ready date,
  incoterm, FCL weight, sizes for out of gauge) is asked once with the existing question approval. For
  ordinary lanes nothing extra is asked: a missing incoterm or date goes to suppliers as "to be confirmed"
  (asking every customer for an incoterm would slow the common case and change the existing flows). **The
  customer's answer now resumes the quote**: the coordinator finds a draft quote whose question went out in
  the same thread (or, on WhatsApp, the sender's one such quote in 3 days) and queues `quote.price` for the
  original request with the answer appended. Before this, the answer was ignored or priced as a new request
  without the original email. Still missing after the answer, the quote goes to a person instead of a
  second question.
- **B258 (our local charges next to the supplier's).** When the chosen offer states local charges (or says
  they are included), the company's own local charges are not added, so THC is not charged twice. Each
  offer line becomes a cost line (zero-rated, as international transport). Known limit: a forwarder that
  adds its own handling fee on top of the carrier's THC adds it by editing the draft.
- **B259 (the demo's suppliers answer by themselves).** A demo company sends nothing: its rate requests
  land in the demo outbox. Once a batch is approved and "sent", the executor's `onExecuted` hook queues
  `demo.supplier_replies` (demo companies only), which plans each supplier's answer: the scripted replies of
  scenarios 11 and 12 (`packages/fixtures/src/demo/procurement.ts`: an email, a PDF sheet and an Excel
  sheet rendered with dates relative to the demo's today, one without local charges, one via Khor Fakkan,
  a WhatsApp text the presenter pastes, one silent) or, for any other lane ("Try your own RFQ"), an offer
  code writes from the great-circle distance, 10% below to 15% above per supplier, one leaving out local
  charges and the last one silent. `demo.deliver_reply` drops each into the demo inbox at its time
  (`startAfter`), so the Operations Coordinator and the Procurement Officer read it like real mail; every
  one carries `x-marsa-simulated` and is badged "Simulated reply". Pace on /ops/demo: 1–3 minutes, fast
  (a quarter) or off (`tenants.ai_config.demoReplies`). Only partner-type organisations are simulated,
  never a carrier (the seed's real carrier names have no email, so they are never asked anyway).
  "Advance time" also runs `rates.deadline_check`, so 4 working hours later the silent supplier's
  follow-up appears. Twelve fictional suppliers are seeded with their lane history (bought prices 61–75
  days old: they rank suppliers, never price a quote), excluded from the seeded supplier invoices so the
  canonical numbers stay. The demo company asks 7 per request and drafts the quote at 5 sea offers with
  every leg priced (6 until B263 counted the freight leg only). `{{date+N}}` / `{{day+N}}` in scenario texts are filled at injection time.
  - To reverse: drop the hook, the two jobs and the scripts.
- **B260 (a job priced leg by leg).** Nawfel's addition of 2026-11-04. `neededLegs` (core) reads the legs
  our customer pays from the incoterm (the seller's for an export, the buyer's for an import) and the door
  words: origin pickup and export customs, main freight, destination clearance, destination delivery (a
  delivery only to a door). Without an incoterm: the main freight plus what the door words ask. `planLegs`
  assigns each leg: a leg in the home country uses the company's own tariff when Settings has a price for
  it (`procurement.ownTariff`, empty by default: Marsa never invents those prices), else UAE truckers or
  agents; an overseas leg goes to agents there; the main freight to shipping lines, NVOCCs or airlines and
  agents. "All-in from agent" folds the main freight and the overseas legs into one request to agents, by
  default for air and for door work abroad without an incoterm (which keeps the M9 Nairobi flow as it was);
  a person can switch it. The plan is shown on the quote and the batch approval before anything goes out,
  in words ("You need: sea freight, delivery at destination. UAE pickup and export customs from your own
  tariff."), and "Change the plan" (legs, own tariff or suppliers, all-in) withdraws the waiting batch and
  drafts it again (`rates.replan`). One rate request carries every leg (one `[RR-n]`, one approval); each
  recipient and reply has its leg. Suppliers are picked per leg, specialists first (at most 3 per side
  leg), never one supplier for two legs. Offers are compared per leg (a pickup or delivery leg is not asked
  for freight, local charges, transit or free days, and its trucking is not an east-coast detour), the best
  of each leg plus the own-tariff legs make the job total, and a leg with no price yet is flagged. The
  quote waits until every leg has a usable offer (or the deadline, when a missing leg hands it to a person:
  "No price yet for destination delivery"). Options A and B differ on the freight leg; the other legs take
  their best (or a person's pick, kept per leg).
  - Known limits: a supplier asked for two legs is asked for one; legs are not split by container size.
  - To reverse: `planLegs` returning one main leg; drop the replan job and the panel.
- **B261 (the customer never sees who our suppliers are).** The first full run drafted "Ocean freight
  (Meridian Container Line)… (Hanse Forwarding GmbH)" into the customer's reply: line labels, option labels
  and routing go into the draft. Now the supplier's name is in each cost line's basis (shown only to the
  people approving), and an option is named after a shipping line or airline only (as the trade does), else
  "Sea freight" / "Air freight" with its routing.
- **B262 (a reply without a total is not doubtful).** `checkRateReply` capped a reply's confidence at 0.5
  when the supplier wrote no total, so every such reply was read again by the smart tier (4 s became 20–90
  s in the first run). Code totals the lines, so with every kept line grounded in the reply the confidence
  is the lines' own; only a reply with neither lines nor a total stays at 0.5.
- **B263 (2026-11-05, M15 review fixes).** An independent review of the M15 diff found these, now fixed
  and tested:
  - Nothing is drafted around an approval that was approved and has not run yet (queued, or held by a
    sending limit): "Change the plan" and "Use this offer" refuse (`approvalsRepo.decidedForSubject`), so
    a batch or a quote can never go out twice. A pick is stored only after the old draft is withdrawn.
    After a replan the quote is back to "waiting for rates", not handed to a person.
  - One open rate request per quote (partial unique index `rate_requests_open_quote_uq`; migration 0037
    closes older duplicates first). A second run at once returns "already requested"; a draft younger
    than 15 minutes is never taken for a failed run.
  - A late reply is compared within its leg (a trucker against the trucker the quote used) and no longer
    moves the recommendation: the page keeps showing the offer the quote was priced from. A retried reply
    job neither withdraws the draft again nor tells sales twice. The banner clears when the quote is
    priced again.
  - "Enough offers to price" counts the freight leg's replies only (`minResponsesToProceed`), so two
    trucker replies are not a second sea quote.
  - Two replies at once: the run that priced checks for an offer that arrived meanwhile and drafts once
    more with it.
  - Counting: W/M is max(tonnes, cbm); a per-container line written for one size ("USD 1,200 per 20'")
    counts that size only (`containerSizeIn`, code-read from the supplier's words).
  - Grounding: a validity or "local charges included" the reply does not show is "not stated".
  - DG, reefer and out-of-gauge quotes priced from supplier offers show a warning check ("priced from
    supplier offers: check each accepted the cargo as described"), never "Not hazardous".
  - The scorecard compares offers within a leg, once per supplier (their last), and counts as "asked"
    only requests that went out.
  - Without a thread (WhatsApp), a new quote request from a customer is its own quote, never the answer
    to an earlier question. The simulated-reply job checks the company is a demo one.
  - Not changed (written down): a follow-up rejected by a person still counts as the chase before the
    flag (the person decided); the follow-up is in English; "Get fresh rates" on a sent quote collects
    offers but does not raise "Better rate arrived" against the old request's offer; an offer with no
    stated validity does not cap the quote's validity.
  - To reverse: each is its own small change in `request-rates.ts`, `choose.ts`, `parse-reply.ts`,
    `partner-rates.ts`, `offers.ts`, `quote-checks.ts` and the 0037 migration.
- **B264 (2026-11-05, Disruption Watch, M16).** A carrier's advisory becomes one row in `advisories`
  (email, uploaded PDF, pasted text, or seed), read once by the Shipment Controller.
  - Detection is code (`isAdvisoryEmail`): a carrier, supplier or agent writing about a change
    (surcharge, port omission or switch, suspension, free time, detention, emergency...), or anyone whose
    subject says "advisory" or "customer notice" and whose text names a change. Rate replies and quote
    requests never are. No scraping of carrier sites.
  - The AI (`advisory.extract`, fast tier) lists the items with their source lines. Code checks every
    amount against the text ("amount not stated" otherwise), places the ports (port, country first for a
    name that is both, sea region, "Kingdom of X (Port, Port)"), turns a table row's size into the basis
    ("EMS 20' Dry" → per 20'), keeps a "Dry" row for general cargo only, and makes the basis unknown when
    one surcharge "per container" has several amounts (never a sum). Proven on a real public carrier
    advisory PDF read live (ONE's Persian Gulf Emergency Surcharge of 6 March 2026, four rows by
    container type); that PDF and its recording are not committed (they are the carrier's).
  - Matching is code (`matchAdvisory`), worked out when a page is read and when drafting, so it never
    goes stale: sent quotes still valid on the item's date with an option on that carrier, shipments not
    sailed (a surcharge or suspension) or not arrived (a port or schedule change), and the latest
    supplier offers of open rate requests. A surcharge for a size the job does not have does not touch it.
    The AED impact is computed only when every applying item has an amount and a countable basis.
  - Drafting happens once per advisory (`markDrafted`), automatically after an emailed advisory that
    touches something, or by "Draft notices and revised quotes" for one added by hand or seeded:
    - a notice to each affected customer, in code's words, in their quote's thread when there is one
      (`send_email`, Shipment Controller);
    - for a sent quote, a revised child quote with each priced surcharge as a line at cost on the options
      on that carrier (sell equals cost, the margin unchanged), drafted like any quote.
    Both wait in Approvals.
  - Demo: two seeded Meridian Container Line advisories (an emergency surcharge from day +2, a Jebel Ali
    → Khor Fakkan switch with shorter free time from day +7). Two background FCL exports from Jebel Ali,
    one FCL import into it, and two of today's sent FCL quotes from Jebel Ali (Q-1185, Q-1193) are put on
    Meridian in a last pass without a random stream (`onMeridian`), so every canonical value stays.
    Scenario 13 is Meridian's war risk surcharge email arriving live.
  - Known limits: the notice is in English; an advisory's effect on a shipment's own costs (a supplier
    invoice to come) is named, not booked; WhatsApp-forwarded advisories go through "Add a carrier
    advisory".
  - To reverse: drop the `advisory.read` downstream in the coordinator and the two jobs; the table and
    pages can stay empty.
- **B265 (2026-11-05, landing page repositioned, M17).** `/` now leads with rate procurement, then quote
  drafting, Disruption Watch, then document and invoice checks (a new "What it does" section, `#work`,
  first in the header menu). Claim by claim, each checked against the code:
  - "Ask your suppliers for rates. Quote from the best one." and the lead: `requestRates` drafts one email
    per supplier per leg, `parseRateReply` reads email, PDF, Excel and pasted WhatsApp text or a
    screenshot, `compareOffers` totals all-in in the company currency, `priceFromPartnerRates` drafts the
    quote through the margin rules. Built and tested (M15).
  - "You approve the batch before anything goes out", "Only after your team approves the batch":
    `send_rate_requests` approval, sent only by the approval executor (D4).
  - "from your own mailbox, and a follow-up after four working hours": the connected Microsoft 365
    mailbox (`GraphEmailAdapter`); `procurement.followUpAfterBusinessHours` defaults to 4, on the
    company's working days. In the demo nothing leaves (demo outbox).
  - "Compared all-in, with missing charges and short validity flagged": `offerFlags`.
  - "Quote validity never past the supplier's": the quote's validity is the earliest stated supplier
    validity across the legs. An offer with no stated validity does not cap it (B263): the claim is
    about a stated validity.
  - Disruption Watch lines: B264. Detection, matching, notices and revised quotes are built and tested.
  - "Works alongside your tools. They stay as they are: Zoho Books, Excel, Your TMS": no integration is
    implied. The old FAQ's CargoWise and Logi-Sys names (other products) and "we connect it directly
    during setup" are gone, so are "hours, not weeks" (Tender Analyst) and the hero's "median first reply
    14 min" (a number not measured for a client).
  - The hero's cards stay an illustration labelled "Sample data" (fictional lane and figures from the
    demo's scenario 11 and the seeded advisories).
  - Kept unchanged, verified before: "Data stored in the UAE", "Not used for AI training", Arabic reading.
    No logos, testimonials, invented statistics or competitor names.
  - These claims are true of the deployed app only once M15 and M16 are deployed: the landing goes out
    with the same deploy.
  - To reverse: the previous copy is in git (`app/page.tsx` before this entry).
- **B266 (2026-11-05, M16 review fixes).** The independent review of the Disruption Watch diff found 14
  issues. Fixed and tested:
  - Drafting is claimed first (`markDrafted`) and released if it fails (`clearDrafted`), so the button and
    the automatic run never both draft and a retry finishes the work.
  - An open revision of the quote (from this advisory's earlier run or anything else) is never doubled,
    and the notice then promises no revised quote.
  - Dates must be real YYYY-MM-DD (else null), so "TBA" can neither break the database nor a page. The
    currency must appear in the advisory and be a 3-letter code. A scanned PDF (no text) keeps the amounts
    read from the page instead of being checked against its filename. On the last failed attempt the
    advisory says "could not be read"; "Read it again" also works for one taken for something else.
  - A surcharge the advisory raises, lowers or withdraws ("reduced from USD 300 to 150") is named, never
    priced as a new charge. A revision already carrying the surcharge is not touched by it again.
  - Narrower regions: the Upper Gulf is Kuwait and Iraq; the Red Sea is its ports (Jeddah, Aqaba,
    Djibouti, Port Sudan, Sokhna).
  - A booking without container lines is touched, its impact not known (was dropped). Reefer is read from
    the container types. Sailing and arrival days are the company's local days.
  - The timeline loads the quotes, shipments and offers once. The notice's dates read "29 Oct", and
    "arriving" replaces "sailing" for cargo already at sea.
  - Not changed (written down): direction is not modelled (an import-only surcharge also touches exports
    on that port); the revised quote's email is drafted like a first quote to the original request;
    quotes still waiting for approval are not flagged; the notice is in English; scanned attachments of an
    emailed advisory are not passed to the model (a person adds the PDF instead).
- **B267 (2026-11-05, recordings no longer keyed on attachment sizes).** The simulated supplier replies'
  PDF and Excel files are rendered with the day's dates, so their byte size changes from day to day, and
  `message.classify` (which sees each attachment's `sizeBytes`) missed its recording on another day: the
  demo check passed on 4 Nov and failed on 5 Nov. `normalizeForFixture` now drops `sizeBytes` from the key;
  the fake provider still finds the 44 older recordings under the key with sizes (`keepSizes`), then the
  legacy one, and record-missing mode checks all three before recording. Separately, a supplier's rate
  sheet in a reply to our request is no longer sent to document identification (B252: it is read with the
  reply), which saves an AI call per attachment.
  - To reverse: drop the `keepSizes` branch and re-record the classifications with attachments.
- **B268 (2026-11-05, rate requests in Arabic; reply golden set on the v4 contract).** `pnpm verify` failed
  on the eval runner: the `rates.draft_request` and `rates.parse_reply` golden cases still had the v1/v3
  inputs (no supplier type, lane mode, facts, ask, style sample, channel or `hasImage`). The generator now
  builds them as the Procurement Officer does (`rateRequestFacts` for each case's mode and leg). That
  showed a real gap: a supplier who writes in Arabic got an email that was mostly English, because the
  facts, the ask, the lane mode, the service and the deadline are code's words and were English only. Code
  now writes them in the supplier's language (`rateRequestFacts(…, language)`, `deadlineText(…, language)`,
  an Arabic leg service and code-written fallback). Values from the customer (commodity, UN number,
  container types, dates) stay as written, so the facts stay exact. English requests are unchanged byte
  for byte, so no prompt bump and every English recording (the demo's) still replays. Two reply cases
  also changed: a transit time written as a word ("يومان", "two days") was nulled by the grounding check
  because no digit was in the quote; `dayCountsIn` now reads day words (English one to fifteen, Arabic one
  to ten, with the dual), for transit and free days only, never amounts. And case 013 ("SAR 2,600 per
  truck") expects no written total: since v4 a per-unit price is a line that code totals. Both suites
  are re-recorded and pass at 100%.
  - To reverse: drop the `language` parameter (English everywhere) and `dayCountsIn`, then regenerate and
    re-record the two suites.
- **B269 (2026-11-05, offline replay on another day or time of day).** The Nightly failed on its first run
  with scenario 11 (`SCENARIO_SHIFT_DAYS=28 pnpm demo:check`): two kinds of prompt input changed with the
  demo's clock, so the recordings made at the canonical anchor (Tue 27 Oct, 09:46) were not found.
  (1) The scenario emails and supplier replies are rendered from `{{day+N}}` ("Cargo ready: Sun 29 Nov"),
  and email and document text is hashed as written (a PDF's date does not move with the demo); so is an
  ISO date inside code's own text (a rate request's cargo, "paint, ready 2026-11-01"). The fake provider
  now also tries the key with those dates moved back to the canonical day (`shiftWrittenDates`), after
  the exact, sized and legacy keys, so a fixed document still matches as written and a templated one
  matches when the demo is reset on another day. An answer found that way moves its evidence quotes and
  the values they back as well (the source moved), so "Cargo ready: Sun 29 Nov" still grounds 29 Nov;
  found by the exact key, an evidenced date stays as the document says. A supplier's rate sheet rendered
  on the reset day ("Valid until {{date+30}}") has other bytes and size, so no key with its sha (or its
  size, for recordings before B267) matches: as a last resort on a demo day other than the canonical one,
  a call takes the one recording made on a demo day whose stored input, without sizes, equals the
  date-moved input (none, or two or more, is a miss). (2) A rate request's
  deadline is clock words, four business hours after it goes out ("13:47 Dubai time today", or the
  Arabic form): a run at 15:30, on a shifted day or even a minute later missed every draft. `deadline` is
  now hashed as `{{deadline}}`; the recording keeps the words it had (`clock`), and the replay puts the
  current words where the recorded answer quotes them. A recorded answer that does not quote its deadline
  is not replayed (it would tell suppliers a stale one), so the written request goes out. The 43 recorded
  drafts with a deadline were re-keyed (their stored input re-hashed to their key first); 8 were the same
  draft recorded twice a minute apart, and the later one was kept. The 4 recorded before the `RR-n` rule
  keep their legacy key, which hashes the deadline as written as before.
  - To reverse: drop `CLOCK_FIELDS` and the `templatedKey` lookup, and re-record `rates.draft_request` at the
    canonical anchor; the Nightly's shifted runs then fail on scenarios 11 and 12 again.
- **B270 (2026-11-05, a broader landing headline).** Nawfel found "Ask your suppliers for rates. Quote from
  the best one." too narrow for the first line: it read as a one-feature tool. The hero heading is now
  "Your freight desk’s daily work, prepared for your approval." It covers every crew member and states the
  approval rule (D4) a visitor should take away first. The lead paragraph still names rate procurement
  first (B265), so M17's order stays. The Open Graph description says the same, followed by what the work
  is and "Data stored in the UAE".
  - To reverse: put the old line back in `apps/web/app/page.tsx` (heading and `openGraph.description`) and
    in the two landing e2e specs.
- **B271 (2026-11-06, per-leg supplier contacts).** Nawfel's brief: a prospect said Marsa treats a supplier as
  one email address. A supplier stays the company (an `organizations` row); its people are its `contacts`
  rows (not a new table: `messages.contact_id` and the approval recipients' `contactId` already point there,
  so one address book). Migration 0039 adds to `contacts`: `active`, `priority` (1 first), `notes`,
  `coverage` (`ContactCoverage`: modes, service legs, lanes, cargo types; an empty list means any),
  `suggested_coverage` and `added_by`; `is_primary` is the supplier's default contact. Recipients get
  `contact_id` and `routing` (the picks with their reasons, or the fallback flag), replies `contact_id`, and
  a recipient status `needs_pick`. Each supplier email became a contact named after the company (the first
  the default); `migrations/down/0039_supplier_contacts.down.sql` reverses exactly that (`pnpm --filter
  @marsa/db migrate:down 0039`), tested up → down → up on a pre-0039 copy and run on a copy of the local
  database (138 suppliers, 138 contacts, contacts identical after the reversal). The supplier's address list
  (`organizations.emails`) keeps every contact's address, so replies and inbound mail still find the company
  everywhere; the partner form's list and the contacts stay in step (a new address is an untagged contact,
  one taken off deactivates its contact, one put back reactivates it).
  - Routing (`core/freight/contacts.ts`, `routeContacts`, `routeSupplier`): for each supplier the
    Procurement Officer picks for a leg (B251, B260 unchanged), its active contacts with an email that match
    the mode, leg, lane and cargo, ranked by the most specific lane (port or airport 4, city 3, country 2,
    region 1, untagged 0; a lane tag has a side: from, to or either), then a contact covering the whole leg
    before one covering part of it (export customs only, for pickup and export customs), then priority,
    then reply rate and median reply time where known, then name. None matching: the default contact,
    flagged "Fallback: no contact tagged for this leg"; no active default either: `needs_pick`, kept out of
    the batch for a person to pick. A supplier with no contacts at all (added later by a path that adds
    none) is asked at its first address, flagged. Per supplier, "ask the top contact" or the top 2–3
    (`flags.contactsPerLeg`); several contacts get one email together. A supplier with a contact tagged for
    the leg ranks up (+3, "Has a contact for this leg") among the suppliers of that leg. Every pick carries
    its reason ("Sea LCL · Main leg · Jebel Ali · General cargo · priority 1").
  - Legs: contacts are tagged with six service legs (origin pickup, origin customs, main leg, destination
    customs, destination delivery, warehousing); the priced legs stay B260's four (the origin leg is pickup
    and export customs together). A priced leg matches a contact covering any of its service legs.
    Warehousing is a tag only: no leg plan asks for it yet. Reason: offers, own tariff, comparisons and the
    offline recordings are built on B260's legs, four days before two demos. To split the origin leg later:
    add `origin_pickup` and `origin_customs` to `LEGS`/`neededLegs`, map them in `serviceLegsOf`, and give
    the own tariff and `legService` the two keys.
  - The person stays in control: the quote's "Legs and contacts" table shows each leg's supplier, contact,
    reason, status (planned, needs a human pick, sent, awaiting after a follow-up, replied, declined, rate
    received) and rate; "Change contact" (or "Pick this contact") re-drafts that supplier's request for the
    new person in the waiting batch (`rates.change_contact`). The batch approval names each contact and why.
    When the batch is sent, each recipient's contact is the one the approved email went to (an address the
    approver typed in is the company's). Nothing is sent without the approval (D4 unchanged).
  - Replies find their recipient by the routed contact's address first; the reply records the contact who
    sent it, and each contact's reply rate and speed rank it next time.
  - To reverse: the down migration; `request-rates.ts` back to `info.emails[0]`.
- **B272 (2026-11-06, a named contact is greeted by name).** A rate request to one named person says "Dear
  Rashid Al Marri," (the AI gets `contactName`); a contact named after the company (every migrated or seeded
  mailbox) is not a person and keeps "Dear … team" and `contactName: null`, so the offline recordings of
  scenarios 11–13 still match.
- **B273 (2026-11-06, customs brokers).** A sixth supplier type, "Customs broker", asked for the legs with
  customs in them (export customs at home, import clearance abroad) beside agents and truckers. "broker",
  "customs broker" and "clearing agent" read as it in a partner CSV.
- **B274 (2026-11-06, contacts from past emails).** After an imported or received email's prices are stored,
  its sender (of a bought price) is grouped under a supplier: the organisation code linked the price to, else
  their address on file, else their company's email domain (never a free-mail one), else the company named in
  their signature (exact normalised name, one supplier only). Code never guesses beyond that. A new sender
  becomes an inactive contact with suggested tags (the modes they quoted, the main leg, their three most
  quoted ports each side); an untagged known contact gets the suggestion beside it; a tagged one is never
  second-guessed. The supplier page shows "Suggested from past emails" with Confirm, Edit (saving confirms as
  edited) and Dismiss; only a confirmed contact is asked. Senders matching no supplier are counted, not
  added.
- **B275 (2026-11-06, the demo's per-leg contacts).** Four fictional suppliers (B92): Tidewell Line Agencies
  (Jebel Ali export, import and reefer desks), Rimal Overland Transport (UAE local; UAE–KSA cross-border),
  Dunecrest Customs Brokers (export and import desks), Tuwaiq Logistics (KSA destination customs and
  delivery); Konkan Coast Agencies gains an origin desk. Every other seeded supplier has its address as an
  untagged default contact, as 0039 makes them. Q-1170 (Palm Furniture Gallery, 18 crates from Bhiwandi to
  Al Quoz, LCL, EXW, door to door) was entered by a person (so October's 386 requests stay), its RR-994
  went to Anil Deshmukh (Konkan, origin), Priya Nair (Tidewell import desk, sea) and Sameer Khan (Rimal,
  delivery) with reasons computed by `routeSupplier` from the seeded contacts; clearance is the own tariff;
  Konkan answered USD 420, the two others were followed up. RR-994 takes the place of a background open
  request (same three partners and first reply after 165 min), so the Procurement Officer's 6 open requests,
  19 partners and 2 h 40 min stay as the Crew mockup shows them. The one canonical change: Drafted 3 (the
  Quotes mockup shows 2); a quote's number from the free range below Q-1194 keeps scenarios at Q-1195+.
  - The new names sort after the first 20 suppliers alphabetically: `invoice.extract` sends the first 20 known
    suppliers, so a name among them changes scenario 2's input and misses its offline recording (a first name,
    "Barq Overland Transport", did exactly that in `demo:check`). Keep it so for any new demo supplier.
  - To reverse: drop `contactRfq` from the dataset, keep RR-994 in `backgroundRateRequests`, Drafted back to 2.
- **B276 (2026-11-06, the supplier page).** `/app/suppliers/[id]` (no mockup: built from the scorecard and
  Settings › Partners with the kit, no new styles): contacts grouped by the leg they handle (a contact in
  every group it is tagged for; untagged under "Any leg"), tag badges, default, priority, reply history;
  add, edit, deactivate, reactivate, make default; how many to ask per leg; suggestions; and a routing
  preview (from, to, mode, scope, incoterm, cargo → each planned leg and who would be asked, own-tariff
  legs and legs the supplier's type is not usually asked for said so). Rights as Settings › Partners.
  Reached from the scorecard (names link), "Not asked yet" and Settings › Partners ("Contacts").
- **B277 (2026-11-06, review of per-leg contacts).** An independent reviewer read the brief and the diff (17
  findings); a screenshot check read the quote at 1440 and 390; `demo:check` ran the scenarios offline.
  Fixed:
  - Ranking: a contact tagged for more of mode, leg and cargo ranks before the untagged company mailbox
    (after lane specificity), and between equals the default contact wins, so a supplier with several
    migrated addresses is still asked at its first one, not whichever row came first; rows read in a fixed
    order.
  - A supplier whose active contacts all take other cargo (or modes) does not do the work and is not picked
    (`declinesWork`): Tidewell's desks are general and reefer, so the DG export of scenario 11 is unchanged
    (it had joined that batch through its default and missed the recording).
  - Follow-ups, "Add reply" and the demo's simulated replies use the contact the request went to (a named
    person is greeted by name), so reply history credits the right person.
  - A supplier waiting for a pick is not offered under "Add supplier" (it is picked on the quote), and an
    approved batch keeps it listed as "Not asked: no contact fits" instead of deleting it.
  - The partner form or a CSV re-import only deactivates untagged contacts it no longer lists; a desk set up
    on the supplier page stays, and every active contact's address stays on the company's list.
  - Suggestions from past emails change nothing until confirmed (the address joins the company then); a
    dismissed one is not made again (`contacts.suggestion_dismissed_at`, migration 0040 with its down
    script), nor is a contact someone deactivated brought back.
  - The supplier page's actions only touch contacts of that supplier; the executor's contact sync checks the
    supplier too; a reactivated contact with no default left becomes the default; contact writes take the
    supplier's lock; "Change contact" checks the Procurement Officer is on.
  - A pasted address with spaces is trimmed before it is checked; "Tokyo" is a place, not "to kyo".
  - The down script keeps a migrated contact a person has since edited (as a plain contact).
  - The quote: own-tariff legs appear in "Legs and contacts" ("Not asked", with the price), a long "No price
    yet for …" wraps on a phone, "priority 1" does not break, "Shipping line · Shipping line…" says it once.
  - A document chase to a supplier (`chaseContact`) treats a contact made from the company's address
    (named after the company, made by 0039, the seed or the partner list) as the organisation's address,
    not a person: the last writer about the shipment still comes first and the draft is not addressed to
    "MSC" as a name (it had changed the chase prompt and missed scenario 6's "Advance time" recording).
  - The trucker was renamed (see B275): a new demo supplier's name must not sort into the first 20 known
    suppliers that `invoice.extract` is given.
  Known limits, not changed:
  - One supplier is asked for one leg per request (B260): a company whose desks cover two legs of the same
    job (Tuwaiq: KSA customs and delivery) gets one of them; the recipient key is (request, supplier). To
    lift it: key recipients by (request, supplier, leg) and match replies by the contact's address, then leg.
  - A change to a waiting batch ("Change contact", as "Add a supplier" since B251) is not versioned: an
    approver whose page was open before it approves the new batch, and an edit from that page restores the
    old recipient. To fix: a payload revision the approve form posts and `approveApproval` checks.
  - With "ask the top N", reply history is kept for the first contact of each request.
  - Warehousing is a tag only (B271).

## Live demo inbox: "send it anything" (2026-11-14)

- **B280 (2026-11-14, the live demo inbox).** In a meeting, people send real emails to demo@usemarsa.com from
  their phones and Marsa shows, without a refresh, what arrived and what the crew did with it.
  - **Guests, demo companies only.** /ops/demo › "Live demo inbox" › "Open the demo inbox" opens the demo
    alias to any sender for 2 hours (`DEMO_INBOX_OPEN_HOURS`), then it closes by itself; "Two more hours"
    and "Close now". `demoSenderDecision` (core, pure) decides: the client's allowlist first; then, only
    when the alias's tenant `is_demo`, the operator's extra senders, then a guest while open and under the
    hourly cap (30, `DEMO_GUEST_HOURLY_CAP`; over it the email is rejected as `guest_limit`, the operator
    alerted about once a day like `rate_limited`). A real company never takes guests, whatever its row says
    (tested). Anti-spoofing is unchanged: a guest passes the same B120/B219 authentication check as an
    allowed forwarder (a failed or missing Authentication-Results is refused and does not count against
    the cap).
  - **Kept through "Reset demo".** The open window, the extra senders, the cap and the guests' arrival times
    live in `demo_inboxes` (migration 0041, not tenant-owned, keyed by the alias), so a reset (which
    re-creates the demo company's connections) keeps them and the address keeps working; the guests' emails
    go with the tenant's data. Extra senders are addresses or company domains; a free-mail domain is
    refused (it would admit anyone). Every change is in the operator audit.
  - **Fast pickup.** While any demo inbox is open, `forwarding.sync` queues itself again 12 s after each run
    (`DEMO_INBOX_POLL_SECONDS`). The queue is stately with no singleton key, so the re-queue folds into the
    cron's run or the button's: still one reader at a time. Opening the inbox reads at once. IMAP IDLE was
    not used: a held connection for two hours on a scale-to-zero container is fragile, and 12 s is within
    "seconds". Closing simply stops the re-queue; the 2-minute cron remains.
  - **Direct emails.** An email written straight to a demo address (nothing to unwrap) is the sender's own,
    with the note "Sent straight to …, not forwarded: … is treated as a new customer to review"; the
    Pricing Officer treats an unknown sender as a new request (no customer record) as before. A forward is
    unwrapped as today, a guest's own nested forward included.
  - **"Incoming" on Live** (`/app/live?view=incoming`, a "Crew | Incoming" switch on desktop and phone): one
    card per email or WhatsApp message stored since the earlier of the real and the demo day, newest first,
    at most 30. A new crew event type `inbound` (written by `storeInbound` in the storing transaction, for
    live inbound messages that are not duplicates) shows the card the moment the email is stored; the cards
    are then re-read (`/api/live/incoming`, debounced) on every crew event. The path and the result are
    built by `@marsa/core/incoming` from stored facts only: read, classified, handed to (the crew member who
    took it, else the one its class goes to), and the result: priced draft (with the code-computed total),
    supplier requests drafted, suppliers asked, customer asked, which shipment, a rate sheet to import,
    handed to a person (with the reason), set aside (with the reason), a failed task ("Could not finish · a
    person takes over"), or still working. A card still working after 10 minutes shows as stuck, so nothing
    ends silently. A running crew task wins over an intermediate quote status (a draft before its approval).
  - **Lists that follow the stream.** Inbox, Quotes and Approvals (lists and detail pages) refresh on their
    own (`LiveRefresh`: `router.refresh()` 1.5 s after an `inbound`, task start, finish, wait or failure),
    holding off while someone types in a field or a dialog is open. Filters live in the URL, so they stay.
  - **Demo clock.** A demo email's time moves by the demo clock's gap (behind or ahead) and is never in the
    tenant's future, so an email sent now reads "now" and "Today" on the demo (Inbox rows, counts, the
    message pane). Live and Home count "today" with `todayAcrossClocks`: behind real time it is `untilReal`;
    ahead ("Advance time"), the start moves back by the gap so the crew's real-time rows still count. Other
    pages (Results, invoices) keep `untilReal`: they report periods, not "now".
  - `pnpm demo:inbox-check` seeds a scratch database (`marsa_inbox_check`; the harness refuses any other
    name), starts the real worker in-process with the in-memory mailbox (`WorkerOptions.forwardingMailbox`),
    sends one guest email and follows its card; offline from recordings (`-- --record` to record again).
  - To reverse: drop the guest branch in `forwarding-sync.ts` (the allowlist check alone), migration 0041's
    down script, the `inbound` event, the Incoming view and `LiveRefresh`.
- **B281 (2026-11-14, a rate sheet by email).** A file the Documentation Officer identifies as a rate sheet
  (`documents.doc_type = 'rate_sheet'`, Excel, CSV or PDF) queues `ratesheet.propose`: the Pricing Officer
  reads it (a saved column mapping by code, otherwise the AI's `rates.extract_observations` on that file
  alone), core normalises each price (`normaliseObservation`), and an AI-read price is kept only when its
  quote is in the sheet's own text and carries that very number (`priceBackedBySource`). Bought prices on
  resolved lanes, at or above the "accepted" confidence and still valid today, become rate rows
  (`ratesFromObservations`: one sheet per mode, at most 500 rows, validity as written or today + the rate
  memory's max age). One `import_rate_sheet` approval ("Import this rate sheet? <file>", migration 0042)
  shows the rows; approving it imports exactly those rows as active sheets with no carrier (so no other
  sheet is expired), once per file (a retried execution imports nothing twice). The next request on that
  lane is priced from them (`ratesForLane` reads active sheets). Internal only: nothing leaves the building.
  All tenants, not only the demo: an approval, never an automatic import; a pilot that does not want it
  rejects it. To reverse: remove the `ratesheet.propose` send in `documents.ts` (the approval kind can stay).
- **B282 (2026-11-14, coverage of the live demo inbox, and the review).** Forty realistic requests
  (`apps/worker/src/scripts/coverage-set.ts`: air, sea FCL and LCL, road; import, export, cross-trade; DG,
  reefer; Arabic; messy and WhatsApp-style; attachment-only; multi-route; fictional names) are sent as guests
  through the real worker with live Gemini (`pnpm --filter @marsa/worker inbox-coverage`, report in
  `docs/evals/live-inbox-coverage-2026-11-14.md`: 34 of 40 priced or sent to suppliers, none silent). What the runs found, and what changed:
  - **Pricing gaps (fixed in code):** a weight "per container" on FCL is per container (only when the
    request says so; "12 kg per carton" still asks for the piece count); UAE districts and free zones (Al
    Quoz, DIP, JAFZA, Deira, Mussafah, KIZAD, SAIF Zone…) are priced from their city's airport, port or
    truck point; a truck goes door to door, so road jobs have no separate delivery leg (it took every
    trucker and left the truck itself unpriced) and their origin leg is export customs; an exporter asking
    for a rate under FOB or FCA gets the freight quoted too (as EXW already did); the customer question names
    the mode in words, never "sea_fcl"; a "rate reply" nobody asked for (no `[RR-n]` request) has its files
    identified, so a rate sheet in it is offered for import.
  - **Seed (fictional, B92, names sorted after the first 20 suppliers per B275):** two partners each for
    Qatar (Wakrah Freight Services, Zubarah Customs & Logistics), the US (Westbrook Air Logistics, Yorkline
    Cargo USA), KSA trucking (Wadi Fatima Haulage, Yamamah Road Carriers), Pakistan (Westwharf Shipping
    Agency, Zamzama Cargo Agencies), Egypt (Zamalek Freight Agency, Wadi Nile Cargo) and South Africa
    (Umhlanga Freight Partners, Umgeni Logistics), in `PROCUREMENT_SUPPLIERS` (not invoicing suppliers, so
    seeded invoices do not change); three sheets: Blue Harbour LCL (12 lanes incl. Khalifa Port and the
    Shanghai, Ningbo and Nhava Sheva imports), Meridian FCL ex Khalifa Port (5 lanes), Hatta Ridge trucking
    (Sharjah, Abu Dhabi, KSA return loads). None is a lane of the scenarios (Jebel Ali → Rotterdam sea,
    Shanghai → Dubai air) or of the Al Fajr tender (FCL into Jebel Ali and Khalifa Port); `seed:verify`
    stays green.
  - **Robustness:** a Gemini call is given up at its deadline whatever the SDK does (`withDeadline`); reading
    and pricing run three at a time (`concurrency` in the job registry, pg-boss `localConcurrency`; sends stay
    de-duplicated per message), so a room full of guests is not served in single file.
  - **Left as designed (counted as "asked the customer", not as priced):** dangerous goods and temperature-
    controlled cargo ask once for the ready date and incoterm before suppliers are asked (B257); a request
    with no weight or no volume asks for it.
  - Two overnight runs "stalled" for 15 minutes: the Mac's maintenance sleep with the lid closed (pmset log),
    not the code. Long runs go under `caffeinate -ims`.
  - **Review (independent reviewer, 13 findings, all fixed):** the approval queue keeps the open draft when
    it refreshes (it moves to that draft's own address first, desktop only); `import_rate_sheet` needs a
    manager or the owner; AI-read rows carry only a checked price on a checked lane (origin and destination
    quotes in the sheet), never surcharges or a minimum charge, and the approval lists every row with every
    band; a part-way import is finished on retry (per file and mode; a half-made sheet is set aside); "today"
    ahead of real time adds only rows since the clock was moved (`demoClockSetAt`); a guest may send five an
    hour (`DEMO_GUEST_PER_SENDER_HOURLY`, by the database's clock) besides the alias's 30; refused emails to
    the demo address are listed on /ops/demo and forgotten by "Reset demo"; the operator's extra senders
    unwrap colleagues' forwards; Incoming lists the real day (no "408 h ago"), the desktop and phone boards
    share one request and never show an older answer; the card's open/close answer is the last action's.
  - To reverse a seed addition: remove the entries from `PROCUREMENT_SUPPLIERS` and `DEMO_RATE_SHEETS`
    (and their test counts).
  - **After the first live test (Nawfel, 2026-11-14):** an emailed truck sheet listed two prices for Jebel
    Ali → Salalah with nothing to tell them apart. The truck type is now kept as the rate's service: read
    by code from the sheet line that holds the price's own quote (`serviceFromSource`, so the AI prompt and
    its recordings are unchanged), or from the saved mapping's service column. The approval shows lanes by
    name (codes beneath), a Truck column, and "(default)" with a note when the sheet gives no end date (the
    rate memory's max age, `validToDefaulted`).
  - Also from that test: the quote's evidence bar said "Chargeable weight computed from the dimensions" for a
    truck priced per shipment with no dimensions. It now says where the weight came from (dimensions, or
    the actual weight), and is left out when every rate is per truck or per container (the weight does not
    change those prices). The rate source names the truck type. A bare weekday the model passes on as the
    ready date ("Sunday", "this Thursday") is the next such day (`weekdayDate`), not "not given"; "Sun 1
    Nov" or "next week" are unchanged (one recording holds "Sun 1 Nov", so its input stays the same).
