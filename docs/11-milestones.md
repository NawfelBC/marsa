# 11 — Milestones

Build in this order. Where this document and `docs/DECISIONS.md` differ, DECISIONS.md wins. Do not start a milestone until the previous one passes its **gate**. Each milestone ends with the review ritual in `10-testing.md` and an entry in `docs/PROGRESS.md`.

Every milestone's gate includes these standing requirements, which are not repeated below:

- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm build` and the relevant `pnpm e2e` specs all pass locally and in CI.
- New domain logic has unit tests, new pipelines have integration tests with the fake AI provider, new screens have Playwright tests at 1440 and 390 widths.
- Screens match the mockups in `design/` (compare side by side; keep a screenshot of each new screen in `docs/screenshots/` for the record).
- No hard-coded demo numbers in UI code; everything comes from the database.
- Logs, traceIds, audit entries and ai_calls are produced for the new flows and visible in the operator console (once it exists).
- An independent reviewer subagent has reviewed the milestone diff against the spec, and its findings are fixed or written down as accepted with reasons.
- `docs/PROGRESS.md` updated: what was built, what was verified and how, known limitations, next steps.

---

## M0 — Foundation and tooling

**Scope**
- Monorepo per `04-architecture.md §3`: pnpm, Turborepo, shared tsconfig/eslint/prettier, dependency rules between packages.
- `docker-compose.yml` (postgres+pgvector, mailpit), `.env.example`, zod env loader that fails fast.
- `apps/web` Next.js skeleton with the CSS kit loaded, fonts (Geist, Geist Mono via `next/font`), a `/dev/kit` page (dev-only) showing every `packages/ui` component in all variants.
- `packages/ui`: implement the full component catalogue from `08-design-system.md` (buttons, chips, tiles, cards, rows, tables, fields, timeline, toggles, segmented control, tabs, stats, progress, inputs, app top bar + pill nav, mobile top bar + tab bar + action bar, empty/loading/error states).
- `apps/worker` skeleton connected to pg-boss with a heartbeat job.
- Logging (pino + traceId AsyncLocalStorage helpers) in a shared place.
- GitHub Actions CI running all checks; Playwright installed with desktop and mobile projects.
- `docs/PROGRESS.md`, `docs/DECISIONS.md` created.

**Gate:** `docker compose up` + `pnpm dev` runs web and worker; `/dev/kit` renders every component and visually matches the kit at both widths; CI green.

## M1 — Data model, tenancy, auth, audit

**Scope**
- Drizzle schema for all tables in `05-data-model.md` (create all now, even if used later), migrations, `sequences` helper, money/weight types, enums from `packages/core`.
- Tenant-scoped repository helpers (`TenantContext` required), cross-tenant protection.
- Auth.js: email/password login (`/login` page in the kit), JWT sessions with per-request user check (D23), roles, approval limit helpers, Microsoft Entra provider wired but optional by env.
- Audit log writer and `withAudit` helper; operator impersonation (audit + banner).
- `internalNotify` + `SystemMailer` (Mailpit in dev, fake in tests) (D4, D5); team invites and password reset emails; Settings › Team (basic).
- RulesSchema (from `02-features.md`) with defaults, stored in `tenants.settings`.
- Seed v1: operator user, Kanzara Cargo Services tenant, users, organizations, a handful of shipments (full seed comes in M10).

**Gate:** login, invite and password reset work for each role; tenant isolation integration suite passes (two tenants, every repo function); audit entries written for login, settings change, impersonation.

## M2 — App shell and read-only core screens

**Scope**
- Authenticated layout: desktop top bar with pill nav and counts, search box (wired in M12), notifications bell, settings, avatar menu; mobile shell with top bar, tab bar (Home, Approvals, Shipments, Invoices, More) and `/app/more`.
- Mission Control, Shipments list, Shipment detail rendering from the database (metrics computed by real queries per the metric definitions in `02-features.md`; empty states when no data).
- Responsive layouts matching both desktop and mobile mockups; same routes.
- Authenticated file route `/api/files/[id]` with storage adapter (local driver).
- **Seed v2 — canonical fixed points:** insert directly (without pipelines) every fixed point listed in `09-demo.md` §1.5 that these screens show (today's metrics, the 7 pending approvals incl. Q-1194, KCS-10318/10342/10377/10291 and their timelines, flagged invoices). Later milestones replace direct inserts with pipeline-produced data where possible; the seed keeps growing until M10.

**Gate:** with seed v2 the three screens match the mockups (layout and the fixed-point numbers) at 1440 and 390; empty-tenant versions show proper empty states; Playwright navigation tests pass on both viewports.

## M3 — AI layer and Operator Console foundation

**Scope**
- `packages/ai`: `LlmProvider` interface, `GeminiProvider` (API key), `FakeLlmProvider` with fixture record/replay, tier config, `callAi()` pipeline (prompt registry, memory injection hook, retries, schema validation + one repair attempt, cost, `ai_calls` logging), budget guard.
- `/ops` console v1: overview, AI calls explorer with detail and replay (other prompt version/model, side-by-side diff), jobs (queued/failed, retry), trace view (`/ops/traces/[traceId]`), errors list (`error_events`), audit explorer, `request_log`, worker heartbeats, `ops.alerts_check` with alerts via `internalNotify`. `/ops/quality` is created here and filled as crew members arrive.
- `pnpm eval` runner skeleton writing `eval_runs`/`eval_results` and a markdown report.
- A smoke prompt (`message.classify`) end to end with both providers.

**Gate:** a real Gemini call and a fake call both appear in the AI calls explorer with full detail; replay works; retry/backoff tested with MSW (429, 500, timeout, malformed JSON); offline mode works with the network disabled.

## M4 — Approvals engine and outbound channels

**Scope**
- Approvals: creation API for crew members, queue page `/app/approvals` and detail `/app/approvals/[id]` exactly as the mockup (evidence panel, checks, draft editor), approve / edit-then-approve / reject with reason, approval limits by role and amount, expiry job, keyboard shortcuts, mobile review screen with sticky action bar.
- Approval executor job (the only place that sends or posts), idempotency, retries, failure state and operator alert.
- Adapters: `email/demo` (+ Mailpit forwarding in dev), `email/graph` send/reply (behind config), `whatsapp/simulator`, `whatsapp/cloud` send, `/ops/demo` outbox view.
- Crew modes: `off`, `draft_only` (approve = "copied", nothing sent), `normal`.
- In-app notifications (bell) created for approvals assigned to a user's role/department, failures and mentions.
- Memory capture: an edited approval creates a `memory_items` example (diff of original vs final payload) with the prompt key; rules can be added manually from the crew page later.
- Test proving no adapter `send*/post*` is reachable outside the executor.

**Gate:** create a test approval → approve → message appears in the outbox (demo) or Mailpit; edit → memory item created; reject → reason stored; double-click approve sends once; manager limit enforced server-side.

## M5 — Inbound email and the Operations Coordinator

**Scope**
- Mail ingestion: `email/demo` inbox + `email/graph` (OAuth connect flow in settings, delta sync + webhook subscription with renewal via `graph.subscriptions_renew`), attachments to storage, sanitised HTML. `email/gmail` adapter implemented behind config (contract-tested with MSW).
- Operations Coordinator pipeline: deterministic reference matching (container ISO 6346 with check digit, AWB mod-7, B/L, booking, our refs, thread), AI classification and AI link fallback with confidence threshold, `needs_review` routing, organization/contact matching, shipment timeline events.
- Shipment detail shows linked emails; a "needs review" list for unlinked messages with manual link (manual links become memory examples).

**Gate:** golden set of ≥100 synthetic emails (from `packages/fixtures`) classified and linked at ≥95% accuracy with Gemini (`pnpm eval`), 100% deterministic tests for reference parsers; re-delivered webhooks never duplicate messages.

## M6 — Documentation Officer and document cross-check

**Scope**
- Document type identification and page-range splitting for multi-document PDFs; extraction per document type with evidence; Arabic documents.
- Cross-check engine in `packages/core` (fields and tolerances from rules), `checks` rows, mismatch approval (`resolve_mismatch`) with options (request amendment email draft, accept difference, mark corrected).
- Document check screen `/app/checks/[id]` per the mockup (side-by-side values per document, highlights on the PDF viewer, resolution actions); mobile version.
- Document requirements generated per shipment from country pack templates; status updates when documents arrive.

**Gate:** extraction eval meets `10-testing.md` §4 (critical fields — weights, pieces, container numbers, parties — ≥98%) over the golden documents incl. one Arabic invoice, one scanned/rotated page and one multi-document PDF; KCS-10342 scenario reproduces the 18,400 vs 18,040 kg mismatch from real generated PDFs.

## M7 — Accounts Payable Officer and Invoices

**Scope**
- Supplier invoice extraction (header, lines, totals, VAT, TRN, currency), checks (arithmetic, VAT per line category, TRN format, duplicates, currency, expected cost vs quote/rates/shipment), status flow, `post_supplier_invoice` approval.
- Invoices list and detail per mockup (INV-20931 shows the AED 2,150 gap evidence), mobile version.
- Accounting adapters: `accounting/zoho` (sandbox: vendors, bills, credit notes, customer invoices) and `accounting/export` (CSV/Excel), posting through the executor; daily batch approval for clean invoices (`invoices.batch_ready`, D8).
- TMS adapters: `tms/export` (CSV/Excel + CargoWise-style XML sample) and `tms/mock`; "Open in TMS" link when `tms_ref` exists.

**Gate:** invoice eval meets `10-testing.md` §4 (critical fields incl. totals/VAT/TRN ≥98%); INV-20931 and Desert Logistics INV-5521 scenarios flagged correctly from generated PDFs; posting to Zoho sandbox works when credentials are present and export works always.

## M8 — Shipment Controller, Chief of Staff, Reports

**Scope**
- Requirements scan, chase drafting (email or WhatsApp, in the recipient's language), chase cadence limits, timeline entries.
- Morning brief: metrics from code, approved WhatsApp template with single-line variables (D25) via simulator/cloud, sent through `internalNotify`; owner reply handling with the YES confirmation step (D6); brief history; `metrics.rollup` nightly.
- Weekly/monthly report generation in English and Arabic (D30) and `/app/reports` + `/app/reports/[period]` per mockup (week 43 numbers reproduce from seed), daily `metric_snapshots`.
- WhatsApp phone simulator page `/ops/demo/whatsapp` (matches the Owner brief mockup).

**Gate:** brief at the configured local time (tested with a fake clock), content numbers equal the Mission Control numbers for the same day; owner "approve the Al Majid quote" reply approves Q-1194 only after confirmation and only within the owner's limit.

## M9 — Pricing Officer and Procurement Officer

**Scope**
- Rate sheet import: upload Excel, column mapping UI with saved templates per carrier format, validation report, `rates` rows; local charges and margin rules screens in settings.
- Pricing engine in `packages/core`: chargeable weight, rate lookup with weight breaks/minimums/validity, surcharges, local charges, margin rules and floor, VAT categories, multiple options; fully unit-tested with table tests incl. the Q-1194 numbers.
- Pricing Officer pipeline: extract request with evidence → price → checks (rate validity, hazardous, margin floor) → draft reply in the customer's language → `send_quote` approval; `first_reply_seconds` measured.
- Quotes list and detail per mockup; Approvals quote detail exactly as the Approvals mockup.
- Procurement Officer: when no rate exists → choose partners for the lane → draft rate requests → after approval send → parse replies → compare → feed best into the quote.

**Gate:** live scenario "new Al Majid request" produces the Q-1194 draft (AED 6,692 / 5,816 with the seeded rates) in under 60 seconds with Gemini; quote extraction eval ≥95% overall, ≥98% on weights/dimensions; a request on an unrated lane triggers procurement and later completes the quote from parsed replies.

## M10 — Sales Coordinator, Customer Service Officer, full demo seed

**Scope**
- Follow-up scan and drafts, won/lost recording with reasons, dormant customer detection and check-in drafts.
- Customer Service Officer on WhatsApp: shipment status from our data, document requests, FAQ, handover to staff with a clear message; every reply is an approval by default, with operator-locked policies `concierge.autoReplyStatus` and `concierge.instantPrices` (off and locked in v1, D7); conversation view for staff.
- Customers screen `/app/customers` and `/app/customers/[id]` (light, built in the kit).
- Full deterministic demo seed per `09-demo.md` (volumes, documents generated from fixtures, rate sheets, history over ~90 days, date anchor shifting).

**Gate:** all mockup screens show data consistent with `09-demo.md` after a fresh seed; concierge refuses out-of-scope questions and hands over; follow-up timing respects working days and tenant timezone.

## M11 — Cost Controller, Credit Controller, Tender Analyst, Knowledge Officer

**Scope**
- Cost Controller: shipment financials, unbilled costs and margin floor checks before closing, `bill_unbilled_cost` approval.
- Credit Controller: overdue scan from customer invoices, reminder cadence with tone escalation, statement PDF attachment, escalation to staff.
- Tender Analyst: Excel upload → AI column mapping (reviewed by user) → location normalisation → pricing per lane via the pricing engine → gaps to Procurement → output Excel in the customer's original format; `/app/tenders` screens (designed in the kit).
- Memory rule proposals: nightly `memory.detect_patterns` → `memory.propose_rule` → confirmation by manager/operator (D20).
- Knowledge Officer: knowledge sources upload (`knowledge.ingest`, OCR via `document.ocr_text`), chunking + embeddings, `/app/ask` chat with citations and "I don't know" behaviour, question log with helpful/not helpful.

**Gate:** 150-lane demo tender priced with gaps flagged and the output file opens correctly in Excel; knowledge answers cite sources and refuse when not grounded (eval set incl. unanswerable questions); reminders never sent to customers marked as disputed.

## M12 — Crew pages, Settings, Search, Outlook add-in, Landing page, mobile polish

**Scope**
- Crew list and crew member pages per mockups (stats, rules, what it learned, activity, mode switch).
- All Settings sections per `02-features.md`, incl. onboarding checklist and connections.
- Global search (Ctrl/Cmd K) across shipments, quotes, invoices, organizations, messages.
- Outlook add-in: manifest, task pane at `/addin/outlook` per the mockup (reads the open email via Office.js, shows classification, linked shipment and draft; approve / insert into reply), sideload instructions in `docs/OUTLOOK_ADDIN.md`.
- Landing page `/` per both landing mockups (copy fix about data location), contact links configurable.
- PWA manifest and icons; mobile polish pass on every screen at 390 and 360 widths.

**Gate:** every screen in `design/README.md` implemented and matched at both widths (visual comparison screenshots stored); add-in sideloaded in Outlook on the web against the demo tenant works; Lighthouse PWA installable; axe shows no serious accessibility violations.

## M13 — Demo hardening, security, deployment, final QA

**Scope**
- `/ops/demo` controls complete: reset, date shift, every scenario in `09-demo.md`, live vs offline mode toggle, fixtures recorded for all scenarios.
- Performance pass (budgets in `10-testing.md`), N+1 query check, indexes.
- Security pass: authz matrix test for every route and action, file route access, webhook signatures, CSP, secrets, rate limits, dependency audit.
- Terraform for Azure UAE North, GitHub Actions deploy, migrations job, `docs/DEPLOY.md`, deployed demo environment.
- Full E2E suite, full eval run with live Gemini (report committed), final review by an independent reviewer subagent over the whole product against `02-features.md`.
- Run the 20-minute demo script from `09-demo.md` end to end three times (live mode) and once fully offline, on desktop and on a phone, and record any glitch as a bug to fix.

**Gate (final):** everything above passes; `docs/PROGRESS.md` contains a final verification report; known limitations listed honestly; the demo can be given without touching a terminal.

## M14 — Rate memory, history import and the shadow run

**Scope**
- History import: `mail.backfill` reads Inbox and Sent Items of a connected mailbox for `pricing.rateMemory.backfillDays` (default 90, max 365) through the Graph and Gmail adapters, with the live sync's cursor and idempotency discipline; "Import past emails" (a .zip of .eml files, or an .mbox) in Settings › Connections and on the /ops tenant page; `messages.source` (`live` | `history` | `upload`); an `imports` table with progress; onboarding step "Past emails imported (90 days)".
- Imported history never triggers crew actions: it is classified, its attachments read, and its prices extracted into rate memory, nothing else.
- Rate observations: `rate_observations`, job `rates.observe`, prompt `rates.extract_observations` (evidence spans and per-field confidence), code normalises places, keeps the original currency, deduplicates, and keeps low-confidence items visible but unused. Attached rate sheets go through the rate-sheet import when a mapping template matches.
- Pricing Officer: rate memory as a second source in step 6 (bought observations as cost, same lane, confident, fresh, not expired), context lines in the approval evidence when a sheet rate exists, and a priced draft from memory instead of `needs_rates` with a banner and a server-enforced "I confirm this rate"; confirming writes a `rates` row into the system sheet "Rate memory (confirmed)", rejecting as "wrong rate" dismisses the observation; a dry-run mode that writes nothing.
- Screens (built in the kit, no mockup): Rates › Rate memory tab, the Pricing Officer's "What it learned" line, the approval banner and checkbox, /ops imports, "Re-run extraction" and "Shadow run".
- Shadow run: `pnpm shadow-run` (and /ops) imports a forwarder's export, observes rates, prices every historical request in dry run and renders one PDF (rate book, what Marsa would have quoted, summary); `pnpm fixtures:export` generates a deterministic 30-day Kanzara Cargo export (.zip of .eml in Inbox/Sent Items, .mbox, answer key); `pnpm shadow-run:check` scores the extraction against the answer key.

**Gate:** `pnpm lint typecheck test test:integration build e2e demo:check seed:verify shadow-run:check` all green (shadow-run:check at ≥ 90% precision and ≥ 80% recall per 10-testing); `pnpm fixtures:export` then `pnpm shadow-run` on the generated zip produces a PDF offline in under 5 minutes; a historical quote request creates no quote, approval, task, notification or memory proposal (tested); approving a memory-priced quote without the confirmation is refused by the server (tested); the review ritual is done, including the independent reviewer subagent.

---

The milestones below come from Nawfel's brief of 2026-11-04 (two Dubai forwarders, demos on Tue 10 Nov 2026):
the slow part of a quote is getting buy rates from the forwarder's own carriers, NVOCCs, agents and truckers.
They extend the M9 Procurement Officer (02 §3.7) instead of building a second one. Decisions B251+.

## M15 — Rate procurement (Procurement Officer, second version)

**Scope** (02 §3.7, as extended by B251+)
- **Trigger.** The Pricing Officer asks for fresh rates when no rate sheet or rate memory price fits, when
  the rates expired, and for special cargo (dangerous goods, out of gauge, reefer, project cargo), which
  used to go straight to a person. "Get fresh rates" on any open quote. When suppliers would need details
  the customer did not give (DG class and UN number, weight, dimensions, incoterm, ready date), a short
  question to the customer comes first; the customer's answer in the thread resumes the same quote (today
  it is ignored or priced as a new request).
- **Supplier directory.** Partners, carriers, NVOCCs and truckers (`supplierType` on Settings › Partners),
  with the lanes and modes each has quoted (rate replies and rate memory). Ranked in code for each request
  by lane and mode match, past price competitiveness, reply speed and reply rate; 3–5 by default, each with
  a one-line reason. People add or remove suppliers before sending.
- **Requests.** One email per supplier (prompt `rates.draft_request` v2): lane, mode, cargo, packages,
  weight, volume, dimensions, DG class + UN number + packing group, incoterm, ready date, and an all-in ask
  (base freight, each surcharge named, local charges, currency, validity, transit time, routing and
  transshipment port, free days). In the style of the last email to that supplier. No AI signature.
- **Approval.** One `send_rate_requests` screen for the batch: approve all, edit one, remove one, add one.
  Settings › Pricing: supervision mode (co-pilot on; supervised and autonomous shown, not available).
- **Tracking and follow-up.** Sent → replied / partial / declined / no reply. A follow-up is drafted
  after `procurement.followUpAfterBusinessHours` (4) on the company's working days and hours; still
  nothing after the follow-up → flagged for a person. Demo companies never send (the demo outbox).
- **Reading replies.** Email body, PDF, Excel and an "Add reply" box (pasted WhatsApp text or a
  screenshot). Prompt `rates.parse_reply` v4 returns a normalised offer: base freight, each surcharge
  (name, amount, basis), local charges, currency, validity, transit time, routing (transshipment port,
  trucking leg), free days, conditions, exclusions; every number with its source text, "not stated" when
  absent. Code converts and checks.
- **Comparison.** All-in totals in AED with the company's FX table and its date; flags for missing items,
  validity shorter than the quote needs, east-coast routing with a trucking leg, emergency / war-risk /
  disruption surcharges, and outliers (against the other offers and rate memory). A recommendation with a
  plain reason; a person can pick another, which re-prices the quote.
- **Hand-over.** The Pricing Officer prices from the chosen offer with the margin rules: quote validity
  never past the supplier's validity, and a configurable pass-through clause for carrier surcharges.
- **Capture.** Late replies are read and stored in rate memory; a cheaper late reply on an open quote shows
  "Better rate arrived". Supplier scorecard (`/app/suppliers`): reply rate, median reply time, how often
  cheapest, how often chosen.
- **Demo.** 12 fictional suppliers; scenario 11 (DG sea export, 2 × 20′ paint UN1263 Jebel Ali →
  Rotterdam, seven suppliers, replies spread over 1–3 minutes at the demo speed: clean email, PDF sheet,
  Excel, pasted WhatsApp, no local charges, Khor Fakkan with trucking, one silent → follow-up); scenario
  12 (air import Shanghai → Dubai, three suppliers); "Try your own RFQ" with code-written replies badged
  "Simulated reply".
- **Live path.** One integration test on a non-demo company drives the whole loop through the real entry
  points (inbound mail → coordinator → pricing → procurement → executor → supplier reply → parse → compare
  → quote approval → follow-up job), so a live company runs it unattended.

**Gate:** the standing checks; parse fixtures (email, PDF, Excel, WhatsApp text, "not stated" cases) pass
against the fake provider and live evals; e2e for scenarios 11 and 12 at 1440 and 390; the live-path
integration test; `TZ=UTC demo:check` with the new scenarios offline; review ritual done.

## M16 — Disruption Watch (thin)

**Scope**
- Carrier advisories detected in the inbox by code (a carrier or known carrier domain, advisory words),
  plus an uploaded PDF or pasted text on `/app/advisories`. No scraping.
- Prompt `advisory.extract`: carrier, advisory and effective dates, affected ports, lanes and cargo, and
  items (surcharge new or changed with amount and basis, port of discharge change, booking suspension,
  free-time change, schedule change), each with its source line; "amount not stated" when absent.
- Matching in code against open quotes, active shipments and open supplier offers (M15); an impact card
  ("3 open quotes, 2 shipments, 1 supplier offer") with a reason per item and the AED impact where code can
  compute it. Per affected customer a drafted notice, and for open quotes a revised quote, both approvals.
- Advisories timeline `/app/advisories` and detail. Two seeded fictional advisories that hit demo quotes
  and shipments.

**Gate:** standing checks; matcher table tests; e2e of the seeded advisory and of a pasted advisory at
1440 and 390; a real public advisory PDF read live (recorded for offline).

## M17 — Landing page repositioned

**Scope:** `/` leads with rate procurement, then quote drafting, then Disruption Watch, then document and
invoice checks; "Works alongside your tools" (Zoho Books, Excel, your TMS stay as they are; no integration
claimed that does not exist). Every claim checked against the code; no logos, testimonials, invented stats
or competitor names; trust claims only where already verified.

**Gate:** landing e2e and axe at 1440 and 390 in both themes; a claim-by-claim check written in DECISIONS.

## M18 — Demo prep for 10 Nov

**Scope:** `docs/demo-script-rate-procurement.md` (5–7 minutes, with the three questions to ask first);
one end-to-end run of scenarios 11 and 12 on the deployed demo (after Nawfel says yes to the deploy), fixes.

**Gate:** the script walked on the local stack and on the deployed demo; DONE.md and DECISIONS.md updated.
