# 09 — Demo: seed data, fixtures, controls and the walk-in script

> Where this document and docs/DECISIONS.md differ, DECISIONS.md wins.

The finished product must be ready to show to Dubai freight forwarder owners in walk-in meetings: Nawfel opens a laptop (and his phone) in the owner's office, and in 20 minutes the owner sees his own kind of work being done by the crew. This document defines everything needed for that: the demo tenant and its data, the synthetic documents, the demo controls, the script, and the readiness checklist.

The demo runs on the real product code with the **demo adapters** (`email/demo`, `whatsapp/simulator`, `accounting/export` shown as "Zoho Books", `tms/mock`) from `04-architecture.md` §8. Nothing in the demo tenant can ever send a real email or WhatsApp message: `approval.execute` for a tenant with `is_demo = true` must refuse any non-demo adapter (enforced and tested).

## 1. The demo tenant: Kanzara Cargo Services

### 1.1 Identity

| Field | Value |
|---|---|
| `tenants.name` | Kanzara Cargo Services |
| `legal_name` | Kanzara Cargo Services LLC (fictional) |
| `slug` | `kanzara-cargo` |
| `country` / `timezone` / `currency` | `AE` / `Asia/Dubai` / `AED` |
| `ref_prefix` | `KCS` |
| `is_demo` | `true` |
| `package` | `growth` (9 crew hired). The 4 Full-package crew are seeded with data but `enabled = false`, and appear as "Not hired" on the Crew page, as in the mockup. A demo control (§3.6) switches the tenant to `full` to demo Tender Analyst, Knowledge Officer, Cost Controller and Credit Controller. |
| Mailboxes (demo email adapter, display as Microsoft 365) | `quotes@kanzaracargo.ae` (purpose `quotes`), `accounts@kanzaracargo.ae` (`accounts`), `ops@kanzaracargo.ae` (`operations`) |
| WhatsApp (simulator, display as WhatsApp Business) | `+971 4 ··· 2210` (store a full fictional number, display masked) |
| Accounting connection | display "Zoho Books", `accounting/export` adapter in demo, status connected |
| TMS | "CargoWise" shown as not connected ("needs the eAdaptor module"); `tms/mock` holds the shipment list |
| Operator | Nawfel Bacha, "your Marsa operator", weekly quality review on Thursdays |

The domain `kanzaracargo.ae` and all company names in the demo are fictional. The demo company was first called "Khaleej Cargo Services"; it was renamed because a real company uses that name (B92). Before going live with demos, Nawfel should check that no real company uses these exact names in the UAE. The names live in `packages/fixtures/src/demo/identity.ts`, but they are also in the prompt inputs, so a rename means regenerating the fixtures and re-keying the AI recordings (B92).

### 1.2 Users

| Name | Email | Role | Department | Notes |
|---|---|---|---|---|
| Faisal Rahman | faisal@kanzaracargo.ae | `manager` | operations | Title "Operations Manager". Default demo login. Initials FR. Approver for below-minimum-margin quotes. |
| Khalid Al Mansoori ("Mr. Khalid") | khalid@kanzaracargo.ae | `owner` | management | Receives the WhatsApp brief. Brief greets him as "Mr. Khalid". |
| Reema Haddad | reema@kanzaracargo.ae | `manager` | finance | Approves invoice batches; second approver for margins. |
| Sara Thomas | sara@kanzaracargo.ae | `staff` | sales | Pricing executive |
| Imran Qureshi | imran@kanzaracargo.ae | `staff` | operations | Documentation |
| Joseph D'Souza | joseph@kanzaracargo.ae | `staff` | finance | Accounts |
| Nawfel Bacha | (operator account) | `operator` | — | Sees `/ops` |

Demo password for all demo users: set from env `DEMO_PASSWORD`, never hard-coded. The login page shows a "Sign in as Faisal (demo)" button only on the private demo link `/login?demo=<DEMO_LOGIN_KEY>`, never in production (B94).

### 1.3 The "today" anchor

All seed data is defined relative to a canonical anchor: **Tuesday 27 October 2026, 09:46 Asia/Dubai** (the moment the Mission Control mockup represents). Every seeded timestamp is stored in the seed definition as an offset from the anchor (e.g. `{ days: -1, at: '07:30' }`, `{ minutes: -4 }`).

At seed and on reset, the operator chooses the effective anchor (default: now, rounded down to the minute). All timestamps are shifted by the same whole number of days plus the time-of-day difference, so "4 min ago", "arrives in 2 days" and "rates valid to 31 Oct" stay coherent relative to each other. Date labels are always computed from stored timestamps, never stored as text, so "Thu 29 Oct" becomes the right weekday after shifting. Rate validity, quote validity and invoice due dates shift with everything else.

Weekday-dependent volumes (UAE weekend is Saturday–Sunday) are generated from the effective date: if the demo happens on a Saturday, "today" shows weekend-level volumes unless the operator ticks "pretend today is a working day" (shifts the anchor to the most recent Tuesday-like working day at the current time of day). Default for walk-ins: working day.

Week labels use ISO weeks. At the canonical anchor, the last full week is week 43, Monday 19 to Sunday 25 October 2026. (The Reports mockup says "20 to 26 October" — that is a mockup typo; use the computed ISO range.)

### 1.4 What must exist as rows vs as rollups

- **Lists and detail pages need real rows.** Every count that a user can click into and see listed must be backed by that many rows: active shipments (142), October supplier invoices (412), October quote requests (386), today's crew tasks (571 audit rows by crew since 07:00), approvals (7), today's linked emails (312), etc.
- **Historical aggregates** (previous weeks, September "before" numbers, month-over-month comparisons) come from `metric_snapshots` and the diagnostic baseline stored in `tenants.settings.baseline`, seeded to the exact values below.
- **Today's counters are computed live from rows**, so when a demo scenario is injected, the numbers on Mission Control move (23 quote requests becomes 24).

### 1.5 Canonical values (must match the mockups)

These are the numbers on the designs. The seed must reproduce every one of them at the canonical anchor before any scenario is injected. Where the mockups contradict each other, the resolution is stated.

#### Mission Control (`/app`)

