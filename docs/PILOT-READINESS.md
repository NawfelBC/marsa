# Pilot readiness: Marsa

Review of 2026-11-02, before the first paying pilots. For Nawfel, deciding whether to start them.

## The answer in one paragraph

The product is ready for a first pilot **on email forwarding with the Pricing Officer, after a deploy and the
environment changes below**. The review fixed 53 defects (list per area below), several of which
would have hurt a pilot in its first week: wrong quote prices from ordinary rate sheets, two quotes for one
forwarded email, a forged sender passing the forwarding check, a shadow-run report that read "Marsa higher"
on every lane with a surcharge, invoices that could never be posted on a new client, and live mail stuck
for hours behind an import. The code is not the blocker. **The live environment is**: it scales to zero
and runs the worker inside the web app, so forwarded mail is read only while someone has Marsa open, and a
long shadow run dies when the tab is closed; and since the Actions deploy of 1 November the live app sends
no email at all: Deploy reads the `demo` **environment** secret `TF_VARS`, still the 27 October version.
Both must be settled before a client depends on it.

| Area | Verdict |
|---|---|
| 1. New company (operator) | Ready with conditions |
| 2. Email in | Ready with conditions |
| 3. Import past emails | Ready with conditions |
| 4. Rate sheets | Ready with conditions |
| 5. Pricing settings | Ready |
| 6. Live quote request | Ready with conditions |
| 7. Shadow run | Ready with conditions |
| 8. The rest of the crew | Ready for the brief; not ready for posting invoices unattended |
| 9. Operator console | Ready |
| 10. Security | Ready |
| 11. Live environment | **Not ready** |

## How it was reviewed

