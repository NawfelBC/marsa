# 10 — Testing strategy and quality gates

> Where this document and docs/DECISIONS.md differ, DECISIONS.md wins.

The goal is a product that can be demoed to a forwarder owner without surprises and then run for real clients without hidden bugs. Testing is not a phase at the end: every milestone ends with the gates in §8, and nothing is "done" until they pass.

## 1. Principles

1. **Deterministic by default.** All automated tests run without network access: AI via `FakeLlmProvider`, HTTP APIs via MSW, files from `packages/fixtures`. Real Gemini is only used in evals (§4), never in CI-blocking tests.
2. **Test the money and the rules hardest.** Anything that computes a price, a weight, a tax amount, a total, a pass/fail check or a permission is pure code in `packages/core` and has exhaustive table-driven tests plus property-based tests.
3. **Every bug gets a test first.** Reproduce with a failing test, then fix.
4. **Test through the same entry points as production.** Integration tests enqueue the same jobs and call the same adapters (demo/fake implementations) as the real app. E2E tests click through the real UI against a seeded database.
5. **The demo is a test.** `pnpm seed:verify` (canonical values from `09-demo.md`) and the scenario suite run in CI. Demo commands used across the docs: `pnpm seed:verify`, `pnpm demo:reset`, `pnpm demo:check`, `pnpm demo:screenshots`, `pnpm demo:local`, `pnpm fixtures:record`.

## 2. Test pyramid and tooling

| Layer | Tool | Scope | Runs |
|---|---|---|---|
| Unit | Vitest (+ `fast-check` for properties) | `packages/core` (pure), small pure helpers elsewhere | every commit, < 30 s |
| Integration | Vitest + test Postgres (docker compose service `postgres-test` or Testcontainers) + `FakeLlmProvider` + MSW | repositories, server actions, job handlers, crew pipelines, adapters | every commit, < 5 min |
| Contract | Vitest + MSW with recorded real API responses | each adapter vs the remote API shape (Graph, Gmail, Meta, Zoho, Gemini SDK) | every commit |
| E2E | Playwright (Chromium; WebKit for mobile smoke) | user flows on a seeded demo database, desktop 1440×900 and mobile 390×844 | every PR, < 15 min (sharded) |
| Accessibility | `@axe-core/playwright` inside E2E | every main page at both viewports | every PR |
| Visual regression | Playwright screenshots vs baselines (initially from `design/png`) | key screens at 1440 and 390 | every PR |
| Performance | Playwright + server timing + a small k6/autocannon script | budgets in §6 | nightly + before release |
| AI evals | `pnpm eval` (custom runner) with real Gemini | golden sets per prompt | on demand, nightly when prompts change, before switching an active prompt version |

Test database: migrations applied once per run; each integration test runs inside a transaction rolled back at the end, or uses a unique tenant created per test (preferred for job-based tests, since jobs commit). A `createTestTenant({ package, crew, settings })` factory and entity factories (`makeShipment`, `makeQuote`, `makeSupplierInvoice`, …) live in `packages/db/test/factories.ts`.

## 3. What to test, per layer

### 3.1 Unit tests (`packages/core`)

Table-driven (`it.each`) with explicit expected values; property tests where an invariant exists.

