# Progress

This file is the resume point. A fresh session reads it top to bottom and continues from "Next concrete step".

## Live demo inbox: "send it anything" (started 2026-11-14, decisions B280–)

Nawfel's brief (2026-11-14): in a meeting, people send real emails to demo@usemarsa.com from their phones;
Marsa shows within seconds, without a refresh, what arrived and what the crew did with it.

Checked first (the brief's "known state"): the demo alias allows two addresses (seed/demo.ts);
`forwarding.sync` every 2 min (stately); `/api/live` used by Live and Home only; Inbox, Quotes,
Approvals are server components with no stream; no crew event when an email is stored (only when the
coordinator starts `message.process`); Inbox "today" compares receivedAt with the business day (clamped
to business now when behind; a real time when the demo clock is ahead, so it can fall on "yesterday").

Plan (tasks → files → tests):
1. [x] Migration 0041: `demo_inboxes` (not tenant-owned, keyed by alias: open until, extra addresses and
   domains, hourly cap, recent guest arrivals) survives "Reset demo"; crew event type `inbound`.
   Core `demo-inbox.ts` (who may send, cap, window) → table tests.
2. [x] Worker `forwarding-sync.ts`: guests on demo tenants only, anti-spoofing unchanged, hourly cap,
   direct email note, `inbound` event at storage, fast re-queue (12 s) while open → int tests on the
   memory mailbox.
3. [x] /ops/demo "Live demo inbox" card: open 2 h / close, extra senders (survive reset) → e2e.
4. [x] Live "Incoming": one card per email from the moment it is stored, its path and result, labels by
   code (`packages/core/src/incoming.ts`) → unit + e2e 1440/390.
5. [x] Inbox, Quotes, Approvals refresh from the stream (debounced `router.refresh`) → e2e.
6. [x] Demo clock: an email's time moves by the demo offset, so "now" in real time is "now" on the demo.
7. [x] Coverage: 40 requests, live AI, outcomes report; seed partners/LCL/UAE origins; recordings green.
8. [x] Rate sheet by email → approval "Import this rate sheet?" → next request priced from it.
9. [x] Reset keeps the address and guest settings; removes guest emails.
10. [x] `docs/DEMO-LIVE-INBOX.md` + `pnpm demo:inbox-check` (fake mailbox, end to end).
11. [x] Review ritual; PROGRESS/DECISIONS; Needs Nawfel (deploy steps).

State (2026-11-14, done; `git log` head), verified locally:
- `pnpm lint`, `pnpm typecheck`, `pnpm test` (core 2,489 incl. demo-inbox, incoming, emailed-sheet, legs,
  request, metrics; web 430 incl. the authz matrix), `pnpm test:integration` (db incl. tenancy, the reset
  keeping the inbox, migration 0039 test through 0042's and 0041's down scripts; crew incl.
  `emailed-sheet.int.test.ts` 5; worker incl. `demo-inbox.int.test.ts` 10).
- `pnpm e2e` 427 passed, 0 failed (with `SMTP_HOST=127.0.0.1`, the known slow localhost lookup); after the
  last CSS change `live-inbox`, `wow`, `m13`, `kit`, `screens`, `ops` re-run green (58). Screenshots
  `docs/screenshots/b280-*.png`, reviewed (screenshot review: padding, phone wrap, label weight fixed).
- `TZ=UTC pnpm demo:check` 9/9 offline (one tender recording re-recorded: the question now says "sea
  freight, FCL"); `pnpm seed:verify` green; `pnpm demo:inbox-check` passes offline (8 s).
- Live AI: coverage 34/40 (85%) priced or sent to suppliers, 0 silent
  (`docs/evals/live-inbox-coverage-2026-11-14.md`); rate sheet by email end to end passed
  (`pnpm --filter @marsa/worker inbox-rate-sheet`).
- Independent review: 13 findings, all fixed (B282). Long runs need `caffeinate -ims` (lid-closed sleep).

Deployed (2026-11-14): `pnpm verify` passed on `de144840` (e2e 427, demo scenarios 9/9; Mailpit on
127.0.0.1:1027) and tagged it; the first verify on `f03d3691` failed only on one unformatted recording.
Deploy run 43575883035 (CI skipped as verified), migrations 0041 and 0042 applied; `/api/health` reports
`de144840`. Not done: "Reset demo" on the live demo (the new partners and rate sheets arrive with it).
Then (same day), after Nawfel's first live tests: truck types kept on emailed sheets, lane names and a
defaulted end date on the approval, the evidence bar's weight wording, weekday ready dates (B282). `pnpm
verify` passed on `d4899ea8` (e2e 429, scenarios 9/9); Deploy run 43621140671; `/api/health` reports
`d4899ea8`.

Next concrete step: none for this task. Good point to start a fresh session.

Needs Nawfel (live demo inbox):
- Deployed `de144840` on 2026-11-14 (see above). On the live demo:
  /ops/demo › Reset demo ("Working day, now") so the 12 new partners and 3 rate sheets are in, and run the
  runbook's "thirty minutes before" steps (`docs/DEMO-LIVE-INBOX.md`).
- The live worker must have the shared mailbox variables (`FORWARDING_IMAP_*`), as today; the 12 s reading
  runs only while the demo inbox is open (about 600 short IMAP logins in two hours on Spacemail).
- Costs: live AI per guest email (classify, extract, draft: a few US cents each); the coverage run is about
  US$1 per 40 emails. No new Azure resources.
- Check the 12 new fictional partner names are not real companies (B92), as for earlier demo names.
- Decide whether "Import this rate sheet?" should stay on for pilots (B281: on for every tenant, an approval
  only; to limit it to demo companies, guard the send in `documents.ts`).

## Per-leg supplier contacts (started 2026-11-06, decisions B271–B279)

Nawfel's brief (2026-11-06): a prospect said Marsa treats a supplier as one email address. A supplier company
has several people, each for a leg, mode and lane; Marsa must ask the right one. Build contacts with
coverage tags, route each leg to the right contact with a reason, let a person override before sending,
link requests and replies to the contact, suggest contacts and tags from past emails, a supplier page with
a routing preview, a per-leg table on the quote, demo data, tests. Nothing sent without approval.

Plan (tasks → files → tests):
1. [x] Core `freight/contacts.ts`: coverage tags, `routeContacts`/`routeSupplier` (specificity → whole leg →
   priority → reply rate → speed; inactive never; fallback to the default; needs a human pick; top N),
   reasons, input validation, lane tags as text, tag suggestions, `supplierOfSender` → `contacts.test.ts`
   (71 cases); customs broker type (B273); ranking boost for a contact set up for the leg.
2. [x] Migration 0039 + `migrations/down/0039_supplier_contacts.down.sql` (`pnpm --filter @marsa/db
   migrate:down 0039`) → `supplier-contacts-migration.int.test.ts` (up on a pre-0039 copy, down restores it
   exactly, up again); also run on a copy of the local database: 138 suppliers → 138 contacts, all with a
   default, no duplicates, contacts byte-identical after the down, up again fine.
3. [x] Repo `supplier-contacts.ts` + tenancy cases (13); partner form ⇄ contacts kept in step.
4. [x] Procurement: routing in `requestRates` and "Add a supplier", `needs_pick`, `rates.change_contact`,
   executor syncs the approved contact, replies record the contact → `contacts.int.test.ts` (7, scripted AI).
5. [x] Rate memory suggestions (`suggestFromRateMemory`, hooked after an email's prices are stored) → repo test.
6. [x] UI: `/app/suppliers/[id]`, quote "Legs and contacts" with "Change contact", batch approval names the
   contact; links from the scorecard and Settings › Partners; authz matrix entries.
7. [x] Demo (B275): Tidewell, Rimal, Dunecrest, Tuwaiq (+ Konkan's origin desk); Q-1170 / RR-994 routed to
   Anil Deshmukh, Priya Nair, Sameer Khan with reasons; `seed:verify` green (Drafted now 3, documented).
8. [x] Review ritual (B277): independent reviewer (17 findings: 13 fixed, 4 recorded as known limits),
   two screenshot reviews (fixed what showed at 390 and the duplicated words), `demo:check` caught two
   recording misses (a new supplier name in `invoice.extract`'s list; a company-address contact named
   "MSC" in `chase.draft`) and one batch change (Tidewell in scenario 11), all fixed (B275, B277).

State (2026-11-06, `a36f6975` + this file), verified locally:
- `pnpm lint`, `pnpm typecheck`, `pnpm test` (web 430, core incl. 75 contact cases), `pnpm test:integration`
  (db incl. migration up/down/up and tenancy, crew incl. `contacts.int.test.ts` 8, worker).
- `pnpm seed:verify` green; `TZ=UTC pnpm demo:check` 9/9 offline (scenarios 1–13 unchanged).
- e2e: `supplier-contacts.spec.ts` 11/11 (1440 and 390, light and dark, axe, no side scroll, the change
  flows incl. "Change contact" through the worker), `m9`, `rate-procurement`, `approvals-batch` green.
  Not run here: the full e2e suite; `m12` Outlook add-in needs Mailpit on 127.0.0.1:1025 (known, unrelated).
- Screenshots: `docs/screenshots/b271-*.png`.

Deployed (2026-11-06): `pnpm verify` passed on `f169697c` (e2e 421 passed, seed:verify, demo scenarios
9/9; Mailpit on 127.0.0.1:1027) and tagged it; Deploy run 42219159353 (CI skipped as verified), migrations
0039 and 0040 applied; `/api/health` reports `f169697c`. Two verify runs failed first: two files not
formatted, then core branch coverage 94.85% (contacts edge cases added, 95.17%).

Needs Nawfel (per-leg contacts):
- The four new suppliers and Q-1170 come with the demo seed: they appear on the live demo after "Reset
  demo" (/ops/demo), which every walk-in starts with. Until then the live demo has its old data, with each
  supplier email now a contact (0039).
- Decide whether to split the origin leg into pickup and export customs (B271 says how), and whether one
  supplier may be asked for two legs of one job (B277 known limits).
- One canonical number changed: Quotes › Drafted is 3 (Q-1170), the mockup shows 2 (B275).

Next concrete step: none for this task. Good point to start a fresh session.

## Rate procurement, Disruption Watch, landing, demo prep (M15–M18, started 2026-11-04)

Nawfel's brief (2026-11-04): Peeraj and Royal Cargo demos on Tue 10 Nov. Getting buy rates from the
forwarder's own suppliers is the slow part; build the cargo.one-style loop on their own suppliers by email,
for complex one-off cargo, all-in comparison with flags, every number traceable, disruption-aware. Plus:
every feature connected so a live company runs end to end unattended. Milestones M15–M18 in
11-milestones.md; decisions B251+. No push or deploy without asking; deployed run in M18 after a yes.

Plan M15 (tasks → files → tests):
1. [x] Core: supplier ranking with reasons, offers, flags, recommendation, follow-up timing, legs (B260).
2. [x] Rules: followUpAfterBusinessHours, supervision (co-pilot only), surchargeClause, ownTariff; partner type.
3. [x] Schema: migrations 0034 (offers, comparison, recipients) and 0035 (legs); tenancy cases.
4. [x] Trigger: special cargo to suppliers, supplier-needs question, the customer's answer resumes the quote,
   "Get fresh rates" on any open quote.
5. [x] Requests v2 per leg, add a supplier, replan ("Change the plan").
6. [x] Follow-up after 4 working hours, then flagged (deadlines.int.test).
7. [x] Parse v4: email, PDF, Excel, pasted WhatsApp, screenshot; "not stated"; rate memory from replies.
8. [x] Compare per leg, job total, pick another offer, priced leg by leg, clause, customer-safe names (B261).
9. [x] Late replies → rate memory; "Better rate arrived"; scorecard /app/suppliers.
10. [x] UI: supplier rates panel, batch approval, Settings › Partners (type, procurement settings), /ops/demo.
11. [x] Demo: 12 suppliers, scenarios 11 and 12 with timed replies, Try your own RFQ, reply pace; offline
    recordings; `TZ=UTC pnpm demo:check` 8/8 offline on 2927c6a1.
12. [x] Live-path integration test (apps/worker/src/live-path.int.test.ts).
13. [x] Review ritual: independent reviewer's 18 findings, fixed or written down in B263 (2927c6a1).

Plan M16 Disruption Watch (B264), done:
1. [x] Core `advisories.ts`: matching, places, units, pass-through lines, `isAdvisoryEmail`; 42 tests.
2. [x] Prompt `advisory.extract` v1 + `checkAdvisory` (ungrounded amounts dropped, ambiguous rows unknown).
3. [x] Table `advisories` (0036, 0038), repo, tenancy cases; migration 0037 one open rate request per quote.
4. [x] Crew `shipment-controller/advisories.ts`: read, impact, notices + revised quotes once per advisory;
   coordinator detection → `advisory.read` → `advisory.draft`; jobs in the worker.
5. [x] Pages `/app/advisories` (timeline, add by PDF or text) and `/app/advisories/[id]`; links from
   Shipments and Quotes; authz entries; e2e `advisories.spec.ts` 9/9 at 1440/390 both themes.
6. [x] Seed: two Meridian advisories; KCS-10231, KCS-10285, KCS-10312, Q-1185, Q-1193 on Meridian
   (`onMeridian`, last pass); seed:verify green. Scenario 13 (war risk surcharge email).
7. [x] A real public carrier advisory PDF read live (ONE, 6 Mar 2026; not committed): carrier, dates and
   the four amounts by container type, each with its line. Opt-in test `ADVISORY_PDF=… MARSA_RECORD=1`.

M17 landing (B265): copy rewritten (rates → quotes → Disruption Watch → checks), claims checked; e2e m12
landing and landing-globe updated.
M18: `docs/demo-script-rate-procurement.md` written, labels checked against the code.

State (2026-11-05, pushed as c7c2ecd8): M15–M17 done, M18 script written. Verified locally:
format (except the other session's video/), lint, typecheck, unit tests (core coverage 95.3% branches),
integration (db 750, crew 177, worker 124), `TZ=UTC pnpm demo:check` offline 9/9 incl. scenarios 11–13
and the Disruption Watch check, e2e advisories 9/9, rate-procurement, m2, m9, m10, m12, landing-globe,
screens, home, m12-phone. Both independent reviews done (M15: B263, M16: B266).
Known local-only failure: e2e m12 "Outlook add-in … escalate" needs Mailpit on 127.0.0.1:1025 (not
running in this session); unrelated to this work.

Deployed (2026-11-05): one demo deploy with M15–M18, B268 (rate requests in the supplier's language)
and the other session's nightly fix (B269), from `68cc5377` (`pnpm verify` passed with a throwaway
Mailpit on 127.0.0.1:1028: e2e 408 passed, demo:check 9/9; Deploy run 41997728846, CI skipped as
verified). `/api/health` reports `68cc5377`.

Run on the deployed demo (app.usemarsa.com, 2026-11-05 13:04 Dubai, a non-canonical reset time), as the
script runs it: Reset demo (seed:verify passed) → Supplier replies Fast → scenarios 11, 12, 13 all Done
(24 s, 1 min 11 s, 6 s) → Sara approves both batches (Q-1195: 8 suppliers; Q-1196: 4) →
- Q-1195 (DG sea, 3 legs): 7 of 8 in (Dhow Point waiting for the follow-up step), own tariff AED 650 per
  container, Recommended Meridian AED 13,596.83, job total AED 17,724.66; flags shown (no local charges,
  Khor Fakkan, disruption surcharges); Maas's WhatsApp text pasted and read; quote waiting for approval.
- Q-1196 (air, all-in from agent): 4 of 4 in, clearance AED 350 and delivery AED 300 from own tariff,
  Recommended Pearl River AED 22,374.71, total AED 23,024.71, validity-before-ready flags.
- Scenario 13: War Risk Surcharge read (USD 75 per container from 8 Nov, reefer to Umm Qasr suspended),
  2 open quotes, 2 shipments, 1 supplier offer affected with AED impact; notices and revised quotes drafted.
The demo script's two example texts were corrected to the live wording.

Next concrete step: nothing blocks Tuesday's demos. Before each meeting, follow the script's "Before you
walk in" (Reset demo, Supplier replies).

## UI polish pass (2026-11-03 → 2026-11-04, merged)

Nawfel's brief: a presentation-only polish so a new operations user understands every screen; no server,
data, auth or behaviour changes; no new dependencies. Built on the branch `ui-polish`, merged to main as
`c697d4cc` on 2026-11-04. Decisions UI1–UI16 in DECISIONS.md. The audit folder `ui-audit/` was removed
after the merge (`git show c697d4cc:ui-audit/AUDIT.md` to read it).

Done:
- [x] Audit of every app route at 1440/1280/768/390, both themes, an empty company and 29 states.
- [x] Tokens and one page frame (UI1–UI3), NavProgress and InlineValidity (UI4), empty lists (UI5),
  Settings titles (UI6), action styles (UI7), Home reference (UI8), New shipment order (UI9), two
  switchers (UI10), status colours and blue links (UI11), header action rows (UI12), Settings on desktop
  (UI13, UI14), shipment tabs (UI15), draft editing (UI16).
- [x] Checks on `c697d4cc`: format, lint, typecheck, test, build pass; e2e 386 passed.
- [x] Live on the demo since 2026-11-04 as `9379abd6` (verified locally, `verified/9379abd6`; Deploy run
  41732495898: migrate, apply and smoke check passed after one rerun for a GHCR "unknown blob" push error).

Needs Nawfel (found during the audit, not changed by the pass):
- **Results and Reports disagree for the same week.** Seeded week 43, as Faisal: tasks 4,603 on
  `/app/results` vs 3,412 on `/app/reports/2026-W43`; errors caught AED 12,130 vs AED 6,910; median first
  quote reply 13 vs 14 min. Possible causes: the report is a Monday 06:00 snapshot while Results is live,
  different week bounds, or different task kinds. Align the definitions or label them ("as written on
  Monday" vs "live").
- **"Supervised by Nawfel"** in the `/app/crew` header (and "Message Nawfel" on Setup) shows the operator's
  first name to every customer user: decide whether that is the intended copy or should come from the
  tenant's operator settings.
- **Flaky phone test** `instant-tabs.spec.ts` "after a decision, the tabs fetched before it never show the
  old queue": under parallel load the tap on "Back to approvals" sometimes hits `<html>` while the page
  changes (4 of 60 runs on main before the pass, 5 of 66 on the branch; always passes alone). Wait for the
  decision's navigation to settle before tapping.

## Royal Cargo meeting (Tuesday 10 Nov 2026)

Nawfel's brief: plan the demo for Royal Cargo LLC and fix what could hurt it or the pilot after it. Phase 1
analysis is `docs/ROYAL-CARGO-PLAN.md`. Nawfel approved every item and decided the pilot is **30 days,
AED 7,500** (B101). No push and no Azure change without asking. Decisions B228+.

Plan (tasks → files → tests):
1. [x] DG words in code (B228): `core/freight/request.ts` `HAZARD_WORDS` (perfume, batteries, aerosols,
   paint, dry ice, magnets, cylinders, Arabic) → `request.test.ts` table.
2. [x] Company domains tell sent from received (B229): forwarding allowed sender domains + an optional
   "company email domains" on the /ops import → `rate-memory` repo int test, worker int test.
3. [x] `pnpm export:prepare` (B230): readpst `-e` folder → only mail in Inbox/Sent Items, last N days,
   big attachments dropped, zips under 95 MB → unit tests on a generated folder.
4. [x] Door-to-door honesty (B231): a door request priced port to port says so (or goes to a person) →
   core test, crew int test; no recording may change.
5. [x] Partner directory (B232): partners with country, regions, services, emails, preferred; CSV import →
   repo int with tenancy case, e2e at 1440 and 390, both themes.
6. [x] The .pst path end to end: the fixture export as a .pst → `readpst -e` → `export:prepare` →
   `shadow-run:check --input` (the real `history.import` job, a throwaway company): 58/58, 16 drafted, as
   one zip and as four parts. A real Exchange .pst is still to try (Needs Nawfel).
7. [x] Review ritual: independent reviewer (13 findings, fixed or recorded, B233), two visual passes, and
   every check after the fixes: format, lint, typecheck, test, test:integration (session database
   `marsa_test_rc`), build, full e2e 386 passed / 0 failed (temporary Mailpit on 1026/8026),
   `TZ=UTC demo:check` 7/7, `seed:verify`, `shadow-run:check` 58/58.
8. [x] `pnpm demo:local` walked as on Tuesday: attachments could not be stored (B234), fixed; scenarios 7, 1,
   10, 6, 2 Done, Q-1197 confirm, Partners, X-ray checked on the rebuilt stack.

Needs Nawfel (Royal Cargo):
- Rebuild `pnpm demo:local` once and reset the demo before Tuesday (B234).
- Try one real Exchange .pst through readpst → `pnpm export:prepare` → import (the sent items' headers).
- ~~Push and deploy~~ Done 2026-11-03: `pnpm verify` tagged `verified/47c51cee`, Deploy run 41682583422
  succeeded (CI skipped), `/api/health` reports `47c51cee`. No migration in this batch.
- Azure subscription to pay-as-you-go before 20 Nov (your reminder).

Next concrete step: none for this task. Open items for the pilot are in ROYAL-CARGO-PLAN.md "Later".

Verified so far: `TZ=UTC pnpm demo:check` 7/7 before any change (2026-11-03). After item 1: core 2,006
tests, `shadow-run:check` 58/58 (16 drafted, unchanged).

## Delete company in /ops (2026-11-02)

Nawfel: a way to delete a company on the live app (B224), then: never by mistake (B225: 7-day wait with
the company locked out, cancellable, enforced by database triggers).

Done:
- [x] Migration 0032: the audit trigger lets a transaction delete the audit rows of the one company it names
  in `marsa.delete_tenant`, no other's. `deleteTenantForGood` (shared row order with the demo reset),
  `tenantAdminRepo.deleteTenant` (locked, name typed, canonical demo refused, queue jobs, sign-in attempts
  and forwarding rejections cleared, `operator.tenant_deleted` audited without a tenant).
- [x] `/ops/tenants/[id]` Danger zone: "Delete company" (type the name, then confirm); storage keys deleted
  after the commit. "Stop viewing" and sign-out still work after the viewed company is deleted.
- [x] Independent review: nothing serious; the impersonation and personal-data findings fixed, the rest
  recorded in B224 as known limits.
- [x] format:check, lint, typecheck, test, db integration (tenant-admin, repos, demo-admin, seed), build,
  e2e ops-tenants + ops + auth (42 passed, 10 desktop-only skipped).
- [x] B225: schedule (name + operator password) / cancel; lockout via the auth lookup; jobs held
  (`crewSystemRepo.crewHold`); nightly purge in `retention.purge`; migration 0033 triggers (stamp, delete
  guard, audit, no real→demo). Tests: tenant-admin integration (schedule, cancel, guards, purge), worker
  `retention.int.test.ts`, job-runner, e2e ops-tenants (schedule, wrong name/password, cancel).
- [x] Deployed as `c8173fa7` (2026-11-02, `pnpm verify` then Deploy run 41456398460; migrations 0031–0033;
  `/api/health` reports the commit).

## Pilot readiness review (2026-11-02)

Nawfel's brief: find every bug, gap and unhandled edge case in the core flows before the first paying pilots,
fix them test first, and give an honest verdict per area. The report for Nawfel is `docs/PILOT-READINESS.md`.
Decisions B219–B222.

Done:
- [x] Baseline: lint, typecheck, test, build, `demo:check` 7/7, `shadow-run:check` 58/58 green; the db
  integration tests, one e2e test and `seed:verify` failed for environment reasons (shared databases) and
  passed on their own.
- [x] Eight independent reviewers (one per area, spec and code only). Their findings checked in the code;
  53 fixes committed, each with a failing test first (core, repository with tenancy case, worker, e2e).
- [x] Hostile archives through the reader; three rehearsals with live Gemini on fresh companies (onboarding,
  messy export, import, shadow run, every report figure recomputed by hand), which found six more defects,
  fixed. AI cost of the rehearsals USD 0.24.
- [x] Before each push: format:check, lint, typecheck, test, test:integration (on a session database,
  `TEST_DATABASE_URL=…/marsa_test_7d`), build, the affected e2e specs, `TZ=UTC demo:check`, `seed:verify`,
  `shadow-run:check`.
- [x] Last batch checked (format, lint, typecheck, test, integration, build, 86 e2e, demo:check, seed:verify,
  shadow-run:check) and pushed.
- [x] Deployed by marsa-4e as `ebf6d8d5` (2026-11-02, after `pnpm verify`): every fix live, email restored.
  The 23:54 UTC reset email arrived, Nawfel released the `demo.tfstate` lease, and marsa-4e raised the budget
  to USD 30 with Nawfel's login (the deploy principal cannot write budgets, so budget changes need a person).

Next concrete step: run the full checks on the last batch, push, then go down "Before the first client" in
`docs/PILOT-READINESS.md`. Open items worth doing next, in order: stream the import upload and reader (lifts
B222); "Can you do better?" read as a new request; USD invoices with AED VAT; multi-route detection across
modes and in Arabic; the shadow run's per-thread and weight-break comparison limits.

## Shadow run report: learned margins and the review fixes (2026-11-02)

Nawfel's review of Creammi LLC's report (nine points). Decision B217.

Done:
- [x] Core `learnedMargins` / `learnedMarginRules` / `shadowCurrency` / `shipmentText`; rows with Shipment,
  Margin, "Marsa vs you" (lower/higher in the forwarder's currency), notes; the new summary; rate book
  margins and "(total)". 42 table-driven tests.
- [x] `priceLane` takes extra margin rules; `dryRunQuote` takes a currency choice and the learned rules,
  and returns the quantity for "no rate" and hand-overs. Observation rows carry the source thread and
  recipients and the organization on file (sold prices named after their thread's customer).
- [x] PDF: wrapped summary and cells, new columns, "Why Marsa did not price", lane margins. Visual pass by a
  separate reviewer: no overlaps or cut text; lane groups spaced a little more.
- [x] `shadow-run:check` offline: 58/58, report regenerated (`storage/exports/shadow-check.pdf`): 12 of
  the forwarder's quotes comparable, 9 within 5%. lint, typecheck, test, test:integration green.
- [x] Audit (2026-11-02): all 14 priced rows and every summary figure of Creammi's report recomputed by
  hand. Fixed the lane of "You sent" (a reply pricing two lanes), real gaps only, same-day ordering by
  time, "›" in the PDF, a missing-exchange-rate line; 4-hour run limit; a silent run (10 min without an AI
  call) counts as stopped. 46 core tests, helper tests, repo tests; lint, test, integration, build, e2e
  (rate-memory, ops) green; `shadow-run:check` 58/58.
- [ ] Not deployed (with migration 0031, the /ops upload fix and the shadow-run lock).

## One shadow run at a time (2026-11-01)

Nawfel: show that a shadow run is in progress and never run two for the same company. Decision B216.

Done:
- [x] `rateMemoryRepo.shadowRunState` (pg-boss job state, tenant-filtered; int test through queued,
  running, failed and completed with a real pg-boss; tenancy case).
- [x] `ops/_lib/shadow-run.ts` `shadowRunBlock` (unit tests) shared by the /ops page and both actions;
  page refreshes while a run is under way; failed run shown with its reason.
- [x] e2e `rate-memory.spec.ts`: after starting a run, Shadow run and Re-run extraction wait with the
  reason. lint, typecheck, test, test:integration, build, rate-memory + ops e2e green.
- [ ] Not deployed (with migration 0031 and the /ops upload fix).

## Import progress and the past-emails panel (2026-11-01)

Nawfel's local test: "done · Rates 1" while most emails were still being read; the /ops panel listed Shadow
run before the upload. Decision B215.

Done:
- [x] Core `importProgress` / `importProgressText` / `importsInProgress` (table-driven tests).
- [x] `messages.rates_read_at` (migration 0031), `rateMemoryRepo.markRatesRead`, `listImports` with
  `pending` and `lastReadAt` (plain table names in the subqueries: drizzle leaves a one-table select's
  columns unqualified). Worker marks each past email when finished; re-run clears the marks.
- [x] Settings › Connections and /ops: status from progress, refresh while reading, kit `FileDrop`; /ops in
  order with Shadow run and Re-run waiting (reason shown) and refused on the server; Setup step uses it.
- [x] Tests: core unit, db int (progress, operator upload, tenancy), worker int (held `rates.observe`:
  "Reading prices", then "Done"; fails without the worker change), e2e `rate-memory.spec.ts` (new company
  on /ops, Settings drop area) plus the specs touching these pages. lint, typecheck, test,
  test:integration, build green. Visual pass at 1440/390 both themes by a separate reviewer: fixed the
  hidden reasons (now a visible line), Re-run enabled with no import, clipped status (wraps).
- [ ] Not deployed (migration 0031, together with the /ops upload fix `bee54f8e`).

### Needs Nawfel (import progress)
- The E2E worker cannot run queued jobs: Playwright starts the web server (with its embedded worker)
  before `global-setup.ts` drops and recreates the `pgboss` schema, so jobs fail with "Queue … does not
  exist". E2E specs therefore cannot follow a job to its end; worker integration tests cover that.

## Import from /ops failed (2026-11-01)

Nawfel's report: "Import past emails" on a company's `/ops` page said "The upload failed. Try again." Cause:
the file row named the operator as uploader, and `files_uploaded_by_tenant_fk` only accepts a user of that
company (500). Fixed in `filesRepo.createUpload` (an operator uploads with no `uploaded_by`; the audit
names them). Reproduced with Playwright, then `rate-memory.int.test.ts` covers the operator path (fails
without the fix). Not deployed yet.

## Gemini paid tier: no switch (2026-11-01)

Nawfel: the key is always on a paid tier, so remove the check, the switch and the env var (B214).

Done:
- [x] Removed `GEMINI_PAID_TIER_CONFIRMED`, the refusal in `callAi()`, the `/ops` card, banner and action, and
  the `platform_settings` table (migration `0030_drop_platform_settings`). Client tenants' AI calls now run.
- [x] `pnpm lint`, `typecheck`, `test`, `test:integration` (ai, db), `build`, `e2e/ops.spec.ts` green.
- [x] Deployed with `infra/scripts/deploy-local.sh demo` (live `3fa7d961`, ready on migration 0030).

## Search engines (2026-11-01)

Google had already indexed `/`, `/privacy` and `/terms` from the sitemap, but showed "usemarsa.com" as the
site name.

Done:
- [x] Search Console: `usemarsa.com` is a Domain property, verified by a `google-site-verification` TXT
  record on `@` at Spaceship (Default Record Group, beside the Spacemail SPF record; keep both). Sitemap
  submitted as `https://usemarsa.com/sitemap.xml` (a Domain property rejects the bare path).
- [x] The landing page carries JSON-LD (`structuredDataFor` in `lib/site-pages.ts`): WebSite named "Marsa"
  for the site name, Organization with the 512px logo. Unit tests, `e2e/site.spec.ts` green.
- [x] Deployed with `infra/scripts/deploy-local.sh` (live was `edbf1463`); the JSON-LD is on the live page.

Left (Nawfel): Bing Webmaster Tools (import from Search Console), a LinkedIn company page. Add its URL to
the Organization as `sameAs` when it exists.

## Monthly results email (2026-11-01)

Nawfel's report: the October results email's link (`/app/reports/2026-10`) "doesn't exist". The report was
written and sent at 03:10 UTC for his own tenant (4 tasks); the page 404s only when opened in the demo
tenant (signed in as a demo user, or the operator viewing as one), whose shifted clock is still in October.
No code change for that.

Done:
- [x] Fixed: on the 2nd to the 7th the job took the current month (`lastMonthStart` in core, shared with the
  Reports page), which would have sent a one-day November report on 2 November and skipped the real one.
- [x] The report and Results emails get their own layout: the period as heading, one paragraph per line,
  the button instead of the bare link (WhatsApp text unchanged). Core unit test, worker integration test,
  `e2e/m8.spec.ts` green.
- [x] Deployed with `infra/scripts/deploy-local.sh` (live was `ad303796`).

## Phone tabs that answer at once (2026-10-31, branch `mobile-instant-tabs`)

Nawfel's report: on a phone, tapping Approvals, Shipments and the other tabs felt slow; it should switch on
the tap like a native app. Decision and details: B213.

Done:
- [x] Measured first (production build, 390 px): every tap showed nothing for 100–240 ms locally and
  220–420 ms with 150 ms of added latency, then the whole page at once (no prefetch, no loading state).
- [x] Kit: `TabBar` `pendingKey` (lit at once, `aria-current` unchanged) and `MobileScreenSkeleton` (home,
  menu, list, search and segmented outlines; tokens only, both themes). Kit tests.
- [x] Web: `pending-navigation.ts` + `LinkInterceptor` transition; `NavTabBar` (outline after 90 ms, live
  region, prefetch of the other tabs when idle or back in the app, phone only, not with Data Saver);
  `staleTimes.static` 30 s; `tracedAction` revalidates the app layout on every `/app` action.
- [x] `e2e/instant-tabs.spec.ts`: the outline and lit tab before the data for all five tabs, with the title
  each page then shows; prefetched tabs open with no request and no outline; a second tap retitles the
  outline without a blink; back puts it away; a tap on the screen shown draws nothing; after approving on a
  phone, Approvals and Home never show the old queue (shown to fail when the invalidation is removed); the
  desktop fetches nothing ahead. 33/33 over three repeats.
- [x] Independent review: the "stale tabs after a decision" finding did not reproduce (the proxy's trace
  cookie already invalidated) but is now explicit and tested; outline made a silent picture with a live
  region, pointer prefetch limited to tabs, Data Saver respected, double taps sent once, test matcher and
  comments fixed. Kept, written down in B213: tabs may be up to 30 s behind work done by others.

Screenshots: `docs/screenshots/instant-tabs-outline-390-{dark,light}.png` (the five outlines as a tap shows
them, before the data).

Verified (2026-10-31): after: a tap lights the tab in 6–12 ms; a prefetched tab is on screen in about
30–85 ms; a cold tap with 400 ms latency shows the outline at about 105 ms. `pnpm typecheck`, `test` (web
395, kit 76), lint (web, scripts, architecture) green. Full `e2e` after the review fixes: 351 passed, 21
failed, the same set as the run before the review fixes, all from this environment: 17 need Mailpit (invites,
password resets, the Outlook pane's "Pass it on", the report and the new tenant's owner invite: SMTP to
localhost:1025 refused), 2 the landing's WhatsApp CTA (the reused server had no `SITE_WHATSAPP_NUMBER`), 1
Chrome's installability check (container Chromium) and 1 the pre-existing MR- reference race below. Every `instant-tabs` test passed at both widths.

Found on the way, not changed (pre-existing): `health.spec` "a server error shows the MR- reference" can fail
under parallel load because the service worker's `/offline.html` precache, about 0.5 s after any page load,
goes through the proxy and overwrites the `mr_trace` cookie the error page reads. Fix idea: do not set the
cookie for that request.

Environment notes for this session: no Docker, so a local Postgres 16 with pgvector 0.6 on port 5433; the
container's Chromium (1243) differs from the one @playwright/test 1.64.1 pins (1248), so specs ran through a
local config with `launchOptions.executablePath` (not committed); no Mailpit, so the mail-reading specs fail
here; a long-running `next start` reused across runs keeps queue names it created, so restart it before each
run (global setup drops the queue schema).

Next concrete step: Nawfel tries it on his phone against a deployed build and merges `mobile-instant-tabs`.

## M14 — Rate memory, history import and the shadow run (started 2026-10-31, on `main`)

M14 gate: passed

Spec: the M14 brief (11-milestones M14, 02 §3.6 steps 6–7 and §3.6b). Decisions B189+ in DECISIONS.md.

Plan (tasks → files → tests):
1. [x] Core, test first: `core/src/rate-memory.ts` (dedupe key, location normalisation, age/validity filter,
   preference order, currency, observation → rate row, context lines, history invariant, dry-run guard),
   enums (`MESSAGE_SOURCES`, observation kinds/statuses/source kinds, import sources), `rules.pricing.rateMemory`,
   answer-key scoring (precision/recall per source kind). → `rate-memory.test.ts`.
2. [x] DB: migration (messages.source + index, `rate_observations`, `imports`, `rate_sheets.system_key`,
   connection kind `mail_import`), `rateMemoryRepo` + `importsRepo`, history excluded from inbox lists and
   counts, `messages.recover` and the coordinator route by source. → cross-tenant + repo int tests.
3. [x] Integrations: Graph `listHistory` (inbox + sentitems, `$filter` on date, nextLink cursor), Gmail
   `listHistory` (`q=after:` + INBOX/SENT labels), archive reader (`.zip` of `.eml` with folders, `.mbox`;
   size caps, zip guard, 25 attachments) with direction inference. → unit tests.
4. [x] AI: prompt `rates.extract_observations` v1 (schema, evidence), golden fixtures + eval suite,
   recordings. → eval + replay.
5. [x] Worker/crew: `mail.backfill`, `history.import` (upload), history processing (classify, attachment text,
   queue `rates.observe`), `rates.observe` (extract → normalise → dedupe → store; rate sheets via the import
   when a template matches), "Re-run extraction". → int tests incl. "history creates nothing".
6. [x] Pricing Officer: memory lookup, evidence context lines, pricing from memory (`source: 'rate_memory'`),
   banner + required confirmation (server-enforced), confirm → `rates` row in "Rate memory (confirmed)",
   reject "wrong rate" → dismissed, "Ask partners for fresh rates", edge case 9 via memory, dry run.
7. [x] Screens: Rates › Rate memory tab (search, table/cards, confirm/dismiss/bulk, source viewer with spans),
   crew "What it learned" line, approval banner/checkbox, Settings › Connections import + list, /ops imports,
   re-run, shadow run, onboarding step. → Playwright 1440/390 both themes.
8. [x] Shadow run: `pnpm shadow-run` + /ops trigger, PDF report. `pnpm fixtures:export` (zip + mbox + answer
   key), `pnpm shadow-run:check` (precision/recall thresholds in 10-testing).
9. [x] Seed: ~40 observations for Kanzara Cargo, Q-1197 priced from rate memory, demo:check scenario,
   seed:verify unchanged.
10. [x] Docs: 02, 05, 06, 09, 10, 11, LEARN-MARSA, DECISIONS. Review ritual + independent reviewer. Gate.

Notes: migration `0028_rate_memory`; Gemini refuses `maxItems` in a response schema (400), so the list is
capped in code; eval 13/13 live (docs/evals/2026-10-31-rates.extract_observations.md), recorded.

Shadow run: `pnpm shadow-run:check` scored 100% precision / 100% recall (58 of 58) live, recorded; offline in 2 s.
Demo: 39 seeded observations, scenario 10 drafts Q-1197 from rate memory (recorded with
`SCENARIO_RECORD=1 SCENARIO_RECORD_MISSING=1`, on `SCENARIOS_PORT=3310 SCENARIOS_WORKER_PORT=3312` because another
session's `next dev` held 3200).

Next concrete step: none for M14. Work through "Needs Nawfel (M14)" below and "Before the first pilot".

### M14 — final verification (2026-10-31)

Gate commands, all green on `main` after the last change:
- `pnpm lint`, `typecheck`, `test` (core coverage held at ≥ 95%), `test:integration` (6/6 packages), `build`.
- `pnpm e2e`: 361 passed (one earlier run lost `accounts.spec` "forged user id" to a timeout under parallel load; it passes alone, 14/14, and the final full run was clean).
- `TZ=UTC pnpm demo:check`: 7 passed, scenario 10 included (Q-1197 drafted from rate memory, offline replay).
- `pnpm seed:verify`: every canonical figure unchanged, plus the rate-memory checks (39 observations, the
  import row, and the Q-1197 lane CNSHK → AEKLF at USD 2,960/40HC).
- `pnpm shadow-run:check`: 32 quote requests, 16 drafted, precision 100% and recall 100% (58 of 58 answer-key
  prices); 2 s offline (thresholds 90% / 80%, 10-testing §4.4).
- `pnpm fixtures:export`, then `pnpm shadow-run` on a fresh throwaway tenant: the .zip and the .mbox each wrote
  the PDF in about 3 s offline (limit 5 minutes). The tenant was removed afterwards.
- Eval `rates.extract_observations`: 13/13 live, recorded (docs/evals/2026-10-31-rates.extract_observations.md).

Review ritual:
1. Checks: above.
2. Spec walk: every M14 requirement in 11-milestones and 02 §3.6 steps 6–7 / §3.6b was checked against the code.
   History never queues crew work (`reachesCrew` / `mayQueueFor`, guards in the coordinator, Pricing Officer and
   tenders, and the int test "history creates nothing"). A remembered price reaches a draft only as a bought rate
   with the banner, and Approve needs "I confirm this rate" on the server (`confirm_rate`). Confirm writes a
   "Rate memory (confirmed)" sheet rate, and "wrong rate" dismisses. The dry run runs in a read-only transaction
   and `callAi({readOnly})`.
3. Independent reviewer: given only the spec and the diff. Findings C1–C10 and G1, G3–G7 and G9 were fixed. G2,
   the all-in comparison in G4, G8 and the customer_query risk in G9 are kept as recorded limits (B212).
4. Browser walk: Playwright at 1440 and 390 in both themes (docs/screenshots/m14-*.png), reviewed by a separate
   visual pass over three rounds. Fixed: the phone cards, the stacked settings form, notice spacing, the /ops
   stats, and the desktop table fitting the settings width with Confirm/Dismiss in view (now asserted in
   `rate-memory.spec.ts`).
5. This entry.

Known limits (B212): .msg files are not read (no MIT/BSD parser chosen, B203). Gmail backfill and Graph Sent
Items are contract-tested against fakes only. Sold prices are context only and never price a quote (B202).
Memory compares per-unit prices, not all-in totals.

### Needs Nawfel (M14)

- Graph Sent Items: run `mail.backfill` on a real Microsoft 365 tenant and confirm that Inbox and Sent Items both
  page through and that the live sync's cursor is untouched.
- Gmail backfill on a real account (`q=after:` with the INBOX and SENT labels).
- The .msg decision (B203): pick an MIT/BSD-licensed parser, or keep asking forwarders for .eml/.mbox exports.
- A real shadow run on a forwarder's own 90-day export: precision and recall against prices a person checks by
  hand, before the pilot conversation.

## Home: three doors (2026-10-30, on `main`)

Contract: `design/screens/Main.dc.html` + `PhoneHome.dc.html`, FEATURES-WOW §7 (with §0 pacing, §9 glow, no
grid). Replaces "Today at a glance" entirely.

Done:
- [x] Design update committed on its own (`bcc01c3c`, `f6aca99b`; a later copy of the folder rolled 60 screens
  back to the grid version, so only its new Main was taken). Renderer: `<sc-for>` lists were dropped, now
  repeated (`2c7e2226`); references re-rendered.
- [x] Core (test first, `home.ts`): `doorOrder`, `decideDoor` / `watchDoor` (quiet states), `comingUp`
  (order and words), `monthSpark`, `crewQuiet`, `finishedLine`; `shortOrganizationName` (names.ts). Removed
  `decisionSplit` groups, `needYou*`, `attentionIssue`; repo `quoteNumbers` became `latestQuoteByShipment`,
  `liveRepo.lastFinishedAt` added (both cross-tenant tested).
- [x] UI (`82d1e7bd`): greeting, three doors (owner: Protected first), Coming up, Just finished (paced),
  quiet states, phone stacked. Deleted the decision bar, glance panel, attention cards, stats row, crew
  cards, Waiting for you, period switch, R shortcut, LIVE tag, `decisions.tsx`, `key-shortcut.tsx`,
  `attention.tsx`, Home's send-all-chases row and ~1,000 lines of dead CSS (plus older dead Home rules).
- [x] Tests (`b7892b77`): `home.spec.ts`, `home-design.spec.ts` (whole page), m2/m4/m6/wow/approvals-batch
  and the demo walk updated; 09-demo Home row and script step rewritten.
- [x] Independent review: 19 findings. Fixed (`57838c51`): money dropped by the pacer's collapse, catches and
  tasks counted twice across the read/stream boundary (catches now carry a `source`), stale live state after a
  server refresh, overlapping animations (gap 1.7 s), the quiet line never coming back, failed tasks missing
  live, catches after a pinned business clock vanishing on reload, a second attention query, "free time ends
  · 3 days over", today's ready dates dropping, quote tie-break, currency of live catches, quiet Watch link,
  colour-only urgency, non-transform transitions on hover, phone list shift, dead `.slide-in`. Kept: the
  tasks-today counter can still drift by one in the same race (counter events carry no id), "tasks today"
  from the workday start (D11), owner order as a per-role constant (B184/B185).
- [x] B186: light `--warn` darkened to pass AA on its tint (the kit's axe check failed since `a3d19ae8`).

Verified (2026-10-30, on `57838c51`): `pnpm lint` ✓, `typecheck` ✓, `test` ✓ (core 1,760 incl. 50 Home),
`test:integration` ✓ (db 664 incl. "Watch agrees with the Needs attention tab": 4 of 142, the same refs, the
first row KCS-10318, AED 3,120 / 18,640, the four Coming up lines; the first full run timed out in `seedDemo`
while an e2e worker from a spec rerun held the database, the rerun alone passed), `build` ✓, `e2e` ✓ (349
passed; Home at 1440/390 in both themes, reduced motion, quiet states and live changes on a company of its
own, one catch delivered twice counted once, desktop fits 1440 × 900), pixel comparison vs references:
0.67% desktop, 1.15–1.29% phone (limits 1% / 2%), `TZ=UTC pnpm demo:check` ✓ (7).

Still differs from the design (data or shell, B185): "MAEU8731518" not "MSKU4821930"; the Just finished
lines are the real tasks in code's words; the ship sits at the real position (near 90%); the sparkline is
the real month; the phone top bar is ~10 px taller and shows the full tenant name.

Next concrete step: none for Home. Continue with "Before the first pilot" under "Needs Nawfel".

## Home: "Today at a glance" (2026-10-30, merged into `redesign-v2` at `f771295b`)

The design update (phone `PhoneHome` and FEATURES-WOW §7) replaced the dot field and the money tile with one
panel; `Main.dc.html` arrived unchanged, so its desktop panel was drawn from the phone's classes (B184). Built
on branch `home-v3` (worktree), then fast-forwarded into `redesign-v2`.

- [x] Design files moved into `design/` (no `v2` folder), Main + PhoneHome references re-rendered (`b84e5f7c`).
- [x] Core: `needYou` / `needYouText` / `attentionTone` / `attentionIssue` (`home.ts`), `routeBadge` +
  `nearDay` (`geo/route-badge.ts`, position from `mapPosition` so Home and the Map agree), tests first.
- [x] Loader + UI: three headline numbers (owner: money first), chips, one live caption (stable live
  region), up to four cards = the Needs attention tab's first rows, phone swipe row; "quote requests answered";
  captions name the supplier; demo KCS-10342 gate-in carrier email ("Loading").
- [x] Independent review (14 findings): fixed the card semantics (list of real links), never-departed
  shipments at sea, past dates said as future, stale stops, arrival dated by ETA, owner phone column, the
  destination dot, label overflow, quote named for the wrong approval, non-uuid quote ids, weak tests. Kept
  (B184): the badge pulse and "All n →" (both designs draw them), owner order tied to the role.

Verified (2026-10-30, on `f771295b`): `pnpm lint` ✓, `typecheck` ✓, `test` ✓, `test:integration` ✓ (incl.
"on track and need you agree with the Needs attention tab": 138 of 142, KCS-10291/10318/10342/10377,
"1 urgent · 2 to check · 1 waiting on you"), `build` ✓, `e2e` ✓ (347 passed: `home.spec.ts` at 1440/390 in
light and dark, reduced motion, a live catch on its own tenant counting 0 → 410 with one caption, reduced
motion jumping straight to 410; `home-design.spec.ts` pixel-compares the panel with the references:
0.60% desktop, 1.01% phone, limits 1% / 1.5%), `TZ=UTC pnpm demo:check` ✓ (7), `seed:verify --test` ✓ on a
fresh seed at `2026-10-27T09:46`.

Still differs from the design (data, deliberately; B184): KCS-10318's badge sits near 90% (real dates) where
the design draws 72%; "Left Sun 25" (seeded departure) not "Mon 26"; chips read overcharges AED 3,120 /
unbilled AED 0 (INV-3307 is an overcharge) not 2,150 / 970; "21 quote requests answered today" (23 arrived,
three drafts wait) not 23; "Weight mismatch on B/L" not "…on the draft B/L"; free-time fees avoided stays
AED 0 (no provable source yet). Shell-level, not Home: the phone top bar is 12 px taller than PhoneHome's; the
LIVE pill reads "Crew quiet right now" when no seeded task is working.

(Superseded by "Home: three doors" above. The designer's desktop `Main.dc.html` now exists and the grid
removal is in FEATURES-WOW §9.)

## Wow features (branch `redesign-v2`, started 2026-10-29)

The contract is `design/FEATURES-WOW.md` (moved from `design/v2/`, whose screens replaced `design/screens`; the
references in `design/reference/` are rendered at the final animation frame). Order of work (its §10, with Home and
Approvals before the globe as asked):

- [x] Design files moved into `design/`, references re-rendered (`a72d555`).
- [x] **§0 Shared blocks** (`850e559`, `0d7ed50`): crew_tasks / task_steps / crew_events (0025) + NOTIFY;
  `/api/live` SSE (tenant scoped, Last-Event-ID, cross-tenant tested); `crewTask()` / `recordTask()` /
  `emitCrewEvent()` in every crew pipeline (code-built labels in core `step-labels.ts`); counters from crew task
  audit rows; motion kit + pacer in `packages/ui`; page background (§9).
- [x] **§6 Tracking** (`56b0ebf`, `87aeca9`, `6b1d931`, `ca41b8e`): core `tracking/` (DCSA kinds, per-source
  tables, dedup, document-over-email priority, shipment dates/stage forward only, free-time clocks, alerts,
  `clocksFromFacts`); `transport_events` + `free_time_alerts` (0026); `tracking.extract_milestones` prompt (8
  golden cases, recorded, 8/8); email `TrackingSource` + fake; `tracking.read` + hourly `tracking.free_time_scan`;
  delay heads-up and free-time notes as approvals; CSO replies cite source/age; shipment page milestones + Free
  time; Shipments chip + "Free time ending" filter + Map view; Settings › Tracking. One free day left counts as
  "needs attention"; two or more is "coming up" (B180).
- [x] **Hours removed (B175)** (`90278eb`): setting, figures, narratives (re-recorded 15/15).
- [x] **§11 Landing globe** (merged `c9cefdc`): core `geo/`, Natural Earth dots (map SVG + globe points), canvas
  globe; Lighthouse 84 → 84, LCP unchanged.
- [x] **§7 Home** (`f1eaf8a`): decision bar, on track dots, money protected (B178), stats, crew cards, Just finished,
  Coming up, owner layout, phone; sidebar Map / Live (pulse) / Results. Main 2.4% (dark), visual review fixes done.
- [x] **§4 Results** (`02d3ea9`): Results 3.0% (dark); PDF; send to owner (internalNotify).
- [x] **§8 Approvals** (`9478ae7` + fix): evidence board, play-through, "n of m traced"; phone bottom sheet.
- [x] **§5 Map** (`fcb0d94`), **§1 Live** (`549979e`), **§2 Replay** (`cfaf7a1`, `b9101a4`).
- [x] **§3 X-ray** (`c03b8de`, `ea83b68`): field boxes from the PDF text layer, `document.locate_fields` for
  scans only (5 golden scans, IoU ≥ 0.5, 5/5 on Gemini, B179); `/app/checks/[id]/xray` with pdf.js (unpdf) in the
  browser; demo KCS-10342 documents are the committed PDFs with committed locations; e2e `xray.spec.ts` (4 pass).
  Note: the KCS fixture PDFs print 10.5px text in the top fifth of A4, so at 100% the pages read small; a fuller
  fixture layout would demo better but means re-recording the KCS AI fixtures (follow-up, optional).
- [x] **Demo seed** (`900cb02`, `8028e89`): carrier emails + milestones, KCS-10232 free time ending in 2 days
  (AED 350/day from the notice), KCS-10340 free time unknown, departures/transhipment; recorded traces for five
  crew members (Q-1194's 41 s Replay); the reset clears crew traces and tracking rows first. `seed:verify`
  passes at `--anchor=2026-10-27T09:46`. 09-demo: canonical values of the wow screens + one script step per
  feature (`3829244`).
- [x] **e2e** (`68daa56`): `wow.spec.ts` (19 pass) + `xray.spec.ts` (4); m2/m4/m8 updated to the new Home,
  evidence board and hours removal; Home chase grouping (B108) restored; Home "today" stats from midnight (D11);
  the owner's report links to its own week again; phone map rebuilt to the PhoneMap bottom sheet.
- [x] **Visual pass** (`e56558a`, `0408a46`): subagent comparisons of every wow screen against the references
  (dark): Approvals gets "How this draft was made" (recorded steps) and "When you approve"; Replay's header badge,
  one stage panel, player card, source chips; Live counters' numerals and the Chief of Staff's schedule words;
  Map dark tokens, named ports only for the selection, flowing selected arc, the phone map framing the selected
  route with the PhoneMap sheet and tab bar; Results named periods, manager-only send with an absolute link.
- [x] **Independent review** (`84a03d0`): 14 findings; fixed the transhipment-port discharge (B181), the double
  currency conversion of live catches, past-free-time wording and drafts (B182), Results' "customer told" claim,
  X-ray rotation and page ranges, date-only times on the map, retry recovery of milestones, SSE heartbeat leak /
  bad payload / listener wait, Home's month window, per-option margin tracing. Left open below.
- [x] **Checks (2026-10-30, `d9b2f6d`)**: `pnpm lint` ✓, `typecheck` ✓, `test` ✓ (core 1,693, branches 95.0%),
  `test:integration` ✓, `build` ✓, `e2e` ✓ (333 passed, both widths), `TZ=UTC pnpm demo:check` ✓ (7),
  `format:check` ✓, `seed:verify` ✓ at `--anchor=2026-10-27T09:46`. Evals of the changed suites on Gemini and
  replayed offline: `document.locate_fields` 5/5 (IoU ≥ 0.5), `tracking.extract_milestones` 13/13,
  `report.write_narrative` 15/15. Landing Lighthouse 84 → 84 (globe off the LCP path).

### Wow features — final verification

What was verified, and how:
- **§0 shared blocks**: SSE `/api/live` tenant-scoped (cross-tenant integration test, Last-Event-ID replay test);
  every crew pipeline records steps with code-built labels (`step-labels.ts`); pacer unit tests; reduced motion
  shows final values (e2e in dark + reduced motion on Home, Live, Replay, X-ray).
- **§1 Live / §2 Replay**: seeded traces of five crew members; Q-1194 replays 09:41:20 → 09:42:01 (41 s) from its
  recorded steps; nothing animates without a real event (no timers in product code).
- **§3 X-ray**: boxes from the PDF text layer (exact), model only for scans (B179), rotated pages and combined
  files handled (unit tests); "location not found" e2e; KCS-10342's real PDFs in the demo.
- **§4 Results / §7 Home / §8 Approvals**: canonical numbers in 09-demo ("138 of 142", AED 3,120 protected, 7
  decisions); "n of m traced" counts only numbers with stored evidence; no time-saved figure anywhere (B175,
  e2e asserts it).
- **§5 Map**: positions from milestones, else a labelled schedule estimate; lanes above 60 shipments.
- **§6 Tracking**: DCSA milestones from carrier emails and documents with evidence; dedup, document-over-email,
  destination-only arrival (B181); free-time engine with sources (notice → agreement → default, never assumed),
  AED only with a known rate; alerts at 3/1/0 as notifications and an approval-gated customer note; demo
  KCS-10232 (2 days, AED 350/day) and KCS-10340 (unknown).
- **§9 page background, §11 landing globe**: canvas globe pauses off-screen and hidden, still frame with
  reduced motion.

Open (not done, deliberately or for later):
- The weekly report keeps linking to its own report page and the brief to Home, not to Results (B182 says why).
- Results does not yet count "containers collected or returned in time" (§6.2); it lists free-time warnings with
  their real outcome.
- After the live listener reconnects, open streams do not re-read the events missed during the outage (a page
  reload does); the reconnect backlog is capped at 500 events.
- Detention free days are not read from the arrival notice (only agreement or default).
- Visual: the Approvals header keeps its actions on their own row (the design puts them beside the title); the
  phone map header is the shared phone header (back + title) rather than the design's list icon; the KCS fixture
  PDFs print small text in the top fifth of A4, so the X-ray pages read small at 100% (a fuller fixture would need
  the KCS AI fixtures re-recorded).

### Needs Nawfel (wow features)

- **Baseline capture plan.** Results and the weekly report compare with `settings.baseline` (Operator console ›
  tenant › Baseline), measured during the two-week diagnostic: median first reply to quote requests (from the
  quotes@ mailbox: request received → first reply sent, two weeks of threads), share answered the same day,
  invoices checked per week and errors found (a sample of 50 paid supplier invoices re-checked), and document
  errors found on 20 shipments. Enter `measuredFrom`/`measuredTo` and each metric (or "not measured" / "spot
  checks"); go-live is the day after `measuredTo`. Without it the "before Marsa" lines stay hidden.
- **When to add a tracking source beyond email.** Email covers what carriers already send. Add a carrier or
  aggregator API (behind `TrackingSource`) when a pilot has (a) more than ~20% of active containers with no
  milestone email in 48 h at sea, or (b) a demurrage charge that an earlier milestone would have avoided, or
  (c) a customer asking for live positions; budget for a paid aggregator account then (not created: no paid
  sign-ups). `VesselPositionProvider` has only the fake today.
- **Bounding-box model and cost.** `document.locate_fields` runs on `AI_MODEL_SMART` (`gemini-3.8-flash`) only for
  pages without a text layer: about $0.008 a page in the eval runs, $0 for text PDFs. If a pilot's documents are
  mostly scans, expect roughly that per scanned page; switching it to `AI_MODEL_FAST` is a one-line tier change
  in `prompts/document.locate_fields/v1.md`, to be checked against the 5-case golden set first (IoU ≥ 0.5).
- Working notes: `pnpm design:serve --seed` then `pnpm design:shots --route … --desktop X --phone Y --theme dark`.
  A server component cannot pass a function to a client component (CountUp uses `{ kind: 'amount' }`).

## Redesign (branch `redesign-v2`, started 2026-10-29)

The contract is `design/IMPLEMENTATION.md`; the visual source of truth is `design/screens/*.dc.html` and the
rendered references in `design/reference/` (`pnpm design:render`). Presentation only: routes, actions, data,
permissions and rules stay as they are.

**Nawfel's rule (2026-10-29):** the new design replaces the old one completely. No "v2" naming anywhere and
no deprecated code left: at the end the code reads as if there had never been another design. The old
Harbour design files are deleted (not moved to a `v1` folder). The only transitional bridge is
`packages/ui/styles/legacy/` (the old kit CSS, still loaded under `marsa.css`) plus the token aliases marked
TEMPORARY in `marsa.css`; both are deleted when the last screen has moved (R7 checks with a grep for `m-`,
`mm-`, `legacy`, `harbour`, `v2`).

**Stages:** step 0 reference renderer · R0 foundations · R1 shells · R2 core components · R3 daily work ·
R4 rest of the app · R5 operator console · R6 landing · R7 QA. Each stage ends with every check, a
reviewer subagent on the diff, and a note here.

- [x] Step 0: `scripts/design-render.ts` (`pnpm design:render`), 118 reference PNGs, Geist fonts.
- [x] **R0 Foundations.**
  - Geist + Geist Mono via `next/font/local` (Manrope / JetBrains Mono deleted).
  - `packages/ui/styles/marsa.css`: tokens on `:root[data-theme]`, base and shared classes from the design
    files' common CSS. Old kit CSS parked in `styles/legacy/`, old components in `src/legacy/`
    (`@marsa/ui/legacy`); every screen imports from there until it moves.
  - Theme: cookie `marsa-theme` (`THEME_COOKIE` in `@marsa/core/enums`), resolved in the root layout
    (`lib/theme.ts`, route default light for `/`, `/privacy`, `/terms`, dark elsewhere), `<html data-theme>`
    server-rendered, `generateViewport` theme colour. `users.theme` (migration 0024) saved by the toggle
    (`saveThemeAction`), copied to the cookie at sign-in. `ThemeToggle` (icon + segmented) with tests.
  - `/dev/kit` moves to the end of R2 (it shows the components R2 builds).
  - Tooling: `pnpm design:serve [--seed]` (next dev on :3200, seeded E2E database, canonical clock, dev badge
    off), `pnpm design:shots --route … --desktop Ref --phone Ref [--theme] [--viewport]` (pixelmatch).
    Gotcha: running the web `typecheck` (it runs `next typegen`) while design:serve runs sends the dev
    server into a reload loop; use `npx tsc --noEmit -p apps/web/tsconfig.json` instead, or restart it.
  - Fixed on the way: `tenancy.int.test.ts` did not classify `platformSettingsRepo` (failing on main).
- [x] **R1 Shells.**
  - [x] AppShell sidebar (company menu → settings/team/connections, bell link with unread dot, Search
    button + palette, one `nav "Main"` with Today / Work / Your crew groups, approvals count, active
    shipments, crew working, Settings, Help → WhatsApp support when set, account menu with profile and
    sign out, theme switch). Tenders and Ask (package-dependent) sit in Work and Your crew.
  - [x] MobileShell: 56 px top bar (logo + company on Home, search + bell), back + centred title on
    details, 84 px tab bar (`nav "Main"`), sticky action bar; body is a `<main>`.
  - [x] OpsShell: Marsa Ops sidebar; environment badge in place of the design's "Operator" badge (the user
    row says Operator), search field, tenant switcher, version, offline-demo flag, account menu, theme.
  - [x] CommandPalette: grouped records, recents, Go to with counts, Actions (New quote / New shipment with
    N‑Q / N‑S shortcuts), ↑/↓/↵/esc.
  - [x] Checks + reviewer. Reviewer findings fixed: palette opens only when its button is visible, recents
    scoped per user and tenant (app links only), shortcut edge cases; theme copied at every sign-in (password,
    demo link, Microsoft); focus ring on --accent-text (3:1 in light); fixed colours as tokens; counts read as
    words; labelled sidebar landmark; skip link in the form layout; arrow keys on Light/Dark; e2e
    `theme.spec.ts`. Also fixed: "End" of View as landed on /ops (B170, failing on main too).
    Open: the Outlook panel runs in a third-party iframe, where a `SameSite=Lax` cookie is not stored, so
    its theme switch cannot persist there (R4: decide SameSite=None; Secure for the add-in, or local state).
- [x] **R2 Core components.** `packages/ui`: Button/IconButton/Kbd, StatusDot/Badge/CountBadge, Panel/Section/
  PageHeader/Breadcrumbs/Divider, Stack/Cluster/Grid, ListRow/IconTile/Avatar, DataTable, FactsStrip/Fact,
  KeyValue, ProgressSteps, Timeline, CheckList/CheckLine, Stat/Progress, Tabs (counts)/Segmented/Switch/
  Select/Label/Input/InputWithSuffix/Textarea/SearchField/Checkbox/FileDrop, Dialog/PaletteDialog/Toast,
  EmptyState/ErrorState/Notice/Skeleton/LoadingRows, Menu, shells, ThemeToggle; unit tests (`kit.test.tsx`,
  98 ui tests). `/dev/kit` rebuilt from Foundations (colour cards read live tokens). `docs/08-design-system.md`
  rewritten. Last full run (after R1 fixes): 278 passed, 7 failed (kit spec ahead of its page, skip link at
  360 px) → fixed and re-run green. Reviewer findings fixed (stretched-link rows, FileDrop focus, Section
  ids, step/timeline states in words, dialog drag-close, DataTable rowHref/footer/density/muted/width, Tabs
  size, Stat delta tone, badge sizes, FilterButton/FilterMenu/FilterChips, MobileList/MobileListItem/Cell,
  phone field sizes, shadow tokens). Not done (low): toasts as one persistent live region; menus closing on
  focus-out; plain `<a>` navigation (full page loads, as before).
- [x] **R3 Daily work.** Home → Approvals (+detail) → Shipments → Shipment detail (+activity,
  documents) → Document check; desktop and phone; each compared with design:shots.
  - [x] Home (`/app`): Main 1.5% / PhoneHome 0.9% differing pixels. Remaining: data (company name, row
    texts), the shipments table's column widths (data), lucide icons vs the design's hand-drawn ones (invoice
    receipt edge), no bell dot (the seed has no notifications for Faisal: Needs Nawfel). Kept beyond the
    design: "≈ N staff hours saved" in the Today meta line (02 §2.12); crew problems and unsure emails as
    notices. Dropped per design: inline "Approve & send" on Home rows (one action per row; the decision page
    has it) and the phone's shipments-to-watch and activity lists (Shipments and Crew tabs have them).
  - [x] Approvals (`/app/approvals`, `/[id]`): Approvals 1.5% desktop; PhoneApprovals 6.4%, PhoneApproval
    6–8% (phone: data rows, the bell dot, the design's "…" menu where we keep previous/next chevrons, folded
    rows' icons). Kept beyond the design: "Approve & send" wording (09-demo and every spec use it; the
    design writes "Approve and send"), previous/next on the phone, "Chases to send" panel, history.
    Changed: the price shows one option at a time (recommended first) with an option switch; the phone's
    checks and draft fold into rows (editing opens the draft). Dot colour: accent when it waits for you.
    Removed from Home rows: the inline Approve (QuickApprove stays on the shipment page for now).
  - [x] Shipments (`/app/shipments`): Shipments 2.3%, PhoneShipments 5.8% (data rows; the design's frame
    shrinks its 56 px phone header, we keep 56). View tabs need `listRows` `week` filter (added, with an
    integration test that the lists match the counts); Delivered = the existing stage filter. Omitted:
    the "Handled by" filter (no backend filter). Dropped per design: the KPI cards' sea/air/road split and
    missing/mismatch split (tab counts say it once); the phone's "needs attention first" mode (chips now).
  - [x] Shipment detail (`/[ref]`, `/activity`, `/documents/[id]`): ShipmentDetail 3.4%, PhoneShipmentDetail
    5.8% + extra sections. Next-step panel from the drafted chase; missing documents first. Omitted: the
    "All emails" link (no per-shipment email list) and inline mono IDs in email subjects (plain text data).
    "More actions" holds "All activity and notes" (the only extra action).
  - [x] Document check (`/app/checks/[id]`): DocumentCheck 2.1–2.4%, PhoneDocumentCheck 4%. The header
    carries the decision; phone folds matches and sources. "Show N more matching fields" stays a line of
    text (nothing to expand: the fields are listed).
  - [x] R3 checks + reviewer (2026-10-29). Full suite: 5 e2e failures, fixed (a long phone notice that would not wrap
    and widened the phone layout to 682 px; specs still on old select classes, Home's unsure-email link,
    and a sidebar test whose Shipments page no longer scrolls at 1440, now on a shipment page). Reviewer
    fixes: tab counts are the totals of the lists they open under the current mode/customer/search
    (`viewCounts`, integration test); the recommended option is marked again ("Recommended · customer
    usually picks cheapest", e2e at both widths); the phone Shipments has Mode/Status/Customer and
    Delivered; the phone draft fold no longer closes after editing; Home's "N more" names two; sr-only h1s
    on three phone pages; record lists are regions, not navs; phone document check has "Edit request";
    a new e2e covers QuickApprove refused on the shipment page. Kept: the view tabs replace the status
    filter (Delivered is itself a status).
- [ ] **R4 Rest of the app (plan).** One screen at a time, each from its `design/screens` file, desktop and
  phone, compared with `pnpm design:shots`, its e2e specs moved off old classes/copy (never weaker), committed:
  1. Quotes (`/app/quotes` list with view tabs + October rail, `/all`, `/checkins`; Quotes, PhoneQuotes),
     QuoteNew, QuoteDetail. Specs: m9, m10.
  2. Invoices (+`/all`), InvoiceDetail (Invoices, PhoneInvoices, InvoiceDetail, PhoneInvoiceDetail). m7, m11.
  3. Customers (+`/new`), CustomerDetail. m10, m11.
  4. Crew, CrewMember (+ phone). m12.
  5. Reports (+`[period]`, OwnerBrief, PhoneReports). m8.
  6. Inbox (+`[id]`, PhoneInbox), Notifications (+ phone). m5.
  7. Search page (SearchPalette, PhoneSearch), Ask, More (PhoneMore with theme segmented).
  8. Settings (every section, Settings + PhoneSettings; auto-send switches locked, D7), Setup (Onboarding).
  9. Tenders (+`[id]`). m11.
  10. Login family (Login, PhoneLogin: `/login`, forgot, reset, invite), Outlook panel (+ sign-in; the
      theme in the add-in iframe), WhatsApp simulator (`/demo/whatsapp`, `/ops/demo/whatsapp`), States.
  Then every check, a reviewer subagent on the R4 diff, and a note here.
  - [x] Quotes list (`/app/quotes`; `/all` redirects to its matching view; `/checkins`): Quotes 3.5%,
    PhoneQuotes 3.7% (data: rows, counts, more follow-ups and quiet customers). The pipeline board became
    the design's list: view tabs whose counts are the totals of the lists they open (`pipelineRepo.
    listQuotes` / `viewCounts`, integration-tested, seed:verify reads them), search over number, customer
    and route, Mode and Customer filters, 10 rows a page (the design shows 6). "Handled by" comes from core
    `quoteHandledBy` (Procurement while partner rates come in, Pricing to sent, Sales from the first
    follow-up). A row that waits on you opens the decision; the decision page now links the quote number to
    its page. Phone: opens from More with a back button (no tab bar), Waiting/Sent/Won/Lost, "Needs a
    follow-up", quiet customers, "All quotes". Kept beyond the design: an Expired view, the Week/Month
    switch beside the period heading, the lost reasons on the Lost view. Omitted: Export (no quotes export
    exists), the "Handled by" filter, the requests delta, the phone's "USD 2,840 so far" (a partner's best
    rate is not on the quote yet: Needs Nawfel if wanted). Won/Lost views are the period's (the old list's
    all-time won/lost are under All).
  - [x] New quote (`/app/quotes/new`): QuoteNew 4.6% (the design's structured cargo grid and live price
    are not built: the request is typed in plain words and the Pricing Officer prices it, as before; a live
    price would need pricing from the form — Needs Nawfel if wanted). Fieldset sections, Mode as a
    segmented radio, "Create draft" with "The draft goes to Approvals. Nothing is sent yet."
  - [x] Quote detail (`/app/quotes/[id]`): QuoteDetail 2.3%. Route title with the state badge, customer
    link and sent line; "Mark as lost" / "Mark as won" open dialogs (the dialog is the confirmation); the
    next step shows the pending draft beside it (quote activity now returns the decision's payload and crew
    member); facts strip. Kept beyond the design: options table, partner rates, conversation, history, the
    customer's details and the status steps, re-price when expired, the Sales Coordinator's suggestion.
    Omitted: "Not now" (no snooze for a draft) and "Rule applied" (no link from a quote to the learned
    rule that shaped it).

  - [x] Invoices list (`/app/invoices`; `/all` redirects to its matching view): Invoices 1.7%, PhoneInvoices
    4.9% (data: a fifth flag, INV-3307, today's scenario; the design shows four). One list with view tabs
    Needs review / Ready to post / Posted / All whose counts are the totals of the lists they open
    (`supplierInvoicesRepo.listInvoices` / `viewCounts`, integration-tested; seed:verify reads the 14 ready
    and the design's four flags), search over supplier, invoice number and shipment, Supplier / Issue /
    Received filters (Issue lists an invoice under its headline only, core `categoryKinds`), 10 rows a page.
    "Needs review" lists what waits for a decision first (newest), then what was sent back (longest
    waiting), with "Asked supplier to confirm · Thu 22 Oct" from the declined approval and "Waiting for
    carrier/supplier" by the supplier's kind. The batch bar "N invoices passed every check · AED …" with
    "Approve batch" (the old "Post all"; opens the batch approval once prepared). Beside it the period's
    figures (Today/Month/Quarter kept, as before). The sidebar's Invoices entry shows the count to review
    (shell). Kept beyond the design: Upload invoice (in place of Export, which has no backend: omitted).
  - [x] Invoice page (`/app/invoices/[id]`): InvoiceDetail 2.6%, PhoneInvoiceDetail 4.0%. The heading is
    what the checks found ("Total is AED 2,150 above its lines"), the status badge beside it; Post anyway
    (approves the own posting approval with the failed checks confirmed, through `approveAction`; its
    `next` now allows `/app/invoices/[id]?approved=1`), Post corrected total (in "Hold"'s place: there is
    no hold), Ask supplier to correct. Lines against the quote with the totals and the difference; the
    unbilled cost (Full package: "Add to customer invoice" opens the Cost Controller's pending
    `bill_unbilled_cost` approval when there is one; no Dismiss, no backend); the email to the supplier
    (`supplierQuery`: the latest send_email approval for the invoice, with its state); Checks (failed
    first, triangles); "Where the numbers come from" (the extraction's source quotes, the total marked;
    seeded invoices keep no quotes, so the lines "As read from the invoice"); This invoice. Phone: the
    figure in the heading in warn, failed checks left to the heading, the unbilled cost as one line, the
    action bar "Post corrected" + "Ask supplier to correct", Post anyway below (the design's "…" menu is
    not built). The old split screen (`_components/screen.tsx`, 940 lines) and its check tiles are deleted.
  - [x] Shell on the way: the phone's sticky action bar renders inside `<main>` (it is fixed, so nothing
    moves; axe flagged it outside every landmark); the sidebar's Invoices entry shows the count to review.
    The seed links its decided invoice postings to their invoice (subject and ids), as a live run does.
    Checks: lint, typecheck, unit (core 1,389, ui 98, web 308), integration (supplier invoices, tenancy,
    seed), seed:verify, e2e m7/m2/m4/m6/m12/m12-phone/kit/screens/approvals-batch at both widths. Gotcha: the
    seed integration test and e2e share the test database; never run them at the same time.

  - [x] Customers list (`/app/customers`): Customers 2.9% desktop (data: column widths, rows). Header
    "N companies" + Add customer; the gone-quiet bar (open check-ins, three named, "Review check-ins" when the
    Sales Coordinator is in the package); view tabs All / Shipping now / Gone quiet / Own margin rules whose
    counts are the totals under the search and filters (pure `customerListPage`, unit-tested); search over
    name, place, emails, contact names and emails; Payment terms (the terms in use + Not set) and Balance due
    (owes money / overdue) filters; 10 a page. Columns as designed: Quotes this year and Won % use the
    approval's definition (`customerQuoteStats`: quotes created this local year, won of those; Al Majid 31 /
    39%). Notes: one line per customer, ranked (core shipment state of the most urgent shipment needing
    attention, quote waiting for approval, overdue balance, gone quiet "usually …", partner rates, follow-up
    drafted, being priced, sent N ago), noted rows first. Omitted: the Industry filter (no industry is stored:
    Needs Nawfel if wanted). Phone (no design): opens from More with back, search, All / Shipping / Gone quiet,
    the gone-quiet bar, item rows, Show more. The seed has 29 customers (09 §2's 30 companies include Mundra,
    a consignee).
  - [x] Customer page (`/app/customers/[id]`): CustomerDetail 2.6%. Avatar initials, "Customer · place",
    Edit details (the basic fields in a dialog; the old inline Details card is gone) and New quote (opens
    `/app/quotes/new?customer=…` with the customer chosen) for owner/sales/management; facts Open shipments,
    Quotes this year, Won "12 (39%)", Balance due, Overdue, Payment terms (money hidden from operations staff
    when `showFinancialsToOperations` is off); the suggestion from the newest unposted supplier invoice on
    their shipments with an unbilled cost (`unpostedOnCustomer` + the invoice page's `loadDetail` hint: "AED
    600 of waiting time at port was never billed · On KCS-10305 · from Gulf Line Haulage invoice INV-20931";
    "Add to invoice" only when the Cost Controller's billing approval waits, D31); link tabs Overview /
    Shipments / Quotes / Invoices (`?tab=`); shipments from `shipmentViewsRepo.listRows` (key date and state
    as on Shipments), quotes from `pipelineRepo.listQuotes` + `cardView` (states as on Quotes); aside Contacts
    (+ language, emails, phones), Rules for this customer (flags in words, margin rules or the company default,
    crew rules, knowledge), "Money on KCS-10318" (first shipment in urgency order with financials). Kept beyond
    the design: the WhatsApp conversation on the overview. Omitted: the Contacts "Add" link (no add-contact
    action). The quote-detail layout classes are now generic `detail-*` (shared).
  - [x] New customer (`/new`) in the new kit (panel form, breadcrumbs); `CustomerForm` moved off the legacy kit.
    Checks: lint, typecheck, unit (web 314), integration (repos, tenancy incl. `unpostedOnCustomer`, supplier
    invoices: 473), e2e m10 / customers-new / m12-phone / m9 / m2 / screens at both widths (after `pnpm build`:
    e2e serves `next start`).

  - [x] Crew (`/app/crew`): Crew 1.1% desktop, PhoneCrew 4.6% (dark). The cards became the design's table
    grouped by package (Operations · Core, Sales · Growth, Finance and more · Full package; "Not in your
    package yet" on a group outside it): icon, title, "Assists …" with "N learned rules to confirm" (links to
    What it learned, above the row's stretched link), Today and Track record as value + label (view
    `roleFigures`, unit-tested with singulars and empty figures), status dot (Scheduled in info). Not-hired
    rows: the pitch, "Already spotted AED 600 this week in your invoices" for the Cost Controller, no link.
    Header "Crew", "9 crew members assist your teams…", package + "Supervised by Nawfel · quality review
    on Thursdays", Talk to your operator (WhatsApp, when someone is not hired). Phone: opens from More with
    back (no tab bar), "9 crew members · 8 working today" (kept "today": it is Home's count, the design's
    "now" would be another figure), groups as lists with one line each, the not-hired names in one card that
    opens the operator's WhatsApp. 09-demo and 02 §2.10 copy updated to the design.
  - [x] Crew member (`/app/crew/[roleKey]`): CrewMember 2.3%, PhoneCrewMember 3.5%. Breadcrumb Crew, 44 px
    icon, "Assists your pricing team. Turns quote requests …", status line (status, package, "A person
    approves every quote"), the settings button ("Pricing rules" etc.) and the mode switch (D9, kept beyond
    the design) in the header; each pending proposal as "New rule to confirm" above the tabs (Ignore / Make
    it a rule, "Change the wording" kept); tabs with the learned count; Overview: the month's facts (big
    strip), "Today: 23 quotes drafted", rules it learned (Turn off / Turn on), recent activity (5, time today
    or the day), rate sheets as status dots and margin rules in the aside. Phone: Overview/Rules/Learned/
    Activity segments, the proposal card with 44 px buttons, the month's three facts + "Today: … · 34
    handed to a person" (the design labels the trio "Today", but two of its figures are monthly: kept the
    month), recent work with "N active rules", then rate sheets and a Status section with the mode switch.
    Omitted: the design's second line under activity entries (the audit log keeps one summary). Forms moved
    to the new kit. Checks: lint, typecheck, unit (web 315, ui 98), build, e2e m12 / m12-phone / screens /
    kit at both widths.

  - [x] Reports (`/app/reports`, `/[period]`): Reports 0.85% desktop, PhoneReports 2.9% (both themes). Header
    "Weekly results · written by your Chief of Staff", the period, "Compared with … during your diagnostic, 8
    to 19 September."; Weekly/Monthly, Send to owner (secondary; it goes on the brief's channel, WhatsApp or
    email, so the button no longer says WhatsApp: 02 §2.12 updated), Download PDF (primary). The figures
    strip, Tasks per day (a month: no figures over 28–31 bars, a day label every five), By crew member with
    "Others (n)" muted, the before-and-after table (words start with a capital, the change in ok/warn).
    "Earlier reports" mixes weekly and monthly, newest period first (view `earlierReports`, unit-tested;
    `listReports` now returns the kind and `createdAt`), with "written Monday 06:00": `createdAt` is when the
    Chief of Staff composed it, and one written on demand is not sent, so it never says "sent". Phone: back to
    More with no tab bar (as Quotes, Customers, Crew; replaces DECISIONS' old "tab bar with More lit"), the
    period under the title, "Your crew handled 3,412 tasks" and two lines, bars with the busiest day in
    accent, before and after as `before → now`, earlier reports, Download PDF in the top bar. Kept beyond the
    design: the narrative in English/العربية (D30), the hours estimate's minutes tooltip, the Cost
    Controller's recovered costs, the Credit Controller's "Not reminded automatically", and on the phone
    "Send to owner" at the end. Dropped on the phone per design: By crew member (on desktop) and the change
    column. The phone's share icon is Download PDF (no share sheet). Checks: lint, typecheck, unit (web 318,
    ui 98), build, e2e m8 / m12 (reminders) / m12-phone / authz at both widths.

  - [x] Inbox (`/app/inbox`, `/[id]`): Inbox 3.7% desktop, PhoneInbox 3.2% (data: the seed has no unsure
    emails and no attachment read today). "Emails to sort" became the design's inbox of every inbound email
    and WhatsApp message (B171): views All / Needs a person / Linked / Unlinked (phone: All / Emails /
    WhatsApp / Needs a person) from `inboxRepo.listInbox` / `inboxCounts` (integration- and tenancy-tested),
    25 a page with Newer/Older. Rows: accent dot when it waits for you, sender, time (clock today, date
    before), subject or the chat's words, chips from data (`inbox/_lib/view.ts`, unit-tested: link, crew
    member by classification, quote state, invoice state, WhatsApp answered/handed over, attachments).
    Desktop opens the view's newest message beside the list and `/[id]` keeps the view; the pane has the
    place badge with "by … · time", Link to another shipment (dialog) and Open buttons, the email with values
    read from its documents highlighted, attachments ("read as … by the Documentation Officer", tender start
    for .xlsx), "What Marsa did", "Read from the document" (first document's fields), the shipment's state;
    an unplaced email shows the link form in the aside. Phone: from More (Inbox cell added) with back and
    search, full-bleed rows with channel tile and the one-line outcome; a message opens on its own page.
    "Not about a shipment" now ignores the email (`not_about_a_shipment`), so it is never unlinked; Home's
    "Sort them in Inbox" opens Needs a person. Omitted: the design's "Showing today · …" footer (the list is
    not limited to today; the header gives today's figures).
  - [x] Notifications (`/app/notifications`): Notifications 1.9%, PhoneNotifications 4.9% (compared with seven
    rows inserted for the run and removed: the seed has none). Views All / Approvals / Mentions / System with
    unread counts, Today / Earlier in the tenant zone, icon tile from the link and tone from the kind
    (failed send crit, decisions and crew problems warn), times "09:30" / "Mon 06:00" / "Fri 16 Oct"
    (`notifications/_lib/view.ts`, unit-tested), Mark all as read; phone: groups with "Today · N unread",
    "Mark all read" in the top bar. New e2e `notifications.spec.ts` at both widths. Omitted: the design's
    green "sent" tile (no kind says a send succeeded). Checks: lint, typecheck, unit (web 335), integration
    (inbox, tenancy), build, e2e m5 / notifications / m12-phone / screens / m2 at both widths. Seen once: the
    m5 Graph webhook test failed in a parallel run and passed alone (not touched here; watch at the R4 run).

  - [x] Search (`/app/search`, the palette): PhoneSearch 4.5–6.4% (data: "al noor" matches more records than
    the design's five, 20 a kind). Rows say where each record stands in their own list's words: a shipment's
    list state (`shipmentViewsRepo.statesOf`, tenancy-tested), a supplier invoice's status line, a quote's
    status in a word or two; the palette shows them too (SearchPalette). Desktop page: the palette's rows
    in panels under group labels, the field, the record count; recents ("Recently opened", shared with the
    palette in `search/_lib/recent.ts`; a status is never stored) before a search. Phone: the design's top
    bar (field + Cancel, `AppScreen` `mobile.topBar`), no tab bar, rows with icon tile, title, meta that
    wraps and status, Recent chips. A query of several words marks only the piece that holds them all when
    there is one ("al noor" no longer marks the "Al" of "Jebel Ali"). Kept: the phone search is submit-based
    (works without JavaScript), not live.
  - [x] Ask (`/app/ask`): compared with Ask on the m11 Full-package test company (the demo tenant has no
    Knowledge Officer, so `design:shots` there only shows the "part of the Full package" state). One copy for both widths (`shared`, the box is a form): header
    with icon tile and "New question" (cursor to the box), the conversation (question bubble "You · 10:12",
    the answer with the Knowledge Officer's tile, paragraphs, the numbered sources panel with kind badge and
    opening words, each opening the passage; "Not in your documents" badge; thumbs; "Answers come only from
    your documents. Not legal advice."), the composer (suggestion chips, the bordered box with Ask), and the
    aside: Sources (procedure / customer rule counts, five ready sources with their kind, Manage for
    managers, "All N sources"), Recent questions (anchors to their answer), Couldn't answer (managers, as
    before, listed). `knowledgeRepo.chunksByIds` returns the source kind. Omitted: the design's inline
    citation numbers inside the paragraphs (answers carry no markers; the sources panel numbers them).
    Phone (no design): the top bar title, the intro line, then the same column stacked. Reviewed fixes: a
    source kind never wraps ("SO/P"), every source row keeps its divider, the source button is named by its
    text (axe label-content-name-mismatch), the last source has no doubled border on the phone.
  - [x] More (`/app/more`): PhoneMore 1.5–1.7%. Profile card (to the profile), Appearance (the theme
    segmented, saved like the sidebar switch), More pages (Quotes "N drafted" = quote approvals waiting for
    you, Crew with the green "8 working", Reports "Week 43", Inbox, Customers, Ask and Tenders when in the
    package, Settings), then the owner's brief with its time, Help (operator's WhatsApp when set) and Sign
    out in crit. No search/bell in its top bar (as designed). On a computer the same list beside the sidebar.
    New e2e: the phone's theme switch on More (`theme.spec.ts`).

  - [x] Settings (`/app/settings/*`, B172): Settings 2.5% desktop (both themes), PhoneSettings 1.7–1.9%,
    Onboarding 3.5% (data: other steps and texts; extra sections we keep make pages taller). One frame for
    every section (`_components/frame.tsx`): header "Settings" with Discard / Save changes wired to the
    section's form through the `form` attribute (`save-bar.tsx`; Save waits for a change, keeps focus, Discard
    remounts the fields and drops a refused save's message; fields wait while saving; on a phone the bar is
    pinned only while there is something to save), the section list (design names: Profile, Team,
    Connections, Rate sheets, Pricing rules, Local charges, Approval limits, then the sections the design does
    not show, Onboarding last; Team for owners, Audit log for managers, Knowledge in its package), and rows
    (`rows.tsx`: SettingsSection / FieldRow / ValueRow / SwitchRow). Every section moved off the legacy kit.
    Pricing rules as designed: Margins, How quotes read (kept), Customer-specific rules (Add a rule opens the
    form on demand, five rules then "Show the other N"), Learned from your team (the Pricing Officer's
    proposals and three rules), What needs a person and Sending without approval read-only (changed in
    Approval limits; only the operator unlocks, D7), the data line. `/app/settings` is PhoneSettings on both
    widths (profile, Appearance, groups, "3 connected", "1 expires in 6 days" within 7 days as Renew soon,
    "14% default margin"; `_lib/index-values.ts`, unit-tested). Onboarding: Getting started with the progress
    bar, the steps as designed, the operator's card and the data line. Reviewer fixes: policy texts follow the
    real state ("Nothing leaves Marsa without an approval: by a person, or by a policy…" once one is on),
    clients are told the operator changes unlocked policies, the low-margin approver worded from the setting,
    Approval limits' read-only line names the owner, locked switches never mark a form changed, switch names
    match their visible labels, fieldset help reaches screen readers, duplicate help text corrected, signed-out
    deep links return to the section, and `pieceCountExact` now works (B173). Not built: the design's "5 / 8"
    beside Onboarding in the list. Kept: control types from our data (rounding as a list of 1/5/10/50,
    validity in days). Checks: lint, typecheck, unit (core 1,390, web 350, ui 98), build, e2e m9 / m12 /
    m12-phone / settings-brief-profile / m11 / m7 / m5 / forwarding / auth / accounts / theme / m4 at both
    widths.

  - [x] Tenders (`/app/tenders`, `/[id]`): Tenders 0.95% desktop, TenderDetail 2.6–2.9% (both themes; compared
    on a Full-package test company with a 150-lane tender shaped like the design, inserted for the run: the demo
    tenant has no Tender Analyst). List: header with the design's line and "Upload tender", views Open (count) /
    Sent to customer / All (open = not sent, a stopped tender included), two-line rows (name over "Sea FCL ·
    into Jebel Ali · USD" from the lanes per mode and destination, `tendersRepo.laneOutlines`, which replaces the
    paged `lanesOf`), the priced bar "138 of 150", gaps, deadline, status dot in the design's words ("Ready for
    review"), and the drop zone (a workbook dropped or chosen opens the upload form with it). Detail: breadcrumb
    Tenders › customer, title with "12 gaps to close", the meta line (customer, "Sea FCL into Jebel Ali · USD per
    container", due date, file name), the four steps as designed (Columns mapped / Lanes priced / Review gaps /
    Send to customer, each saying where it stands, "The cover email waits for approval" while it does), facts
    (Lanes, Priced, Gaps, Asked twice, Average markup and Annual value for those who see money, Rates valid
    until), lane views with counts (All, Priced, Gaps, Partner rate requested, Low margin, Edited), the gaps
    grouped by reason ("No rate on file · 7 lanes"), places by their port name with what the customer wrote
    ("Written "JEA""), "Price by hand" on a gap and Edit on a price. "Send N lanes to partners" counts exactly
    the lanes the Procurement Officer will ask (core `canAskPartners`, shared with the crew; before, the page
    counted lanes without places or mode). "Prepare the submission" is now "Send to customer" (it drafts the
    cover email for approval). Phone (no design): from More with back, the views as a segmented control, rows
    with customer and due date, "138 of 150 priced · 12 gaps"; the detail stacks the same header, steps, facts,
    the actions and the gaps by group. Kept beyond the design: the Low margin view (02 §3.12 UI), "Rates valid
    until", "Average markup" (D2: the design's "Average margin" would be margin ÷ sell). Omitted: the per-lane
    checkboxes (sending asks every lane partners can price), the "Customer comment" column (the remarks column
    is read from the sheet but not stored: Needs Nawfel if wanted), "Ask customer" (no action) and "Download gap
    report" (no backend). Kit fix on the way: a table's empty state wraps (cells keep to one line, so a long
    empty message was clipped in every list). Checks: lint, typecheck, unit (core 1,400, web 358, ui 98),
    integration (crew tender, tenancy 434), build, e2e m11 / m5 / authz at both widths (31 passed).

  - [x] Sign-in family (`/login`, forgot, reset, invite): Login 3.1% desktop, PhoneLogin 12% (both themes;
    locally Microsoft sign-in is not configured, so its button and "or" divider are missing and the column
    sits 53 px lower). One frame (`_components/auth-frame.tsx`): brand and theme switch on top, a 380 px
    column, the data line with Privacy / Terms / contact at the foot; on a phone the 40 px mark above the
    title, "Your crew's work, waiting for your OK.", 48 px fields, the data line only. "Work email",
    "Forgot password?" beside the Password label (outside it). Kept: the footer sentence is
    `DATA_LOCATION_STATEMENT` (D29: one wording everywhere; the design words it differently), the invite line
    on the phone too. `design:shots --user none` now works for signed-out pages.
  - [x] Outlook panel (`/addin/outlook` + sign-in page): compared on the seeded Q-1194 in both themes. Header
    with the theme switch and "Open in Marsa" (the approval, quote or shipment, in a new tab); the email card
    ("This email · sender · 09:41", the opening words; `messageHeader` now takes the sender, the business
    clock and the tenant zone, unit-tested); classification and shipment badges and the quote number; the
    route title in the decision page's words ("Air freight, Dubai → Frankfurt"); facts; options ("A · Direct,
    1 day", "Margin 822 · 14%", the recommended one says so and its price is in accent); checks with "4
    passed" / "N to look at"; the draft with "Edit in Marsa"; a sticky bar (Approve & send, Insert into
    reply, Escalate as ghost). Theme in the add-in (R1's open point): a local flag (`marsa-addin-theme`, 02
    §2.15 allows one) applied on load, since Outlook on the web keeps no cookie in the pane's frame (e2e).
    Kept per 02 §2.15: "drafted in 41 s" and the confidence on the customer line. Omitted: the design's "From
    Air rate sheet Oct v3 · valid to 31 Oct" line (the panel has no rate source yet).
  - [x] WhatsApp simulator (`/ops/demo/whatsapp`, kiosk `/demo/whatsapp`): the phone of OwnerBrief (round
    avatar, "Marsa · company" over "Business account · crew member", day chips, bubbles, quick-reply buttons,
    pill composer with the ink send button). A flagged figure is no longer amber (a chat has no colours; the
    `warn` flag and its parameter are gone). The old kit's simulator CSS is deleted.
  - [x] States: the error boundary and not-found page follow States "Detail · error" (`state-page.tsx`: icon,
    plain words, "Trace MR-…", Retry + Back to Home); toasts say "Trace" too and 07 §1.3 uses the same words.
    The kit's EmptyState / ErrorState / LoadingRows / Notice (R2) carry the other states. Not added: route
    `loading.tsx` skeletons (navigation is full page loads, R2 note, so they would rarely show).
  - [x] Leftovers found on the way: New shipment (`/app/shipments/new`) had not moved; it now has New quote's
    form layout (labels unchanged). The operator's View-as banner is in the kit (`.opbar`, the sidebar and
    phone top bar pin under it). Deleted: two unused components (`_shell/placeholder.tsx`,
    `_components/approvals.tsx`) and the old toast provider. Fixed: the tenant guard failed on
    `inboxRepo.listInbox` (filter built outside the chain; now inline).
  - [x] R4 checks + reviewers (2026-10-29). First full run: lint, typecheck, unit, integration green; e2e 290
    passed, 2 specs out of date (the simulator header looked up as a "banner", the phone's More still expected
    "Week 43 · 3,412 tasks"), fixed. Three reviewers on `1ce1f71..HEAD` (server logic, UI part 1, UI part 2).
    Fixed:
    - Money: `seesFinancials` (core/roles, tested) replaces four copies of the rule; the Customers list hides
      balances, the Balance due filter and "overdue" notes, and `?tab=invoices` falls back to the overview,
      for operations staff when `showFinancialsToOperations` is off.
    - Quote page: Mark as won / lost on every quote the person may decide (also with no options); "Approve &
      send" returns to the quote (`next` allows `/app/quotes/<id>`); breadcrumb Quotes › Q-….
    - Inbox: every message can be linked ("Link to a shipment" when unlinked), so a mis-clicked "Not about a
      shipment" is undoable, and linking clears the ignore reason (integration test); the email's shipment
      card by id (`shipmentViewsRepo.rowsOf`, tenancy-tested), closed shipments included; the WhatsApp reply
      lookup bounded to the page's oldest message; "Waits for you" said to screen readers; the phone message
      page has its h1.
    - Notifications: the view counts and lists come from the database (`unreadByKind`, kinds filter), not the
      newest 100.
    - Invoice page: "Open the approval" beside the failed-check decisions; no empty phone action bar.
    - Crew: the phone's "Change the wording" reaches its own form (unique form ids); a status other than
      Working is said in words on the phone.
    - Outlook pane: Escalate disabled again with no one to pass to; the theme writes no cookie (`ThemeToggle`
      `persist={false}`, tested) and the saved flag applies before the first paint (inline script).
    - Search heading ids unique per copy; the sign-in divider is read out.
    - Quotes page reads the open quotes once (`pipelineRepo.openCards` passed to counts and lists).
    - New quote keeps what was typed when the server refuses it (e2e).
    - Settings money fields use the currency's decimals (KWD/BHD/OMR have three; `readNumbers` tested).
    - Year start in the tenant zone with `zonedTime` (exact everywhere); an unused customers subquery removed.
    Not changed: the customer page's up to three sequential invoice loads (bounded); the Quotes "Waiting"
    view also lists quotes still being priced or waiting for partner rates (the pipeline's "drafted" column,
    deliberate since the board; the label covers "waiting on us").

    Final run after the fixes: lint, typecheck, unit, integration, build green; e2e 292 passed, 0 failed (156
    one-width skips). Seen once under load: `lib/embedded-worker.test.ts` (SIGTERM timing) failed in the full
    unit run and passed 3/3 alone; not touched here, watch it.

**R4 is closed.**

- [ ] **R5 Operator console (plan).** Every `/ops` page off `@marsa/ui/legacy` and the `m-ops-*` classes, each
  from its `design/screens/Ops*` file (desktop only: the console has no phone design; Overview and Trace stay
  usable at 390, 07 §4), compared with `pnpm design:shots`, its e2e specs (ops, ops-tenants, ops-evals, m13,
  auth) moved off old classes/copy (never weaker), committed:
  1. Overview (`/ops`): facts strip, Tenants table with a Health column (the worst metric in words), Latest
     AI calls, Errors grouped, Demo controls, Inject scenario, Job queues (new `opsConsoleRepo.queueByName`);
     kept: alerts, Gemini paid tier, forwarding, workers, the worker/paid-tier banners.
  2. Jobs (+`[id]`): queues table, state tabs, the failed job opened in place.
  3. AI calls (+`[id]`), Traces.
  4. Errors (+`[fingerprint]`), Evals (+`[id]`), Quality, Audit.
  5. Tenants (+`[id]`, `/new`), Demo (+`outbox`), Requests, Search (closest pattern).
  Then every check, a reviewer subagent on the R5 diff, and a note here.
  - [x] Overview (`/ops`): Ops 3.0% desktop; at 390 the sidebar stacks above and tables scroll in their
    panels. Facts (tenants, pending approvals, jobs failed and AI errors in 24 h, AI cost today in the
    console's day, month against the summed budgets); Tenants table with Health as the dot plus the
    problems in words, worst first (`_lib/health-words.ts`, unit-tested); Latest AI calls; open error groups;
    Alerts, Recent problems (07 §4.1's feed), Email forwarding and Workers kept below; beside them Demo
    controls (shared control rows `demo/controls.tsx`: reset when canonical, shift dates, AI mode Live /
    Offline, package Growth / Full, +2 h / +1 day with a confirm, send brief to the owner, pause crew),
    Inject scenario, Job queues (new `opsConsoleRepo.queueByName`: pg-boss by job name, with the 24 h
    failures from job_events) and Gemini paid tier. `overview()` now returns the package, crew hired and
    today's AI spend (integration-tested). "Impersonate" views as the demo's presenter (Faisal). Not built:
    "· N working" beside hired (Home's figure needs each tenant's task counts; Needs Nawfel if wanted), the
    design's Core package option (no backend).
  - [x] Jobs (+`[id]`): OpsJobs 2.3%. Facts, Queues with health by the oldest due job (amber 5 / red 15 min,
    thresholds), state tabs with counts, search by job id, trace code or payload text (`listQueueJobs`
    `search`), Job name filter, the failed job opened in place (error, payload, Retry now / Open trace),
    "Retry filtered" with the count in its dialog (07 §4.4). Not built: Discard (no backend) and the
    Created filter (Completed is already the last 24 h).
  - [x] AI calls (+`[id]`): OpsAiCalls 2.6%, OpsAiCall 3.4–3.7%. Filter buttons (date, crew role, prompt,
    model, error kind, schema invalid only), typed filters in a "More filters" fold, facts, Newest / Older.
    The call: rendered prompt in folds (the email as text), parsed output as field / value / quote /
    confidence (`_lib/parsed-fields.ts`, unit-tested), raw and parsed JSON with Copy, Validation rows,
    Replay form (kept selects), replay comparison, earlier replays, Add to golden set. Not built: "Pin
    input" per call (pinning is per trace), "What happened next" (the trace has it).
  - [x] Trace: OpsTraces 4.1%. Waterfall of job runs and AI calls on one axis (failed in crit), timeline as a
    table, the selected AI call beside it (slowest by default, `?call=`), linked traces strip, stacks and
    queue jobs with Re-run. Its breadcrumb is Overview (there is no traces list).
  - [x] Errors (+`[fingerprint]`): OpsErrors 2.4%. Status segmented with counts, search, Service / Kind /
    Seen filters; the chosen group opens under the list (`?fp=`, first by default) with message, stack,
    context, where, linked traces, note, Ignore / Mark resolved / Reopen; triage returns to the list
    (`back`, checked to start with /ops/errors). The group page shows the same panel.
  - [x] Evals (+`[id]`): OpsEvals 3.4%. Latest run per suite (or one suite's runs), thresholds badge, facts,
    Run a suite (Recordings / Live Gemini), the chosen run's fields and failed cases beside (`_lib/run.ts`,
    unit-tested), the full report page. Not built: the area group rows.
  - [x] Quality: OpsQuality 3.4%. Period 7 days / 30 days / This month (`?from=&to=` still works), facts,
    approval outcomes with a bar, corrections and check outcomes side by side, eval history; needs review,
    memory, linking and latency beside. Not built: "To fix this week" and Export (no source).
  - [x] Audit: OpsAudit 3.9% (more rows). Actor segmented, Crew role filter, More filters, rows opened in
    place with their details (`searchAuditForOps` returns `details`), operator rows on an accent edge.
  - [x] Tenants (+`[id]`, `/new`): OpsTenants 1.6%, OpsTenant 3.8%. List with kind, package, crew, users,
    approvals, oldest, mail sync, connections, spend against budget, health; search and filters. Tenant page:
    facts, crew modes and package, users with View as and Invite user, operator settings, settings JSON in a
    fold; connections with set-up forms folded, AI budget, Danger zone (demo reset link). Not built:
    Deactivate (no backend).
  - [x] Demo (+`outbox`), Requests, Search: OpsDemo 4.4%. Reset panel with the anchor as a segmented radio,
    scenarios as a table (door, status, elapsed, trace, Run / second step), the latest sends with Clear
    outbox; Controls, Readiness (live states: seeded, AI answers, crew, brief today; demo:check itself is a
    command) and During the meeting. Specs and the demo checks follow the new controls (`tr[data-scenario]`,
    Live / Offline and Growth / Full buttons, "Advance 1 day" twice where 48 h was chosen).

  - [x] R5 checks + reviewer (2026-10-29). First e2e run (ops, ops-tenants, ops-evals, m13, m11, auth, theme,
    m8 at both widths): 9 failures, fixed: axe label-content-name-mismatch on "+2 h" (aria-label without the
    visible text), strict-mode names (two "New tenant" links, "Tenant" label, "Output" regions), and on a
    phone the stacked console sidebar kept its 220 px column basis as a height, so the page covered the nav
    and swallowed clicks (pre-existing since R1, found by the visual pass). Reviewer on `72fb37d..HEAD`
    (no security findings). Fixed:
    - Jobs and Overview mixed tenant and global figures: `queueJobCounts` and `jobEventsByName` take the
      tenant; `queueByName` reads due jobs on the app clock and skips completed jobs older than a day.
      New `ops-queue.int.test.ts` drives a real pg-boss queue (per name, per tenant, delayed jobs, the clock,
      search by id, payload text, % and _ as text); `pg-boss` is a dev dependency of `@marsa/db`.
    - The Overview's per-tenant figures that became words are on the tenant page's Health panel
      (`_components/tenant-health.tsx`: mail sync, queue depth and age, failed jobs and the top one, AI error
      rate 15 min / 24 h, spend against budget with its bar, oldest approval, needs review, brief, connections
      in error).
    - Advance time has +2 days again (the follow-up scans' usual step); the demo check uses it.
    - Tenants count only `connected` connections as connected.
    - The trace shows every failure in full ("Errors in full": stacks and job errors).
    - m11 checks the four Full crew members are hired and let go again (it had become a button-state check).
    - Return paths after triage and retries are resolved first and must stay in their section (`_lib/back.ts`,
      unit-tested).
    - Search forms are named landmarks; the trace's selected span is one region; Run buttons are named by
      their scenario ("Run: New quote request from Al Majid"), crew Set buttons by their crew member; no
      aria-expanded on links that navigate.
    - Every Overview row's trace code links to the trace above the row's own link; the Errors list has its
      Latest trace column back; Errors has an All view; Jobs has "Last 24 hours by job" back; a scenario's
      run says it started; what the audience sees is the scenario name's tooltip (rows stay one line).
    - Links keep the picked demo tenant (tenant page Reset, outbox breadcrumb, WhatsApp simulator, Quality's
      way back); eval thresholds come from `EVAL_THRESHOLDS` in `@marsa/ai`.
    Not changed: the month's AI spend starts at the UTC month (as alerts and budgets count it), so between
    00:00 and 04:00 Dubai on the 1st the Overview's month still shows the previous one; Evals builds "latest
    per suite" from the newest 300 runs; the audit CSV reads `details` it does not write (bounded at 10k rows).

    Found by the re-run: under phone emulation the Evals, Audit and tenant pages were 540–887 px wide, so
    clicks missed (two mobile timeouts). A visually hidden column heading (position: absolute) escaped its
    table's scroll box; `.tbl-wrap` is now its containing block (kit-wide: every app table benefits).
    Console section headers wrap their note. Crew Set buttons are "Set Pricing Officer's mode".
    Final run (2026-10-29): lint, typecheck, unit, integration (with `ops-queue.int.test.ts`), build green;
    full e2e 292 passed, 0 failed (156 one-width skips). Every `/ops` page measured at 390 px: no page wider
    than the phone.

**R5 is closed.**

- [x] **R6 Landing (`/`, `/privacy`, `/terms`).**
  - Landing from `design/screens/Landing`: Landing 1.0% dark, 7.5% light (the light reference's clip frame
    is a white placeholder; we show the clip). Its own tokens (`.site`, copied from the design's `.lt`/`.dk`;
    light unless chosen, through the route's theme), the hero grid/glow/waves, the evidence glow and the dark
    call-to-action card (fixed colours as `--cta-*` tokens). `SiteHeader` (shared with the legal pages, whose
    anchors point to `/#…`): the bilingual logo (08 §12: English lockup on a phone; the design's tile is
    replaced by our mark, as everywhere), section links, theme switch, Sign in, Book a visit; pinned and
    clear over the hero at rest, filling in as the page scrolls. The design's long sections (crew, how,
    packages, security, questions) run the full 1180 px because its `.sec` drops the side padding: matched
    from 1245 px wide, narrower windows keep the gutter. Sections: hero with the sample-data approvals and the
    owner's 07:30 brief, tools strip, problem, crew (13 in three groups), evidence, how it works, Inside Marsa
    (three ARIA tabs over one clip, arrow keys), packages, security (`DATA_LOCATION_STATEMENT`), questions as
    `<details>` (first open, +/−), call to action (WhatsApp when `SITE_WHATSAPP_NUMBER` is set, otherwise
    email; the address under it), footer (bilingual logo, Privacy / Terms / Sign in with 36 px targets). The
    security anchor is `#security` as designed (was `#trust`; the evidence section has no anchor).
  - Beyond the design (it has no phone frame; its 760 px query only shrinks h1/h2 and unpins the brief
    card): below 901 px the section links and Sign in move into a menu (the links need about 810 px; the
    design only hides them, which would leave the anchors unreachable); it closes on a link, a tap outside it
    or Escape (focus back on its button). At ≤760 px: 20 px gutters, shorter section paddings, a smaller CTA
    card, the questions heading at 30 like the other h2s, the hero buttons share the row. Below 1048 px the
    brief card no longer hangs 36 px left of the panel (the hero clipped it). Figures never break ("AED
    5,816"), tags stay on one line.
  - Clips re-recorded from the new UI at 16:9, the design's frame (`site-clips.spec.ts`: quote and document
    check at 1440×810, invoice at 1120×630; at 1120 the check's table scrolled and cut its Result column),
    always with controls (a looping clip must be pausable, WCAG 2.2.2). The quote clip glides to the Price
    breakdown region (the text also matched a hidden caption, which hung the recorder).
  - Legal pages: the landing header and footer around a 760 px column; links in the text are underlined
    (axe link-in-text-block).
  - Reviewer + visual pass (phone shots, posters) fixed: the menu's outside tap and Escape focus, the
    761–900 px header, the clipped brief card, clip controls, footer targets, the bilingual logo, the crew
    groups' spacing on a phone, wrapping figures and tags. Not changed: the mailto fallback (no WhatsApp
    number) is not e2e-tested (the E2E server always has one); the clips' Approvals counts differ by one
    between clips (recorded one after another on one database).
  - New e2e (m12 "R6"): clip tabs by click and arrow keys (src, one tab in the tab order, controls), the
    landing opens light and its switch carries to /privacy, the phone menu closes outside and on Escape, no
    side scroll and the header links on one line at 360/768/900/901/1024/1280 on `/` and `/terms`.
  - Checks: lint, typecheck (all packages), web unit (376), build, e2e site / pinned-bars / m12 landing at both
    widths (22 passed). Full e2e runs in R7.

**R6 is closed.**

- [x] **R7 QA.**
  1. Delete `packages/ui/styles/legacy/`, `src/legacy/` (+ its tests and the package exports) and the
     TEMPORARY token aliases. Only `m-nowrap` (lib/text.tsx) and `m-sr` (an e2e filter) still name old
     classes. Guard: screenshot every route (desktop dark, phone light; app, ops, signed-out) before and after
     with a throwaway pixel-diff script, and move any global base rule the pages still lean on (box-sizing,
     button font, reduced motion, text-size-adjust) into `marsa.css`.
  2. Leftovers outside the app: the system email template (Manrope, Harbour colours, round orange button),
     the demo video (`video/`: Manrope, `m-chip`/`m-num` overlays, capture selectors on old classes),
     docs naming the old look (01 §principles "Harbour", 11 M0 fonts).
  3. Grep for `m-`, `mm-`, `legacy`, `harbour`, `v2`, `Manrope`, `JetBrains`.
  4. Every check (lint, typecheck, unit, integration, build, full e2e at both widths, `TZ=UTC pnpm
     demo:check`), a reviewer subagent on the R7 diff, a final visual pass, notes here.
  - [x] Old kit deleted (`5389d85`): `styles/legacy/`, `src/legacy/` (64 of the old 98 ui tests were its own),
    the package exports, the TEMPORARY aliases. Visual guard: 120 routes (every app, ops and signed-out page,
    plus each list's first detail page and every crew member) screenshotted at 1440 dark and 390 light with
    and without the old CSS, pixel-diffed against a second baseline run to know the noise (audit logs, ops
    overview, errors, requests, the error page's trace code, the landing clip's spinner). Real differences,
    all handled: plain `<button>`s fell back to the browser's 13.3 px Arial (the WhatsApp kiosk's quick
    replies) → `button { font: inherit }` in the kit's base, with global box-sizing, text-size-adjust and
    reduced motion (the old kit's globals); the old `.rp-narrative p` gave the report narrative its 1.7 line
    height → now the kit's; the old `.dc-lines` stacked the document check's source lines in a column → they
    now run on with " / " as the design quotes them (the page compared with DocumentCheck at 2.3–2.5%, as in
    R3). Classes defined by both kits were checked one by one (`only-*`, `rp-*`, `dc-lines`, `is-*`).
    `m-nowrap` and `tnd-nowrap` became the kit's `.nobreak`.
  - [x] The kit's colour test had failed since R6 (the landing's `.site` tokens and its masks' `#000`); it now
    exempts exactly those (ui tests were not in R6's run).
  - [x] System email in the new look (light colours, one dark button, 8 px panel, Geist with system
    fallbacks); 01 and 11 no longer describe the old look.
  - [x] Reviewer on `b938af0..HEAD` + the video. Fixed: the Reports info button's 44 px tap area on a phone
    (an old-kit rule), the colour test's exemptions narrowed, the video chips' dot (`badge-dot`), the clip
    recorder's cursor ring in the new accent (the R6 clips keep the old ring colour, #F26B3A vs #F2753F: not
    re-recorded). Checked and fine: no reference to a deleted class, token, keyframes or the legacy package
    anywhere (apps, packages, video, scripts, e2e, inline styles); every route's root is `.app` or `.site`.
  - [x] Checks after the deletion: lint, typecheck, unit, integration, build green; full e2e 298 passed, 0
    failed (158 one-width skips); `TZ=UTC pnpm demo:check` 7/7.
  - [x] Demo video (`video/`, `2adc210`): Geist from the app's own font file, `data-theme="dark"` (the kit's
    tokens sit under `:root[data-theme]`), kit classes (`badge b-accent` + `badge-dot`, `num`), no font
    packages. The capture's finders use the kit's sections/panels/groups and rows, a missed container fails
    instead of shrinking to one line of text, per-width specs where the phone folds content, the approval's
    confirmation dialog (the "approved" shot had shown the undecided approval), and the Growth/Full control.
    Scenes reframed: phone Home frames its three rows, the 16:9 options ring with the price, the phone's
    header with the price card, the Cost Controller's bar clear of the caption, the tender's phone frame.
    Screens re-captured from `34728b4`; both formats rendered (16:9 19.1 MB, 9:16 15.0 MB, in `video/out/`,
    not tracked); stills checked twice by a subagent. Left as is: in some 9:16 frames the role badge sits
    over the page below the subject (a sticky action bar or a reply's subtitle), as the lower third always did.
  - [x] Final grep (`m-`/`mm-` classes, `legacy`, `harbour`, `Manrope`, `JetBrains`, `v2`): nothing left
    outside the decisions log and this file (`v2` remains only as prompt/seed versions, the service worker's
    cache name and an Azure action version, none of them design).

**R7 is closed. The redesign (R0–R7) is complete on `redesign-v2`.** Next step (resume here): Nawfel reviews
the branch and decides when to merge it into `main` and deploy (ask before deploying). Share the new demo video
from `video/out/` (the previous render showed the old design).

Working notes (redesign):
- The kit's phone icon button is `.ib`: page prefixes avoid `ib-` (the Inbox uses `inb-`, Notifications `nt-`).
- After `pnpm build` or an e2e run, restart `pnpm design:serve` (kill every `next dev` first): the build
  rewrites `next-env.d.ts` and the dev server reload-loops; e2e resets the DB, so use `--seed`.
- Integration tests share the test database with design:serve and remove rows they did not create: insert
  comparison data (e.g. the tender for Tenders) after running them. The dev server sometimes answers 404 for a
  page it compiled before; touching the file recompiles it.
- Server pages cannot pass render props to client components (the `Menu` trigger): wrap such menus in a
  small `'use client'` component (see `shipments/[ref]/more-menu.tsx`).


### Needs Nawfel (redesign)

- The demo seed has no notifications for Faisal, so the bell's unread dot and the Notifications screen are
  empty where the design shows "3 unread" (`design/screens/Notifications` is illustrative). Seeding a few
  would need new canonical values in `docs/09-demo.md` and `seed:verify`.

## Current state

- **Current milestone:** none: M0–M14 are complete (M14, rate memory, verified 2026-10-31 locally; see its section at the top). M14 is deployed (live on migration 0029 since 2026-11-01).
- **Last verified state:** 2026-10-28, commit `0fd62a1` (the readiness review below); locally only, because CI cannot run (billing). Before that, 2026-10-26, commit `1bab857` and its CI run. Every local check is green: lint, typecheck, unit, integration, build, the full e2e suite at 1440 and 390, `pnpm demo:check` (live, offline, ±28 days, 15:30), and the live eval of all 32 suites.
- **Deployed:** the demo environment is live at https://usemarsa.com (marketing) and https://app.usemarsa.com (app). Deployed 2026-10-28 from commit `8dd403e`, which includes the readiness-review fixes, with `infra/scripts/deploy-local.sh demo`. `/api/health` reports `8dd403e`; `/api/health/ready` is ready on migration 0022.
- **Next concrete step:** work through "Before the first pilot" under "Needs Nawfel", which starts with choosing the pilot environment.

## Readiness review before office demos and the first pilot (2026-10-27)

Seven independent reviewers each covered one area: pilot onboarding, security and send safety, the live demo, domain logic on messy real data, ops and infrastructure, and a visual pass of 361 screenshots at 1440, 1024, 768, 390 and 360. Each finding was checked in code before it was fixed. Decisions: B120–B125, B130–B133, B150–B158 (and B140+ for the UI pass).

**Fixed (tests first):**

- **Send safety and security (B120–B125):**
  - Forwarding now needs an aligned DMARC, DKIM or SPF pass, and a missing header is rejected. Before, it failed open, so an allowlisted forwarder could be spoofed.
  - An attached original no longer brings its threading or `X-Marsa` headers.
  - At most 25 attachments per email, and a zip-bomb guard runs before Office files are opened.
  - Sign-in lockout is counted per email and IP, plus a limit per IP.
  - Rejecting needs the same authority as approving.
  - "Mark sent" needs the operator's confirmation.
- **Money and decisions on real data (B150–B158):**
  - Mixed container sizes are priced per size.
  - Per-kg sea charges use the gross weight; LCL per-cbm charges use W/M.
  - Sell rounding never breaks the minimum margin, and KWD, BHD, OMR and JPY use their own decimals.
  - Accounts Payable nets cost already billed on the shipment, and gets an expected cost from engine-priced quotes (before, only demo quotes had one).
  - Evidence reads European decimals, and a value in pounds is never taken as kg.
  - Currency aliases are recognised (US$, Dhs, €); an unknown currency is flagged, never assumed to be AED.
  - Fewer false criticals on invoices.
  - Package counts are compared with their units.
  - "1.450" in a dot-decimal sheet is refused as ambiguous.
- **Pilot onboarding (B130, B133):**
  - The paid-tier Gemini check also applies on the `demo` environment.
  - Forwarding counts as the connected mailbox.
  - `/ops` gives an operator an invite link to hand over, and can run a company's golden test live. A golden test on recordings no longer counts.
  - "New customer" adds a customer by hand.
  - A rate-sheet import creates the carriers it names.
- **Demo (B131, B132):**
  - On phones a dropdown opens only the phone's own picker (Nawfel's report).
  - A reset keeps everyone signed in and keeps Offline mode.
  - The `DEPLOY.md` "Before a demo meeting" checklist is rewritten.

**Verified:** lint, typecheck and unit tests pass. Integration: db 596, crew 153, worker 105, ai 24, integrations 15. Build passes, and `seed:verify` passes. On main after every merge (`a2e08b5`, the UI pass B140–B145 included):
- lint, typecheck, unit and integration tests pass;
- the full e2e suite passes: 268 passed, 140 skipped by design, 0 failed;
- `TZ=UTC pnpm demo:check` passes (7/7).

A flaky palette test (2 in 24 runs: Ctrl K was pressed before hydration) is fixed in `0fd62a1`; it then passed 24 of 24.

The UI pass re-captured every screen it changed at 1440, 1024, 768, 390 and 360, with no page-level side scroll at any width. Left from the visual review:
- "Save" in Settings › Invoices (renaming it would give two identical buttons);
- ops scenario 9's status chip;
- the native checkboxes on the ops tenant page;
- the kit's own 4+2 field tiles on an approval at 768.

**Known and left open (documented):**
- No VAT on quotes, and "all-in" wording even when lines are standard-rated.
- An AE→AE move is treated as an export (zero-rated).
- No FX staleness warning.
- Per-container surcharges don't vary by size.
- Public holidays start empty.
- Offline replay on a Monday or Friday anchor can miss recordings (B90).
- The owner's free-text WhatsApp reply works offline only for the recorded sentences.
- A reset doesn't stop a job that is already running.

## Email forwarding intake for pilots (2026-10-27, B102)

A pilot client's staff forward emails to their alias (`khaleej@usemarsa.com`) on the shared Spacemail mailbox `pilot@usemarsa.com`, and Marsa processes them like mail from a connected mailbox. Decisions and limits: DECISIONS B102. Starting a pilot: `docs/LEARN-MARSA.md`. Secrets: `docs/DEPLOY.md` › "Email forwarding".

| # | Task | Status |
|---|---|---|
| 1 | `forwarding` connection kind, unique alias, `forwarded_by_*` on messages, cursor and rejections tables (migrations 0021, 0022), `FORWARDING_IMAP_*` env | done |
| 2 | Routing (Delivered-To → X-Original-To → To → Cc, none/several rejected), sender allowlist, Authentication-Results (DMARC, or SPF + DKIM, fail → rejected) | done: `core/forwarding.test.ts` |
| 3 | Unwrapping: Outlook, Gmail, Apple Mail, Arabic, nested, `.eml` attached; `.msg` stored and marked for a person | done: `core/forwarding.test.ts`, `integrations/inbound/forwarded.test.ts` |
| 4 | `forwarding.sync` (IMAP, every 2 min, one reader at a time) → existing ingestion; Processed/Rejected folders; 300/day limit; poison messages quarantined after 3 runs | done: `worker/forwarding-sync.int.test.ts` (fake IMAP: routing, rejections, duplicates once, restart, UIDVALIDITY, limit, quarantine) |
| 5 | Forwarding-only tenants: "Ready to send from your mailbox", Copy text, Open in email app, Mark as sent (manual-send audit); executor never gives their email to an adapter | done: `approval-execute.int.test.ts` (5 cases), `e2e/forwarding.spec.ts` |
| 6 | Settings › Email, `/ops` tenant forwarding form, "Check forwarded mail now", rejections list, "Forwarded by" on the email page | done: `e2e/forwarding.spec.ts` at 1440 and 390 |
| 7 | Demo alias `demo@usemarsa.com` (nawfel@usemarsa.com, nbacha59@gmail.com); demo outbound unchanged | done: `seed.int.test.ts`, executor test (demo tenant with an alias still uses the demo outbox) |
| 8 | Tenancy: a message for A never lands in B; every forwarding repo function in the tenancy suite | done: `tenancy.int.test.ts`, `forwarding-sync.int.test.ts` |

**Verified (2026-10-27):**
- Lint, typecheck, unit tests (core branch coverage 95.17%) and every integration suite pass.
- The forwarding e2e spec passes at both widths (6 tests).
- A subagent reviewed the screenshots: no layout breaks. Two minor points are left as they are: the chip sits slightly off the buttons' baseline, and on a phone "Mark as sent" wraps to its own row.
- An independent reviewer reported 3 high, 3 medium and 6 low findings. All were fixed except the last low one below, and the fixes are tested:
  - every trusted Authentication-Results header is read;
  - a message that keeps failing is quarantined after 3 runs;
  - "Check now" can no longer start a second reader;
  - the shared mailbox is refused as an alias;
  - the owner's WhatsApp approval gives the right reply;
  - approvals that mix WhatsApp and email work;
  - a mailto link uses CRLF line breaks;
  - the ready state lists the attachments to add by hand.
- Left as known limits (written down in B102): a name-only Outlook `From:` is not unwrapped, and a demo reset restores the demo alias's senders.
- Build passes. The full e2e suite passes (250 passed, 136 skipped by design), and `TZ=UTC pnpm demo:check` passes (7/7). Not deployed.

## Demo data and phone fixes (2026-10-27, B99–B100)

| # | Reported | Fix | Test |
|---|---|---|---|
| 1 | Seeded 07:30 brief: "0 quotes won, AED 0", "AED 0 flagged" | Wins and losses on working days; the brief counts every money flag of its period (B56); the AED 3,416.10 duplicate is closed yesterday; "quotes followed up" uses business days | `metrics.int.test.ts` (both), `build.test.ts` (working days, week 43), `seed:verify` |
| 2 | Customer list: 0 active shipments, 0 open quotes | Select-list subqueries bound to the inner table; the ops tenant list's user count had the same bug | `repos.int.test.ts` "list figures counted per row" (fails without the fix) |
| 3 | Credit Controller at AED 0 | Seeded reminder history on customer invoices | `customers.test.ts` |
| 4 | Bluewave draft "sent on Saturday" for Sunday | "sent two days ago"; the brief's "ship arrives Thursday" is named from the anchor | Seeded at a Thursday anchor: "arrives Saturday" |
| 5 | Phone: partner rates cut off, Ask suggestions off screen | Partner rates as a list on phones; suggestions wrap | `m9.spec.ts`, `m11.spec.ts` (both fail without the fix); `/app/ask` added to the 360 px sweep |

**Verified (2026-10-27):** lint, typecheck, unit tests and integration tests all pass. The skipped Azure suite no longer fails without Azurite. `seed:verify` passes, `TZ=UTC pnpm demo:check` passes (7/7), and the full e2e suite passes (243 passed, 135 skipped by design). Not deployed.

## Website and login fixes before the first sales meetings (2026-10-27, B94)

| # | Task | Status |
|---|---|---|
| 1 | Private demo sign-in (`DEMO_LOGIN_KEY`, server-side check, 10/IP/hour, audit) and the demo's daily AI cap (`DEMO_DAILY_AI_CALL_LIMIT`) | done: `lib/demo-login-core.test.ts`, `call.int.test.ts` (cap), `e2e/site.spec.ts` (no button without the key, forged key refused, right key signs in) |
| 2 | Host-aware `robots.txt` and `sitemap.xml`, `favicon.ico`, `X-Robots-Tag` and meta noindex on the app, canonical links | done: `lib/host-routing.test.ts`, `lib/site-pages.test.ts`, e2e; checked with `curl` and each Host header against `next start` with `MARKETING_URL` |
| 3 | `/privacy` and `/terms` (drafts for a lawyer), footer links | done: e2e at 1440 and 390 (axe, no side scroll); screenshots reviewed |

**Verified (2026-10-27):**
- Lint, typecheck and unit tests pass everywhere.
- Integration tests pass, except the Azure storage contract test. It needs Azurite, which isn't running on this Mac, and is unrelated to this change; CI runs it.
- The full e2e suite passes: 239 passed, 133 skipped by design. The site and landing specs were run again after the review fixes.
- An independent reviewer found four medium issues, and all were fixed or written down:
  - At the cap, held jobs do not restart by themselves. The copy no longer promises it, and DEPLOY says to retry from /ops/jobs or reset the demo.
  - Other AI actions went to the error page at the cap. They now return to their page, where the banner shows.
  - The real `demo.tfvars` still has to get the new secret (Needs Nawfel).
  - The key could be guessed through the page. The page now has its own limit, `demoLink`.

**To turn the private link on in the deployed demo** (until then the demo button is off everywhere, the safe default): set the Key Vault secret `DEMO-LOGIN-KEY`, add `"DEMO_LOGIN_KEY"` to `secret_names` in `demo.tfvars`, run `gh secret set TF_VARS --env demo < demo.tfvars`, then run Deploy (`docs/DEPLOY.md` › "The private demo link").

### Claims to verify

Resolved on 2026-10-28 (B166): the integration row, the system FAQ, the training sentence and the Arabic answer were rewritten to match the product, and "leaves with you" is backed by Export all data. The notes below are the original audit:

- **"Data stored in the UAE" (hero, Open Graph text, Trust card, `DATA_LOCATION_STATEMENT`).** True for what Marsa stores: Terraform `location = uaenorth` holds the database, files and logs. But the page does not say that AI processing goes to Google's Gemini API, whose servers may be outside the UAE. The privacy page says so. Consider adding that to the Trust card.
- **"The AI providers we use don't keep it for training" / "Never used for training".**
  - This holds only on Gemini's paid tier; the key is assumed to be on it (B214).
  - Even on the paid tier, Google keeps prompts for a limited time to detect abuse, so "don't keep it" can be read as a stronger claim than Google's terms make. A safer wording: "don't use it for training".
- **"…and leaves with you if you go".** There is no self-service export of all of a client's data. Today this is a manual commitment: return or delete on request, as the privacy page says.
- **"Does it understand Arabic? Yes. The crew reads and writes Arabic emails and documents."**
  - Reading is tested: the classify golden set is at least 15% Arabic or mixed, and there is an Arabic invoice and an Arabic commercial invoice, and Arabic questions to the Knowledge Officer.
  - Writing Arabic drafts to customers needs checking: bilingual drafts are still refused (B90).
- **"Marsa works on top of CargoWise, Logi-Sys, Zoho Books or Excel, and inside Outlook and WhatsApp."**
  - There is no Logi-Sys adapter.
  - CargoWise is export and a deep link only.
  - Zoho Books, the Outlook add-in and WhatsApp are contract-tested and have had no live check yet (see Needs Nawfel).
- **"The first crew member goes live within 7 days…, and you get a results report every month."** These are business commitments, not something the code can show.

## Demo deployment (2026-10-27) — near-free Azure, usemarsa.com

Plan: make the `demo` environment cost close to $0 by variables only (B93), then deploy it to the new Azure account (`nawfel@usemarsa.com`, subscription `84cc9061…`, UAE North).

| # | Task | Status |
|---|---|---|
| 1 | Terraform: `web_min_replicas`, `worker_enabled`, `use_acr`/`ghcr_owner` (ghcr.io pull with `GHCR-TOKEN`), the `seed-demo` job, a subscription budget (USD 5; actual 50/80/100%, forecast 100%), production guards, stable Key Vault officers, no automatic provider registration | done; `terraform validate` in CI |
| 2 | App: `RUN_WORKER_IN_WEB` (worker child process, graceful SIGTERM), host routing (`MARKETING_URL`), pools 5+2 web / 5+4 worker, `pnpm db:seed:demo`, demo on the fake mailer, `marsa.ae` → `usemarsa.com` | done; unit tests (`host-routing`, `embedded-worker`, `env`), CI image smoke (`infra/docker/smoke-web.sh`) |
| 3 | CI/CD: Terraform fmt/validate job; deploy pushes to ghcr.io with `GITHUB_TOKEN`, OIDC scoped to the resource group, first deploy without outputs | done |
| 4 | `docs/DEPLOY.md`: fresh account → live, Spaceship records, costs, teardown, upgrade path | done |
| 5 | Real deploy, DNS at Spaceship (API), managed certificates | done |

**Verified (2026-10-27, 02:36 UTC):**
- `terraform plan` with the demo values showed one web app (min 0, max 1, 0.75 vCPU / 1.5 GiB), no worker app, no ACR, the migrate and seed jobs, B1ms Postgres with 32 GB, and the USD 5 subscription budget with four email alerts. All of it is applied.
- Deploy workflow run `40438542807`: images pushed to `ghcr.io/nawfelbc`, migrations, apply, and the readiness smoke check all passed.
- Live, with valid TLS on all three names:
  - `usemarsa.com/` → 200 (landing page);
  - `www.usemarsa.com/` → 308 to the apex;
  - `usemarsa.com/login` → 308 to `app.usemarsa.com/login`;
  - `app.usemarsa.com/` → 307 to `/app`;
  - `app.usemarsa.com/login` → 200;
  - `/api/health` and `/api/health/ready` → 200.
- The worker runs inside the web container and its jobs succeed (Log Analytics).
- The demo tenant was seeded by the `seed-demo` job.
- The custom domains survived a Terraform apply.
- Spaceship DNS: the six records were added through the API, and the Spacemail MX, SPF, DKIM and SRV records were left unchanged.

**Found on the way and fixed** (B93, "Found on the first real deployment"):
- subnet delegation for workload-profiles environments;
- `pg_trgm` allow-listed on Azure Postgres;
- the app role could not run pg-boss's schema check, update its own password on a later run, or read the migration journal;
- a role error that logged the app's database password. It is now masked, and the password was rotated;
- the OIDC subject with numeric ids;
- `terraform console` lock lines in the workflow.

**Not verified:** signing in to the demo with `DEMO_PASSWORD`, which I don't know (it is in Key Vault). It is under "Needs Nawfel". Cost: Free Trial with the spending limit on; spend USD 0.00 on 2026-10-27.

## M13 plan — Demo hardening, security, deployment, final QA

Gate (11-milestones.md, final): everything below passes; this file ends with a final verification report; known limitations are listed honestly; the demo can be given without touching a terminal.

| # | Task | Where | Tests | Status |
|---|---|---|---|---|
| 1 | Demo reset and date shift (09 §3.1–3.2): "Reset to canonical state" with the anchor choice, seed:verify after, `pnpm demo:reset`, a `demo.reset` job; "Make it today" shifts every timestamp of the demo tenant without re-seeding | `packages/db`, `apps/web` ops, `apps/worker` | integration + e2e | done (B86): `demoAdminRepo` (reset, verify, `shiftDemoToToday`), migration 0020, `/ops/demo` "Reset and dates", `pnpm demo:reset`; `demo-admin.int.test.ts` (moves, unique dates, audit, clock, real company refused), `e2e/m13.spec.ts` |
| 2 | Scenario framework (09 §3.3): definitions in `packages/fixtures/src/demo/scenarios/`, injection through the demo email inbox and the WhatsApp simulator webhook, status / elapsed / trace on `/ops/demo`, unique external ids per run | `packages/fixtures`, `packages/crew`, `apps/web`, `apps/worker` | integration | done (B87): `DEMO_SCENARIOS` + committed attachments (`pnpm --filter @marsa/fixtures scenarios`), `/ops/demo` › Scenarios (`scenario-actions.ts`, `_lib/scenarios.ts` status with tests, follow-up steps), `demoAdminRepo.scenarioRuns/scenarioProgress` (integration), `pnpm demo:check` (`playwright.scenarios.config.ts`, own database) |
| 3 | Scenarios 1–9 working live and recorded for offline mode (`pnpm fixtures:record`), with the ±30-day shifted replay test (D21) | `packages/fixtures`, recordings | integration (replay) | done (B87, B90): all nine scenarios recorded live and replayed offline (`pnpm demo:check`, every AI call from a recording), also shifted ±28 days (same weekday) and reset at 15:30; seeded times keep their 09:46 day at any reset time |
| 4 | Live vs offline toggle (`tenants.ai_config.offline`, AI_OFFLINE_MODE), the operator's badge, offline latency | `packages/ai`, `apps/web` | integration + e2e | done (B87): `/ops/demo` › AI mode (`demoAdminRepo.setAiOffline`, audited), offline pacing in `FakeLlmProvider` (recordings keep latency; tests), "Offline demo mode" chip in the `/ops` header and avatar dot; e2e in `m13.spec.ts` |
| 5 | Other controls (09 §3.4, §3.8): advance time, clear outbox, pause / resume crew, the WhatsApp kiosk link | `apps/web`, `apps/worker`, `packages/db` | e2e | done (B87): `/ops/demo` › Crew and time (pause held in the worker's job wrapper, `demo.advanced` moves the clock from the anchor, outbox cutoff), kiosk link `/demo/whatsapp?k=` (`lib/kiosk-token-core.ts` tests); integration (`demo-admin.int.test.ts`, `job-runner.int.test.ts`) and e2e (`m13.spec.ts`) |
| 6 | `pnpm demo:check` (09 §5 automated checks), `pnpm demo:local` (docker compose stack) | scripts | run | done (B87, B88): `demo:check` = readiness (seed:verify, demo-only adapters), the nine scenarios, what the audience sees, Advance time, the 20-minute walk (`e2e/demo-walk.check.ts`); `demo:local` = `infra/docker/compose.demo.yml` via `scripts/demo-local.mjs` (image build to verify on a 2 GB Docker VM) |
| 7 | Performance pass (10 §6.1 budgets), N+1 check, indexes | `apps/web`, `packages/db` | perf script + e2e | done: `e2e/perf.spec.ts` (PERF=1, nightly with an issue on failure). Local production build on the demo dataset, p95 over 7 loads: Mission Control 50 ms, approvals 25 ms, approval detail 29 ms, shipments 43 ms, shipment detail 26 ms, invoices 33 ms, quotes 40 ms, reports 19 ms; approve round trip 107 ms; phone LCP on Fast 3G (cold cache) 988 ms; scenario 1 offline < 15 s asserted in `demo:check`. No budget is close, so no index work was needed |
| 8 | Security pass (10 §6.4): authz matrix test for every action and route × role, file routes, webhook signatures, CSP + HSTS, rate limits, client-bundle secret scan, `pnpm audit --prod` | `apps/web`, CI | e2e + unit | done (B88): `security/authz-matrix.ts` + static test (90 actions, 23 routes), `e2e/authz.spec.ts` (routes × 6 roles, headers), `lib/security-headers.ts`, `lib/rate-limit-core.ts` (Ask, kiosk, add-in); bundle scan and audit already in CI |
| 9 | Terraform for Azure UAE North, GitHub Actions deploy, migrations job, `docs/DEPLOY.md` (no real deploy: Needs Nawfel) | `infra/`, `.github/workflows` | `terraform validate` | done (B88): `infra/terraform` (validated), `infra/docker/Dockerfile`, `.github/workflows/deploy.yml` (manual), Azure Blob driver with an Azurite contract test (CI), `docs/DEPLOY.md` |
| 10 | Full eval run with live Gemini (report committed); final independent review of the whole product against 02 | evals, docs | `pnpm eval` | done: live run 2026-10-26, all 32 suites meet their thresholds (30 at 100%; `message.classify` 98.4%, `message.link_shipment` 97.6%), reports in `docs/evals/2026-10-26-*.md`; the final review's 23 findings and the follow-up review's 13 fixed (B90) |
| 11 | The 20-minute demo script end to end (Playwright walk) offline and live, desktop and phone; glitches fixed | `apps/web/e2e` | e2e | done (B90): `e2e/demo-walk.check.ts` passes live three times and offline (locally and in CI), desktop and phone; glitches fixed: the walk waits for today's brief, the quote's number in its email subject, link tabs, the reports' wording, the phone's tab bar |
| 12 | Final verification report, known limitations, `docs/DONE.md` | docs | | todo | | done: final verification report below; `docs/DONE.md` |
| 13 | Final whole-product review findings (against 02): all 23 dealt with | all | integration + e2e | done (B90): (a)–(i) and every medium/low item; new e2e specs `shipment-documents`, `approvals-batch`, `quote-reprice`, `ops-evals` at 1440/390; integration for priority aging, policies (engine, chases, invoice batch, WhatsApp status), crew attention, expiry notice, document page, signing and digits, repeat lane and several routes (recorded), quality signals; tenancy cases for every new repo function |

## M12 plan — Crew pages, Settings, Search, Outlook add-in, Landing page, mobile polish

Gate (11-milestones.md): every screen in `design/README.md` implemented and matched at both widths (visual comparison screenshots stored); add-in sideloaded in Outlook on the web against the demo tenant works; Lighthouse PWA installable; axe shows no serious accessibility violations.

| # | Task | Where | Tests | Status |
|---|---|---|---|---|
| 1 | Crew list `/app/crew` per the mockup (02 §2.10): the operator card, three groups, a status chip and two stats per role (table in §2.10), "Not hired" cards with teasers from existing data, "Talk to your operator" | `apps/web`, `packages/db` (crew stats), seed check | e2e 1440/390, seed:verify (09 crew values) | done (B77): `crewStatsRepo` (tenancy cases), the seed's crew facts (seed:verify: 312/99.1%, 9/31, 23, 6/19/2 h 40 min, 17, AED 600 teaser), `/app/crew` with `crew/_lib/view.ts` (21 unit tests), `operator.name` setting, `e2e/m12.spec.ts` at 1440/390 with axe; screenshots compared with `Crew.png` at both widths (only the phone top bar's search and avatar are missing, which comes with task 4) |
| 2 | Crew member `/app/crew/[roleKey]`: the header with the mode switch (D9: clients go down; Active needs the operator; demo exempt; confirm dialog, audited); tabs Overview (role stats), Rules it follows (role settings), What it learned (proposals: Make it a rule / Ignore; rules: since, by whom, switch off), Activity (the role's audit). Rate sheets and margin rules cards for pricing roles. Rules applied by code: option order and quote currency per customer (B76), so confirming "cheapest first for Al Majid" and re-drafting puts Option B first | `apps/web`, `packages/crew`, `packages/db`, `packages/core` | integration + e2e 1440/390 | done (B78): `/app/crew/[roleKey]` with tabs Overview / Rules it follows / What it learned / Activity (filter, older pages, AI call links for operators), mode switch (D9, `canSwitchMode`, `goldenTestPassed`, `pnpm eval --tenant`), Make it a rule / Ignore / switch off, rate sheets and margin rules; code-applied rules (`actionFromInstruction`, `presentOptions`, quote currency) and `quote.redraft_for_rule` (recorded integration tests: Option B first, edited drafts untouched); seed:verify 386/352/34/41 s; `crew/_lib/member.ts` unit tests; `e2e/m12.spec.ts` (7 tests at 1440/390 with axe); screenshots compared with `CrewMember.png` |
| 3 | Settings: the missing sections `approvals`, `documents`, `crew`, `data` (export all data, audit link) and the onboarding checklist; the existing sections checked against 02 §2.11 and the mockup (Discard / Save, sticky bar on phones) | `apps/web`, `packages/db` | e2e 1440/390 | done (B79): `/app/settings` index ("How your crew works"), Setup checklist (`setup/_lib/steps.ts` tests), Approvals (policies operator-only), Invoices and VAT checks, Documents, Crew (Operations Coordinator senders), Data and security (retention, `/app/settings/audit`, export zip via `exportsRepo.tenantExport` without secrets); shared `SectionForm`/`saveSection`; `numberOf` tests; tenancy cases; `e2e/m12.spec.ts` settings tests at 1440/390 with axe |
| 4 | Global search (Ctrl/Cmd K): a command palette over shipments, quotes, invoices, organizations and messages, tenant-scoped, from the top bar and the phone | `apps/web`, `packages/db` | integration (search repo, tenancy) + e2e | done (B80): `searchRepo.search` (13 integration tests + tenancy case), `/app/search` page, `/app/search/results` JSON, Ctrl K palette (`_shell/search-palette.tsx`), phone search button; `search/_lib/items.ts` tests; e2e at 1440/390 with axe |
| 5 | Outlook add-in: manifest, `/addin/outlook` task pane per the mockup (Office.js reads the open email; classification, linked shipment, draft; approve / insert into the reply), sign-in in the pane, `docs/OUTLOOK_ADDIN.md` | `apps/web`, docs | e2e of the pane with a fake Office host | done (B81): manifest route, `/addin/outlook` pane, sign-in dialog page and token (D24, `lib/addin-token-core.ts` tests, `lib/addin-auth.ts`), `/api/addin/{message,approve,insert,escalate,process}`, `addinRepo` + `approvalsRepo.escalateApproval`/`asCopy` (tenancy cases), frame headers for `/addin/*`, icons script, seeded Internet message ids, `docs/OUTLOOK_ADDIN.md`; e2e with a stand-in Office.js (Q-1194, insert, escalate, unknown email, token refused). Live sideload in Outlook on the web: Needs Nawfel |
| 6 | Landing page `/` per both mockups, the data-location copy (D29), contact links configurable | `apps/web` | e2e 1440/390 | done (B82): `/` from the mockup markup with responsive `l-*` CSS, 02's copy corrections, `SITE_*` contacts, OG image; e2e at 1440/390/360 (anchors, CTAs, menu, overflow, axe); screenshots compared with both mockups |
| 7 | PWA manifest and icons; a mobile polish pass on every screen at 390 and 360 | `apps/web`, `packages/ui` | e2e at 360, Lighthouse | done (B83): manifest, service worker with an offline page, icons; Chrome installability errors empty (e2e); every client screen at 360 px without overflow (`e2e/m12-phone.spec.ts`) |
| 8 | Leftovers from M11: customers excluded from automatic reminders listed in the weekly report; `pnpm demo:screenshots` storing the comparison screenshots | `packages/crew`, scripts | integration | done (B84): `excludedFromReminders` (core test) and the report card (e2e 1440/390); `pnpm demo:screenshots` with side-by-side images in `docs/screenshots/compare/` (25 images) |
| 9 | Gate verification and review ritual | | | done (see the M12 log) |

## M11 plan — Cost Controller, Credit Controller, Tender Analyst, Knowledge Officer

Gate (11-milestones.md): the 150-lane demo tender is priced with gaps flagged, and the output file opens correctly in Excel. Knowledge answers cite sources and refuse when not grounded (an eval set that includes unanswerable questions). Reminders are never sent to customers marked as disputed.

| # | Task | Where | Tests | Status |
|---|---|---|---|---|
| 1 | Core: cost control (cost vs billed by charge code, rebillable codes with no billed line, above-quote, markup and gross margin (D2), all-in inclusions, disbursements at cost, FX, credit notes netted, wait until invoiced or closed / 7 days after delivery); AR cadence (overdue per customer, steps [3, 10, 20], one reminder per 5 business days, escalation after final, disputed skipped, PDC promise snooze, "no automatic reminders" flag, partial payments); knowledge chunking (~800 tokens, 100 overlap, along headings, 2,000-chunk cap), retrieval scoring with customer boost, citation validation, the 0.55 threshold; tender helpers (lane parsing, location resolution via LOCODE and aliases, volume-discount strategy, duplicate lanes, output summary); memory pattern detection (3 of the last 4 similar edits) | `packages/core` | table tests | done: `@marsa/core/{cost-control,collections,knowledge,tender,memory}` (63 table tests; core branches 95.6%) |
| 2 | AI: `reminder.draft` (15), `tender.map_columns` (5 files), `tender.normalize_locations` (150 locations), `tender.draft_cover` (15), `knowledge.rewrite_query`, `knowledge.answer` (25 incl. 8 unanswerable), `memory.propose_rule`, `document.ocr_text`; embeddings through the AI layer (recorded in `ai_calls`); golden sets and live evals | `packages/ai`, `packages/fixtures/golden` | `pnpm eval` | done: eight prompts with golden sets, live evals 100% (reminder 15, cover 15, rewrite 12 v2, answer 25 incl. 8 unanswerable, rule 10 v3, mapping 5, locations 150, OCR 4 scans); scorers `overlap` and `mapping`; `embedTexts` (recorded per text, replayed offline); `@marsa/core/locodes` (~190 places) |
| 3 | Cost Controller: `margin.scan_closing` (daily + on demand), costs from supplier invoice lines and billed amounts from customer invoice lines (charge codes via `invoice.map_charge_codes` with the cache), `shipment_financials`, `unbilled_cost` / `margin_floor` checks, `bill_unbilled_cost` approval and its execution (billing instruction in the export, a task for accounts); the KCS-10305 AED 600 waiting time | `packages/crew`, `apps/worker`, `packages/db` | integration (recorded) | done (B70): `crew/cost-controller/review.ts` (5 integration tests incl. KCS-10305 AED 600, all-in quote, credit note, rejected not re-proposed), `costControlRepo` (tenancy cases), `margin.scan_closing` job, executor writes the month's customer billing CSV once and resolves the check (executor test), shipment page findings + "Check money now" and the billing approval facts (`e2e/m11.spec.ts` at 1440/390). Seeded findings appear with the Full switch (task 8) |
| 4 | Credit Controller: `ar.overdue_scan` (10:00 working days), statement PDF, `send_payment_reminder` approvals with the statement, the executor's balance re-check (cancelled when paid, D10), disputes from replies (`payment` + dispute → disputed, notify finance), PDC promise snooze, escalation | `packages/crew`, `apps/worker` | integration (recorded) + executor test | done (B71): `crew/credit-controller/{reminders,replies,statement}.ts` (6 recorded integration tests: friendly reminder with statement PDF and partial balance, one at a time, disputed / excluded / promised skipped, 5 working days between, escalation with credit limit, dispute and promise replies), new prompt `payment.read_reply` (17 golden, 100% live), `creditRepo` (tenancy cases), `ar.overdue_scan` / `ar.read_reply` jobs, `invoiceBalances` on the accounting adapters (Zoho contract tests) behind a read-only `createReceivablesReader`, executor re-check (paid → "Paid on … — reminder not sent", changed balance, disputed), reminder facts on the approval page (`e2e/m11.spec.ts` 1440/390; mobile approval page gets an h1) |
| 5 | Tender Analyst: `/app/tenders`, `/app/tenders/[id]` (mapping review, progress, review grid with inline edit and gap reasons, "Send gaps to partners", output), `tender.parse` / `tender.price` jobs in batches, output workbook with formats and formulas preserved, a "Marsa notes" column and a summary sheet, `submit_tender` approval with the cover email; fixture tenders (Al Fajr ~150 lanes, a 300-lane set) | `packages/crew`, `apps/worker`, `apps/web`, `packages/fixtures` | integration + e2e 1440/390 | done (B72): `@marsa/core/tender` pricing per unit and band (air bands, container sizes, LCL, road trucks), mapping review rules; `readTenderWorkbook`/`writeTenderOutput` (hidden rows/columns, merged cells, formulas kept, notes column, summary sheet); `crew/tender-analyst` parse → map (AI) → confirm → price (code, AI only for places code cannot name) → output, gaps to partners by country, partner reply fills a one-lane group, submission approval; `tender.parse`/`tender.price` jobs; migration 0019; fixtures Al Fajr (150 lanes → 138 priced, 12 gaps) and a 300-lane two-sheet tender (`pnpm --filter @marsa/fixtures tenders`); 7 recorded integration tests; `/app/tenders` + `/app/tenders/[id]` + download + "Start tender" on emails (`e2e/m11.spec.ts` 1440/390); 324 tenancy cases |
| 6 | Knowledge Officer: `knowledge.ingest` (PDF text layer, OCR for scans, DOCX, text), chunks and embeddings (HNSW with iterative scan, D32), `/app/ask` with cited answers, "I don't know", helpful thumbs, question log and "Questions we couldn't answer"; seed 8 SOPs + 12 customer rules (B68) | `packages/crew`, `apps/worker`, `apps/web`, `packages/fixtures` | integration + e2e 1440/390 | done (B73): `crew/knowledge-officer/{ingest,ask}.ts` (14 recorded integration tests over the 20 demo sources: cited answers from the right source, 4 out-of-scope questions → "I couldn't find this" and logged, Arabic, shipment ref, thumbs, source removal), `knowledgeRepo` (HNSW iterative scan, tenancy cases), `knowledge.ingest` job, `/app/ask` (?q= pre-fill) and Settings › Knowledge (`e2e/m11.spec.ts` 1440/390), demo seed with recorded embeddings and seed:verify checks; Gemini batch-embedding fix |
| 7 | Memory rule proposals: nightly `memory.detect_patterns` → `memory.propose_rule` → rules waiting for confirmation (D20), dismissals silencing similar patterns for 30 days; confirm/ignore actions (the crew page that shows them is M12) | `packages/crew`, `apps/worker`, `packages/db` | integration | done (B74): `crew/memory/propose.ts` (2 recorded integration tests: a wording rule proposed and kept inactive, a price pattern never proposed, quiet the next night, confirm → used in prompts, dismissed → back after 30 days), `memoryRepo` proposal functions (tenancy cases), `memory.detect_patterns` job, confirm/ignore actions for the crew page (M12) |
| 8 | Full-package screens and the demo package switch (09 §3.6): the four crew members visible when the package is Full | `apps/web` | e2e | done (B75): `crew/demo/full-package.ts` (3 integration tests offline: the switch prices the tender 138/12 and finds the AED 600, twice adds nothing, Back to Growth withdraws, a client tenant refused), /ops/demo package control (`e2e/m11.spec.ts`), dense top bar for nine pills (screenshots at 1440 and 390 checked) |
| 9 | Gate verification and review ritual | | | done (see the M11 log) |

## M10 plan — Sales Coordinator, Customer Service Officer, full demo seed

Gate (11-milestones.md): all mockup screens show data consistent with `09-demo.md` after a fresh seed; the Customer Service Officer refuses out-of-scope questions and hands over; follow-up timing respects working days and the tenant time zone.

| # | Task | Where | Tests | Status |
|---|---|---|---|---|
| 1 | Core: follow-up candidates (sent, no inbound in the thread since sending, business days since sent / last follow-up, max follow-ups, still valid, latest revision only, snoozes), expiry at `valid_until`, outcome application (threshold 0.85, else a suggestion), dormant customers (6-month average, median interval, gap rule, lost volume bands, one check-in per 30 days, seasonal snooze); concierge authorisation (own shipments only, allowed document types), handover rules, debounce, the 24-hour window, opt-out | `packages/core` | table tests | done: `@marsa/core/sales` (40 tests), `@marsa/core/concierge` (30 tests) |
| 2 | Prompts: `followup.draft` (quote follow-up, dormant check-in), `quote.classify_outcome`, `concierge.reply` (intents, post-checks); golden sets and live evals | `packages/ai`, `packages/fixtures/golden` | `pnpm eval` | done: live evals 100% (followup.draft 15 v1, quote.classify_outcome 20 v2, concierge.reply 30 v2) |
| 3 | Sales Coordinator: `quotes.followup_scan` (daily 09:00 local) → `send_followup` approvals, executor effect (count, last follow-up), expiry; `quotes.reply_received` from the coordinator (a reply in a quote thread) → won / lost / revision / question, applied or suggested; `customers.dormant_scan` (weekly) → check-in suggestions (D8: an approval only when a salesperson asks for it) | `packages/crew`, `apps/worker` | integration (recorded AI) | done: `draftFollowups`, `handleQuoteReply`, `scanQuietCustomers`, `reviewCheckin`; `salesRepo` (migration 0018: follow-up snooze, suggested outcome, `checkin_suggestions`); jobs `quotes.followup_scan`, `quotes.reply_received`, `customers.dormant_scan`; the coordinator routes quote replies (`sales.int.test.ts`, recorded) |
| 4 | Customer Service Officer: inbound WhatsApp from a non-user → sender identification → `concierge.reply` → `send_whatsapp` approval (D7, locked policies), handover with `conversation_state`, debounce, opt-out, images to the Documentation Officer, executor window check with template fallback | `packages/crew`, `apps/worker`, `packages/integrations` | integration + authorisation tests | done: `answerWhatsApp` (`concierge.reply` job, 21 s after the last message), `conciergeRepo`. Document copies are picked and worded by code (`decideCopies`); a WhatsApp draft carries the attachments, which the executor sends as documents (`sendDocument` in the simulator and the Cloud adapter). Photos and documents go to `document.extract`; a voice note gets a "please type" draft. The executor checks the 24-hour window and falls back to the `marsa_customer_update` template; documents cannot go out after the window closes. Tests: `concierge.int.test.ts` (10, recorded), executor window and document tests, tenancy cases. The first live recording found three bugs, all fixed: a handover echoed the customer's words about another company's shipment; a burst re-answered messages whose draft was still waiting; earlier unsent messages bled into a new burst |
| 5 | Screens: `/app/customers`, `/app/customers/[id]` (contacts, shipments, quotes and win rate, AR balance, margin rules, conversation); Quotes "Customers gone quiet" and "Review check-ins"; suggested outcome on the quote page; Approvals "WhatsApp replies" filter; simulator replies | `apps/web` | e2e 1440 + 390, axe | done: `e2e/m10.spec.ts` (9 tests), screenshots `m10-*`; B68 |
| 6 | Full demo seed per 09 §1.6: contacts (with WhatsApp numbers), customer invoices (~450, ~40 overdue), messages (~2,500 over 30 days), decided approvals (~3,000 in October), memory items (~25 incl. the 4 Pricing Officer rules), knowledge sources (8 SOPs + 12 customer rules), metric snapshots (120 days), shipment history behind the three quiet customers, today's Sales Coordinator and Customer Service figures (5 follow-ups, 38 chats, 4 handed over); `seed:verify` additions | `packages/fixtures`, `packages/db/src/seed` | seed tests, `seed:verify` | done except knowledge sources (with M11's ingestion, B68): `customers.test.ts`, `seed:verify` checks the quiet customers, follow-ups 5, chats 38/4, Pricing October 84% |
| 7 | Gate verification and review ritual | | | done (see the M10 log) |

## M9 plan — Pricing Officer and Procurement Officer

Gate (11-milestones.md): the live scenario "new Al Majid request" produces the Q-1194 draft (AED 6,692 / 5,816 with the seeded rates) in under 60 seconds with Gemini; quote extraction eval ≥ 95% overall, ≥ 98% on weights and dimensions; a request on an unrated lane triggers procurement and later completes the quote from parsed replies.

| # | Task | Where | Tests | Status |
|---|---|---|---|---|
| 1 | Pricing engine: chargeable quantity (air 0.5 kg up, LCL W/M min 1, FCL, road), rate lookup (location groups, validity, breaks + pivot, min charge, surcharge bases), local charges by incoterm, margin rule priority, sell in fils with the option total rounded half up (D1), markup % (D2), options and the recommended one, quote checks, validity | `packages/core/src/freight` | table tests incl. Q-1194 | done: 38 table tests, Q-1194 exact |
| 2 | Seed: "Air rates, October v3" (D3 rows), local charges, margin rules (Al Majid floor 10%), other lanes' sheets; Q-1194 options from the engine; `seed:verify` | `packages/fixtures`, `packages/db/src/seed` | seed tests | done: `demo/pricing.ts` (214 / 88 / 36 routes, 39 local charges, 8 margin rules), `pricingRepo`, the engine over the seeded rates gives Q-1194 (`pricing.test.ts`, `seed:verify`) |
| 3 | Prompts: `quote.extract_request` (evidence per field), `quote.draft_question`, `quote.draft_reply` (placeholders, language, number guard, one regeneration then code template), `rates.draft_request`, `rates.parse_reply`; golden sets and live evals | `packages/ai`, `packages/fixtures/golden` | `pnpm eval` | done: five prompts; live evals 100% (extract 40, reply 15, question 13 v2, rate request 13, parse reply 20 v3) |
| 4 | Pricing Officer pipeline `quote.price`: quote row, extraction, completeness → ask customer, hand-to-person rules, pricing, needs rates → procurement, draft, `send_quote` approval; executor sends in thread, `first_reply_seconds`; repeat-request and "can you do better" | `packages/crew`, `apps/worker` | integration (recorded AI) | done: `priceQuoteRequest`, `quote.price`, Q-1194 from the rates, ask customer, hand to person, needs rates (`price-quote.int.test.ts`) |
| 5 | Procurement Officer: partner selection, `send_rate_requests` approval (untick partners), `[RR-id]` tags, deadline in business hours, chase at the threshold, `rates.parse_reply`, compare in AED, feed the best into the quote; Horizon Foods 3 of 4 | `packages/crew`, `apps/worker` | integration (recorded AI) | done: `requestRates`, `parseRateReply`, `priceFromPartnerRates`, jobs `rates.request`, `rates.parse_reply`, `rates.deadline_check` (`procurement.int.test.ts`); the partner reminders were only added in the review (B65) |
| 6 | Rate sheet import (Excel upload, column mapping with saved templates, validation report), local charges and margin rules screens in Settings › Pricing | `apps/web` | e2e 1440 + 390 | done: `/app/settings/{pricing,rate-sheets,local-charges}`, `readTables`, `proposeMapping`/`parseRateRows` (heuristic mapping, saved templates by header signature), row report; phone rows (`st-rows`); `e2e/m9.spec.ts`, screenshots `m9-settings-*` |
| 7 | Quotes pipeline `/app/quotes` (stats, win rate by speed, kanban, lost reasons, customers gone quiet), quote detail `/app/quotes/[id]` (timeline, options, conversation, Mark won / lost), New quote; Approvals quote detail exactly as the mockup | `apps/web` | e2e 1440 + 390, axe | done: `/app/quotes` (`@marsa/core/pipeline`, `pipelineRepo`), `/app/quotes/all`, `/app/quotes/[id]` (timeline, options, partner rates, conversation, Mark won/lost), `/app/quotes/new`; Approvals compared with the mockup (`m9-approval-q1194-*`); B64 |
| 8 | Gate verification and review ritual | | | done (see the M9 log) |

## M8 plan — Shipment Controller, Chief of Staff, Reports

Gate (11-milestones.md): the brief goes out at the configured local time (tested with a fake clock), and its numbers equal the Mission Control numbers for the same day. The owner's reply "approve the Al Majid quote" approves Q-1194 only after confirmation, and only within the owner's limit.

| # | Task | Where | Tests | Status |
|---|---|---|---|---|
| 1 | Core: responsible party, chase window, business-hour spacing, 2 chases per contact a day (combined), escalation after 3, missing-documents flag, snoozes; brief period (D16), template variables (D25), number guard, quiet variant | `packages/core/src/chases.ts`, `brief.ts` | table + property tests | done |
| 2 | Prompts: `chase.draft` (email and WhatsApp, recipient language, tone by chase number), `brief.write` (decision titles only), `brief.parse_owner_reply`, `report.write_narrative` (en + ar); golden sets and live evals | `packages/ai` | unit + `pnpm eval` | done: live evals chase 15/15, brief 15/15, owner replies 20/20, narrative 15/15 (draft scorers `language`, `contains`) |
| 3 | Shipment Controller: `requirements.scan` (hourly) and after document changes; contacts (last sender first); `send_chase` approvals (urgent within 48 h, "Add a recipient" blocker); executor effect (`last_chased_at`, `chase_count`, timeline `chase_sent`); auto-cancel on document arrival (D10); snooze on "will send tomorrow"; escalation (`attention` + notification); KCS-10318 chase to Ningbo Hengda | `packages/db`, `packages/crew`, `apps/worker` | integration (recorded AI) | done: `scanRequirements`, `chasesRepo` (migration 0014), `requirements.scan` hourly, combined chases, D10 withdrawal, escalation; `scan.int.test.ts` (recorded) |
| 4 | Chief of Staff brief: `brief.compose_and_send` per tenant at `brief.time` on `brief.days` (skip holidays, quiet hours, no activity → operator alert), figures from the shared metrics, `briefs` row, WhatsApp template through `internalNotify` (simulator/cloud) with email fallback; "Send brief now" (demo) | `packages/crew`, `packages/integrations`, `apps/worker` | integration with a fake clock | done: `composeAndSendBrief`, `briefsRepo`, WhatsApp channel in `internalNotify`, `brief.compose_and_send`; gate test `apps/worker/src/brief.int.test.ts` |
| 5 | Owner replies: inbound WhatsApp from a tenant user routed to the Chief of Staff; intent parsing; resolve to one pending approval; allow-list and limit; "Reply YES" confirmation within 10 minutes (D6); execution reply; numbered clarification | `packages/crew`, `apps/worker` | integration + gate test | done: `handleOwnerReply` (D6), `brief.owner_reply` job, executor "Done." replies; gate test `owner-reply.int.test.ts` |
| 6 | Reports: `report.weekly` (Monday 06:00) and monthly; `metrics.rollup` nightly into `metric_snapshots`; hours freed from `timeSaved`; errors caught; before/after from `baseline`; narrative en + ar (D30); `/app/reports`, `/app/reports/[period]` (Weekly/Monthly, language toggle, Download PDF, Send to owner) | `packages/db`, `packages/crew`, `apps/web` | e2e 1440 + 390, axe | done: `reports.compose`, `composeReport`, `/app/reports` (`e2e/m8.spec.ts`), PDF (English, B61) |
| 7 | WhatsApp simulator `/ops/demo/whatsapp` (OwnerBrief mockup): brief history, owner conversation, inject a reply | `apps/web` | e2e | done: simulator, `receiveWhatsApp`, Send brief now (kiosk mode with M12) |
| 8 | Seed: week 43 (3,412 tasks, per day and per crew), today's brief figures (41 moved, 3 delivered, 6 won AED 18,400), the seeded 07:30 brief, 30 days of briefs, baseline, 9 chases today; `seed:verify` | `packages/fixtures`, `packages/db/src/seed` | seed tests | done: quote history, `seed/reporting.ts`, `seed:verify` report and brief checks |
| 9 | Gate verification and review ritual | | | done (see the M8 log) |

## M7 plan — Accounts Payable Officer and Invoices

Gate (11-milestones.md): the invoice eval meets 10-testing §4 (critical fields incl. totals, VAT and TRN ≥ 98%). INV-20931 and Desert Logistics INV-5521 are flagged correctly from generated PDFs. Posting to the Zoho sandbox works when credentials are present, and export works always.

| # | Task | Where | Tests | Status |
|---|---|---|---|---|
| 1 | Supplier invoice fixtures: the demo set (INV-20931, INV-5521, INV-77318/77310, AEJEA-55120, INV-3307) and 20+ others (UAE tax invoices with TRN, foreign USD/EUR without VAT, an Arabic tax invoice, a credit note, a proforma, scans); golden `invoice.extract`; committed extractions for the seed | `packages/fixtures` | generator | done: `DEMO_INVOICES`, 30 golden cases, committed PDFs and extractions |
| 2 | Core invoice checks: arithmetic per line, Σ lines, subtotal + VAT = total (fils tolerance); VAT per line category from the charge-code table (country pack, tenant-editable); TRN format (fail when missing on a VAT-charging UAE supplier, warn on the "100" prefix); duplicates (normalised number, file hash, near match within the window); currency; expected cost against the quote's cost lines; money at stake (D14); status | `packages/core/src/invoices.ts` | table tests (fils rounding) | done: `@marsa/core/invoices` (charged twice is a totals issue, `flagCategory`), 97% branches |
| 3 | Prompts: `invoice.extract` (supplier candidates post-check), `invoice.map_charge_codes` (candidates only, cache), `invoice.draft_supplier_query` (number guard); live evals | `packages/ai` | unit + `pnpm eval` | done: three prompts (`invoice.draft_supplier_query` v2), eval 30/30 live |
| 4 | Data and pipeline: supplier invoices repository (supplier match TRN → name → domain, shipment by refs, lines, checks, status, charge-code cache); `invoice.process` from the coordinator, documents and upload; flagged → individual `post_supplier_invoice`; `invoices.batch_ready` daily batch (D8); "Ask supplier to correct" and "Post corrected total" | `packages/db`, `packages/crew`, `apps/worker` | integration (recorded AI) | done: `supplierInvoicesRepo`, `processInvoiceFile`, `prepareBatch`, `askSupplierToCorrect`, jobs `invoice.process`, `invoices.batch_ready`, `invoice.ask_supplier` |
| 5 | Adapters: `AccountingAdapter` (Zoho Books sandbox behind MSW contract tests, monthly CSV/XLSX export, demo), executor posting (idempotency by approval id, lookup before re-post, vendor missing); `TmsAdapter` (CSV/XLSX + CargoWise-style XML export, mock) and "Open in TMS"; executor: `resolve_mismatch` without a message | `packages/integrations`, `apps/worker` | contract + integration | done: accounting demo/export/Zoho (MSW contract), executor posting, TMS export/mock, Open in TMS link |
| 6 | Screens: `/app/invoices` (period stats, needs review, ready to post banner, detail with check tiles, lines against the quote, unbilled hint view-only for Core/Growth per D31), `/app/invoices/[id]`, list with filters, upload, phone layout; Settings › Invoices (charge code → account and tax code; posting enabled only when mapped) | `apps/web` | e2e 1440 + 390, axe | done: `/app/invoices`, `/app/invoices/[id]`, `/app/invoices/all`, upload, Settings › Invoices (`e2e/m7.spec.ts`) |
| 7 | Seed: flagged invoices' checks from the engine over committed extractions; `seed:verify` stays green | `packages/fixtures`, `packages/db/src/seed` | seed tests | done: 800 invoices with engine checks; October 412/63/389/23, AED 18,640, VAT at risk AED 1,412 |
| 8 | Gate verification and review ritual | | | done (see the M7 log) |

## M6 plan — Documentation Officer and document cross-check

Gate (11-milestones.md): extraction eval meets 10-testing §4 (critical fields ≥ 98%) over the golden documents, including one Arabic invoice, one scanned or rotated page and one multi-document PDF; the KCS-10342 scenario reproduces the 18,400 vs 18,040 kg mismatch from real generated PDFs (exactly one fail, "Digits swapped on B/L", and 11 matches).

| # | Task | Where | Tests | Status |
|---|---|---|---|---|
| 1 | Document fixtures generator: PDFs from structured data with sidecar expected values (B/L, sea waybill, AWB, CI incl. Arabic, PL, CoO, arrival notice, DO), several layouts, degraded scans (skew, rotation, noise), a multi-document PDF, the KCS-10342 set; committed set under `packages/fixtures/committed` | `packages/fixtures` | generator determinism | done: `pnpm fixtures:documents` (Chromium + pdftoppm/sharp), 205 golden cases, `committed/kcs-10342` |
| 2 | Core: normalisation (weights and units, number conventions, dates, container/seal, ports via a UN/LOCODE alias table, party names), combined confidence (06 §8.2), cross-check engine (fields and tolerances from rules, digits swapped, suspect document, description containment, HS 6 digits, name similarity bands), confidence routing | `packages/core` | table tests incl. 0.49% / 0.51% tolerance edges | done: `crosscheck`, `crosscheck-sources`, `crosscheck-merge`, `ports` (B53) |
| 3 | Prompts and schemas: `document.identify_type`, `document.extract.<doc_type>` (B/L incl. sea waybill, AWB, CI, PL, CoO, arrival notice, DO), `mismatch.draft_correction` with the number guard; post-checks (page ranges) | `packages/ai` | unit | done: schemas, prompts, `document-checks` (validators, page ranges, number guard, `verifyEvidence`) |
| 4 | File preprocessing: MIME by content, page count, text layer (quote check), size/page limits, encrypted or corrupt files, images sent as images, Excel packing lists as tables, DOCX as text | `packages/integrations` or `packages/core` | unit + integration | done: `preprocessFile` (16 tests) |
| 5 | Documents repository and the Documentation Officer pipeline: `document.extract` (identify, split, extract, normalise, link, requirements, versions, duplicates by sha256) and `shipment.check_documents` (latest version per type, checks rows, auto-resolve on corrected documents, status flag, one open `resolve_mismatch` with the AI-drafted correction); executor for `resolve_mismatch` | `packages/db`, `packages/crew`, `apps/worker` | integration with recorded AI | done: `documentsRepo`, `extractFile`, `checkDocuments`, jobs, executor effect, seed rows from the engine (B54) |
| 6 | Document check screen `/app/checks/[id]` desktop and phone (comparison table, previews with highlights, suggested fix, Mark as correct with reason, Ask carrier to correct), shipment documents card, manual field correction (memory example, re-check) | `apps/web` | e2e 1440 + 390, axe | done: `/app/checks/[id]`, correct a value, needs a person, shipment card link (`e2e/m6.spec.ts`) |
| 7 | Golden sets (identify 30, extraction 25 per type incl. Arabic, degraded, multi-document), evals with recordings, live Gemini runs meeting thresholds; KCS-10342 end-to-end from generated PDFs | `packages/fixtures/golden`, `packages/ai/src/eval` | `pnpm eval` | done: 205 cases live (identify 30/30; CI, PL, B/L, AWB, CoO, AN, DO 25/25), recordings, KCS-10342 end to end |
| 8 | Gate verification and review ritual | | | done (see the M6 log) |

## M5 plan — Inbound email and the Operations Coordinator

Gate (11-milestones.md): a golden set of ≥ 100 synthetic emails classified and linked at ≥ 95% with Gemini (`pnpm eval`); 100% deterministic tests for the reference parsers; re-delivered webhooks never duplicate messages.

| # | Task | Where | Tests | Status |
|---|---|---|---|---|
| 1 | Reference extraction (tenant refs, ISO 6346, AWB mod 7, B/L and booking by keyword or stored value, quotes, custom patterns, Arabic digits, quoted history) and the link decision | `packages/core/src/ref-extract.ts` | table tests | done (46 tests) |
| 2 | Inbound rules: auto-replies, newsletters, free-mail domains, noise attachments, truncation; `message.link_shipment` prompt with the candidates-only post-check; `messages.headers` and `ignored_reason` (migration 0009) | `packages/core/src/inbound.ts`, `packages/ai` | unit | done |
| 3 | Inbox repository: store once, attachments, thread link, refs lookup, link candidates, sender, apply processing with timeline events, needs-review list, manual link | `packages/db/src/repos/inbox.ts` | integration + isolation | done: `inboxRepo` (10 tests, isolation cases); approved `link_message` uses `linkManually` |
| 4 | Operations Coordinator pipeline (02 §3.1 steps 1–8): rules → sender → thread → refs → classify → AI link fallback with threshold → needs review → events; `message.received` job (crew role) | `packages/crew/src/operations-coordinator` | integration with the fake provider | done: `processMessage` (17 tests), `@marsa/core/linking` + `thresholds`, `message.received` job (B49) |
| 5 | Mail ingestion: `email/demo` inbox, `email/graph` (OAuth connect, delta sync, webhook with validation and subscription renewal), `email/gmail` behind config; attachments to storage; sanitised HTML; `mail.sync` and `graph.subscriptions_renew` jobs | `packages/integrations/src/inbound`, `apps/web/app/api/webhooks`, worker | MSW contract + integration (webhook twice → one message) | done: readers (Graph, Gmail), `ingestEmail`, `mail.sync` / `graph.subscriptions_renew` / `mail.batch_summary`, webhook, admin-consent connect, Settings › Connections (B50) |
| 6 | Needs-review list with manual link (a manual link becomes a memory example); shipment detail linked emails; link approval picker | `apps/web/app/app/inbox` | e2e 1440 + 390 | done: `/app/inbox` (emails to sort), `/app/inbox/[id]` (email, link, relink, dismiss, retry), Mission Control chip, shipment emails link to the email page |
| 7 | Golden set ≥ 100 emails (≥ 15% Arabic or mixed) for classify and link; `message.link_shipment` eval suite; live run ≥ 95% | `packages/fixtures/golden`, `packages/ai/src/eval` | `pnpm eval` | done: 122 classify cases (100% live, v2), 41 link cases (97.6% live, v2), recordings, generator (B51) |
| 8 | Gate verification and review ritual | | | done (see the M5 log) |

## M4 plan — Approvals engine and outbound channels

Gate (11-milestones.md): create a test approval → approve → message appears in the outbox (demo) or Mailpit; edit → memory item created; reject → reason stored; double-click approve sends once; manager limit enforced server-side.

| # | Task | Where | Tests | Status |
|---|---|---|---|---|
| 1 | Approval kinds: zod payload schema per kind (02 §2.5.2), `createApproval` (idempotency key, priority rules 02 §2.5.1, required role from rules and amount, department), cancellation (D10) | `packages/core/src/approvals`, `packages/db` | unit + integration | done: `approval-kinds`, `createApproval`, isolation cases |
| 2 | Decisions: approve (role and limit, pending, not expired, optimistic lock on the subject, idempotent repeat by the same user), edit then approve (schema validation, `original_payload`, diff, `edited`), reject with reason chips, `draft_only` → copied, concurrency (two approves, one execution) | `apps/web/app/app/approvals/actions.ts`, `packages/db` | integration + e2e | done: engine tests (concurrency, limits, edits, expiry, subject lock, expired rates), actions, e2e |
| 3 | Executor `approval.execute`: `SELECT … FOR UPDATE`, `executing`, adapter call with `approval.id` as idempotency key, `executed`/`failed`, 3 retries with backoff, final failure → notification + operator alert, audit + timeline; architecture test: external send methods only in the executor | `apps/worker/src/jobs`, `packages/integrations` | integration + architecture | done: `approval-execute`, sent-once guarantee, architecture test |
| 4 | Outbound adapters: email demo outbox (+ Mailpit forwarding in dev), Graph send/reply behind config, WhatsApp simulator and Cloud API send, `outbound_messages` records; `/ops/demo` outbox view | `packages/integrations/src/adapters/*`, `apps/web/app/ops/demo` | contract + e2e | done: demo email (+ Mailpit forwarding), simulator, Graph, WhatsApp Cloud (MSW contract tests), `/ops/demo/outbox` |
| 5 | Approvals screens: queue (department pills with counts, locked items "Needs {role}", priority order, keyboard j/k/a/e/r and /, legend), detail frame per kind with evidence, checks and draft editor; send_quote as designed (Q-1194); mobile one per screen with sticky action bar; "Sending… / Sent 09:44" | `apps/web/app/app/approvals` | e2e 1440 + 390, axe | done: `e2e/m4.spec.ts`, seed drafts and Q-1194 evidence |
| 6 | Notifications: approvals assigned to a role/department, failures, mentions (bell) | `packages/db`, web shell | integration + e2e | done: `proposeApproval` (assigned), executor (failed); mentions deferred (B47) |
| 7 | Memory capture: an edited approval creates a `memory_items` example (original vs final diff, prompt key); "wrong" reject reasons create candidates | `packages/db/src/repos/memory.ts` | integration | done: in the decision transaction |
| 8 | `approvals.expire` hourly; expired cannot be approved | worker | integration | done: `approvals.expire` |
| 9 | Operator WhatsApp alerts through the simulator (B45 follow-up) | worker | integration | deferred to M10 (B47) |
| 10 | Gate verification and review ritual | | | done (see the M4 log) |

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
| 9 | Real Gemini call recorded (key in `.env`), visible in the explorer; replay on another version/model | | manual + e2e with fake | done: live smoke and eval runs, live replay on gemini-3.8-flash through the console |
| 10 | Review ritual | | | done (see the M3 log) |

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
| 8 | Seed v1: operator, Kanzara Cargo Services (growth, demo), its 6 users, crew rows, connections, organizations, a handful of shipments | `packages/db/src/seed/*`, identity in `packages/fixtures/src/demo/identity.ts` | `pnpm db:seed` twice = same result | done |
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

- **From M3:** per-mailbox sync state and `mail.sync_stalled` per mailbox (M5); job tab paging; audit user filter, daily AI cost report per prompt, `request_log.ip` (M12); bulk replay, replay with original memory ids, console golden cases with files (M5–M6); calibration threshold in `pnpm eval` (M6); `message.classify` golden set to 120 cases with ≥ 15% Arabic/mixed (M5). Crew jobs must set `crewRoleKey` in `@marsa/jobs` so failures reach the Mission Control chip; new queues go in `JOBS`.
- **M2+:** the crew "need attention" chip (failed jobs, M3); a full shipment timeline page (100 events per page) behind "All activity"; documents open the raw PDF until the viewer drawer (M6); relinking emails (M5); a searchable customer filter. `/api/health/ready` (07 §6: DB, migrations up to date, storage, pg-boss schema) is not built yet. Every server action is wrapped in `tracedAction` and every route handler in `withRequestContext` (B25); add `userId`/`tenantId` to the run context from the session. `job_events` writes belong in `apps/worker/src/job-runner.ts`. New foreign keys between tenant tables need a `(tenant_id, x_id)` twin (B21; the isolation suite fails otherwise). New tenant-scoped repository functions need an isolation case, and new root exports of `@marsa/db` must be classified (tenancy.int.test.ts).
- **M4:** an impersonating operator approving needs the extra confirmation (02 §2.1, B30).
- **M2:** `packages/ui` renders plain `<a>` links (it cannot import `next/link`); add a small client-side link interceptor in the app shell so internal navigation is client-side. Both layouts render in one response (B4): avoid duplicate form fields inside a single `<form>` across the two layouts. The Mission Control "Crew output" card uses the `m-span-2` utility.
- **M12/M13:** `X-Frame-Options: DENY` must be relaxed for `/addin/*` (Office hosts) together with the full CSP and HSTS. Docker images and Terraform are not started (`infra/` is empty). E2E is not sharded (suite runs in ~4 s).
- **Arabic font:** Manrope has no Arabic glyphs; Arabic content falls back to the system Arabic font. Consider adding an Arabic face before demos that show Arabic drafts (scenario 7).

## Final verification report (2026-10-26)

Marsa is built from M0 to M13. Every milestone gate passed and was recorded in the milestone log, and the final gate below passes. What was checked, how, and what is honestly not done:

### Checks
- **Static:** format, lint (with architecture rules), strict typecheck across the 12 packages. All green.
- **Unit tests:** core 1,186, web 199, ai, integrations, observability, fixtures, jobs. All green. Domain logic is table-tested in `packages/core`.
- **Integration (real Postgres):**
  - db 558, with the tenancy suite proving every exported repository function cannot read or write across tenants (419 cases);
  - crew 153, every pipeline with recorded Gemini answers;
  - worker 80.
- **End to end:** 228 tests at 1440 and 390 (and 360 for the phone pass), with axe on every new screen. 0 failed.
- **Demo:** `pnpm demo:check` checks:
  - readiness, including the canonical values of `09-demo.md` through seed:verify;
  - all nine scenarios to Done from `/ops/demo`;
  - offline, every AI call answered from a recording;
  - what the audience sees, and Advance time;
  - the 20-minute walk, desktop and phone.

  It passes recorded live, offline, shifted ±28 days and reset at 15:30. The walk ran live three times after the last fix. CI runs the offline check on every push.
- **AI quality:** a live Gemini run of all 32 golden suites (reports in `docs/evals/2026-10-26-*.md`). Every threshold is met: 30 suites at 100%, message classification 98.4%, email-to-shipment linking 97.6%.
- **Performance:**
  - p95 page loads 19–50 ms on the demo dataset;
  - approve round trip 107 ms;
  - phone LCP 988 ms on Fast 3G with a cold cache;
  - scenario 1 offline under 15 s.
- **Security:**
  - an authorization matrix for every server action and route, checked statically and per role in e2e;
  - the tenancy suite;
  - strict nonce CSP and HSTS; webhook signatures; rate limits;
  - a client-bundle secret scan and `pnpm audit` in CI.
- **Reviews:**
  - an independent reviewer at every milestone;
  - a final whole-product review against `02-features.md` (23 findings);
  - an independent review of those fixes (13 findings).

  All were fixed or decided (B89, B90).
- **Design:** `pnpm demo:screenshots` stores every key screen beside its mockup in `docs/screenshots/compare/`. The differences are recorded decisions: added sections such as activity and History, one Settings page per section, the three-way mode switch.

### The rules that must never break
- **Only the approval executor sends anything external.** Internal sends go through `internalNotify`, which refuses any recipient outside the tenant. A test enforces both (D4).
- **Policies:** off by default and locked until the operator allows them after the go-live review. Even then, a policy approval is a recorded `approved` row that the executor sends.
- **Numbers used as facts come from code:** prices, weights, totals, VAT, margins. AI-read values carry evidence and confidence. Drafts pass a number guard.
- **Tenant scoping:** every tenant query goes through the `packages/db` helpers, enforced by the static tenant guard and the tenancy suite.
- **AI calls:** all go through `callAi()` and are recorded in `ai_calls`. Every outside service has a fake or demo adapter.

### Known limitations (honest)
- **Deployed (2026-10-27):** the demo runs on Azure at usemarsa.com / app.usemarsa.com (see "Demo deployment"). Production is not deployed.
- **Live integrations are contract-tested only:** Microsoft 365, Zoho Books, WhatsApp Cloud and Gmail run against fakes. Each needs credentials and one live check (see "Needs Nawfel").
- **Docker images:** the image build needs more than this Mac's 2 GB Docker VM. It is now built and checked in CI ("Docker images" job).
- **Several routes in one email:** the first route is priced. The others become quotes waiting for a person (B90).
- **Bilingual drafts and instant WhatsApp prices** are not available in this version. The settings refuse them (B90).
- **Offline demo on a weekend:** working days and office hours genuinely change some answers. An offline demo reset onto a weekend may miss recordings (B90). The live demo is unaffected.
- **PDF viewer:** the document viewer uses the browser's PDF viewer in a same-origin frame. It needs a check in desktop Chrome and Safari, because headless Chromium cannot render PDFs.
- **Excel output and the Outlook add-in** need a person: open the tender output in Excel; sideload the add-in on an HTTPS deployment.

## Needs Nawfel

### Before the first pilot (readiness review, 2026-10-27)

The current `demo` deployment can show the product. It cannot run a client yet:
- With `min_replicas = 0` and no worker app, no job runs while the app is idle: forwarded mail is read only after someone opens the app, and the 07:30 brief goes out late.
- `MAILER_DRIVER=fake`, so invites, password resets, the brief and operator alerts are never sent. `/ops` now gives an invite link to hand over.
- Nothing alerts anyone when the app is down.

Nawfel chose to decide the pilot environment later. When deciding:

- [ ] **Choose the environment.** Either upgrade `demo` (worker app on, web min 1 replica, SMTP through Spacemail, `use_acr = true` so no GHCR token can expire), or deploy the `production` Terraform, whose validations already require the worker and one replica. See DEPLOY.md › "Upgrade path".
- [ ] **Upgrade the Azure Free Trial to pay-as-you-go before about 2026-11-20.** Azure disables everything when the trial ends, the marketing site included.
- [x] **Marsa's own emails (B190, 2026-10-31):** mailbox `no-reply@usemarsa.com`, Key Vault `SMTP-PASSWORD` (SMTP login checked), `_dmarc` TXT at Spaceship, deployed. The deploy was tag `deploy-demo-smtp` (`96d4c64b` = live `e5b4f3ce` + the notify change, so unfinished M14 stayed off the demo); the state upload timed out and `errored.tfstate` was pushed by hand, then deleted. Then B191 (`DEMO_OPERATOR_EMAIL`), deployed as tag `deploy-demo-operator` (`01b78eee`). Verified live 2026-10-31: after a demo reset the operator signs in as `nawfel@usemarsa.com`, and a password reset email arrived.
- [ ] **Postgres:** turn storage auto-grow on (a full disk makes the server read-only), set a maintenance window outside Gulf hours, add a `CanNotDelete` lock, and do one test restore. The 14-day point-in-time restore is already on.
- [ ] **Monitoring:** an availability test on `/api/health/ready`, plus alerts on restarts, failed image pulls and Postgres storage, CPU and connections, sent to email or SMS. Set `OPERATOR_ALERT_EMAIL`.
- [x] **Gemini:** the key is on a paid tier; the switch and the refusal were removed (B214, 2026-11-01).
- [ ] **Deploy script:** add a pre-flight check to `infra/scripts/deploy-local.sh`: a clean tree, on `main`, pushed, and `pnpm lint typecheck test` passing. Sync `TF_VARS` from `demo.tfvars` before Actions comes back.
- [ ] **The client's email domain** must have DKIM or SPF set up for forwarding to work (B120). Check it with them before the first day.
- [ ] **On `/ops` › the tenant:** create it, send the owner the invite link, add the forwarding alias and senders, add their customers and rate sheets, then press "Run the golden test (live)". Only raise crew modes after it passes.
- [ ] **Delete `infra/terraform/deploy.tfplan`.** It is untracked and ignored, but it holds generated secrets in plain text.
- [ ] **GitHub Actions:** jobs are refused for a failed payment or the spending limit, not only for used-up minutes. Fix the billing so CI runs again.

### Email forwarding (B102)

- [x] Put the Spacemail password in Key Vault: `FORWARDING-IMAP-PASSWORD`.
- [x] Add `FORWARDING_IMAP_HOST`, `FORWARDING_IMAP_PORT` and `FORWARDING_IMAP_USER` to `plain_settings` in the real `demo.tfvars`.
- [x] Add `"FORWARDING_IMAP_PASSWORD"` to `secret_names` in the real `demo.tfvars` (the example is updated).
- [x] Deployed `a3bb7d3` with `infra/scripts/deploy-local.sh demo` (2026-10-27): migrations to 0022, all four `FORWARDING_*` variables on the app, and the first `forwarding.sync` signed in to Spacemail and succeeded (read 0). Whether `TF_VARS` on GitHub was updated is not confirmed.
- [ ] The live demo tenant has no `demo@usemarsa.com` connection yet: the deploy runs migrations, not the demo seed. Add it on `/ops` › Tenants › the demo company (or reset the demo).
- [x] Create the alias `demo@usemarsa.com` on the `pilot@usemarsa.com` mailbox in Spacemail (done 2026-10-27: a test email arrived in pilot@'s INBOX).
- [x] Spacemail's Authentication-Results server id pinned from a real header (B102).
- [ ] Live check (pending credentials): forward a quote request from Gmail to `demo@usemarsa.com`, press "Check forwarded mail now" on `/ops`, and check that it appears with "Forwarded by" and gets priced.
- [ ] Before the first paid pilot: per client, create the alias in Spacemail and the connection in `/ops` (`docs/LEARN-MARSA.md`).

- Nothing blocking. Pushing to GitHub is authorised (B8).
- **Demo video (B98):** `video/out/` has both formats, with our own generated music and effects. To use a Pixabay track instead, put it at `video/public/music.mp3` and run `cd video && pnpm render`. `docs/DECISIONS.md` B98 lists the app issues found while making it: seed figures that read 0, phone layout overflows and a weekday mismatch.
- **Operator alerts:** set `OPERATOR_ALERT_EMAIL` (and later `OPERATOR_ALERT_WHATSAPP`) in production; without it alerts are stored and shown on /ops but not sent.
- **Microsoft 365 mail (B50):** in the Entra app registration (the one behind `MS_CLIENT_ID`), make it multi-tenant, add the application permissions `Mail.ReadWrite` and `Mail.Send` (Microsoft Graph), and add the redirect URI `{APP_URL}/api/connect/microsoft/callback`. Webhooks need a public https `APP_URL` (production); until then the 2-minute poll reads mail. Live check pending credentials.
- **Microsoft 365 hardening (B52):** consider an Exchange `ApplicationAccessPolicy` per client, restricting the app to the shared mailboxes Marsa reads; without it, the app's permissions cover every mailbox in the client's directory, although Marsa only reads the mailboxes added in Settings, on verified domains.
- **Gmail (optional):** `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` for an OAuth client with the `gmail.readonly` scope; no connect screen yet (contract-tested only).
- **Zoho Books sandbox (M7):** a Zoho Books organisation (sandbox) and an OAuth client (Self Client or server-based) with the scope `ZohoBooks.fullaccess.all`: client id, client secret, a refresh token, the organisation id and the data centre (com, eu, in, com.au, sa). Enter them on the tenant's Zoho Books connection; then map the charge codes in Settings › Invoices and post one test bill. Live check pending credentials (the adapter is contract-tested with MSW).
- **CargoWise (optional):** Marsa only exports (CSV and a CargoWise-style XML sample) and links out. For "Open in CargoWise", set the TMS connection's `deepLinkTemplate` (an https link with `{ref}`); a real eAdaptor integration needs the client's CargoWise licence and endpoint.
- **WhatsApp template (M10, B67):** in Meta Business Manager, create and get approved the utility template `marsa_customer_update` (English and Arabic) with body "Hello, this is {{1}} with an update: {{2}}" (Arabic: "مرحباً، معكم {{1}} بتحديث: {{2}}"). Customer Service replies approved more than 24 hours after the customer's last message go out with it; until it is approved, Meta refuses them and the approval fails visibly. The morning-brief template from M8 is still needed too.
- **Tender output in Excel (M11 gate):** open Al Fajr's tender priced by the demo (Tenders › the tender › Download the filled file) in Microsoft Excel and check it opens without a repair prompt, the prices sit in "Your rate USD", the Annual value formulas calculate, column E stays hidden and the "Marsa notes" column and "Marsa summary" sheet are there. Verified by re-reading the file with exceljs in the tests; no Excel or LibreOffice on this machine, and Numbers needed a person to grant access.
- **Outlook add-in sideload (M12 gate):** on an HTTPS deployment, add `https://<APP_URL>/addin/manifest.xml` as a custom add-in in Outlook on the web (steps in `docs/OUTLOOK_ADDIN.md`). Open an email of a connected mailbox, click **Marsa**, sign in, and check the pane, Insert into reply and Escalate. The pane is tested with a stand-in for Office.js; Office.js itself only runs inside Outlook.
- **Demo deployment checks (2026-10-27):**
  - Sign in at https://app.usemarsa.com with the demo login and `DEMO_PASSWORD`.
  - In the Azure portal › Cost Management, check that the month's cost stays near zero. The Postgres B1ms server is the only resource that bills by the hour: free for the first 12 months on the Azure free-account offer, otherwise about USD 15–20 a month. The USD 5 budget emails nawfel@usemarsa.com.
  - Delete the Spaceship API key (no longer needed, `.env` lines `SPACESHIP_*`).
  - Set a calendar reminder before the `GHCR-TOKEN` expires: an expired token stops the app from starting after it scales to zero.
  - **Azure Free Trial ends around 2026-11-26** (30 days, or when the USD 200 credit runs out). The subscription is `FreeTrial_2014-09-01` with the spending limit on, so the card cannot be charged. Azure disables the resources when the trial ends unless the subscription is upgraded to pay-as-you-go. Upgrade before that date: the 12-month free services (B1ms Postgres 750 h/month, 32 GB) carry over. Checked 2026-10-27: budget spend USD 0.00; Cost Management has no data yet for the new subscription (usually 24–48 h).
  - Before a demo meeting, see `docs/DEPLOY.md` › "Before a demo meeting".
- **Nightly live checks (M13):** add the repository secret `GEMINI_API_KEY` so the Nightly workflow also runs the live evals and one live pass of the demo scenarios (without it those steps are skipped).
- **Docker memory for `pnpm demo:local`:** Docker Desktop on this Mac has 2 GB, and on 2026-10-27 the image build was killed there (exit 137). Give Docker 4 GB (Docker Desktop › Settings › Resources). CI builds and smoke-tests the images either way.
- **Document viewer in a real browser (B90):** open a shipment's document in desktop Chrome and Safari and check that the PDF shows beside the values read. It uses the browser's own PDF viewer in a same-origin frame, and headless Chromium in the tests cannot render PDFs. On a phone the page offers "Open the file".
- **Product decisions for later (B90):**
  - Bilingual drafts (Arabic and English in one message) and instant WhatsApp prices on regular routes are refused by the settings until they are built. They need bilingual prompts, and an owner-approved list of lanes with prices.
  - Several routes in one email: the first is priced, the others wait for a person. A v2 extraction prompt could price them all.
- **Private demo link (B94):** set `DEMO-LOGIN-KEY` in Key Vault and add it to `TF_VARS` (see "Website and login fixes" above). Then send `https://app.usemarsa.com/login?demo=<key>` only to the people you meet. Review `/privacy` and `/terms` with a UAE lawyer before the first client contract, and decide on the "Claims to verify".
- **Gemini paid tier:** the key is on a paid tier; Marsa no longer checks it (B214).

## Milestone log

### M13 — Demo hardening, security, deployment, final QA · completed 2026-10-26

- **Gate:** everything in M13's scope passes (see the final verification report). PROGRESS ends with the report and its known limitations. The demo runs from the browser alone: `/ops/demo` resets it, runs every scenario, switches live and offline, and moves time.
- **Built:**
  - demo reset and date shift, scenarios 1–9 with recordings, the live/offline switch, pause, advance time, the kiosk link (B86, B87);
  - the performance and security passes, Terraform and the deploy workflow (B88);
  - the reviewers' fixes (B89);
  - the final whole-product review's 23 findings and the 13 from its review (B90);
  - the live eval and the 20-minute walk, live and offline.
- **Verified by:** CI on every push (format, lint, typecheck, unit, integration, build, e2e, seed:verify, offline `demo:check`, evals on recordings, audit, Docker images), plus the local live runs listed in the report.

### M12 — Crew pages, Settings, Search, Outlook add-in, Landing page, mobile polish · completed 2026-10-26

- **Gate:**
  - Every screen in `design/README.md` is implemented at both widths. `pnpm demo:screenshots` stores each one next to its mockup in `docs/screenshots/compare/` (25 images). The differences are recorded decisions: one Settings page per section (B79), the mode switch with three segments (B78), and the "Renew soon" rule for the October air rates (B78).
  - The add-in works end to end with a stand-in for Office.js (`e2e/m12.spec.ts`): Q-1194 as in the mockup, Insert into reply, Escalate, an unknown email with "Process now", and the token refused when missing or forged. The live sideload in Outlook on the web needs an HTTPS deployment and an Outlook account: under "Needs Nawfel".
  - **Installable:** Chrome's own installability check (`Page.getInstallabilityErrors`) reports no errors. Lighthouse no longer has a PWA category (B83). Lighthouse on the landing page, mobile: performance 96, accessibility 100, best practices 100, SEO 100.
  - **Accessibility:** axe runs in every M12 e2e test at 1440, 390 and 360 and finds no violations. Every client screen fits a 360 px phone (`e2e/m12-phone.spec.ts`).
- **Built:**
  - **Crew pages:**
    - `/app/crew` shows each crew member's figures, its status and learned rules to confirm, the operator card, and pitches for the crew members not hired.
    - `/app/crew/[roleKey]` has Overview, Rules it follows, What it learned (confirm, ignore, switch off) and Activity (filter, cursor paging, AI call links for operators).
    - The D9 mode switch requires a passing golden test for the company (`pnpm eval --tenant`).
  - **Rules applied by code:**
    - option order, with letters kept;
    - quote currency, with margins converted and limits checked in AED;
    - confirmed order rules re-draft waiting quotes, which puts Q-1194's Option B first.
  - **Settings:**
    - a home page ("How your crew works") and the Setup checklist;
    - sections: Approvals (operator-only policies, limits), Invoices and VAT, Documents, Crew, Data and security;
    - the audit log with filters and a CSV export, and the "Export all data" zip;
    - a sticky save on phones.
  - **Global search:** the Ctrl/Cmd K palette and `/app/search`.
  - **Outlook add-in:**
    - the manifest route and the task pane;
    - sign-in with a token (D24);
    - approve, insert into reply, escalate and "Process now";
    - icons, and Internet message ids on seeded emails.
  - **Landing page:** responsive, with 02's copy corrections, `SITE_*` contacts and an Open Graph image.
  - **Installable app:** manifest, service worker with an offline page, and icons.
  - **Reports:** customers left out of automatic reminders are listed.
- **Review ritual:**
  - Every check is green:
    - format, lint, typecheck and unit tests;
    - integration tests: db 517 (including the tenancy cases for every new repo function), crew 143, worker 66;
    - the build and 200 e2e tests;
    - `seed:verify`, with the Pricing Officer page (386/352/34/41 s) and the crew card figures.
  - Re-reading 02 §2.10, §2.11, §2.13, §2.15 and §2.18 found two gaps, both fixed: Enter opens the first search result, and the pane shows a shipment's open checks.
  - The independent reviewer found 2 high, 6 medium and 14 low issues. All are resolved, except one high that turned out to be no defect ("Process now" is already scoped by the request context). Details are in B85.

### M11 — Cost Controller, Credit Controller, Tender Analyst, Knowledge Officer · completed 2026-10-26

- **Gate:**
  - The 150-lane demo tender is priced with its gaps flagged: Al Fajr's file gives 138 priced lanes and 12 gaps, each with its reason. This is shown by `tender.int.test.ts` (recorded live) and offline by the Full package switch (`full-package.int.test.ts`, and the demo itself). The 300-lane two-sheet tender has every lane priced with a rate reference or a gap with a reason, and pricing again is idempotent.
  - The output file keeps the customer's layout: formats, merged cells, the hidden column, the formulas (never overwritten), a "Marsa notes" column and a summary sheet, all verified by re-reading it with exceljs. Opening it in Microsoft Excel is under "Needs Nawfel": there is no Excel or LibreOffice on this machine.
  - Knowledge answers cite their sources and refuse when not grounded. The `knowledge.answer` eval has 25 cases, 8 of them unanswerable, at 100%. `knowledge.int.test.ts` covers the 20 demo sources: six questions are cited from the right source, and four out-of-scope questions get "I couldn't find this" and are logged.
  - Reminders never go to customers marked as disputed. Disputed invoices are skipped by the cadence (core and integration tests); the executor withdraws a reminder whose invoice became disputed; a sync from accounting keeps a recorded dispute (B76).
- **Built:**
  - Core: `cost-control`, `collections`, `knowledge`, `tender` (pricing per unit and band, mapping review rules) and `memory` helpers. A LOCODE table of about 190 places.
  - AI: nine prompts with golden sets and live evals at 100%: `reminder.draft`, `payment.read_reply` (new, B71), `tender.map_columns`, `tender.normalize_locations`, `tender.draft_cover`, `knowledge.rewrite_query` v2, `knowledge.answer`, `memory.propose_rule` v3, `document.ocr_text`. `embedTexts` is recorded and replayed. The Gemini batch-embedding bug is fixed (B73).
  - Crew and jobs:
    - Cost Controller: `margin.scan_closing`.
    - Credit Controller: `ar.overdue_scan`, `ar.read_reply`, statement PDFs, the executor's balance re-check.
    - Tender Analyst: `tender.parse`, `tender.price`, the output workbook, gaps to partners, submission.
    - Knowledge Officer: `knowledge.ingest`, `/app/ask`.
    - Rule proposals: `memory.detect_patterns`.
    - The Full package switch on `/ops/demo`.
  - Screens:
    - the shipment page's money findings and "Check money now";
    - the billing and reminder approval facts;
    - `/app/tenders` and `/app/tenders/[id]` (columns with the header row, progress, review grid, download);
    - "Start tender" on emails;
    - `/app/ask` and Settings › Knowledge;
    - "unbilled costs recovered" in monthly reports;
    - a dense top bar for the Full package's nine pills.
  - Data: migration 0019 (tender lanes per sheet, prices per column). The demo seed holds the knowledge sources with recorded embeddings and KCS-INV-26453. Fixture tenders: Al Fajr with 150 lanes, and a 300-lane tender.
- **Review ritual:**
  - Every check is green: format, lint, typecheck, unit tests (core branch coverage 95.5%), integration tests (db 476 including 351 tenancy cases, crew 140, worker 66), build, all 176 e2e tests at 1440 and 390, and `seed:verify`.
  - Re-reading 02 §3.10–3.13 and §4.1 found five gaps, all fixed: above-quote findings, the recovered figure, lane currencies, the header row choice, and package checks.
  - An independent reviewer found 8 issues and 13 smaller ones on the M11 diff. Resolutions are in B76; option order and currency rules applied by code are deferred to M12 with the crew page.
  - Screenshots at 1440 and 390 of the tender list, review, column mapping, Ask, the shipment money card, and Mission Control on Full were compared with the kit. The top bar wrapping on Full was fixed.
- **Not done here:** rules applied by code and the crew page's "What it learned" (M12). Excluded customers in the weekly report (M12). Zip codes mapped to the nearest port, and XLS conversion (B72).

### M10 — Sales Coordinator, Customer Service Officer, full demo seed · completed 2026-10-26

- **Gate:**
  - All mockup screens show data consistent with 09: `seed:verify` passes on a fresh seed, including the new quiet-customer, chat and approval figures, and the e2e suites at both widths are green.
  - The Customer Service Officer refuses out-of-scope questions and hands over (`concierge.int.test.ts` "out-of-scope … the M10 gate", recorded live). It also hands over complaints, unknown numbers and other companies' shipments.
  - Follow-up timing respects working days and the tenant time zone: core `followupDue` table tests and the recorded `sales.int.test.ts`.
- **Built:**
  - Core: `@marsa/core/sales` (follow-up timing, expiry, outcome thresholds, dormant customers, `topCustomers`) and `@marsa/core/concierge` (routing, burst quiet, 24-hour window, opt-out, copies, phone keys). Also `reviseToFloor` in freight.
  - AI: `followup.draft`, `quote.classify_outcome` v2, `concierge.reply` v2 with golden sets (live evals 100%).
  - Crew and jobs:
    - the Sales Coordinator (`quotes.followup_scan`, `quotes.reply_received`, `customers.dormant_scan`, check-ins as suggestions);
    - the Customer Service Officer (`concierge.reply`: facts by code, document copies, media, handover, opt-out, spam);
    - the Pricing Officer's revision for "can you do better".
    - The executor gained the WhatsApp window and template, per-part documents, and the opt-out check. The Cloud adapter sends documents.
  - Screens:
    - `/app/customers` and `/app/customers/[id]`;
    - Quotes "Customers gone quiet" and `/app/quotes/checkins`;
    - the suggested outcome on a quote;
    - the Approvals "WhatsApp replies" filter and attachments on drafts;
    - simulator customer contacts and voice notes.
  - Seed: contacts with WhatsApp numbers, today's 38 chats, the quiet customers' history and check-ins, 452 receivables, 25 memory items, 2,851 October decisions, 312 emails linked today (~2,500 messages), 120 days of snapshots.
- **Verified:**
  - format, lint, typecheck;
  - unit (core 964, web 107, fixtures 28);
  - integration (db 416 including the tenancy cases, crew 100, worker 64);
  - build; e2e (163 including `e2e/m10.spec.ts`, axe at both widths);
  - `seed:verify` at the canonical anchor; offline replay of every recorded crew test.
  - Screenshots `docs/screenshots/m10-*`: the quiet-customers table matches the Quotes mockup at both widths. The customer screens are built in the kit (not designed). The Arabic check-in draft renders correctly (isolated lane names).
- **Review:**
  - The live recordings found three concierge bugs, fixed in task 4: a handover echoed another company's details, a burst re-answered waiting messages, and old messages bled into a new burst. Re-recording later found a fourth: a ref the model left out. Code now reads refs itself.
  - The independent review raised 15 findings; all were fixed or decided (B69). The main fixes: rejected follow-ups no longer return hourly; our invoice goes only to the billed customer; phone numbers are normalised, and shared numbers are treated as unknown; opt-out is enforced in the executor; partial document sends are no longer duplicated; WhatsApp quote replies are routed; "can you do better" revises at the floor.
- **Not done here:** knowledge sources move to M11 with ingestion (B68), and the crew card screen to M12.

### M9 — Pricing Officer and Procurement Officer · completed 2026-10-26

- **Gate:** the live "new Al Majid request" drafts Q-1194 (AED 6,692 / 5,816 from the seeded rates, four checks passed) in 9.1–10.2 s with Gemini (`price-quote.int.test.ts` asserts under 60 s when run live). The quote extraction eval is 40/40, with every weight and dimension field at 100% against 98% (docs/evals/2026-10-26-quote.extract_request.md). The unrated Nairobi lane runs: partners asked, three replies read, the quote completed from the best (USD 2,840), and drafted again when the fourth answers (`procurement.int.test.ts`, recorded).
- **Built:**
  - Core: the freight engine (chargeable quantities, rate lookup with groups, breaks and pivot, minimums, surcharge bases, local charges by incoterm and container size, margin rules and floors, D1/D2), request preparation, procurement (partner selection, business-hour deadlines, reply comparison), rate import (mapping, signature, row parsing), the Quotes pipeline (`@marsa/core/pipeline`).
  - AI: `quote.extract_request`, `quote.draft_question`, `quote.draft_reply`, `rates.draft_request`, `rates.parse_reply` with golden sets and live evals; the option/price pairing guard.
  - Data and jobs: `pricingRepo`, `quotesRepo` (activity, outcome, manual requests, pricing claim), `pipelineRepo`, `rateRequestsRepo`; jobs `quote.price`, `rates.request`, `rates.parse_reply`, `rates.deadline_check` (reminders, extension, close).
  - Screens: Settings › Pricing and margins, Rate sheets (import wizard, saved mappings, error report), Local charges (per-size amounts); `/app/quotes`, `/app/quotes/all`, `/app/quotes/[id]`, `/app/quotes/new` at both widths.
  - Seed: rate sheets (214 / 88 / 36 routes), 39 local charges, 8 margin rules, the Horizon request RR-1001 with three replies, the Quotes story cards; `seed:verify` checks the pipeline figures and cards.
- **Verified:** format, lint, typecheck, unit (core coverage ≥ 95% branches), integration (db 379 incl. 256 tenancy cases, crew 81, worker 58), build, e2e (154 incl. `e2e/m9.spec.ts`, axe at both widths), `seed:verify` at the canonical anchor, offline replay of the recorded crew tests. Screenshots `docs/screenshots/m9-*` match the Quotes, Settings and Approvals mockups. The differences are deliberate (B64): computed column counts, five cards per column, and "Customers gone quiet" waiting for M10.
- **Review:** the independent reviewer found 6 high, 15 medium and 10 low issues. Fixed with tests (B65), except the items B65 lists as deferred with reasons.

### M8 — Shipment Controller, Chief of Staff, Reports · completed 2026-10-26

- **Gate:** the brief goes out at the configured local time with a fake clock, once, and its numbers equal the Mission Control functions for the same day (`apps/worker/src/brief.int.test.ts`); the owner's "Approve the Al Majid quote" approves Q-1194 only after "Reply YES" within 10 minutes and only within the owner's limit (`packages/crew/src/chief-of-staff/owner-reply.int.test.ts`, recorded answers). Live evals: chase 15/15, brief titles 15/15, owner replies 20/20, report narrative 15/15.
- **Built:**
  - Core: chases (responsible party, chase window, business-hour spacing, limits, escalation, flags), the brief (period D16, templates by decision count D25/B61, number guard), reports (hours freed, before and after, periods, slugs), and the freight pricing engine started for M9.
  - AI: `chase.draft`, `brief.write`, `brief.parse_owner_reply`, `report.write_narrative` with golden sets.
  - Data and jobs: `chasesRepo`, `briefsRepo` (claim, confirmations), `reportsRepo`, `briefFigures`, `reportFigures` (migrations 0014–0017); jobs `requirements.scan`, `brief.compose_and_send`, `brief.owner_reply`, `reports.compose` with `metrics.rollup`; WhatsApp in `internalNotify` with email fallback.
  - Screens: `/app/reports` and `/app/reports/[period]` (weekly and monthly, English and Arabic narrative, minutes tooltip, PDF, send to owner) at both widths; the WhatsApp simulator `/ops/demo/whatsapp`.
  - Seed: quote history for September and October, week 43 (3,412 tasks, ~186 h, AED 6,910, 19 document errors, the before-and-after table), weeks 40–42 and September, 30 days of briefs with the 07:30 brief, today's 41 moves, 3 deliveries and 6 wins worth AED 18,400.
- **Verified:** format, lint (incl. architecture and tenant guard tests), typecheck, unit (core 705), integration (db 319 incl. 210 tenancy cases, crew 71, worker 58), build, e2e (`e2e/m8.spec.ts` at both widths with axe, plus the full suite), `seed:verify` at the canonical anchor (week 43 report, its table, today's brief figures). Screenshots `docs/screenshots/m8-*` match the Reports and OwnerBrief mockups; the differences are the narrative section, the earlier-weeks links and the simulator's contact list (spec additions), and the ISO week range (19 to 25 October, 09 §1.4).
- **Review:** the independent reviewer found 5 high, 8 medium and 6 low issues. Fixed with tests (B62), except the items B62 lists as deferred or unchanged with reasons.

### M7 — Accounts Payable Officer and Invoices · completed 2026-10-25

- **Gate:** the invoice extraction eval is 30/30 live on Gemini (every critical field, including totals, VAT and TRN, at 100%; docs/evals/2026-10-25-invoice.extract.md). INV-20931 (AED 2,150 gap, correct total AED 3,328.50) and Desert Logistics INV-5521 (tax invoice without a TRN) are flagged correctly from the generated PDFs, live and with recorded answers (`packages/crew/src/accounts-payable/demo-invoices.int.test.ts`). Export and the simulated Zoho Books post through the executor (`apps/worker/src/post-invoices.int.test.ts`); the Zoho adapter is contract-tested with MSW; the live sandbox is pending credentials ("Needs Nawfel").
- **Built:**
  - Fixtures: the demo invoices and 30 golden ones (PDFs and extractions).
  - Core: invoice checks (arithmetic incl. a line charged twice, VAT by charge-code category, TRN, duplicates, currency, expected cost), status, money at stake (D14), `flagCategory`.
  - AI: `invoice.extract`, `invoice.map_charge_codes`, `invoice.draft_supplier_query` (v2).
  - Data and jobs: `supplierInvoicesRepo` (migration 0013), `invoiceStats`, `processInvoiceFile`, `prepareBatch`, `askSupplierToCorrect`; jobs `invoice.process`, `invoices.batch_ready`, `invoice.ask_supplier`.
  - Adapters: accounting (demo, monthly export, Zoho Books) and TMS (export, mock, "Open in TMS").
  - Screens: `/app/invoices`, `/app/invoices/[id]`, `/app/invoices/all`, upload, Settings › Invoices.
  - Seed: 800 invoices checked by the engine (October 412 from 63 suppliers, 389 posted, 23 flagged 9/6/5/3, AED 18,640, VAT at risk AED 1,412; September 380).
- **Verified:** lint (incl. architecture and tenant guard tests), typecheck, unit (core 659, coverage 96%), integration (db 180 tenancy cases, worker posting 13, crew gate 4), build, `e2e/m7.spec.ts` (9 tests at both widths with axe, including a 1.5 MB upload), `seed:verify` at the canonical anchor. Screenshots `docs/screenshots/m7-*` match the Invoices mockup. The differences are deliberate: the Needs review badge counts open flags (5, B57), the unbilled-cost hint is view-only on Growth (D31), and the header adds "All invoices" and "Upload invoice".
- **Review:** the independent reviewer found 5 high, 13 medium and 8 low issues. Fixed with tests (B58), except the items B58 lists as deferred or unchanged with reasons.

### M6 — Documentation Officer and document cross-check · completed 2026-10-25

- **Gate:** the extraction evals meet 10-testing §4 on 205 golden documents, live on Gemini (gemini-3.8-flash, gemini-3.5-flash-lite): identify 30/30 (9 multi-document PDFs); B/L, AWB, CI (3 Arabic), PL (one rotated scan), CoO (3 Arabic), arrival notice and DO 25/25 each, with a skewed and a noisy scan. Every critical field is at 100%. Reports are in docs/evals/2026-10-25-document.*. KCS-10342 from the generated multi-document PDF gives exactly one fail (gross weight, "Digits swapped on B/L") and 11 matches, live and with recorded answers (`packages/crew/src/documentation-officer/kcs-10342.int.test.ts`); the carrier's corrected draft then resolves it.
- **Built:**
  - `pnpm fixtures:documents`: Chromium PDFs, pdftoppm/sharp scans, golden sets, and `committed/kcs-10342` with extractions grounded in the PDFs' text.
  - Core: cross-check engine, sources and row lifecycle; the UN/LOCODE port table; `documentDeadline`.
  - AI: document schemas and prompts, post-checks and `verifyEvidence` (the quote check against the text layer; unit-aware numbers).
  - File preprocessing: PDF, images, Excel as a table, Word as text; limits, encrypted, permission-only and damaged files.
  - Data and jobs: `documentsRepo` (migration 0012); `extractFile` and `checkDocuments`; the `document.extract` and `shipment.check_documents` jobs (stately queue); the executor effect for `resolve_mismatch`. The seed computes KCS-10342's rows with the engine.
  - Screens: `/app/checks/[id]` at 1440 and 390 (comparison, evidence lines, suggested fix with the country pack's cost hint, send correction, mark as correct, correct a value, needs a person); the cross-check line on the shipment page; Mission Control's mismatch opens the check.
- **Verified:** lint (incl. architecture tests), typecheck, unit (core 575, coverage 96%), integration (db 257, crew 52, worker 35, ai 19), build, 128 e2e tests (`e2e/m6.spec.ts` at both widths with axe), `seed:verify` at the canonical anchor, offline replay of all suites. Screenshots `docs/screenshots/m6-document-check-{desktop,mobile}.png` match the DocumentCheck mockup. The differences are content, not layout: the preview chips show the document's own date and sender, and the evidence lines are the PDF's actual text.
- **Review:** the independent reviewer found 4 high, 8 medium and 9 low issues. All are fixed with tests (B55), except splitting identification of files over 30 pages into chunks, which is deferred.

### M5 — Inbound email and the Operations Coordinator · completed 2026-10-25

**Built**

- `@marsa/core`: reference extraction (tenant refs, ISO 6346, AWB mod 7, B/L and booking by keyword or stored value, quotes, custom patterns, Arabic digits, forwarded and reply history), inbound rules (auto-replies, delivery failures, bulk mail, free-mail domains, noise attachments, truncation), link decision and thresholds.
- `inboxRepo` and `mailSyncRepo`: messages stored once (and copies from a second mailbox ignored), attachments, threads, references, link candidates, senders, guarded processing writes, needs-review list, manual links with memory examples, sync state, subscriptions, Microsoft 365 connections (one tenant per directory, verified domains).
- Operations Coordinator (`processMessage`, `message.received`): 02 §3.1 steps 2–8 with link approvals for uncertain links; `messages.recover`.
- Mail ingestion: Graph (verified sign-in plus admin consent, app-only tokens, delta sync with a 7-day first window, webhook subscriptions with renewal), Gmail behind configuration, `ingestEmail` (raw message and attachments to storage, sanitised HTML, attached emails unpacked once, failed attachments noted), demo inbox; `mail.sync`, `graph.subscriptions_renew`, `mail.batch_summary`.
- Screens: Settings › Connections (connect, mailboxes, status), emails to sort, the email page (link, relink, not about a shipment, retry), Mission Control chip, shipment emails linked to the email page.
- Golden sets and prompts: 122 `message.classify` cases (19.7% Arabic or mixed), 41 `message.link_shipment` cases, both prompts at v2 (B51), `pnpm fixtures:generate`.

**Verified**

- Gate:
  - `message.classify` 100% and `message.link_shipment` 97.6% on live Gemini (docs/evals/2026-10-25-*.md);
  - reference parsers fully covered by deterministic tests;
  - a webhook delivered three times stores one message (worker test and E2E with three deliveries and one queued sync).
- Checks: lint (incl. architecture tests), typecheck, unit, integration (db 233, worker 32, crew 23, …), build, 123 E2E tests, offline eval replay of both suites.
- Walkthrough at 1440 and 390 (docs/screenshots/m5-*.png). Fixed: Mission Control showed the "connect a mailbox" empty state while emails waited to be sorted, and a placeholder showed a demo reference.

**Independent review (20 findings), all fixed except as noted (B52):**

- Fixed:
  - another company's directory id could be claimed from the query string (verified sign-in, unique directory, verified domains);
  - messages stranded as `new` (queued whenever still new, recovery job, visible notes);
  - one bad attachment or message blocked a mailbox;
  - the first sync read the whole mailbox;
  - Gmail looped on long histories;
  - an email cc'd to two mailboxes was processed twice;
  - Marsa's own copies were not recognised (header);
  - AI links to other customers' shipments;
  - old subject references beat new body references (edge case 3);
  - link approvals were "copied" in draft-only mode;
  - processing raced with people (guarded writes, unique events);
  - unsure auto-replies hid emails;
  - unsure classifications ended as processed;
  - no truncation note for the AI, and unbounded inputs;
  - delivery failures were not ignored;
  - relinking left old timeline events;
  - Arabic Outlook reply history was kept;
  - server misconfiguration was reported to the client as "reconnect".
- Also found while testing: the candidate query failed for unknown senders (`order by 0`); recovered jobs could delay an approval a person was waiting on (priority).
- Deferred:
  - entity-based link candidates and thread linking of real Graph sends and quotes (M8);
  - unsupported formats and protected PDFs (M6);
  - a logo content-hash list;
  - reading folders other than Inbox (documented).

### M4 — Approvals engine and outbound channels · completed 2026-10-25

**Built**

- Approvals engine (`approvalsRepo`): one payload schema per kind (`@marsa/core/approval-kinds`), idempotent creation on natural keys, priorities, expiry, required role and department. Decisions run under row locks: approve, edit then approve (`mergeEdit`), reject with reasons, draft-only "copied", repeat-safe. Failed checks need "Approve anyway?". The subject lock and the expired-rates block apply. Memory examples come from edits and "wrong …" rejections. Retry runs the same checks.
- Executor `approval.execute`: claim under a lock, crew mode at sending time, each message sent once (`outbound_messages` keyed by approval and position), three attempts with backoff, permanent failures, notification and operator alert. Success updates the subject and writes a timeline event; sent times use the business clock.
- `approvals.expire` (hourly, per-tenant clocks) and `approvals.recover` (every 5 min).
- Outbound adapters: demo email outbox (best-effort Mailpit forward), WhatsApp simulator, Graph send and reply (key tagging and Sent Items lookup), WhatsApp Cloud. The factory gives demo tenants demo adapters only, and real tenants real adapters only.
- Screens: approvals queue and detail per kind, Q-1194 as designed, phone layout with sticky bar, quick approve on Mission Control and the shipment chase card, `/ops/demo/outbox`.

**Verified**

- Gate, all by E2E: approve puts the message in the demo outbox; edit creates a memory item; reject stores the reason; a double click sends once; the staff limit holds on the server; a failed check asks "Approve anyway?".
- Checks: lint (incl. architecture tests), typecheck, unit, integration (db 179, worker 20, …), build, 114 E2E tests, `seed:verify`.
- Walkthrough at 1440 and 390 against the mockups: phone breakdown, two-button action bar, customer card and link colour fixed.

**Independent review (16 findings), all fixed except as noted (B48):**

- Fixed:
  - an edit could lift the margin floor or change ids (`mergeEdit`);
  - approvals stuck in `approved` or `executing` forever (recovery job, no stale re-claim);
  - Graph and WhatsApp resends after unclear failures (key tagging, Sent Items lookup, final WhatsApp failures);
  - Retry skipped the checks;
  - no crew-mode check at sending time;
  - wall clock in the worker for demo tenants;
  - no "Approve anyway?" for failed checks, and quick approve for draft-only crew;
  - `link_message` could not choose a shipment (picker and server refusal);
  - the architecture test covered apps only;
  - real tenants falling back to demo adapters;
  - natural keys freed after execution;
  - execution left the subject and the timeline untouched;
  - retries without backoff, and one attempt too many;
  - operator rejects never confirmed;
  - duplicate element ids;
  - the Graph sending mailbox, breakdown alignment, the recommended column, the misleading invalid-payload message, and Mailpit duplicates.
- Deferred: the re-price suggestion (M8) and removing invoices from a batch on screen (M7).

### M3 — AI layer and Operator Console foundation · completed 2026-10-25

**Built**

- `@marsa/ai`: Gemini and fake providers (record / replay / generic), prompt registry with a generated catalogue, rendering, cost table (B42 prices), budget guard (default 150 USD, 06 §12), `callAi()` with retries, repair, escalation and an `ai_calls` row per attempt (billed usage kept on cut-off and blocked answers), paid-tier guard (06 §3), `replayAiCall`, `createAiRuntime`, `pnpm ai:smoke`, `pnpm eval` (scorers, thresholds, eval runs, markdown report), 13 `message.classify` golden cases with recordings.
- Observability: `job_events` from the job wrapper, `request_log` and fingerprinted `error_events` from `tracedAction` / `tracedRoute` / `onRequestError`, user and tenant on the run context, `/api/health/ready`.
- `@marsa/jobs`: the queue registry (retry limits, crons, `noRerun`, crew role) and a queue client that adds trace, tenant and parent job.
- `/ops`: overview with per-tenant health (thresholds in `@marsa/core/ops`), alerts, problems and workers; search; trace view (timeline, time strip, Markdown copy, pin, re-run in a new trace); AI calls explorer with detail, replay with field diff and "Add to golden set"; jobs (tabs, retry, bulk retry, cancel, schedules); errors with triage; audit with CSV export; request log; quality (approval outcomes).
- `ops.alerts_check` (07 §5) with `ops_alerts` state (migration 0007), reminders per alert (budget warning once, overrun hourly, others every 30 min), "Resolved" messages; Mission Control "crew members need attention" chip.

**Verified**

- Gate: live Gemini calls (smoke and eval) and fake replays both shown with full detail in the explorer (screenshots at 1440 and 390); replay of a live call on gemini-3.8-flash through the console; MSW tests for 429, 500, timeout and malformed JSON; every recording replays with the network blocked; `pnpm eval --provider gemini` 13/13, thresholds met.
- Checks: lint, typecheck, unit, integration (db, ai, worker, jobs), build, 104 E2E tests (desktop and mobile), `seed:verify`, fake eval; CI green on every push.
- Walkthrough: overview, AI calls, call detail, trace at both widths; fixed metric rows on phones, mono titles, footer commit, mail-sync source, fake calls priced at 0 (B44).

**Independent review (17 findings), all fixed except as noted:** cursor paging lost rows sharing a microsecond (now pages on milliseconds, regression test); budget holds counted as AI errors; replay crashed on missing recordings or provider keys; alert reminders unbounded (per-key cadence from 06 §12); queue age from creation instead of when due; paid-tier guard missing (now in `callAi` + `/ops` banner); fingerprints changed per deploy (Next build frames ignored, test with production stacks); alert save/send order and "Resolved" for unseen alerts; re-run of unfinished jobs and double-clicks (finished jobs only, singleton key); usage lost on cut-off answers; record mode priced at 0; unvalidated numeric query params; readiness leaked driver errors; eval runner aborted on one case, passed empty suites, mislabelled offline runs and costed only the last attempt; repair rows missed the repair note; a model override defeated escalation; CSV truncation unmarked. Fake provider latency now defaults to 300 ms (`AI_FAKE_LATENCY_MS`).

**Deferred, with reasons** (also in "Notes carried into later milestones"): per-mailbox mail sync on the overview and in `mail.sync_stalled` (mailboxes have no sync state until M5); cursor paging of job tabs (100 newest per tab until volume exists); audit filter by user and the daily cost report per prompt (M12 console polish); bulk replay, replay with the original memory items, and golden cases with files (M5–M6, when there are prompts with files and memory); `request_log` IP (M12); confidence calibration threshold (needs extraction suites, M6); `message.classify` golden set at 13 of 120 cases (grows in M5 before the prompt is used in the demo).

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
- `@marsa/db`: the whole 05 data model (54 tables, enum CHECKs, tenant indexes, pg_trgm and HNSW), audit log append-only by trigger and deletable only for demo tenants (B18, B23), composite tenant foreign keys (B21). Opaque handles: `forTenant` / `asSystem` / `asOperator` (B16), `tenantWhere`, sequences, `writeAudit` / `withAudit`, repositories for auth, tenants and settings (overrides, strict, tenant-derived defaults: B17, B29), users and team (owner lock, link revocation: B27, B28), organizations, shipments, notifications, audit, operator console. Seed v1 (09 §1.1–1.2): operator, Kanzara Cargo Services and its six users, crew, connections, organizations, four fixed-point shipments.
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