| Item | Value |
|---|---|
| Greeting line | "Tuesday, 27 October · Kanzara Cargo Services", "Good morning, Faisal" |
| Tasks since 07:00 | 571, "+12% vs last Tuesday" (last Tuesday's snapshot: 510). Counts crew task audit rows since the tenant's `workdayStart` (07:00) — DECISIONS D11. |
| Counting windows (D11) | Only the hero number counts from 07:00. "Quote requests today", "Checked today" and every Crew card "Today" figure count from 00:00 local, which is why the Crew card figures add up to more than 571 (overnight email linking, documents and WhatsApp chats). `seed:verify` checks each figure against its own window. |
| Crew status chip | "All 8 crew members working". Definition (D12, B107): hired crew (enabled, not `off`) with at least one task today. Chief of Staff (scheduled, its one task is the 07:30 brief) is hired but never counted as "working", so 9 hired → 8 working. Mobile More screen also shows "8 working". |
| Drafts approved without edits (today) | 86% |
| Quote requests today | 23; median first reply 12 min; 17 of 23 answered within 30 min |
| Checked today | 227 = 186 documents + 41 invoices; 4 mismatches; AED 3,120 flagged |
| AED 3,120 flagged | Money flagged (D14) on invoices **received today**: INV-20931 (received 09:17 today, AED 2,150 gap) + Emirates Port Services INV-3307 (received 08:05 today, delivery order extension charged twice, AED 970). INV-5521 (received 08:40 today, missing TRN) counts as "VAT at risk", not money flagged. The other two invoices in Needs review were received earlier and do not count today: Sino Bridge INV-77318 received Thu 22 Oct, MSC Gulf AEJEA-55120 received Fri 23 Oct. |
| Approvals pending | 7 (see §1.5 Approvals) |
| Live crew activity | 09:42 Pricing Officer drafted Q-1194 (Air DXB → FRA); 09:40 Operations Coordinator linked 14 emails (6 shipments updated); 09:30 Documentation Officer flagged a weight mismatch (KCS-10342); 09:18 Accounts Payable Officer posted 9 invoices (approved by Reema); 08:55 Procurement Officer requested 4 partner rates (Nairobi door delivery); 07:30 Chief of Staff sent the morning brief (WhatsApp to owner) |
| Shipments needing attention table | Definition (D13): `status_flag ≠ ok` or a pending approval tied to the shipment, sorted by urgency, top 4. Shows KCS-10318 (missing document, crit), KCS-10342 (fail mismatch, pending approval), KCS-10377 (included because pending approval #1 is tied to it), KCS-10291 (customs papers requested). KCS-10349 (warn-level carton mismatch, no approval) also qualifies but ranks 5th (lower severity, later key date), so it is not in the top 4. |

#### Approvals queue (`/app/approvals`) — 7 items

| # | Crew member | Age at anchor | Kind | Title | Subtitle | Department |
|---|---|---|---|---|---|---|
| 1 | Pricing Officer | 4 min | `send_quote` | Quote ready: Air DXB → FRA | Al Majid Trading · best AED 5,816 | Sales |
| 2 | Documentation Officer | 12 min | `resolve_mismatch` | Weight mismatch on draft B/L | MSKU 4821930 · 18,400 vs 18,040 kg | Operations |
| 3 | Accounts Payable Officer | 25 min | `post_supplier_invoice` (flagged, individual approval per D8) | Invoice total doesn't match lines | Gulf Line Haulage · AED 2,150 gap | Finance |
| 4 | Shipment Controller | 31 min | `send_chase` | Chase: commercial invoice missing | KCS-10318 · arrives 29 Oct | Operations |
| 5 | Pricing Officer | 48 min | `send_quote` (draft, with banner "3 of 4 partner rates in · Wait / Use best now") | Quote draft: Sea Jebel Ali → Nairobi door | Horizon Foods · best partner rate USD 2,840 so far | Sales |
| 6 | Accounts Payable Officer | 1 h | `post_supplier_invoice` (flagged, individual approval per D8) | VAT check: tax number missing | Desert Logistics · INV-5521 | Finance |
| 7 | Sales Coordinator | 1 h | `send_followup` | Follow-up drafted, no reply in 2 days | Bluewave Textiles · Q-1182 | Sales |

Department filter counts are therefore **Sales 3, Operations 2, Finance 2**. (The mockup tabs say "Sales 2, Operations 2, Finance 3" — mockup error; counts are computed from data.) Approval #5 is the Horizon Foods quote draft built from the best partner rate so far; the 4 rate requests to East Africa partners were approved and sent at 08:55 (that approval is `executed`). The "Wait / Use best now" banner is part of the `send_quote` approval detail, not a separate approval kind.

**Why nothing else is pending at the anchor (D8).** The seed must create these items in exactly these states, so the queue holds 7 and only 7:

| Seeded item | State at anchor | Why it is not in the queue |
|---|---|---|
| 14 clean supplier invoices ("Ready to post", AED 61,204) | `ready_to_post`, no approval yet | Clean invoices are batched into one approval per day at `invoiceBatchTime` (16:00). Today's batch does not exist yet. |
| Yesterday's clean-invoice batch (9 invoices) | approval `executed` | Approved by Reema at 09:18 today → "Accounts Payable Officer posted 9 invoices" in the activity feed |
| Sino Bridge INV-77318 (possible duplicate of INV-77310) | invoice `flagged`; its approval `rejected` on 22 Oct with note "asked supplier to confirm", supplier query sent | Waiting for the supplier's answer; stays in Invoices "Needs review" |
| MSC Gulf AEJEA-55120 (AED 640 above quote) | invoice `flagged`; its approval `rejected` on 23 Oct with note "asked carrier for credit note", supplier query sent | Waiting for the carrier; stays in "Needs review" |
| Emirates Port Services INV-3307 (DO extension twice, AED 970) | invoice `flagged`; approval `rejected` at 08:30 today with "ask supplier to correct"; correction email sent | Counts in today's money flagged, but already decided |
| Other 18 flagged October invoices | resolved (corrected invoice received and posted, or rejected) | Historical |
| KCS-10349 carton mismatch (64 vs 46 cartons) | check `open`, result `warn` | Warn-level mismatches never create approvals; shown on the Document check screen and the shipment page |
| Two other mismatches caught today (generated shipments) | checks `resolved` (corrected documents received) | Already resolved |
| KCS-10291 customs papers request | chase approval `executed` yesterday 15:10 | Waiting for the shipper's reply |
| Shipment Controller: 9 chases drafted today | 1 pending (#4), 6 `executed`, 2 `cancelled` (document arrived before approval, D10) | |
| Pricing Officer: 23 quotes drafted today | 2 pending (#1 Q-1194, #5 Horizon Foods), 21 `executed` (sent) | |
| Sales Coordinator: 5 follow-ups today | 1 pending (#7 Bluewave Q-1182), 4 `executed` | |
| Customer Service Officer: 38 chats today | all replies approved and sent within minutes by staff (each reply is an approval, D7); 4 handed to staff | None pending at the anchor |
| Customers gone quiet (Al Fajr, Oasis Medical, Pearl Home) | check-in drafts prepared Monday as suggestions on the Quotes page ("check-in ready") | A suggestion becomes a `send_followup` approval only when a salesperson clicks "Review check-in", so it is not in the queue |
| Older pending items | `expired` (quote validity passed) or `cancelled` | Historical |


#### Quote Q-1194 (approval #1 detail)

| Field | Value |
|---|---|
| Customer / contact | Al Majid Trading / Hassan Al Majid ("Mr. Hassan") |
| Request | Email to quotes@ received **09:41:20**: "Hi, pls quote air freight DXB to Frankfurt, 3 pallets 120x80x100 cm, total 420 kg, spare parts, ready Thursday. Thanks". Highlighted spans: "DXB to Frankfurt", "3 pallets 120x80x100 cm", "420 kg", "spare parts", "Thursday". |
| Drafted | 09:42:01 (41 s after arrival; matches "drafted in 41 s" on the Outlook panel). The Approvals mockup header says "received 09:38" — use 09:41. |
| Linked shipment | KCS-10377 (job opened at enquiry; see note on the `quoted` stage below) |
| Route | DXB → FRA (AEDXB → DEFRA) |
| Cargo | 3 pallets, 120×80×100 cm each, gross 420 kg, commodity "Machine spare parts" (email says "spare parts"; the Outlook panel shows "Spare parts"), not hazardous |
| Ready date | Thursday 29 Oct (anchor + 2 days) |
| Chargeable weight | 3 × 120×80×100 ÷ 6,000 = 480 kg (volumetric 480 > actual 420) |
| Rate source | "Air rate sheet Oct v3 · valid to 31 Oct", margin rule 14% (markup on cost), option total rounded to the nearest AED 1, half up (D1) |
| Option A · direct, 1 day | Air freight 480 kg × AED 9.20 = 4,416; fuel surcharge AED 1.85/kg = 888; security surcharge AED 0.45/kg = 216; origin handling and documents per shipment = 350; **cost 5,870**; price 5,870 × 1.14 = 6,691.80 → nearest AED 1, half up → **AED 6,692**; margin AED 822 (14% markup) |
| Option B · via Doha, 2 days | Air freight 480 kg × AED 7.60 = 3,648; fuel 888; security 216; origin handling 350; **cost 5,102**; price 5,102 × 1.14 = 5,816.28 → nearest AED 1, half up → **AED 5,816**; margin AED 714 (14% markup) |
| Rounding (D1) | Sell lines are computed in fils; only the option total is rounded (nearest `roundSellTo` = AED 1, half up); the rounding difference (−0.28 / +0.20) is absorbed into the base freight sell line so lines sum to the total. Never round up. |
| Checks passed | Rates still valid on the ready date; not hazardous, no special handling; 3 × 120×80×100 cm ÷ 6,000 = 480 kg chargeable; margin above this customer's 10% floor |
| Customer context | Quotes this year 31; won 12 (39%); usually picks cheapest option |
| Draft reply | Exactly the text in the Approvals mockup (English, from quotes@kanzaracargo.ae, signed "Faisal"). The Outlook panel shows a shorter variant; the panel renders the same draft truncated, not a different draft. |
| Confidence | 96% (shown on the Outlook panel) |
| Memory | A pending learned rule: "Put the cheapest option first for Al Majid Trading — your team reordered options on 3 of their last 4 quotes" (Crew member page). The draft in the seed lists A then B (rule not confirmed yet); the Outlook panel lists B first. Resolution: the Outlook panel mockup shows the state **after** the rule is confirmed. In the demo, confirming the rule on the Crew member page and re-drafting puts Option B first. |

Exact rate rows for Q-1194 (D3). Seed these in "Air rates, October v3" exactly. The break-point rule (charge the next break if cheaper) must not change the result at 480 kg, so each +500 rate is set high enough that 500 × the +500 rate is more than 480 × the +300 rate:

| Rate row | Carrier / routing | MIN | −45 | +45 | +100 | +300 | +500 | +1000 | Surcharges (per kg chargeable) | Validity |
|---|---|---|---|---|---|---|---|---|---|---|
| AEDXB → DEFRA direct, 1 day | Lufthansa Cargo, direct | AED 350 | 15.80 | 12.40 | 10.60 | **9.20** | 8.90 (500 × 8.90 = 4,450 > 4,416) | 8.40 | FSC 1.85, SSC 0.45 | 1 Oct – 31 Oct (anchor + 4 days) |
| AEDXB → DEFRA via Doha, 2 days | Qatar Airways Cargo, via Doha (`QADOH`) | AED 300 | 13.90 | 10.80 | 8.90 | **7.60** | 7.35 (500 × 7.35 = 3,675 > 3,648) | 6.95 | FSC 1.85, SSC 0.45 | 1 Oct – 31 Oct |

Costs at 480 kg chargeable: direct 4,416 + 888 + 216 = 5,520; via Doha 3,648 + 888 + 216 = 4,752. Plus the single AEDXB air-export local charge **origin handling and documents, AED 350 per shipment** (`local_charges`, VAT category `zero`) → costs **5,870** and **5,102**. There are no other AEDXB air-export local charges in the seed (THC, DO and similar exist only for AEJEA sea and AEDXB air import). No memory rule adds the 350; it comes only from `local_charges`.

Margin definitions (must be consistent everywhere, D2): on quotes, "margin %" is **markup on cost** (margin ÷ cost). In shipment financials, "margin %" is **gross margin on revenue** (margin ÷ billed). The UI labels them "markup" in pricing settings tooltips and "margin" on shipments; `packages/core` has two separate functions with tests. Check with Nawfel's first clients which convention they use.

Shipment stage note: KCS-10377 exists before the quote is won (forwarders often open a job at enquiry). Add a `quoted` stage before `booked` in the shipment state machine. Its status on the Shipments list is "Quote awaiting approval" while Q-1194 is pending and "Quote sent" after approval (the Shipments mockup shows "Quote sent" — that is the post-approval state; at the canonical anchor show "Quote awaiting approval", consistent with Mission Control).

#### Wow screens (FEATURES-WOW, `design/FEATURES-WOW.md`)

The Home above is now the control room (`design/screens/Main`); its numbers come from the same seed.

| Screen | Canonical values |
|---|---|
| Home (`/app`, offline mode) | Three doors, no lists (FEATURES-WOW §7). Greeting "Tuesday, 27 October · Good morning, Faisal · Three things matter today. Everything else is handled." **Decide** → Approvals: "7 waiting · decisions for you · oldest 1 h". **Watch** → the Needs attention tab: "4 of 142 · shipments need attention · 138 on track", the line of the most urgent one (KCS-10318, Ningbo → Jebel Ali, the ship where the Map puts it); the tab lists the same four (KCS-10318, KCS-10342, KCS-10377, KCS-10291). **Protected** → Results: "AED 3,120 · protected today · AED 18,640 this month" (INV-20931 AED 2,150 + INV-3307 AED 970, both overcharges; free-time fees AED 0, B178), the month as a rising line. The owner (Khalid) sees Protected first. **Coming up:** "KCS-10318 arrives Jebel Ali · Thu 29" (red), "MAEU8731518 free time ends · in 2 days" (orange, KCS-10232), "KCS-10342 sails to Mundra · Fri 30", "Q-1194 Al Majid cargo ready · Thu 29". **Just finished:** "Your crew · 571 tasks today · Watch live →"; 09:42 Pricing Officer drafted Q-1194 · Al Majid Trading · Air DXB → FRA; 09:34 Documentation Officer checked KCS-10342 · 3 documents; 09:24 Operations Coordinator read draft B/L MEDU8810342 …; 09:21 Accounts Payable Officer checked supplier invoice · INV-20931 · Gulf Line Haulage. Fits one 1440 × 900 screen. Phone: the doors stacked, Coming up (3), Just finished (3). |
| Live (`/app/live`) | Counters: 571 tasks since 07:00, 278 emails read and linked, 227 documents checked, AED 3,120 flagged before payment, 12 min median first reply. Lanes with their recorded steps (fixtures `traces.ts`): Pricing Officer Q-1194 (5 steps, 41 s, waiting), Documentation Officer KCS-10342 (5 steps, 36 s, waiting), Accounts Payable Officer INV-20931 (6 steps, 28 s, waiting), Shipment Controller KCS-10318 chase (4 steps, 14 s, waiting), Operations Coordinator MSC's draft B/L email (5 steps, 9 s, done). Nothing moves until something real happens (no simulated activity). |
| Replay (`/app/approvals/[q1194]/replay`) | "How the crew made this draft" · Pricing Officer · Q-1194 · Al Majid Trading · Air DXB → FRA · 09:41:20 → 09:42:01; steps at 00:00, 00:13, 00:24, 00:28, 00:38; "Draft ready · 41 s"; sources: the email, "Air rates, October v3", the margin rule, local charges. |
| X-ray (`/app/checks/[id]/xray`) | The committed KCS-10342 PDFs (draft B/L, packing list; the commercial invoice under "Also checked"), boxes from their text layer (`*.locations.json`); 11 of 12 match; the gross weight boxed amber on both pages, chip "18,400 ≠ 18,040 · digits swapped"; "the 0 and 4 look swapped, a typing error". |
| Tracking and free time | KCS-10232 (Mundra → Jebel Ali, Maersk, 3 containers) discharged Fri 23 Oct; arrival notice: 6 free days, demurrage AED 350 a day per container → last free day Thu 29 Oct, "2 days free", the 3-day heads-up already sent; not counted in "need attention" until 1 day left (B180). KCS-10340 (ONE, discharged yesterday): "Free time unknown · ask the carrier". Departures by carrier email on KCS-10233, 10237 (transhipped Salalah Sun 25 Oct), 10238 and 10241 (air). |
| Map (`/app/map`) | 142 active, 4 need attention; positions from the latest milestone, else estimated from the schedule (labelled); the hub at Jebel Ali. |

#### Shipments (`/app/shipments`)

KPIs: 142 active shipments; arriving this week 38 (21 sea, 14 air, 3 road); departing this week 29 (cut-offs tracked for all); documents complete 91%; need attention 4 (2 missing documents: KCS-10318, KCS-10291; 2 mismatches: KCS-10342 and KCS-10349 — packing list says 64 cartons, commercial invoice says 46, low severity).

First page (sorted by "needs attention" then key date), exactly these 10 rows:

| Ref | Customer | Mode | Route | Key date | Docs | Status | Handled by |
|---|---|---|---|---|---|---|---|
| KCS-10318 | Al Noor Trading | Sea · FCL | Ningbo → Jebel Ali | ETA 29 Oct | 5 / 7 | Invoice missing | Shipment Controller |
| KCS-10342 | Gulf Steel Works | Sea · FCL | Jebel Ali → Mundra | ETD 30 Oct | 6 / 6 | Mismatch | Documentation Officer |
| KCS-10377 | Al Majid Trading | Air | Dubai → Frankfurt | Ready 29 Oct | 1 / 4 | Quote awaiting approval | Pricing Officer |
| KCS-10291 | Bluewave Textiles | Road | Jebel Ali → Riyadh | Batha border | 4 / 5 | Customs papers | Shipment Controller |
| KCS-10301 | Horizon Foods | Sea · Reefer | Santos → Jebel Ali | ETA 2 Nov | 7 / 7 | On track | Operations Coordinator |
| KCS-10310 | Zenith Electronics | Air | Shenzhen → Dubai | ETA 28 Oct | 4 / 4 | On track | Operations Coordinator |
| KCS-10322 | Al Noor Trading | Sea · LCL | Jebel Ali → Mombasa | ETD 31 Oct | 5 / 6 | Booking confirmed | Operations Coordinator |
| KCS-10330 | Desert Rose Cosmetics | Air | Dubai → Almaty | ETD 28 Oct | 3 / 3 | On track | Operations Coordinator |
| KCS-10336 | Gulf Steel Works | Sea · Breakbulk | Jebel Ali → Dammam | ETD 3 Nov | 2 / 6 | Waiting for shipper | Shipment Controller |
| KCS-10341 | Zenith Electronics | Road | Jebel Ali → Muscat | ETA 27 Oct | 5 / 5 | Delivered today | Operations Coordinator |

"Showing 10 of 142". The remaining 132 active shipments plus ~60 closed shipments (for history and margin data) are generated (§1.6). KCS-10291 is a road shipment at the Batha border (UAE–Saudi crossing), "Customs papers requested". KCS-10349 must appear on page 1 if sorted by needs-attention; to keep the mockup's first page, the default sort is "needs attention (crit/blocking first), then key date", and KCS-10349 (warn, low severity) sorts after the 10 rows above only if its key date is later — give it ETD 6 Nov.

#### Shipment detail KCS-10318 (`/app/shipments/KCS-10318`)

| Field | Value |
|---|---|
| Header | Ningbo → Jebel Ali · "Commercial invoice missing" · Al Noor Trading · Sea FCL · 1 × 40ft high cube · B/L MEDU7724519 · container MSCU 6612083 (valid check digit; the mockup's MSCU 6612084 is invalid, D27) |
| Milestones | Booked 2 Oct; Loaded, Ningbo 12 Oct; At sea (MSC vessel, on time); Arrives Jebel Ali 29 Oct; Customs cleared (needs invoice); Delivered (Al Quoz warehouse) |
| Documents 5 of 7 | The 7 requirements follow the sea FCL import template in `03-freight-domain.md` §8 (D26) plus two `○` items switched on for this shipment: B/L copy — received, checked, matches booking; Packing list — received, checked, 1,240 cartons, 18,900 kg; Certificate of origin — received, checked, China origin (required by Al Noor Trading's customer rule `requiresCertificateOfOrigin`); Insurance certificate (`insurance_certificate`, required because the shipment is on CIF terms) — received, checked; Arrival notice — received from MSC today 08:12; Commercial invoice — **missing**, needed by the `customs` stage, due 3 days before ETA (overdue → chase #4); Delivery order — pending, needed by `customs`, not yet due. Received = 5 of 7. The carrier's booking confirmation (2 Oct) is listed under "Other documents" on the shipment (it is not an import requirement); the mockup's list shows it in place of the arrival notice — use the list above. |
| Linked emails | 23, linked by Operations Coordinator. Latest four: draft chase (pending approval, to Ningbo Hengda Export); "Packing list and certificate of origin received" (from shipper, 14 Oct, 2 attachments); "Bill of Lading issued" (from MSC, 13 Oct, checked against booking); "Booking confirmed" (from MSC, 2 Oct) |
| Draft chase | To Ms. Chen, Ningbo Hengda Export Co.: "Dear Ms. Chen, Our container MSCU 6612083 arrives in Jebel Ali on 29 October. We still need the signed commercial invoice to clear customs. Could you send it today? Thank you, Kanzara Cargo Services" — drafted 31 min before anchor |
| Parties | Shipper Ningbo Hengda Export Co.; consignee Al Noor Trading LLC; carrier MSC; origin partner Sino Bridge Logistics |
| Money | Billed to customer AED 14,250; costs so far AED 11,980; margin AED 2,270 · 15.9% |
| "Open in CargoWise" | Disabled tooltip in demo ("CargoWise not connected") or opens the mock TMS record |

#### Document cross-check KCS-10342 (`/app/checks/[id]`)

| Field | Value |
|---|---|
| Header | "1 mismatch before the B/L is final" · "Fix before 30 Oct sailing" · KCS-10342 · Gulf Steel Works · Jebel Ali → Mundra · container MSKU 4821930 |
| Documents | Draft Bill of Lading (from MSC, 26 Oct); Packing list (from shipper, 24 Oct); Commercial invoice |
| Result | 11 of 12 fields match |
| Gross weight | B/L 18,400 kg; packing list 18,040 kg; invoice 18,040 kg → fail, "Digits swapped on B/L" |
| Shipper | Gulf Steel Works LLC (all three) |
| Consignee | Mundra Pipe Traders Pvt Ltd (all three) |
| Container / seal | MSKU4821930 / 0094412 on B/L and packing list; not on invoice ("—") → match (absent on invoice is not a mismatch) |
| Packages | 42 bundles (all three) |
| Description | "Welded steel pipes" (B/L, PL); "Welded steel pipes, galvanised" (invoice) → match (description similarity rule) |
| HS code | 7306.30 on B/L and invoice; not on PL → match |
| Port of discharge | Mundra, India (all three) |
| Other matching fields | notify party, vessel, port of loading, Incoterm (CFR) |
| Document text shown | B/L: "SHIPPER: GULF STEEL WORKS LLC, JAFZA / CONSIGNEE: MUNDRA PIPE TRADERS PVT LTD / CONTAINER: MSKU4821930 SEAL 0094412 / 42 BUNDLES WELDED STEEL PIPES / GROSS WEIGHT: 18,400.000 KGS / PORT OF DISCHARGE: MUNDRA". Packing list: "EXPORTER: GULF STEEL WORKS LLC / BUYER: MUNDRA PIPE TRADERS PVT LTD / 42 BUNDLES · 6 M LENGTHS / NET WEIGHT: 17,860 KGS / GROSS WEIGHT: 18,040 KGS / CONTAINER: MSKU4821930" |
| Suggested fix | Packing list and invoice agree on 18,040 kg; draft B/L looks like a typing error; corrections usually free while draft, amendment fee once final |
| Draft correction | To MSC documentation, Jebel Ali: "Please correct the gross weight on draft B/L for MSKU4821930 to 18,040 kg, as per the attached packing list." |

Container numbers (D27): the seed uses **MSKU4821930** (KCS-10342) and **MSCU6612083** (KCS-10318), both valid under ISO 6346. The mockup numbers MSKU4821937 and MSCU6612084 fail the check digit and are used only as negative test cases. Every generated container number is validated when generated.

#### Supplier invoices (`/app/invoices`)

| Item | Value |
|---|---|
| October KPIs | Invoices checked 412 from 63 suppliers; posted to Zoho Books 389; flagged for review 23 (9 totals · 6 VAT · 5 duplicates · 3 above quote); money flagged AED 18,640 before it was paid (D14: totals, duplicates and above-quote only); VAT at risk shown separately |
| Needs review (top 4 shown) | Gulf Line Haulage INV-20931 · AED 5,478.50 — total doesn't match lines; Desert Logistics INV-5521 · AED 4,830.00 — tax number missing; Sino Bridge Logistics INV-77318 · USD 1,240.00 — possible duplicate of INV-77310; MSC Gulf AEJEA-55120 · AED 9,820.00 — AED 640 above the quoted cost |
| Ready to post | 14 invoices, AED 61,204 in total, all checks passed |
| INV-20931 detail | Received 09:17 by email; shipment KCS-10305 (customer Al Noor Trading); due 26 Nov; compared with quote Q-1101. Lines: Haulage Jebel Ali → Al Quoz, 2 × 1,200.00 = 2,400.00 (as quoted); Waiting time at port, 4 h × 150.00 = 600.00 (not in quote · bill to customer?); Port gate pass, 2 × 85.00 = 170.00 (as quoted). Lines subtotal 3,170.00; VAT 5% 158.50; correct total 3,328.50; total printed 5,478.50 → AED 2,150 too high. VAT 5% correct; supplier TRN present, valid format; duplicate none found. Unbilled cost suggestion: "AED 600 of port waiting time is a real cost on this shipment. Add it to Al Noor Trading's invoice?" |
| Crew page | Accounts Payable Officer: today 41 invoices; flagged this month AED 18,640 |

The 23 flagged invoices must break down exactly as 9/6/5/3 by primary check kind. Money flagged (D14) = arithmetic gaps of the 9 totals flags + full totals of the 5 suspected duplicates (converted to AED at the seeded rate USD→AED 3.6725) + overcharges of the 3 above-quote flags, and must sum to exactly AED 18,640 (generate the other amounts to make the sum exact). The 6 VAT/TRN flags contribute nothing to money flagged; their VAT amounts are summed separately as "VAT at risk" (seed total AED 1,412).

#### Quotes (`/app/quotes`)

| Item | Value |
|---|---|
| October KPIs | Requests received 386 (+9% vs September → September 354); median first reply 14 min (was 3 h 20 min before Marsa); win rate 27% (+6 points vs September) |
| Win rate by reply speed | Under 30 min 34%; 30 min–2 h 22%; over 2 h 11% |
| Pipeline columns | Drafted 3: Al Majid Trading (Air · DXB → FRA · 480 kg · AED 5,816, waiting for approval); Horizon Foods (Sea · Jebel Ali → Nairobi door, waiting for partner rates, 3 of 4 rates in); Palm Furniture Gallery (Q-1170, LCL · Nhava Sheva → Jebel Ali, door to door, entered by a person, three legs asked of three contacts, 1 of 3 rates in; B275, the mockup shows 2). Sent 18: e.g. Zenith Electronics (Air · Shenzhen → DXB · 1.2 t · USD 4,960, sent 2 h ago); Desert Rose Cosmetics (Air · DXB → Almaty · AED 3,140, sent yesterday). Followed up 9: Bluewave Textiles (Road · Jebel Ali → Riyadh, no reply in 2 days, Q-1182); Gulf Steel Works (Breakbulk · Jebel Ali → Dammam, customer asked for 2nd option). Won 104: e.g. Al Noor Trading (LCL · Jebel Ali → Mombasa · AED 2,480, booked today). Lost: 41 this month; top reason price (24), then transit time (9), others (8) |
| Customers gone quiet | Al Fajr Building Materials — usually 6 containers / month, last shipment 58 days ago, high, check-in ready; Oasis Medical Supplies — 4 air shipments / month, 41 days ago, medium; Pearl Home Furnishings — 2 containers / month, 37 days ago, medium |

Note the 386 October requests split as: 352 drafted by Pricing Officer + 34 handed to a person (hazardous, oversize or no rate) — matches the Crew member page. Won 104 / (requests decided) ≈ 27%; generate outcomes so the computed win rate is 27% and the by-speed rates are 34/22/11.

#### Crew (`/app/crew`) and Pricing Officer (`/app/crew/pricing_officer`)

| Crew member | Card figures |
|---|---|
| Operations Coordinator | Today 312 emails linked; accuracy 7 days 99.1% |
| Documentation Officer | Today 186 documents; mismatches caught 4 |
| Shipment Controller | Today 9 chases drafted; documents recovered 7 days 31 |
| Accounts Payable Officer | Today 41 invoices; flagged this month AED 18,640 |
| Chief of Staff | Morning brief sent 07:30; weekly report: **Mondays** (the mockup says "Thursdays"; reports are generated Monday 06:00 per `04-architecture.md`; Thursday is the operator's quality review day — fix the label) |
| Pricing Officer | Today 23 quotes drafted; approved without edits 84% |
| Procurement Officer | Open requests 6 to 19 partners; median partner reply 2 h 40 min |
| Sales Coordinator | Follow-ups today 5; won after follow-up, October: 17 quotes |
| Customer Service Officer | Chats today 38 (each reply approved by staff, D7); handed to staff 4 |
| Cost Controller (not hired) | "Already spotted AED 600 this week through your invoices." (the INV-20931 waiting time) |
| Credit Controller, Tender Analyst, Knowledge Officer | Not hired |

Header: "Crew", "9 crew members assist your teams. Each one learns from every correction your staff make.", beside it "Growth package" and "Supervised by Nawfel · quality review on Thursdays" (design/screens/Crew).

Pricing Officer page: October 352 quotes drafted of 386 requests; approved without edits 84%; median time to draft 41 s; handed to a person 34. Learned rules (all wording/formatting only — rules never add or change prices, D3): pending "Put the cheapest option first for Al Majid Trading" (3 of last 4); active "Address Al Majid Trading contacts as 'Mr. Hassan' and sign quotes from Faisal" (rule since 9 Oct, confirmed by Faisal); "Write 'all-in' next to every price" (since 6 Oct, confirmed by Reema); "Saudi road quotes: mention 1–2 days for Batha border clearance in the reply" (since 2 Oct, confirmed by Faisal). The mockup's "Add AED 350 origin handling" rule is replaced: the AED 350 is a local charge, not a memory rule. Memory examples from edits are active immediately (max 3 injected per call); rules need confirmation (D20). Rate sheets: "Air rates, October v3" valid to 31 Oct, 214 routes, current; "MSC FCL, Q4" expires in 6 days (2 Nov at canonical anchor), 88 routes, renew soon; "Gulf trucking tariff" no expiry, 36 routes, current. Margin rules: default 14%, minimum 10% (needs manager below), 7 customer-specific rules.

#### Reports (`/app/reports`, week 43)

| Item | Value |
|---|---|
| Header | "Week 43 · 19 to 25 October" (computed), compared with diagnostic numbers measured 8 to 19 September |
| This week | 3,412 tasks; median first reply 14 min; AED 6,910 in errors caught before payment (no staff-time estimate, FEATURES-WOW §4) |
| Tasks per day Mon–Sun | 612, 571, 598, 640, 452, 389, 150 (sum 3,412) |
| By crew member | Operations Coordinator 1,840; Documentation Officer 864; Accounts Payable Officer 212; Customer Service Officer 196; Pricing Officer 94; Others (4) 206 (sum 3,412) |
| Before and after | Median first reply 3 h 20 min → 14 min (14× faster); quote requests answered same day 61% → 97% (+36 points); quotes followed up 12% → 100%; document errors caught before filing: not measured → 19 (new); supplier invoices checked line by line: spot checks → 100% |

No hours-freed estimate (removed with its minutes-per-task setting, FEATURES-WOW §4, DECISIONS B175): tasks are counted, never turned into staff time.

Note: Mission Control "571 tasks since 07:00" today and Tuesday of week 43 = 571 in the chart are both canonical; that is a coincidence in the mockups and fine.

#### Owner brief (WhatsApp)

The brief composed at 07:30 on anchor day (Tuesday 27 Oct) to Mr. Khalid:

```
Good morning, Mr. Khalid
Yesterday
· 41 shipments moved, 3 delivered
· 23 quote requests, median reply 12 min
· 6 quotes won, AED 18,400 of business
· 227 documents and invoices checked
· AED 3,120 flagged on 2 supplier invoices
Needs a decision today
1. Al Majid quote, AED 5,816
2. KCS-10318 invoice still missing, ship arrives Thursday
3. Desert Logistics invoice has no tax number
```
The brief uses the approved Meta template with fixed lines; each variable is a single-line value (a number or a short decision title, no line breaks). The AI only phrases the short decision titles (D25).

Buttons: "Open Mission Control", "Weekly report". Then the owner conversation with the confirmation step (D6):

```
07:41  Mr. Khalid: Approve the Al Majid quote
07:41  Marsa:      Reply YES to send Q-1194 (AED 5,816) to Al Majid Trading.
07:42  Mr. Khalid: YES
07:42  Marsa:      Done. Quote Q-1194 was sent to Hassan Al Majid at 07:42, from quotes@kanzaracargo.ae.
```

The mockup shows the conversation without the confirmation step; implement the version above (YES must arrive within 10 minutes and the amount must be within the owner's approval limit).

Timeline resolution: the mockup brief mentions Q-1194, which is drafted at 09:42, and its "yesterday" numbers equal today's Mission Control numbers. The brief mockup therefore represents the **live demo moment**, not the seeded 07:30 brief. Implementation:

- The seeded 07:30 brief (stored in `briefs`, shown in the simulator history) covers the real previous day (Monday, from snapshots) and lists the two decisions that existed at 07:30 (KCS-10318 invoice missing; Desert Logistics TRN).
- In the demo, Nawfel presses **Send brief now** (§3.4) after Q-1194 exists. The brief is composed from live data and lists Q-1194 first; with the canonical seed it renders as the mockup above (the "yesterday" block uses the demo's "brief figures" override in demo mode so it matches the mockup exactly; outside demo mode it is computed).
- The owner reply "Approve the Al Majid quote" is typed in the simulator or injected (§3.3 scenario 5); `brief.parse_owner_reply` (AI) reads the intent, code matches it to approval #1 and checks the owner's limit, Marsa asks "Reply YES to send Q-1194 (AED 5,816) to Al Majid Trading.", the owner replies YES, code approves it, the executor "sends" through the demo outbox, and the confirmation message comes back with the actual send time.

#### Settings (`/app/settings`)

Default margin 14%; minimum margin 10%; round prices to AED 1; 7 customer-specific rules. Approvals: every quote to a customer — on; quotes below minimum margin go to a manager (Faisal Rahman, Reema Haddad) — on; document chases to shippers and partners need approval — on; post invoices that pass every check without review — off. Invoices and VAT: flag differences above AED 50 or above 2% (settings `flagDifferencesAboveMinor` = 5000, i.e. AED 50, and `expectedCostThreshold.percent` = 2; the Cost Controller's `unbilledMinimumMinor` is also AED 50); UAE VAT rate 5%; require supplier TRN on UAE invoices — on. Connections: Microsoft 365 (quotes@ and accounts@ mailboxes) connected; WhatsApp Business +971 4 ··· 2210 connected; Zoho Books (posting approved invoices) connected; CargoWise "needs the eAdaptor module" — Connect.

Two corrections to the mockup copy:

1. In v1 nothing is sent without approval (`04-architecture.md` §1.3). The toggles that would allow sending without approval ("turn off to let the Shipment Controller send routine chases itself", "post invoices that pass every check without review") are shown **locked** with the note "Available after your go-live review with your Marsa operator". Only the operator can unlock them (D7, D9), and in v1 the executor still requires an approval row (an "auto-approve" policy creates the approval and approves it as `system` with a logged policy reference; build this only behind a feature flag, off by default).
2. The data statement must be the constant `DATA_LOCATION_STATEMENT` (`packages/core/src/copy.ts`, D29): "Your data is stored in the UAE. The AI providers we use don't keep it for training." followed by "Every action is logged." (replacing "Hosted in a Dubai cloud region · never used to train AI models").

#### Outlook panel (`/addin/outlook`)

For the Hassan Al Majid email: "Quote request" chip; "Pricing Officer · drafted in 41 s"; Air · DXB → FRA; Al Majid Trading · confidence 96%; fields pieces 3 pallets, chargeable 480 kg, commodity Spare parts, ready Thu 29 Oct; options B (margin AED 714 · 14%, AED 5,816) and A (margin AED 822 · 14%, AED 6,692); checks: rates valid to 31 Oct, not hazardous, margin above the 10% floor; draft reply; buttons Approve & send, Insert into reply, Escalate.

#### Landing page

The hero card "Median first reply to a quote request: 14 min — illustration · sample data" uses the same story. No live data on the landing page.

### 1.6 Background volume (generated)

Generated by `packages/fixtures/src/demo/generate.ts` with a fixed seed (`DEMO_SEED=43`), using the canonical entities above as fixed points and generating the rest around them. All names are fictional.

| Entity | Count at canonical anchor | Notes |
|---|---|---|
| Customers (`organizations.kind = customer`) | 30 | The 11 named in mockups (Al Majid Trading, Al Noor Trading LLC, Gulf Steel Works LLC, Bluewave Textiles, Horizon Foods, Zenith Electronics, Desert Rose Cosmetics, Al Fajr Building Materials, Oasis Medical Supplies, Pearl Home Furnishings, plus Mundra Pipe Traders Pvt Ltd as consignee) + 19 generated, mixed industries (electronics, foodstuff, building materials, textiles, medical, automotive parts, cosmetics, furniture). 7 have custom margin rules (Al Majid floor 10%). Payment terms 30/45/60 days. |
| Shippers/consignees overseas | ~40 | e.g. Ningbo Hengda Export Co. (contact Ms. Chen) |
| Carriers | 10 | MSC (and "MSC Gulf" as local agent supplier), Maersk, CMA CGM, Hapag-Lloyd, ONE, Emirates SkyCargo, Qatar Airways Cargo, Lufthansa Cargo, Turkish Cargo, a regional trucker. Use real carrier names only as carriers in rate sheets (normal in the industry); no logos. |
| Partner agents | 15 | Sino Bridge Logistics (China) + 4 East Africa partners for the Nairobi request (one hasn't replied) + Europe, India, Central Asia, KSA partners |
| Suppliers | 63 in October invoices | Gulf Line Haulage, Desert Logistics, Emirates Port Services, Sino Bridge Logistics, MSC Gulf, + truckers, customs brokers, warehouses |
| Shipments | 142 active + 60 closed (last 90 days) | Mode mix ~50% sea (FCL/LCL/reefer/breakbulk), 35% air, 15% road (GCC lanes). Real UN/LOCODEs (AEJEA, AEDXB, AESHJ, CNNGB, CNSHA, CNSZX, INMUN, INNSA, KEMBA, DEFRA, BRSSZ, SAJED, SADMM, SARUH, OMMCT, KZALA...). Each has document requirements, documents and timeline events consistent with its stage. |
| Messages | ~2,500 over 30 days (312 linked today, 14 in the 09:40 batch) | Realistic subjects/bodies in English, ~10% Arabic or mixed; some with attachments (files from §2) |
| Rate memory (M14) | 39 observations, 0 confirmed | From a finished "kanzara-cargo-90d.zip" import 3 days before the anchor (2,412 read, 2,396 stored): 21 partner and carrier prices and 18 sent quotes on `upload` messages (outside every live count), 2 below "accepted" (shown "Low confidence"). Includes the Q-1197 lane: Pearl River Pacific Logistics USD 2,960/40HC Shekou → Khor Fakkan, 12 days before the anchor, valid to anchor + 14, and no sheet rate on that lane (`seed:verify` checks both). Rates › Rate memory shows them; the Pricing Officer page reads "Rate memory: 39 rates observed · 0 confirmed · last import …" |
| Documents | ~1,200 | Extracted JSON pre-filled (as if processed); a subset (~50) backed by real generated PDFs for viewing; others reference template PDFs regenerated with the right fields on demand or a shared placeholder per type with a clear "sample" watermark |
| Quotes | 386 in October + ~300 earlier | With outcomes; Q-numbers sequential, Q-1194 is the latest at anchor; Q-1101 (KCS-10305 haulage) and Q-1182 (Bluewave) exist |
| Supplier invoices | 412 in October + ~380 in September | Status mix per §1.5 |
| Customer invoices (AR) | ~450, ~40 overdue | For Credit Controller once Full is enabled; balances for 30 customers |
| Approvals history | ~3,000 decided in October | Drives "approved without edits" percentages (86% today, 84% Pricing October) |
| Audit log | ~25,000 rows | Crew tasks (571 today since 07:00), human decisions |
| Rate sheets | 3 | Air October v3 (214 routes incl. DXB→FRA with breaks giving 9.20 direct / 7.60 via DOH at 480 kg), MSC FCL Q4 (88 routes, expires anchor + 6 days), Gulf trucking tariff (36 routes incl. Jebel Ali → Riyadh with Batha border clearance) |
| Local charges | ~40 rows | Jebel Ali (AEJEA) sea import/export and DXB air import: THC, DO fee, documentation, customs clearance, gate pass, etc. with VAT categories. AEDXB **air export** has exactly one row: origin handling and documents AED 350 per shipment (D3) |
| Margin rules | default 14% markup, floor 10%, 7 customer rules | |
| Knowledge sources | 8 SOPs + 12 customer rules | e.g. "Hazardous cargo to Saudi Arabia", "Legalised certificate of origin: which customers need it", "Reefer pre-trip inspection", "Batha border crossing checklist"; written for the demo, fictional procedures, clearly not legal advice |
| Tender (Full demo) | 1 | Excel tender from Al Fajr Building Materials, ~150 lanes (see §2) |
| Metric snapshots | 120 days | Matching all historical figures above |
| Briefs | 30 days of history | |
| Memory items | ~25 | Incl. the 4 Pricing Officer rules above |

The generator validates itself: after seeding, `pnpm seed:verify` recomputes every canonical value in §1.5 from the database through the same query functions the UI uses and fails with a diff if any differs. This test runs in CI.

## 2. Synthetic document fixtures (`packages/fixtures`)

Generator scripts produce realistic documents for (a) the demo, (b) the golden evaluation sets (`10-testing.md`), (c) integration tests. Every fixture has a sidecar `*.expected.json` with the exact values the extraction must return. Fixtures are generated from structured data so expected values are known by construction.

| Fixture set | Format | Contents | Variants |
|---|---|---|---|
| Bills of Lading | PDF | Shipper, consignee, notify, vessel/voyage, POL/POD, container/seal list, packages, description, gross weight, measurement, freight terms, B/L number, draft/original marker | 4 carrier-style layouts; draft vs final; multi-container (up to 8); one with weights per container summing to total; the KCS-10342 draft with 18,400 |
| Sea waybills | PDF | as B/L | 1 layout |
| Air waybills | PDF | AWB number with valid check digit (11 digits, last = first 7 of serial mod 7), airports, pieces, gross/chargeable weight, dimensions, rate class, nature of goods | 2 layouts (MAWB/HAWB) |
| Commercial invoices | PDF | Seller, buyer, invoice no/date, Incoterm, lines (description, HS code, qty, unit price, amount), totals, currency, country of origin | 3 layouts; **one in Arabic** (RTL, Arabic numerals in some fields, bilingual headers); one with a line-sum error; the KCS-10342 invoice with "galvanised" |
| Packing lists | PDF | Packages, net/gross weight, dimensions, marks | 2 layouts; KCS-10342 (18,040 / net 17,860); KCS-10318 (1,240 cartons, 18,900 kg); KCS-10349 (64 cartons vs invoice 46) |
| Certificates of origin | PDF | Chamber stamp area, origin country, goods | 1 layout |
| Arrival notices / delivery orders | PDF | Vessel ETA, charges, free days | 1 layout each |
| Supplier invoices | PDF | UAE supplier with TRN (15 digits, starting with 100), tax invoice wording, lines, VAT 5%, totals; foreign partner invoice in USD/EUR without VAT | INV-20931 (exact lines above, printed total 5,478.50); INV-5521 (no TRN, AED 4,830.00 incl. VAT); INV-77318 + INV-77310 duplicate pair (USD 1,240.00); AEJEA-55120 (AED 9,820.00, 640 above quote); INV-3307 (DO extension twice, AED 970); 20 clean ones |
| Degraded scans | PDF (image-only) | Rendered pages rasterised with noise, slight skew (1–3°), one rotated 90°, one photographed-on-desk look (perspective, shadow), low DPI (150) | Applied to 1 B/L, 1 invoice, 1 packing list |
| Multi-document PDF | PDF | One PDF containing B/L + packing list + commercial invoice + CoO (as shippers often send) | Expected output: 4 documents with page ranges |
| Email bodies | `.eml` + JSON | Quote requests (clear, vague, missing dimensions, Arabic, with an Excel attachment, forwarded chain, signature-heavy), shipment updates, document submissions, rate replies (table in body, PDF quote, "rates in attached excel"), complaints, payment confirmations, marketing spam | ~120 emails covering every classification |
| Rate sheets | XLSX | **Format A** (one row per lane, weight-break columns: MIN, -45, +45, +100, +300, +500, +1000; surcharges in columns) and **Format B** (matrix: origins as rows, destinations as columns, separate sheets per weight break, surcharges on a "Notes" sheet, merged header cells) | The "Air rates, October v3" in Format A; a second carrier in Format B; MSC FCL Q4 (20'/40'/40HC per lane, validity column); Gulf trucking tariff |
| Tender | XLSX | Al Fajr Building Materials annual tender: ~150 lanes, columns in the customer's own layout (origin city text, destination city text, equipment, estimated annual volume, "your rate USD", "transit days", "free days at destination", comments), hidden columns, a couple of merged cells, inconsistent city spellings ("Jebel Ali", "JEA", "Jabal Ali"), 12 lanes with no matching rate (gaps) | Expected output: lane mapping + priced/gap status per lane |
| WhatsApp messages | JSON (Meta webhook format) | "Where is my shipment KCS-10301?", "send me the B/L for my container", a voice-note placeholder (unsupported → handover), an Arabic question, a price request on a regular lane | ~30 |
| Knowledge SOPs | Markdown + PDF | The 8 SOPs + 12 customer rules | |

Generation stack: `@react-pdf/renderer` or `pdf-lib` for PDFs (embed an Arabic-capable font such as Noto Naskh Arabic; check shaping renders correctly), `sharp` + a small canvas step for degraded scans (or `pdftoppm` if available), `exceljs` for XLSX, plain templates for emails. Fonts and generator code are committed; generated binaries go to `packages/fixtures/generated/` (git-ignored) except the small set used by the demo and golden sets, which are committed for stability (`packages/fixtures/committed/`, < 30 MB total).

## 3. Demo controls (`/ops/demo`)

Operator-only page, enabled when the selected tenant has `is_demo = true`. Every control writes an `audit_log` entry (`demo.*`) and runs in its own trace.

### 3.1 Reset demo

"Reset to canonical state" truncates all tenant-owned rows of the demo tenant and re-seeds (§1) with the chosen anchor (default now; options: "pretend today is a working day", custom date/time). Target duration: under 60 seconds. Shows progress. After reset, `pnpm seed:verify` runs automatically and shows green/red. The reset is also available as `pnpm demo:reset` and as a job.

### 3.2 Shift dates

"Make it today" shifts all timestamps of the demo tenant so that the anchor equals now, without re-seeding (keeps anything injected). Useful when the demo database was seeded days ago.

### 3.3 Inject scenario

Each scenario inserts realistic input through the **same entry point real data uses** (the demo email adapter's inbox or the WhatsApp simulator's inbound webhook), so the real pipeline runs: classification, extraction, pricing, checks, approval. Scenarios are defined in `packages/fixtures/src/demo/scenarios/*.ts` with their input files and, for offline mode, recorded AI responses.

| # | Scenario | What is injected | What the audience sees |
|---|---|---|---|
| 1 | New quote request from Al Majid | Email from Hassan Al Majid to quotes@ (the exact Q-1194 text). If Q-1194 already exists from the seed, the scenario uses a fresh variant: "Hi, pls quote air DXB to Frankfurt, 2 pallets 100x120x110, 310 kg, auto parts, ready Sunday" producing a new quote number | Within ~1 minute (live) or ~10 s (offline): Mission Control activity shows the email linked and "Pricing Officer drafted Q-1195"; approvals count goes up; quote requests today +1; the approval detail shows highlighted request, breakdown, checks, draft. |
| 2 | Supplier invoice with wrong total | Email to accounts@ from Gulf Line Haulage with a PDF invoice whose printed total is above the line sum (fresh number, e.g. INV-20977) | Invoices: new item in Needs review "Total doesn't match lines" with the gap; approval card; money flagged today increases |
| 3 | Shipper sends documents with a weight mismatch | Email to ops@ from a shipper with a multi-document PDF (B/L draft + packing list + invoice) for an existing active shipment, weights disagree | Email linked to the shipment; 3 documents extracted; cross-check created with 1 mismatch; approval with correction request draft |
| 4 | Customer asks on WhatsApp where his shipment is | Simulator inbound from Horizon Foods' number: "Hi, where is my reefer container from Santos?" | Within seconds the Customer Service Officer drafts a reply with the status of KCS-10301 (ETA 2 Nov, on track) as an approval (D7); Nawfel approves it on the phone (mobile Approvals) and the reply appears in the simulator; the chat counts in "Chats today". Mention that automatic status replies can be unlocked after go-live (locked policy `concierge.autoReplyStatus`). |
| 5 | Owner replies to the brief: approve the quote | Simulator inbound from Mr. Khalid's number: "Approve the Al Majid quote" (requires a brief to have been sent in this session, or uses the seeded one) | Marsa asks "Reply YES to send Q-1194 (AED 5,816) to Al Majid Trading."; the owner (or the scenario) replies YES (D6); Chief of Staff confirms in the simulator ("Done. Quote Q-1194 was sent to Hassan Al Majid at HH:MM, from quotes@kanzaracargo.ae."); approval #1 disappears from the queue; the demo outbox shows the sent email; shipment KCS-10377 status changes to "Quote sent" |
| 6 | Partner rate replies arrive | The 4th East Africa partner replies with a PDF rate for Nairobi door delivery | Procurement Officer parses it, comparison updates to 4 of 4, best price highlighted, Pricing Officer completes the Horizon Foods quote draft |
| 7 | Arabic quote request | Email in Arabic asking for sea freight Jebel Ali → Dammam | Classification and extraction work in Arabic; draft reply in Arabic (with English translation toggle for Nawfel) |
| 8 | (Full) Tender received | Email from Al Fajr Building Materials with the tender XLSX | Tender Analyst maps columns, prices ~138 lanes, flags 12 gaps for Procurement; output Excel downloadable |
| 9 | (Full) Staff question | Opens `/app/ask` pre-filled: "Does Oasis Medical need a legalised certificate of origin?" | Knowledge Officer answers with citations to the customer rule |
| 10 | Quote on a lane with no rate sheet (rate memory, M14) | Email from Crescent Auto Parts: "1 x 40HC Shekou (Shenzhen) to Khor Fakkan … With the Hormuz situation, Jebel Ali is not an option" | No sheet covers Shekou → Khor Fakkan; the Pricing Officer drafts **Q-1197** from rate memory (Pearl River Pacific Logistics, USD 2,960/40HC, emailed 12 days before the anchor, valid to anchor + 14) instead of asking partners. The approval says "Price from rate memory: Pearl River Pacific Logistics, …. Confirm it is still valid before sending", and Approve waits for "I confirm this rate". Run after scenarios 1 and 7 (Q-1195, Q-1196) |

Each scenario button shows: status (idle / running / done / failed), elapsed time, and a "Show trace" link. Scenarios are idempotent per run (each run uses a unique message external id) and can be run several times in one session.

### 3.4 Other controls

- **Send brief now**: composes and sends the brief to Mr. Khalid in the simulator (normal pipeline, demo tenant only, ignores the once-per-day guard with a logged override).
- **Advance time** (demo tenant only): run the scheduled jobs that would run in the next N hours (`quotes.followup_scan`, `requirements.scan`, `ar.overdue_scan`) to show follow-ups and chases appearing.
- **Clear demo outbox**.
- **Pause / resume crew** (all job processing for the demo tenant) to set up a moment.

### 3.5 Live vs offline AI mode

Toggle on `/ops/demo` (stored in `tenants.ai_config.offline` for the demo tenant; also forced by env `AI_OFFLINE_MODE=true`):

- **Live**: real Gemini calls (API key), real latency.
- **Offline**: `FakeLlmProvider` with recorded responses for every AI call in the seed processing paths and in all scenarios (keyed by prompt key + prompt version + normalised input hash). Recordings are produced with `pnpm fixtures:record` (runs each scenario once in live mode with `AI_FAKE_MODE=record`), reviewed, and committed in `packages/fixtures/recordings/` (D29). Before hashing an input, every anchor-relative date in it is rewritten as an offset from the demo anchor (e.g. `{{anchor+2d}}`), so recordings keep matching after a reset or "Make it today" (D21). A test replays every scenario after shifting the anchor by ±30 days. Offline mode replays with a configurable artificial latency (default: 60% of recorded latency, min 1.5 s per call) so the crew still visibly "works". If an unrecorded call happens in offline mode, it fails loudly in `/ops` and the scenario shows "not recorded" — the demo checklist (§5) catches this.
- Indicator: a small "Offline demo mode" badge visible only to the operator (in the `/ops` header and as a 4 px dot in the app's avatar menu when the operator is impersonating/demoing), never to the audience in a way that looks like an error.

Offline mode exists because office Wi-Fi in a walk-in meeting is unreliable. The whole demo must work with the laptop's network disconnected, with the app running locally (`pnpm demo:local` starts web + worker + Postgres via docker compose on the laptop with the demo database).

### 3.6 Package switch

"Show Full package" switches the demo tenant to `full`, enables Cost Controller, Credit Controller, Tender Analyst and Knowledge Officer in `normal` mode (allowed because demo tenants, `is_demo = true`, are exempt from the operator golden-test gate for `normal`, D9), and makes their seeded data visible (overdue invoices, unbilled costs, the tender, SOPs). "Back to Growth" reverts. This lets Nawfel open with the Growth story (matching the mockups) and upsell Full.

### 3.7 Demo outbox (`/ops/demo/outbox`)

Every message "sent" by the demo tenant (emails via `email/demo`, WhatsApp via the simulator): time, channel, to, subject, body, attachments, the approval that authorised it, and trace. Can also be shown to the audience as "this is what your customer received" (it renders an email in a clean email-client-like frame).

### 3.8 WhatsApp phone simulator (`/ops/demo/whatsapp`)

A phone-shaped page (390×844 frame, design matches `design/screens/app-desktop/OwnerBrief.html`) that shows WhatsApp conversations of the demo tenant's number with: Mr. Khalid (owner brief), and customers (Customer Service Officer). Contact picker on the side (desktop) or top (mobile). Typing a message sends it through the simulator's inbound webhook path. Supports template buttons ("Open Mission Control" opens `/app`, "Weekly report" opens `/app/reports`). On a phone, Nawfel can open this page directly to hand the phone to the owner: "this is what you get every morning". The page also works full-screen without the `/ops` chrome (`?kiosk=1`), authenticated by a short-lived demo link.

### 3.9 Demo commands

`pnpm seed:verify` (recompute canonical values, CI), `pnpm demo:reset` (reset to canonical state), `pnpm demo:local` (local stack for offline demos), `pnpm demo:check` (readiness report, §5), `pnpm demo:screenshots` (fallback PNGs/PDF), `pnpm fixtures:record` (record AI responses for offline mode).

## 4. Walk-in demo scripts

Audience: the owner or GM of an independent forwarder, 50–250 staff, not technical, busy, sceptical of "AI". Language: plain, about his business, his money, his staff. No jargon ("model", "LLM", "pipeline", "OCR" are never said). Always "the crew assists your team", never "replaces".

Setup before entering (see §5): demo reset with today's anchor, offline mode on, laptop on Mission Control logged in as Faisal, phone on the WhatsApp simulator (kiosk) showing yesterday's brief, `/ops/demo` open in a second browser window on the laptop (not shared).

### 4.1 The 20-minute version

| Time | Screen / action | What to say (gist) |
|---|---|---|
| 0:00–2:00 | No screen. Ask three questions. | "How many quote requests do you get a day? How long does a reply take today? Who checks supplier invoices before you pay them?" Note the answers; they become the diagnostic "before" numbers later. |
| 2:00–4:00 | Home (`/app`) | "This is a forwarder like you, Kanzara Cargo, 9 AM on a Tuesday. Since 7 o'clock their Marsa crew handled 571 tasks. Home shows the three things that matter; everything else is handled." Point at the doors: "Seven decisions wait for a person, nothing leaves without an OK. Four of 142 shipments need attention, this one is the most urgent. AED 3,120 of wrong charges stopped before payment today." Click **Watch**: the Needs attention tab lists the same four. Back on Home, point at Just finished: "Each of these is a crew member with a job title you know: Pricing Officer, Documentation Officer, Accounts Payable Officer." |
| 4:00–7:00 | Inject scenario 1 (in the hidden ops window), go back to Mission Control | "Let's send them a quote request right now, the kind you get fifty times a day." Show the email arriving (activity feed: email linked). While it works (10–60 s), open the Shipments list briefly: "Every email and document already sits on its shipment." Open **Live** (`/app/live`, or "Watch live" on Home) while it works: "This is the crew at work, step by step: reading the email, the cargo it found, the chargeable weight, the rate sheet, the checks. Nothing here is animation: each line is a step it really took." Then: "Done. The Pricing Officer drafted the quote." |
| 7:00–10:00 | Approvals → the new quote | "Here's the customer's email, with the important words highlighted. Here's the price, line by line, from their own rate sheet and margin rules, and two options. The AI didn't invent any number: the rate comes from the sheet, the margin from their rule. These checks ran automatically: rates still valid, not dangerous goods, chargeable weight, margin above the customer's floor. And here's the reply, ready." Click **Approve & send**. Open the demo outbox: "This is what the customer received. Under a minute after he asked. Their median reply went from 3 hours 20 to 14 minutes." If he asks how: open **Replay** on Q-1194 ("Replay" on the approval): "Here's how this morning's draft was made, in 41 seconds, played back from what the crew recorded." On the approval, hover the numbers: "Every number is traced to where it came from: the email, the rate sheet, the margin rule." |
| 10:00–12:30 | Mission Control → Weight mismatch → Document cross-check | "Second job: documents. The shipping line sent a draft Bill of Lading. The Documentation Officer compared it with the packing list and invoice: 11 fields match, but the weight says 18,400 instead of 18,040. Digits swapped. If this goes final, it's an amendment fee, maybe a customs hold. The correction email is drafted." Click **X-ray**: "Here are the real pages. Green: the same on every document. Orange: the weight, on both pages." Approve "Send correction request". |
| 12:30–15:00 | Invoices → INV-20931 | "Third: supplier invoices. Every bill is read and checked line by line before it's paid. This trucker's lines add up to 3,328.50, but the total says 5,478.50. AED 2,150 too much. And the crew noticed something else: 600 dirhams of waiting time that was never billed to the customer." (If Full is on: Cost Controller.) "This month: 412 invoices checked, AED 18,640 caught before payment." Then **Map** (`/app/map`): "Every active shipment, where the carrier's last email put it." Click KCS-10232: "These three containers are two days from the end of their free time: AED 350 a day each after Thursday. The crew read that from the arrival notice and already warned the customer. And here (KCS-10340) nobody told us the free days, so the crew asks instead of guessing." |
| 15:00–17:00 | Phone: WhatsApp simulator (hand the phone over). In ops: Send brief now | "And this is what you'd get every morning at 7:30 on WhatsApp." The brief arrives on the phone. "Yesterday's business in 30 seconds, and the three decisions waiting for you." Ask him to type "Approve the Al Majid quote" (or inject scenario 5). Marsa asks him to confirm with YES; he types YES and the confirmation comes back. "You can run the office from your phone, and nothing goes out without your YES." |
| 17:00–18:30 | Crew page, then Results | "Each crew member has a job and a scorecard, and learns from your team's corrections." Show the pending learned rule on the Pricing Officer page. **Results** (`/app/results`): "What the crew gave back this week: tasks handled, money caught before payment, reply times, and how replying fast wins jobs." "Send to Mr. Khalid" puts it on the owner's WhatsApp. |
| 18:30–20:00 | Close (no screen) | "We don't sell software. We set this up on your emails, your rate sheets and your systems, and we run it for you. The first step is a two-week diagnostic in your office: we measure your reply times, document errors and invoice volumes, and give you a written plan with numbers. The fee is credited to the build if you go ahead. Shall we look at dates?" Leave a printed one-page summary. |

Fallbacks: if a scenario fails or is slow, say "while it finishes, let me show you one it did this morning" and open the seeded Q-1194 approval. Never debug in front of the client.

### 4.2 The 5-minute version

For a GM standing up or a quick first visit:

1. (0:00) Mission Control: "571 tasks done since 7 AM, 7 waiting for a person."
2. (1:00) Approvals → Q-1194 (seeded, no injection): highlighted request, price from the rate sheet, checks, reply. "Under a minute after the email arrived."
3. (2:30) Document cross-check: the swapped digits. "Caught before it costs an amendment fee."
4. (3:30) Phone: the morning brief. "Your business on WhatsApp every morning."
5. (4:15) Close: "We set it up and run it for you. Can I come back for 20 minutes with your operations manager?"

## 5. Demo readiness checklist

Run the day before and the morning of any demo day. Automate what can be automated as `pnpm demo:check`, which prints a pass/fail report.

| # | Check | How |
|---|---|---|
| 1 | Fresh reset with today's anchor (working-day mode) | `/ops/demo` Reset, `seed:verify` green |
| 2 | Offline mode on, network disconnected: run scenarios 1–5 end to end | Turn Wi-Fi off; run each scenario; all complete; no "not recorded" errors |
| 3 | Live mode works (for when Wi-Fi is good) | Run scenario 1 live once; drafted in < 60 s |
| 4 | Local stack starts from cold in < 2 min | `pnpm demo:local` after a reboot |
| 5 | Mission Control numbers match the canonical values | `seed:verify` |
| 6 | Mobile views on the phone | Open `/app` on the phone (logged in as Faisal): Mission Control, Approvals, approve something, tab bar navigation |
| 7 | WhatsApp simulator kiosk link valid (not expired) on the phone | Open it; brief history visible |
| 8 | Laptop: browser zoom 100%, notifications off, bookmarks bar hidden, second window with `/ops/demo` ready, battery > 80%, charger | Manual |
| 9 | Fallback screenshots | `pnpm demo:screenshots` generates PNGs of the key screens (from the running demo at 1440 and 390) into a folder; also export as a PDF for printing; keep on the laptop and phone |
| 10 | One-page leave-behind printed | From the landing page content |
| 11 | No real outbound possible | `demo:check` asserts the demo tenant has only demo adapters and that the executor refuses non-demo adapters |
| 12 | Clean demo outbox and simulator conversation state for the session | Clear outbox; brief history shows only yesterday |