| Area | Must cover | Properties (fast-check) |
|---|---|---|
| Chargeable weight | Air: max(actual, Σ L×W×H×qty / 6000); express divisor 5000 if configured; sea LCL W/M (1 cbm = 1,000 kg); road per tenant config; rounding (air: up to next 0.5 kg or 1 kg per tenant setting); zero/negative/missing dimensions rejected; mixed units (inches, mm, m) normalised; the Q-1194 case = 480 | chargeable ≥ actual; scaling all dimensions up never lowers chargeable weight |
| Pricing engine | weight-break selection (boundaries exactly at a break: 45, 100, 300, 500, 1000 kg — "+45" means ≥ 45), minimum charge applied, per-unit bases (kg, cbm, W/M, per container 20/40/40HC, per shipment), surcharges (per kg, percent of freight, fixed), local charges by location/direction, currency conversion with a dated rate, margin rules priority (lane > customer > mode > default), markup vs floor, rounding per D1 (sell lines in fils, option total rounded to the nearest `roundSellTo` = AED 1, half up, difference absorbed into the base freight line; table cases: 5,816.28 → 5,816, 6,691.80 → 6,692, x.50 → up, x.49 → down; never rounds up blindly), break-point rule with the exact Q-1194 rate rows from `09-demo.md` §1.5 (the +500 break must not win at 480 kg), multiple options sorted per customer rule, expired rates excluded by tenant-local date, Q-1194 reproduces costs 5,870 / 5,102 → prices 6,692 / 5,816 and margins 822 / 714 exactly; `markup_percent` vs `gross_margin_percent` (D2) both tested | price ≥ cost × (1 + floor) unless flagged; total = Σ lines exactly (after absorbing the rounding difference); |rounded total − unrounded total| ≤ 0.5 unit; result independent of rate row order |
| Money | minor-unit arithmetic, VAT per line vs on total (rounding differences ≤ 1 fil flagged as tolerance), currency formatting `AED 5,816`, `AED 5,478.50`, `USD 1,240.00`, negative amounts, very large amounts | (a + b) − b = a; formatting round-trips through parse |
| VAT (UAE country pack) | 5% standard; zero-rated international transport; exempt/out of scope categories; VAT amount check tolerance; TRN format (15 digits, starts with "100"); TRN required on UAE tax invoices above threshold settings | |
| Invoice checks | totals vs lines (exact and within tolerance AED 50 or 2%, whichever the settings say), the INV-20931 case (gap 2,150.00), duplicate detection (same supplier + same number; same supplier + same amount + date within 7 days + similar number like 77310/77318), currency mismatch with the shipment, above quoted cost (per line and total, tolerance), unbilled cost detection | checks are pure: same input → same output |
| Document cross-checks | per-field comparison rules: weights within tolerance (default 0.5% or 5 kg, configurable), swapped-digit detection message ("Digits swapped" when the two values are digit permutations), names fuzzy match (case, punctuation, LLC/L.L.C, Pvt Ltd/Private Limited), container numbers normalised (spaces, dashes), description similarity ("galvanised" extra word = match), absent value on one document = not a mismatch, HS code prefix matching (6 vs 8 digits) | symmetric: compare(A,B) = compare(B,A) |
| Reference parsing | ISO 6346 container numbers (owner code + U/J/Z, 6 digits, check digit; **valid:** MSKU4821930 and MSCU6612083 (the demo containers, D27); **invalid, negative cases:** MSKU4821937 and MSCU6612084 (the mockup numbers, which fail the check digit)), AWB numbers (3-digit prefix + 8 digits, check digit = first 7 digits of serial mod 7), B/L patterns per carrier (configurable regexes), tenant shipment refs (KCS-\d{5}), booking numbers, invoice numbers; extraction from noisy text ("MSKU 482193-0" → MSKU4821930, "AWB 176-12345675") | generated valid numbers always validate; any single-digit change fails the check digit |
| State machines | shipment stages (incl. `quoted`), quote status, approval status, supplier invoice status: all allowed transitions pass, all others throw with a clear error | random transition sequences never reach an invalid state |
| Dates and time zones | tenant-local "today", validity "until 31 Oct" means end of that day in tenant TZ, working days (Sat–Sun weekend for AE), schedule computation for briefs, ISO week labels (week 43 = 19–25 Oct 2026), anchor shifting in demo seed | |
| Formatting | "27 Oct", "Thu 29 Oct", 24 h times, relative times ("4 min ago", "1 h"), weights "18,040 kg", "1.2 t", percentages | |
| Rules schema | zod schema for tenant settings: defaults, invalid values rejected with field-level messages, migration of older settings versions | |
| Approval policy | required role by kind and amount (manager below margin floor; owner above invoice limit, values from RulesSchema), self-approval rules, expiry; crew mode changes: clients only between `off` and `draft_only` (or down from `normal`), `normal` needs operator + passing golden test, `is_demo` exempt (D9) | |
| Metrics | the shared metric functions used by both UI and `seed:verify`: tasks since `workdayStart` vs counts since 00:00 (D11), crew members working (D12), shipments needing attention (D13), money flagged vs VAT at risk (D14), approved without edits = `executed`/`copied` with final payload equal to original ÷ decided (approved + rejected) (D15), brief period = since the previous brief's period ended, Monday covers Friday–Sunday (D16) | |
| Crew catalogue and package gating | which crew are available per package | |

### 3.2 Integration tests

Each crew pipeline gets a test file in `packages/crew/test/<role>.int.test.ts` that runs the real job handlers against the test database with `FakeLlmProvider` responses from fixtures, and asserts on database state, audit rows, approvals and adapter calls (recorded by fake adapters).

Minimum cases per pipeline:

| Pipeline | Cases |
|---|---|
| Mail sync + Operations Coordinator | new email stored once even if delivered twice; attachments stored with sha256; classification stored; linking by reference in subject, in body, in attachment filename, by thread; ambiguous match → `needs_review`; no match → creates nothing, `needs_review`; email from unknown sender; auto-replies/out-of-office ignored; spam/marketing ignored; internal emails between staff handled |
| Documentation Officer | extraction stored with evidence; multi-document PDF split; low confidence → `needs_review`; cross-check run when ≥ 2 documents of comparable types exist; mismatch creates check + approval with correction draft; re-extraction after a new version supersedes the old check |
| Shipment Controller | requirements generated per mode/direction; missing doc near deadline → chase approval drafted once per day max; received doc closes requirement; waived requirement never chased |
| Accounts Payable Officer | each check kind; clean invoice → `ready_to_post`; flagged invoice → approval; posting through the accounting adapter only after approval; posting failure → `failed` with retry, approval shows error |
| Chief of Staff | brief composed from snapshot + live data; sent once per day per recipient (idempotent) through `internalNotify`; Monday brief covers Friday–Sunday (D16); template variables single-line only (D25); weekly report generated with correct period in English and Arabic (D30); owner reply "approve the X quote" resolves to the right approval, respects the owner's limit, asks "Reply YES to send …" and approves only on YES within 10 minutes (D6); no YES / late YES / NO → nothing sent; ambiguous → asks to clarify |
| Pricing Officer | quote request → extraction → pricing → approval; missing dimensions → draft asks the customer (not a guessed price); no rate → `needs_rates` + Procurement triggered; hazardous → handed to a person; Arabic request → Arabic draft; memory rule applied (option order) |
| Procurement Officer | requests drafted to the configured partners for a lane; replies parsed (table in body, PDF, Excel); late reply after quote sent; partner declines; comparison picks best by rule (price, then transit) |
| Sales Coordinator | follow-up drafted N days after sent if no reply and not won/lost; never for expired/cancelled; won/lost recorded from customer reply; dormant customer detection thresholds |
| Customer Service Officer | status question → reply drafted from shipment data as an approval (D7), sent only after approval; locked policies `concierge.autoReplyStatus` / `concierge.instantPrices` off by default; unknown sender asked to identify, no data leaked; question about another customer's shipment refused; anything else handed to staff |
| Cost Controller | unbilled cost found from supplier invoice lines vs customer invoice lines; margin below floor flagged before close |
| Credit Controller | overdue scan respects terms and reminder cadence; disputed invoices skipped; reminder drafts in customer's language |
| Tender Analyst | column mapping proposed, user correction saved as template; lanes priced; gaps listed and handed to Procurement; output Excel preserves the customer's layout |
| Knowledge Officer | ingestion chunks and embeds; answers cite sources; "I don't know" when nothing relevant; tenant isolation of chunks |
| Approval executor | only `approved` executes; `draft_only` mode: approving marks the approval `copied` and sends nothing (D9); idempotency key prevents double send on retry; demo tenant refuses non-demo adapters; kill switch blocks; failure path records error and alerts |