- **Baseline** before any change: lint, typecheck, unit tests, build, `demo:check` (7/7), `shadow-run:check`
  (58/58) green. The `db` integration tests and one e2e test failed because of the environment (another
  session's run dropped the shared test schemas; a known flaky test), and `seed:verify` failed because it ran
  after `demo:check` changed the data. All re-run green on their own.
- **Eight independent reviewers**, one per area, each given only the spec sections and the code (not this
  review's conclusions), looking for bugs, missing edge cases, security issues and spec gaps. Every finding
  was checked in the code before being fixed or recorded.
- **Every fix test first**: a failing test (core table-driven, repository integration with a tenancy case
  for new repo functions, worker integration, or Playwright), then the fix. One commit per fix, pushed to
  `main` after `format:check`, `lint`, `typecheck`, `test`, `test:integration`, `build`, the affected e2e
  specs, `TZ=UTC demo:check`, `seed:verify` and `shadow-run:check` passed.
- **Hostile files** through the archive reader: a 1 GB zip bomb, 60,000 entries, a corrupt zip, an empty
  zip, a `.msg`, nested zips, path-traversal names, a non-mbox file.
- **A rehearsal** of the operator's onboarding on a fresh company with live Gemini (see "Rehearsal").

## 1. New company (operator)

**Ready with conditions.**

Tested: the reviewer's read of `/ops` › Tenants › New, invites, password rules, lockout, roles, Setup and
"view as"; `ops-tenants.spec.ts`, `accounts.spec.ts`, `auth.spec.ts`; the rehearsal created a company.

Handled well already: slug, prefix and owner email validation; double submit; invite reissue revokes the
old link; links single use, 7 days, dead once a password exists; reset links one hour, three an hour, no
account enumeration; lockout on the 6th attempt per email and IP; last-owner guard; "view as" signed,
bound to the operator, 2 hours, audited, approvals need confirmation.

Fixed:
- `85448eb1` The console's crew-mode control set Active without the golden test (D9). Now the same rule as
  the crew page.
- `78aacc27` A failed invite email after "Create and invite the owner" showed an error page; sending again
  said "short name taken", inviting a duplicate company. Now it says what exists and to use "Get invite link".
- `10bb01f4` **A refused operator form lost everything typed** (React resets a form after every action), and
  the browser then blocked the next submit for empty required fields: found in the rehearsal.
- `a134b21d` (B221) A company in SAR or KWD kept AED as the base of exchange rates, limits, VAT and the brief:
  its invoices failed for a missing rate and its approval limits were off by its exponent. New companies
  are AED companies until other currencies are built.

Conditions:
- Type the company's name, short name, prefix and time zone carefully: none can be changed after creation.
- Exchange rates are never dated, and emptying the box removes the USD rate without warning. Check
  Settings › Invoices after any change.

## 2. Email in

**Ready with conditions.**

Tested: the reviewer's read with probe scripts (forged headers, Arabic Outlook headers, Gmail forwards);
`forwarding-sync.int.test.ts`, `forwarded.test.ts`, `forwarding.test.ts`.

Fixed:
- `db485d2a` (B219) **A spoofed sender could pass the forwarding check**: an `Authentication-Results`
  header written by the sender with Spacemail's id and `dmarc=pass`, below the real one, was trusted.
  Only the topmost header counts now.
- `0d1949b2` Allowing `gmail.com` as a client's domain let any Gmail user in. Refused on `/ops`, and ignored
  if already saved.
- `1bf3b3e5` **The same customer email forwarded by two staff made two quotes and two send approvals.**
  The original inside an inline forward now has an id from its sender, date and text.
- `fef9fd35` A staff reply that copies the alias ("RE: …") was unwrapped like a forward: the customer's
  quoted request was priced again with the staff member's price in its body.
- `9af5a810` A forward Marsa could not unwrap made the colleague who sent it a "customer", and every later
  email from the client's domain matched that customer.
- `87d1bb1b` Billing systems' invoices and carriers' booking confirmations (`Auto-Submitted:
  auto-generated`) were set aside as auto-replies.
- `0963079b` After the double-forward fix, a reply to a forward no longer threaded with it (found in the
  rehearsal; fixed before any deploy).

Conditions:
- **One live check after the deploy**: forward a real request from an allowed address to a pilot alias and
  see it arrive (B219 changes which header is trusted; the real Spacemail header of 2026-10-27 is one
  combined header, so it should pass).
- Gmail and Microsoft 365 are contract-tested against fakes only. Use email forwarding for pilots (as
  planned). Before connecting a Gmail account: an expired history id loses the gap, a network error on
  token refresh marks the connection broken, and one unreadable message blocks the page (not fixed).

Not fixed (recorded): a customer's "Can you do better?" can be classified as a new quote request (seen once
in three rehearsal runs), so it would be priced as a new quote instead of revised; a crash between
"processed" and queueing the next job loses that email's follow-up
work (a window of milliseconds during a restart); a good forwarded email is moved to Rejected after about
a minute of storage or database trouble (B102 says six); every rejected email sends its own operator alert;
Gmail plain-text forwards keep `*Name*` asterisks; forward dates without a zone are read as UTC+4.

## 3. Import past emails

**Ready with conditions.**

Tested: hostile archives through the reader (all refused or reported clearly; the zip bomb capped at 30 MB
per email); the worker's integration tests; the rehearsal's upload of a messy export.

Fixed:
- `19fddf0f` **A 90-day import held every company's live quote requests for hours**: past emails shared
  `message.received` at the same priority, and the 10-minute recovery picked them first. Past emails now
  run at a lower priority, and recovery takes live mail first.
- `d62d85fd` An import whose reading job gave up said "Reading emails" forever, blocked the shadow run and
  "Read the last 90 days". It now shows Stopped after 30 minutes without a page stored.
- `75117160` The forwarder's own quote found in the Inbox (copied to themselves or a sales@ list) was read
  as a partner's cost, then marked up again and paired with itself in learned margins.
- `81fdbbd1` Reefer, open-top, flat-rack and 45' prices were remembered as ordinary 40' costs.
- `13961510` A remembered air "all-in" total priced any weight at that total; an LCL price per kg was
  charged per W/M.
- `1fc972b7` Before a client has users in Marsa, a colleague's forward in the export was filed under the
  colleague, who became that request's "customer" in the shadow run. The export's Sent folder now says who
  the forwarder is.
- `64ede08e` (B222) **A 200 MB export could restart the app for every company**: the upload is held about
  three times in memory and each page reads the whole archive again, in a 1 GiB web container (demo and
  production; on demo it also runs the worker; marsa-4e measured 805 MiB). The limit is 100 MB until the
  upload and the reader stream (the fix is described in B222).

Conditions:
- Exports over 100 MB are refused: export 30–45 days at a time for a busy forwarder.
- Press "Re-run extraction" only after an import says Done, and once: it shows the wrong progress while it
  runs, does not block the shadow run, and a second click doubles the AI cost.

Not fixed (recorded): total inflated bytes of an archive are bounded per email, not per archive; an empty
`.zip` is refused as "not a .zip or .mbox"; an import with no emails counts as Done; the mbox separator
accepts unescaped "From " lines in bodies; a temporary storage outage while storing loses those emails.

## 4. Rate sheets

**Ready with conditions.**

Tested: the reviewer's scratch probes against the real parser and engine; `rate-import.test.ts`,
`freight.test.ts`; `m9.spec.ts`.

Fixed:
- `954786b1` **A "0" cell (a break the carrier does not sell) became a price**, and the break-point rule
  then charged every shipment over 300 kg the minimum charge.
- `8f5fc374` **A USD sheet left on the form's AED was stored as AED**: every cost 3.67 times too low. A
  currency in the price headers must match; a code written on the prices is kept.
- `b9db6703` A corrected sheet (same carrier, same start date) left the old one active, and the cheaper old
  rate won. The later import wins now.
- `beb9aafc` An FCL sheet left on the form's default Air made air rates per container.
- `3ba92e3a` Tariff headers "45 | 100 | 300" were read as the normal rate; 40 kg was charged the +45 rate on
  40 kg. Now breaks, and a weight below the first break is charged as that break.
- `cef1f347` "Rate per W/M | Min" lost the minimum charge.
- `25541b9a` A saved template applied to a sheet with a spacer column priced a 40' at the 20' rate.
- `ec384503` A month/day date column read "11/12/2026" as 11 December.
- `f5a157ea` Ports off the pricing list (Chennai by sea, Shuwaikh) were unknown although in the UN/LOCODE
  table: their sheet rows failed and their remembered prices had no lane. An exact name now resolves.

Conditions: ask clients to delete hidden rows and columns before sending a sheet (they are imported), and
to save dates as dates. "Format B" (one column per destination) is refused, but the message only says to
map the origin and destination columns.

Not fixed (recorded): Excel serial numbers and "31-Dec-2026" fail every row; quoted line breaks in CSV cells
split a row; "45HC", "40 HQ" and "20DC" headers are not recognised; an expired sheet imports as active;
plain-number headers can make a data row the header row.

## 5. Pricing settings

**Ready.**

Fixed: `b1a02930` a customer's own lane margin lost to the lane's rule for everyone at equal priority;
`f47922a2` a revision ignored the rule's minimum margin. Margin rules, floor, rounding, local charges,
quote currency per customer and 3-decimal currencies were otherwise checked correct (minor units from the
currency's own exponent everywhere; no hard-coded ×100).

Note: `roundSellTo` is in major units of the quote's currency, so 50 means KWD 50 on a KWD quote (B85).

## 6. Live quote request

**Ready with conditions.**

Tested: the reviewer's read of the pipeline, approvals, the executor and every send path;
`price-quote.int.test.ts`, `approvals-engine.int.test.ts`, `sales.int.test.ts`; `m4`, `m9`, `m10` e2e.

**D4 holds**: every external send (Graph send and reply, WhatsApp, Zoho, billing export) is reached only
from the approval executor, and SMTP and the internal WhatsApp sender only through `internalNotify`. The
guard (`scripts/architecture.test.mjs`) is a text match that exempts `packages/integrations`, so a new
sending helper inside integrations would not be caught: keep that in mind in review.

Fixed:
- `2eabd993` **A quote below the margin floor was approved without "Approve anyway?"** (the floor check is
  stored as a warning; the engine counted only failures), on the web, Outlook and WhatsApp.
- `2c9a7ed4` (B220) **Editing the draft text could change the price** past the floor and the limit while
  the quote kept the old one. An edit may not state an amount the draft did not.
- `38482917` A quote drafted again for a confirmed rule could never be approved ("changed since drafted").
- `608e5048` "Can you do better?" made a second revised quote on a retry or a second "any update?".
- `bf7a78df` A request with several routes got a reply covering only the first, silently. The reply now
  says the others follow; each is a quote waiting for a person.
- `67de46d1` Every truck type became an option and the cheapest (a 3-tonne pickup) was recommended for 18
  tonnes. Only trucks that carry the weight are offered.
- `81fdbbd1` Open top, flat rack, tank and 45' were priced at the dry container rate; they go to a person.
- `36af3d2b` A USD cost on a KWD quote said "No exchange rate for USD" when KWD was missing.

Conditions: "I confirm this rate" is enforced on every approve path (checked). Several routes are detected
only in the first route's mode and among known places, so a two-mode request or an Arabic list may still
price one route without the line.

Not fixed (recorded): the number guard accepts a number the customer wrote ("we were quoted AED 4,500") if
the model repeats it as a price; a revision of an expired quote is drafted and then refused "Rates
expired"; a remembered price in a currency without a rate hands the whole quote to a person.

## 7. Shadow run

**Ready with conditions.**

Tested: the reviewer's recomputation of the report's arithmetic; `shadow.test.ts`; the worker's
integration tests; `shadow-run:check` after every change (58/58, precision and recall 100%); the
rehearsal's report on a messy export, its numbers recomputed by hand (below).

Fixed:
- `e0b7f75d` **Margins and "You sent" ignored surcharges** while the engine marked them up, so Marsa read
  "higher" on every lane with a BAF or FSC. Now all-in on both sides.
- `6b60e5bc` "2 × 40HC, total USD 4,900" was filed per container: "You sent" doubled and a 200% margin was
  learned.
- `6428aa7b` Dismissed and low-confidence prices were shown as "You sent"; on a busy lane, early requests
  saw no memory (the 200-row cap was applied before the date).
- `9cf467ff` One AI failure on any request threw away the whole run.
- `7d0d20e8` The 4-hour limit did not stop the run.
- `c3cff3d7` The summary described margins learned after the requests, not those the rows carried.
- `f4ffb146` Arabic-only places and company names printed as blanks.
- `aa5e44ce` A throttled second click said "started" and audited a second run.
- `d459e988` From the rehearsal: "Can you do better?" in the same thread was a second row compared with the
  same first quote; a two-route request with mixed sizes said "No bought rate yet" although the rate had
  been bought nine days before. One row per thread now, and the real reason.

Conditions:
- **On the demo environment, keep the `/ops` page open until the report appears**: the worker runs inside
  the web app, which stops when nobody is using it.
- Look at every row before showing the report to an owner. The comparison is still per first quote in the
  thread; a reply quoting several weight breaks is compared on its cheapest (see below).
- **Set the client's default margin before the run** (Settings › Pricing). A lane's margin is learned only
  from sales before each request, so in a 30-day export the first request of every lane uses the settings'
  14%, and the report reads "Marsa lower" on every row (the rehearsal: 4 of 4).

Not fixed (recorded): `per_shipment` pairs of different sizes can teach a wrong margin; the report reads at
most 5,000 observations and its rate book has no page limit; "You sent" ignores unit and equipment within
a lane; multi-route requests are compared on their first route; one company's 4-hour run blocks every
other company's queued run.

## 8. The rest of the crew

**Ready for the morning brief and chasers; not ready for posting supplier invoices without a person
watching.**

Fixed:
- `58cdb92e`, `5a155538` **On a new client, invoices could never be posted** (no supplier on file, and
  nothing could set one) and duplicates were found only by file hash. The supplier is created from its
  first invoice; an earlier invoice with no readable date is compared too.
- `bd25de12` "Send me a test" before 07:30 cancelled the day's real brief.
- `d8fe6f83` A pilot entering shipments already moving got every missing document chased at once,
  delivered cargo included.
- `cff14d39` The "brief not sent" operator alert could never fire.

Conditions:
- Keep the Accounts Payable Officer in draft-only for pilots. A USD invoice with its VAT printed in AED is
  flagged falsely (two false fails); an invoice matched to no shipment goes to the batch with no note; a
  document read as "unknown type" never reaches Invoices.
- Send the weekly and monthly reports by email, not WhatsApp: as free text outside the 24-hour window Meta
  refuses them, and the failure is reported only by a status webhook Marsa ignores.

Not fixed (recorded): a quiet day with pending approvals sends no brief; escalations are dropped when no
one is assigned and no department is set; files skipped while the Documentation Officer was off are never
read; no public holidays by default (set UAE National Day before 2 December); spelled-out numbers pass
the number check.

## 9. Operator console

**Ready.** Errors with trace codes, AI calls and cost, jobs (retry and cancel with typed confirmations),
alerts and "view as" were checked. Fixed: the brief alert (`cff14d39`). Not fixed: lifting the AI budget
hold does not re-queue the jobs it parked (retry them from Jobs); a second "view as" does not close the
first in the audit.

## 10. Security

**Ready.** No critical or high issue. Every tenant query goes through the scoped repositories, and the
database refuses cross-tenant links; the tenancy suite (499 cases) is green; webhooks verify signatures;
connection credentials are encrypted; file downloads are tenant-scoped and never inline HTML.

Fixed: `db485d2a` the forged forwarding header (above); `0d1949b2` free-mail domains; `dfd7acbb` **live
reset and invite tokens were written to `request_log`** (Server Actions post to the page URL) and could be
used from a backup or `/ops/requests` to take over an account; `723f012a` an operator viewing as staff
could export the audit log.

Not fixed (recorded, low): signing out does not revoke the session (sessions are versioned per user, so
revoking would sign the person out of every device); an open live stream keeps running after deactivation;
email HTML is sanitised but not in a sandboxed iframe; uploads trust the declared type (downloads are safe);
every Server Action accepts 26 MB bodies; `saveThemeAction` and actions outside `app/` escape the
authorization matrix's coverage check.

Note: request logs written before `dfd7acbb` is deployed may hold invite tokens of the last 7 days. After
the deploy, reissue any pending invite (`/ops` › the company › "Get invite link").

## 11. Live environment

**Not ready.** Review only; nothing was changed.

- **Deployed:** `565c2a1a` (2026-11-02, by marsa-4e: web at 0.5 vCPU / 1 GiB, a faster readiness probe, and
  this review's fixes up to `a134b21d`-era commits before `1fc972b7`). The last batch (`1fc972b7` to
  `f9e822dd`) waits for the next deploy, with Nawfel's OK.
- **Scale to zero, worker in the web app** (`web_min_replicas = 0`, `worker_enabled = false`): forwarded mail
  is read only while someone has the app open, the 07:30 brief goes out when someone opens Marsa, and a
  shadow run dies when its tab closes. A cold start took 31 s today.
- **Mail: off since 2026-11-01 22:21 UTC.** The Actions deploy of `d6707654` ran on the 27 October
  `TF_VARS` secret and removed `MAILER_DRIVER=smtp`, the SMTP password, Microsoft 365, PostHog,
  `OPERATOR_ALERT_EMAIL` and `DEMO_OPERATOR_EMAIL` (found by marsa-4e). Still off after the deploy of
  `565c2a1a` (2026-11-02): Deploy reads the `demo` environment secret, not the repository secret that was
  updated. Fix: `gh secret set TF_VARS --env demo < infra/terraform/demo.tfvars`, then deploy. Rule: after
  any local `terraform apply` with `demo.tfvars`, update that environment secret too, or the next Actions
  deploy reverts it.
- **Memory:** the web container is 0.5 vCPU / 1 GiB on demo and production (marsa-4e, `53e06079`). With the
  100 MB export limit (B222) the measured peak stays under it.
- **Monitoring:** none outside the app. No availability test, no alert on restarts or Postgres.
- **Postgres:** 14-day point-in-time restore on, no geo-redundant backup (deliberate: UAE only). Storage
  auto-grow, a maintenance window, a delete lock and a test restore are still to do.
- **Azure trial:** ends around 2026-11-20 to 26. Everything stops unless the subscription is upgraded.
- **`infra/terraform/deploy.tfplan`** (untracked, ignored) still holds generated secrets in plain text.

## Remaining risks, most likely to hurt a pilot first

1. **No email from the live app** (invites, password resets, operator alerts) until the `demo` environment
   secret is set and the app deployed again. Verify with one invite.
2. **The environment sleeps** (above): a forwarded quote request waits until someone opens Marsa, which
   defeats "fastest reply wins". Certain to happen on the demo environment.
3. **A rate sheet in an unusual layout** (hidden rows, serial dates, "45HC" headers, Format B) prices
   wrongly or fails rows. Likely in week one; the import shows the rows it refused, and the operator checks
   the first sheet with the client.
4. **The shadow run in front of an owner**: still compares with the first quote in the thread and per
   lane only; a wrong row is visible. Check every row before the meeting.
5. **Supplier invoices** flagged falsely (USD with AED VAT) or posted unallocated if the Accounts Payable
   Officer is raised from draft-only.
6. **Several routes in other modes** or written in Arabic may get a reply that covers one route.
7. **The number guard** accepts a number from the customer's own message.
8. **Gmail or Microsoft 365** connected for a client: only fakes were tested; known Gmail gaps.

## Before the first client (in order)

1. **Set the environment secret, then deploy**: `gh secret set TF_VARS --env demo <
   infra/terraform/demo.tfvars`, then `main` through `pnpm verify` and the Deploy workflow. Check
   `/api/health` shows the new commit, **and send one invite or password reset to yourself to prove email
   works again**.
2. **Change the environment for a client**: worker app on and web minimum one replica (or the production
   Terraform), as in `docs/DEPLOY.md` › "Upgrade path". Until then, do not promise reply times.
3. **Upgrade the Azure subscription to pay-as-you-go** before 2026-11-20.
4. **Monitoring**: an availability test on `/api/health/ready`, alerts on restarts, failed image pulls and
   Postgres storage, CPU and connections, to email or SMS.
5. **Postgres**: storage auto-grow, maintenance window outside Gulf hours, `CanNotDelete` lock, one test
   restore.
6. **Delete `infra/terraform/deploy.tfplan`.**
7. **Reissue pending invites** after the deploy (tokens logged before `dfd7acbb`).
8. **Live forwarding check**: forward a real request from an allowed address to a test alias, press "Check
   forwarded mail now", see it arrive with "Forwarded by" and get priced (B219).
9. **For each pilot company**: create it in `/ops` (AED; check the name, short name, prefix and time zone,
   they cannot be changed); set exchange rates for every currency they quote or buy in (USD, EUR, SAR, KWD,
   …) in Settings › Invoices; check the client's email domain has DKIM or SPF (B120); create the alias in
   Spacemail and the forwarding connection in `/ops`; set public holidays (2–3 December); keep the Accounts
   Payable Officer in draft-only; set the reports to email; run the golden test before raising any crew
   member to Active.
10. **Rate sheets**: import the first one with the client watching; read the refused rows; delete hidden
    rows and columns first.
11. **Shadow run**: keep `/ops` open until the report appears; read every row before the meeting.

## Rehearsal

On the local stack with live Gemini (`gemini-3.5-flash-lite` and `gemini-3.8-flash`), three times, each on a
fresh company: the operator signs in, creates "Saqr Logistics" on `/ops` (a SAR company is refused, B221),
uploads a messy 24-email export, waits for "Done", presses Shadow run and downloads the PDF. Scripts:
`scratchpad/rehearsal/run.mjs` and `shadow.mjs` (Playwright, not committed).

The export (built for this review, Inbox and Sent Items): partner rates for India, Kuwait, Saudi, Kenya and
Frankfurt; a request with two lanes and one reply pricing both; an Arabic request answered in AED; an air
quote, the customer's "Can you do better?" and a revised quote, in EUR (no EUR rate set); a quote only in a
PDF; a colleague's forward of a customer's request; a KWD quote (no KWD rate); an incomplete request;
an out-of-office and a newsletter.

- **Import:** 24 emails stored, the out-of-office and the newsletter set aside, every one read for prices,
  "Done" in about a minute. **All 17 prices in the export were found**, sold and bought, each with its unit,
  equipment, currency and validity (the KWD price with three decimals, the EUR revision, the PDF-only LCL
  quote, the Arabic reply).
- **Shadow run:** 31 to 72 s. Every figure of the final report recomputed by hand and correct:
  Dammam 40GP USD 700 × 3.6725 × 1.14 = AED 2,931 against AED 3,900 (969 lower); DXB–FRA 520 kg EUR 3.10 ×
  520 × 1.14 = EUR 1,838 against 4.10 × 520 = 2,132; Mombasa 6 W/M USD 42 × 6 × 1.14 = USD 287 against
  65 × 6 = 390 (read from the PDF); Riyadh truck AED 3,600 × 1.14 = 4,104 against 4,500; reply times and
  their median (3 h 12 min); the rate book's margins (27, 44, 47, 25, 55, 52%); the EUR and KWD warning.
- **Found and fixed by the rehearsal:** a refused form lost what was typed (`10bb01f4`); the colleague as
  "customer" (`1fc972b7`); Shuwaikh unknown (`f5a157ea`); the forward's reply not threaded (`0963079b`);
  "Can you do better?" as a second row and "No bought rate yet" for a rate it had (`d459e988`); the KWD
  message naming USD (`36af3d2b`).
- **What an owner would still question:** every row uses the 14% default (no earlier sale on any lane),
  so "Marsa lower on 4 of 4". Set the client's default margin first.
- **Cost:** about USD 0.08 of AI per run of 24 emails (39 calls), USD 0.24 for the three. A 90-day export
  of about 5,000 emails would be roughly USD 15–20, well inside the USD 150 monthly budget.
- **A local trap:** running `next build` while `pnpm dev` runs left the dev server reloading the page about
  ten times a second (login impossible). `rm -rf apps/web/.next/dev` and a restart fixed it.

## Needs a deploy

Live is `565c2a1a`, which carries this review's fixes up to the AED-only, audit-export, brief-alert and
operator-form fixes. Still to deploy: `1fc972b7` to `f9e822dd` (the rehearsal's fixes: own addresses from
the Sent folder, LOCODE names, forward threading, the KWD message, the shadow run's per-thread rows, and
B222's 100 MB export limit) and the docs. No migration is added by this review. Nothing was deployed by
this session.