**Architectural guard tests** (fail the build if violated):
- **External sends (D4):** external adapter methods (`EmailAdapter.send/replyInThread`, `WhatsAppAdapter.sendTemplate/sendText` to non-users, `AccountingAdapter.post*/add*/create*`, `TmsAdapter.upsert*/attach*`) are referenced only from the approval executor module (static analysis using the TypeScript compiler API or a lint rule);
- **Internal sends (D4, D5):** the brief, weekly report, owner WhatsApp conversation, notifications, invites, password resets and operator alerts go only through `internalNotify` (and `SystemMailer` behind it); an integration test asserts `internalNotify` rejects any recipient who is not a user of the tenant or an operator (e.g. a customer contact's email or phone);
- every Drizzle query on a tenant table goes through the tenant-scoped helpers (lint rule or grep-based test with an allowlist);
- `packages/core` imports no IO libraries;
- no `console.log` in app code (use the logger).

### 3.3 Contract tests (adapters)

For each real adapter, record real API responses once (sanitised) and store under `packages/integrations/test/recordings/`. Tests replay them through MSW and assert our parsing. Cover: success, pagination/delta tokens, 401/403 (token expired), 404, 429 with `Retry-After`, 5xx, malformed payloads. Graph: message list with delta, attachments (file and item attachments), send mail, subscription validation token handshake. Meta: inbound text, image, document, status updates, signature verification (valid/invalid). Zoho: create bill, validation error. Gemini SDK: structured output response, safety block, 429, timeout.

### 3.4 End-to-end tests (Playwright)

Run against `pnpm start` (production build) with the demo seed. Each flow runs at **desktop 1440×900** and **mobile 390×844** (Playwright projects), unless marked desktop-only.

| Flow | Assertions |
|---|---|
| Login (password), logout, session expiry redirect | |
| Mission Control loads with canonical values | numbers from `09-demo.md` §1.5 visible |
| Approve & send a quote (Q-1194) | approval disappears, outbox has the email, shipment status updates, audit entry visible in crew activity |
| Edit then approve | edited flag stored; diff visible in `/ops` quality; memory suggestion offered |
| Reject with reason | status rejected, reason stored, no outbound |
| Approval limits | a `staff` user cannot approve a below-floor quote (button disabled with explanation; server action also rejects when called directly) |
| Document cross-check | open from Mission Control, mismatch row highlighted, "Mark B/L as correct" resolves the check, "Ask carrier to correct" creates/approves the correction email |
| Invoice flagged → ask supplier / post corrected total | |
| Add unbilled cost to customer invoice (Full) | |
| Shipments list filter and search; open detail; timeline; documents viewer opens a PDF page with highlight | |
| Quotes pipeline, follow-up approval | |
| Crew page, crew member page, confirm a learned rule | memory item becomes active |
| Settings: change default margin, save, audit log entry, next quote uses it; invalid value rejected | |
| Reports week view, download PDF | file downloaded, non-empty |
| Mobile tab bar | Home/Approvals/Shipments/Invoices/More navigation, active tab state, badge count, back button on detail screens, sticky action bar visible and usable (mobile only) |
| Tenant isolation | user of tenant B gets 404 on tenant A's shipment URL, file URL, approval action |
| Operator console | operator sees `/ops`; client roles get 404; trace search by short code works; impersonation banner shows and ends |
| Demo scenarios 1–5 (offline mode) | each completes and the expected UI change appears; repeated after shifting the demo anchor by +30 and −30 days, still no "not recorded" call (D21) |
| Outlook add-in page renders the panel for a given message id (desktop-only, 380 px viewport) | |
| Knowledge chat (Full) asks and gets a cited answer (offline) | |
| Landing page renders, links work, "Book a visit" anchors | |
| Error handling | a forced server error shows the toast with an `MR-XXXX-XXXX` reference (`MR-` is reserved for trace codes; rate request tags use `RR-`, D28) |

E2E rules: use role/label selectors (`getByRole`, `getByLabel`), never CSS classes; no fixed sleeps (wait for UI state); each test resets the demo tenant or uses its own tenant clone (`/ops/demo` reset API in test mode, < 5 s via template database clone `CREATE DATABASE … TEMPLATE`).

## 4. AI evaluations

This section is the **single source** for evaluation set sizes and thresholds (D19). Other documents (`02-features.md`, `06-ai-layer.md`, `11-milestones.md`) refer here; if they state a different number, this section wins. In short: **critical fields (numbers, references, parties) ≥ 98%; classification and other fields ≥ 95%.**

### 4.1 Golden sets

Per prompt key (keys, tiers and schemas are defined only in `06-ai-layer.md` §10, D17; e.g. `message.classify`, `document.extract.bill_of_lading`, `invoice.extract`, `quote.extract_request`, `quote.draft_reply`, `rates.parse_reply`, `tender.map_columns`, `concierge.reply`, `brief.write`, `knowledge.answer` — the full list is the prompt catalogue in `06-ai-layer.md` §10, which is authoritative for key names), a golden set in `packages/fixtures/golden/<prompt-key>/` with cases: input (email JSON, file refs, context) and `expected.json`. Sources: generated fixtures (§2 of `09-demo.md`), real anonymised examples Nawfel adds later, and cases added from the Operator Console ("Add to golden set", stored in `eval_cases`).

Minimum sizes before a prompt is used in the demo (stated only here):

| Suite | Minimum cases |
|---|---|
| `message.classify` | 120 emails (≥ 15% Arabic or mixed) |
| `message.link_shipment` | 40 |
| `document.identify_type` (incl. multi-document splitting) | 30 |
| `document.extract.<doc_type>` | 25 per document type (including degraded scans and at least 3 Arabic where the type occurs in Arabic) |
| `invoice.extract` | 30 |
| `quote.extract_request` | 40 |
| `rates.parse_reply` | 20 |
| `tender.map_columns` / `tender.normalize_locations` | 5 files / 150 locations |
| `concierge.reply` | 30 |
| `knowledge.answer` | 25 (incl. 8 unanswerable) |
| Drafting prompts (`quote.draft_reply`, `chase.draft`, `followup.draft`, `reminder.draft`, `brief.write`, `mismatch.draft_correction`, …) | 15 each |
| Other prompts in the catalogue | 10 each |

### 4.2 Runner

`pnpm eval [--suite <prompt-key>] [--provider gemini] [--models fast=…,smart=…] [--prompt-version vN] [--limit N]`:

- runs each case through the real `callAi()` path (so prompts, memory injection and schemas are the production ones) with real Gemini;
- scores each case with a suite-specific scorer;
- writes `eval_runs` / `eval_results` and a Markdown report to `docs/evals/<date>-<suite>.md` (pass rate, per-field accuracy, worst cases with diffs, cost, latency p50/p95);
- exits non-zero if thresholds fail (so it can gate a prompt version switch in CI when run manually or nightly).

### 4.3 Scoring and thresholds

| Suite type | Scoring | Threshold to ship / switch version |
|---|---|---|
| Classification (and linking) | exact label match | ≥ 95% overall, no class below 85%, zero `supplier_invoice` ↔ `quote_request` confusions in the set |
| Extraction — critical fields (numbers, references, weights, amounts, dates, container/B/L/AWB numbers, TRN) | exact match after normalisation (numbers parsed, refs normalised) | ≥ 98% per field |
| Extraction — other fields (names, addresses, descriptions) | normalised fuzzy match (token-set ratio ≥ 0.9) | ≥ 95% |
| Confidence calibration | low-confidence flag must be set on ≥ 90% of cases where any critical field is wrong | ≥ 90% |
| Quote request extraction | critical fields exact (origin/destination codes, pieces, dimensions, weight, ready date, hazardous) | ≥ 98% critical fields; ≥ 95% other fields |
| Drafts (quote replies, chases, follow-ups, reminders, briefs, WhatsApp answers) | rubric: (1) all facts match the structured input exactly (prices, dates, refs — checked by code: every number in the draft must appear in the input), (2) nothing invented, (3) right language, (4) right tone and length, (5) clear ask/next step. (1)–(2) automatic; (3) automatic (language detection); (4)–(5) optional LLM-as-judge with a fixed judge prompt, plus a human spot check of 10 random drafts per run recorded in the report | (1)–(3) 100%; judge average ≥ 4/5; human spot check no blocking issue |
| Knowledge answers | cites at least one correct source; answers "I don't know" for out-of-scope questions | ≥ 90% correct citation, 100% refusal on out-of-scope set |
| Tender mapping | column mapping exact; lane location resolution | mapping 100% on the set; location resolution ≥ 95% |
| Rate observations (`rates.extract_observations`, 13 cases) | `hasPrices` exact; prices, currencies and kinds as sets per case | `hasPrices` and prices ≥ 98% (critical); mode and validity ≥ 95% |

### 4.4 Shadow run (rate memory from a mailbox export, M14)

`pnpm shadow-run:check` runs the shadow run on the generated 30-day Kanzara Cargo export (`pnpm fixtures:export`: 139 emails, 58 prices in its answer key) offline on recorded answers and scores what landed in `rate_observations` against the key: an observation matches when the email, kind, mode, lane codes, container or unit and currency agree and the price is within 0.5%. **Thresholds: precision ≥ 90%, recall ≥ 80%**, overall, printed per source kind with every miss and false positive; the whole run must finish in under 5 minutes. `--provider gemini` scores the live model; `--record` refreshes the recordings. On 2026-10-31 the live model scored 100% / 100% (58 of 58).

A new prompt version becomes active only after its eval run meets thresholds and is not worse than the current version on any critical field by more than 1 point. The active version per prompt key lives in the prompt registry; the switch is a code change reviewed like any other.

## 5. Edge-case catalogue

Every item below must be handled deliberately (behaviour decided, implemented, and covered by at least one test at the layer indicated: U = unit, I = integration, E = E2E, C = contract). Add new cases as they are found.

### Email and ingestion
1. (I) The same email delivered twice (webhook + polling) → stored once.
2. (I) Email with 15 attachments including inline images and signature logos → logos ignored (size/name heuristics + content hash list), real documents processed.
3. (I) Forwarded chain where the real request is three levels down → classification and extraction use the latest relevant part; quoted history not re-processed as new requests.
4. (I) Reply in an existing thread with no reference number → linked by thread.
5. (I) Two shipment references in one email → linked to both or `needs_review` per confidence rule; never silently to the wrong one.
6. (I) Out-of-office / auto-reply / delivery failure (NDR) → classified `other`, ignored, not chased.
7. (I) Email body only HTML with tables (rate replies) → text conversion preserves table structure for the AI.
8. (I) Very long email (> 100 KB text) → truncated sensibly with a note in the prompt; no provider error.
9. (I) Attachment types: .msg, .eml inside email, .zip, .xls (old Excel), .docx, .heic photo → supported ones processed, others stored and flagged "unsupported format".
10. (I) Password-protected PDF → stored, flagged, staff notified; no crash.
11. (C) Graph delta token expired → full resync for the window, no duplicates.
12. (I) Mailbox sync while the worker restarts mid-batch → resumes from cursor, no loss, no duplicates.

### Documents
13. (I) Rotated / skewed / low-DPI scan → extraction attempted; low confidence → `needs_review`.
14. (I) Multi-document PDF → split by page ranges; each document typed.
15. (I) Arabic commercial invoice → fields extracted; Arabic names preserved in original script; numbers normalised (Arabic-Indic digits ٠-٩ converted).
16. (U) Weight written "18.040,000 KGS" (European format) vs "18,040.000" → both parse to 18,040.
17. (U) Weight in LBS → converted; mixed units flagged.
18. (I) Draft and final B/L both present → comparison uses the latest; check superseded.
19. (U) Container number with failed check digit → flagged as probable typo, not silently accepted.
20. (I) Same document received twice → second marked duplicate by hash; no duplicate checks/approvals.
21. (I) Document for a shipment not yet in Marsa → stored unlinked, `needs_review`, auto-linked when the shipment appears.

### Pricing and quotes
22. (U) Weight exactly on a break boundary (45.0, 100.0 kg) → correct break.
23. (U) Chargeable weight with non-integer dimensions and rounding rule.
24. (I) Request missing dimensions → draft asks for them; no price invented.
25. (I) Request with total dimensions but no piece count, or piece count but no total weight → ask or compute per rules; documented.
26. (I) Hazardous cargo (UN number, "DG", "lithium batteries") → handed to a person with reason.
27. (U) Rate sheet in USD, quote in AED → conversion with dated rate, shown in breakdown.
28. (U) Rate valid until 31 Oct, cargo ready 1 Nov → rate excluded; "rate expires before ready date" check.
29. (U) Two rate rows overlapping validity → most specific/latest wins deterministically.
30. (U) Margin rule produces price below floor → flagged, requires manager.
31. (I) Customer asks for 3 options (cheapest, fastest, direct) → options generated or explained if not available.
32. (I) Quote request in Arabic → Arabic draft; numbers formatted consistently.
33. (I) Quote request via WhatsApp → same pipeline, reply drafted for WhatsApp length.
34. (I) Customer replies "ok book option B" → Sales Coordinator records won, notifies staff; no auto-booking.
34a. (I, M14) A past (history or upload) quote request → classified, nothing else: no quote, approval, task, notification, memory proposal, organization or shipment event (`apps/worker/src/rate-memory.int.test.ts`).
34b. (I, M14) A lane with no valid sheet rate and a fresh, confident partner price in rate memory → a draft priced from memory with the banner; approving without "I confirm this rate" is refused by the engine; confirming writes a rate on "Rate memory (confirmed)"; "Wrong rate" dismisses it; the dry run writes nothing (a read-only transaction).
34c. (U, I, M14) The same past email imported twice, or forwarded twice by colleagues → stored and observed once (Message-ID / dedupe key).

### Invoices and finance
35. (U) Invoice total off by 0.01 because of VAT rounding → within tolerance, pass.
36. (U) Lines include a discount line (negative) → included correctly.
37. (I) Foreign partner invoice in EUR, no VAT, no TRN → TRN rule not applied (non-UAE supplier).
38. (U) UAE supplier TRN with spaces/dashes → normalised then validated.
39. (I) Credit note (negative total) → classified, handled, not posted as a bill.
40. (U) Duplicate with different number formatting ("INV-77318" vs "77318").
41. (I) Invoice linked to no shipment → `needs_review` for allocation; checks that need a shipment skipped with a note.
42. (C) Accounting posting fails (validation error from Zoho) → approval `failed`, readable error, retry after fix.

### WhatsApp
43. (I) Message from an unknown number → asks to identify; reveals no data.
44. (I) Customer asks about a shipment belonging to another customer → refuses politely.
45. (I) Image or PDF sent by customer → stored, linked if possible, acknowledged.
46. (I) Voice note → "I can't listen to voice notes yet, a colleague will reply" + handover.
47. (C) Webhook redelivered with the same message id → processed once.
48. (C) Invalid signature → 401, logged, alert threshold counted.
49. (I) Business-initiated message outside the 24 h window → must use an approved template (brief, reminders); adapter returns a clear error if not.

### Approvals and execution
50. (E) Double-click on "Approve & send" → one execution (button disabled + server-side idempotency).
51. (I) Two users approve the same item at the same time → one wins (row lock / conditional update), the other sees "already approved by X".
52. (I) Approving an item whose underlying data changed (rate sheet replaced after drafting) → approval marked stale, re-draft offered.
53. (I) Approval expires (quote validity passed) → status `expired`, removed from queue.
54. (I) Execution fails after the email was actually sent (timeout after send) → idempotency key / external id check prevents resend on retry.
55. (I) Tenant crew mode `draft_only` → approving marks the approval `copied` and nothing is sent (D9).
56. (I) Kill switch on → executor refuses (external sends only; internal notifications continue), approvals stay `approved` with a visible "outbound paused" state.

### Auth, roles and tenancy
57. (E) Direct URL to another tenant's object → 404 (not 403, to avoid leaking existence).
58. (I) Server action called with a forged tenant id in the payload → ignored; tenant comes from the session only.
59. (E) Deactivated user with an active session → session revoked on next request.
60. (I) Operator impersonation actions are attributed to the operator in audit.
61. (E) File download route with a valid file id from another tenant → 404.
62. (U) Approval limit boundary (exactly the limit amount) → defined behaviour (≤ limit allowed).

57a. (I) Chase whose document arrives before approval → approval `cancelled` (D10), not `expired`; payment reminder for an invoice paid before approval → `cancelled`.
57b. (I) Owner replies "approve the Al Majid quote" then never sends YES → nothing sent after 10 minutes; YES above the owner's limit → refused with explanation (D6).
57c. (I) `internalNotify` called with a customer contact as recipient → rejected (D4).
57d. (U) Quote total exactly at .50 fils boundary → rounds half up (D1).

### Time, locale, rendering
63. (U) Tenant time zone not Dubai (future KSA tenant `Asia/Riyadh`) → schedules and "today" computed per tenant, not server time (server runs in UTC).
64. (U) Brief scheduled on a weekend → skipped per working days setting.
65. (E) Arabic text in emails, names and drafts renders RTL correctly inside LTR UI (`dir="auto"` on user content), no broken shaping, no mirrored numbers.
66. (E) Very long customer names and email subjects truncate with ellipsis, no layout break at 390 px.
67. (U) Currency with 3 decimals (KWD, BHD, OMR) formats with 3 decimals.

### Files, scale, failures
68. (I) 25 MB PDF with 80 pages → processed within time limits (page batching), or flagged as too large with a clear message above limit.
69. (I) Excel tender with 2,000 rows → processed in batches; progress shown.
70. (I) Gemini timeout on one of three documents → that document retried, others complete; the shipment check waits or runs on available documents with a note.
71. (I) Gemini returns invalid JSON → one repair retry; then `needs_review`, never a crash.
72. (I) Gemini safety block on an innocuous document → recorded with `error_kind = safety_block`, `needs_review`.
73. (I) Database connection lost during a job → job retried, idempotent.
74. (I) Storage write fails → message processing fails cleanly and retries; no orphan rows pointing at missing files.

## 6. Non-functional tests

### 6.1 Performance budgets (demo dataset, production build, server in the same region as DB)

| Page / action | Budget (p95) |
|---|---|
| Mission Control server render | < 1.5 s (target < 800 ms) |
| Approvals list / detail | < 1 s |
| Shipments list (142 active, filters) | < 1 s |
| Shipment detail | < 1 s |
| Invoices / Quotes / Reports | < 1.5 s |
| Approve action round trip (excluding async send) | < 500 ms |
| Mobile (390 px, throttled "Fast 3G" in Playwright) Largest Contentful Paint | < 2.5 s |
| Quote request → approval created (live Gemini) | < 60 s p95, target median ≤ 45 s |
| Quote request → approval created (offline demo) | < 15 s |

Measured in a nightly Playwright run with `performance.getEntriesByType('navigation')` and server timing headers; failures open an issue (not blocking per PR, blocking for a release tag).

### 6.2 Accessibility

`@axe-core/playwright` on every page in the E2E suite, both viewports: zero serious/critical violations. Plus manual checks per milestone: keyboard-only navigation through approve/edit/reject, visible focus rings, form labels, touch targets ≥ 44 px on mobile, colour contrast of chips (the kit was designed for AA; verify on real components).

### 6.3 Visual regression

Baselines: start from the design PNGs (`design/png/...`) as the reference for a manual side-by-side review at each UI milestone; once a screen is implemented and approved by Nawfel, its Playwright screenshot becomes the baseline. Screens: Mission Control, Approvals detail, Shipments, Shipment detail, Document check, Invoices, Quotes, Crew, Crew member, Reports, Settings, Outlook panel, landing page — at 1440 and 390. Tolerance: `maxDiffPixelRatio: 0.01`; mask dynamic content (relative times, live counters) or freeze time (Playwright clock API + fixed demo anchor).

### 6.4 Security

- **Authorization matrix test**: a generated test iterates over every server action and route handler × every role (owner, manager, staff, operator, anonymous, other-tenant user) and asserts the expected allow/deny. The matrix is a single source file reviewed with each milestone.
- CSRF: Server Actions' origin checks enabled; route handlers that mutate require same-origin and session.
- File routes: authz + tenant check + `Content-Disposition` + correct MIME; HTML/SVG uploads served as attachments only.
- Webhooks: signature verification tests (valid, invalid, missing, replayed).
- Headers: CSP, HSTS, X-Content-Type-Options, frame-ancestors (only the Outlook add-in route allows Office hosts).
- Dependency audit (`pnpm audit --prod`) in CI; fail on critical.
- Secrets: a test that the client bundle contains no env values marked server-only (scan `.next/static` for known secret variable values in CI with dummy secrets).

## 7. CI pipeline (`.github/workflows/ci.yml`)

Stages (each must pass to merge into `main`):

1. **Install** (pnpm, cached).
2. **Lint + format check** (ESLint, Prettier, architectural rules).
3. **Typecheck** (`tsc --noEmit` across the monorepo, Turborepo cached).
4. **Unit tests** (`packages/core` and others) with coverage; `packages/core` coverage ≥ 95% lines/branches, overall ≥ 80%.
5. **Integration + contract tests** (Postgres service container).
6. **Build** (Next.js production build, worker build, Docker images built but not pushed on PRs).
7. **Seed + `pnpm seed:verify`** (canonical demo values).
8. **E2E** (Playwright, sharded, desktop + mobile, includes axe and visual comparisons) against the built app.
9. **Security**: dependency audit, bundle secret scan.

Nightly (not blocking merges): performance suite, full eval run for prompts changed in the last day (needs `GEMINI_API_KEY` secret), demo scenarios in live mode once.

Blocking rules: any failing stage blocks; flaky tests are fixed or quarantined with an issue and a deadline, never retried silently more than once.

## 8. Per-milestone review ritual (definition of done)

Every milestone in `11-milestones.md` ends with these six steps, in order. A milestone is not done until all are complete and recorded.

1. **Run all checks**: `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration && pnpm build && pnpm e2e` (and `pnpm eval` for suites touched by the milestone). Everything green.
2. **Self-review against the spec**: open the milestone's spec sections (features, data model, architecture, design) and go through them section by section against the diff. List every requirement and mark it implemented / deferred (with reason) / not applicable. Check the edge-case catalogue (§5) for items in scope.
3. **Independent review**: spawn a reviewer subagent that receives only (a) the relevant spec sections and (b) the diff for the milestone, with the instruction to find bugs, missing requirements, unhandled edge cases, security issues (authz, tenancy, injection), and inconsistencies with the design. It must not receive your own assessment. Triage every finding: fix, or document why not.
4. **Fix** everything from steps 2–3, add tests for each bug found, and re-run step 1.
5. **Manual walkthrough**: start the app with the demo seed and click through every flow the milestone touches at 1440 px and 390 px (Playwright headed or a browser), including at least one failure path. Compare with the design PNGs side by side. Fix visual differences that are not intentional.
6. **Record** in `docs/PROGRESS.md`: milestone, date, what was built, what was verified (checks run, flows walked, eval results with links to reports), known limitations, decisions made (also in `docs/DECISIONS.md`), and the next milestone's first step.
