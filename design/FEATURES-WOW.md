# Marsa — "wow" features: implementation guide

Five new visual features that make Marsa feel alive instead of like an inbox, the tracking data that powers the map and gives the crew real work to do, a redesigned Home and Approvals page, and a new page background. The visual source of truth is in `design/screens/`, in the same `.dc.html` format as the redesign; `design/IMPLEMENTATION.md` §1–2 explains how to read and render those files. Everything in `IMPLEMENTATION.md` (tokens, components, theme, data rules) and in `CLAUDE.md` still applies.

| # | Feature | Design files | Route |
|---|---|---|---|
| 1 | Crew at work (live view) | `CrewLive`, `PhoneCrewLive` | `/app/live` |
| 2 | Watch how it was done (replay) | `QuoteReplay` | `/app/approvals/[id]/replay`, then any draft with a trace |
| 3 | Document X-ray | `DocXray` | `/app/checks/[id]/xray` |
| 4 | Results (value for the owner) | `Results`, `PhoneResults` | `/app/results` |
| 5 | Shipment map | `ShipMap`, `PhoneMap` | `/app/map` |
| 6 | Tracking data: milestones and free time (no new screen) | existing `ShipmentDetail`, `Shipments`, `Approvals`, `Notifications` | n/a |
| 7 | Home, redesigned ("control room") | `Main`, `PhoneHome` | `/app` |
| 8 | Approvals, redesigned ("where every number came from") | `Approvals`, `PhoneApproval` | `/app/approvals` |
| 9 | Page background (grid + warm glow) on every app page | all app screens (class `pg`) | all |
| 10 | Landing hero globe | `Landing` | `/` |

Feature 6 is the engine under the map, and it gives the crew real value: "where is my container?" replies, delay warnings to customers, and demurrage/detention warnings before the free days run out. Marsa is **not** a tracking product and must not become one. It consumes milestone data and acts on it.

**Navigation (all desktop screens):**
- Under Work, after Shipments: **Map**.
- Under Your crew: **Live** first, with a pulsing green dot while any crew member is working; then Crew; then **Results**; then Reports.

**Entry points:**
- Approvals detail and every draft get a "Replay · 41 s" button.
- Document check gets an "X-ray" button.
- Home gets a compact "Live" strip linking to `/app/live`.
- Shipments gets a list/map toggle.
- Phone More lists Live, Map and Results.
- The owner's weekly WhatsApp report links to Results.

The existing screen files in `design/screens/` were updated with these nav items and entry points:
- the sidebar on every desktop app screen
- the "Replay · 41 s" button on `Approvals`
- the "X-ray" button on `DocumentCheck`
- "Map view" on `Shipments` and `PhoneShipments`
- "Watch live" on `Main`
- Live and Results rows on `PhoneMore`

Diff them against the version you implemented to see exactly what changed.

The designs **simulate** live behaviour with timers so they play on the canvas. In the product, every animation must show **real data and real events**. Nothing is invented, and the AI never produces a number used as a fact (CLAUDE.md rule 2).

---

## 0. Shared building blocks (build first)

1. **Live event stream.** Every crew step already writes to `ai_calls`, jobs and the audit log.
   - Add a tenant-scoped server-sent-events endpoint (`/api/live`). It streams typed crew events: `task.started`, `step`, `task.done`, `task.waiting_approval`, `counter` (tasks today, emails read, documents checked, AED flagged).
   - Emit them from the crew pipelines through one helper (`emitCrewEvent()` in `packages/jobs` or `packages/crew`). Use Postgres `LISTEN/NOTIFY` (or the existing queue) to fan out to web instances.
   - Every event carries a human step label written by **code**, not the model: "Found 3 pallets · 420 kg" is built from the validated extraction.
   - Reconnect with `Last-Event-ID`. The client store keeps the last N events per crew member. The stream is tenant-scoped through `packages/db` helpers; add a cross-tenant test.
2. **Step trace model.** One ordered list of steps per task with timestamps, inputs and evidence references (source quote + location, rate sheet row id, rule id, computed value). This powers both the live view and the replay. It reuses the existing trace and evidence data, so add a `task_steps` view or table rather than a new pipeline.
3. **Motion kit** in `packages/ui`:
   - `LivePulse` (dot plus expanding ring), `Shimmer` (active step), `CountUp` (requestAnimationFrame, tabular numbers, formats money through `packages/core/format`), `RevealList` (stagger), `GrowBar`, `RingChart` (SVG stroke-dasharray), `Ticker` (marquee).
   - CSS transitions only on transform and opacity.
   - Every motion respects `prefers-reduced-motion` and shows final values instantly.
   - No animation library unless one is already in the repo; prefer CSS plus small hooks.
4. **Atmosphere styles.** The faint grid and warm glow (`.grid-layer` / `.glow` from `Landing.dc.html`) become `HeroBackdrop`, used only on Live, Results and the map. Both themes.

---

## 1. Crew at work — `/app/live` (`CrewLive.dc.html`, `PhoneCrewLive.dc.html`)

- **Header:** "Your crew, live" with a LivePulse, a Today/Week toggle, and counters that tick as `counter` events arrive.
- **Just finished:** finished tasks (time · crew member · action, linking to the item), one new item at a time at a readable pace (a slow ticker or a list, as in the design). Pause on hover. Hide it when there are no events in the last hour.
- **Lanes:** one per hired crew member. Each shows the state (working / waiting for you / idle / scheduled), the current task's step log revealing step by step with a shimmer on the active step, and a progress bar.
  - When a task ends in an approval, the lane shows "Waiting for your approval" with a Review link.
  - Idle lanes show the last finished task and when it ended.
  - Crew members not hired are not shown here.
- **Right rail:** "Waiting for you" (top 3 approvals and Start reviewing), and a "Last hour" bar strip of tasks per 5 minutes.
- **Data:**
  - On load: server-render the latest state, meaning each lane's last task and its steps from `task_steps`.
  - After that: apply SSE events.
  - **Pace for humans.** Queue events and show them at a readable pace: a lane advances at most one step every ~2.5–3.5 s, lanes are staggered so no more than about two things change per second on screen, and a lane that changed gets a short soft highlight. Never fake progress: replay the real steps in their real order, only slowed down.
- **Phone:** current step per lane, the counters, and pulsing states.
- **Empty and offline states:** "Your crew is quiet right now — last task 08:55", and "Live updates paused — reconnecting" with the trace code if the stream fails.

## 2. Watch how it was done — `QuoteReplay.dc.html`

- A short film of how a draft was produced. Implement it first for `send_quote` drafts, then documents and invoices, using the same component (`TaskReplay`).
- **Three stages,** each driven by the step trace:
  1. **Source:** the original email, with each phrase the crew used lighting up and becoming an extracted-field chip. Highlights come from the evidence quotes.
  2. **Rule and data:** the rate-sheet excerpt with the matching row highlighted, and the chargeable-weight calculation, with every value from `packages/core`.
  3. **Result:** price lines counting up, the margin, the checks ticking green, then "Draft ready · 41 s" using the real elapsed time.
- **Player:** play/pause, scrubber with step markers and real mono timestamps, 1×/2× speed, keyboard support (space, ← →). It autoplays once on open; the Option A/B switch changes the final total.
- **"Every number came from your data"** footer listing the actual sources with links (email, rate sheet version, margin rule, local charge).
- If some evidence is missing (older drafts), skip that stage's animation and show a static summary. Never show a step that did not happen.

## 3. Document X-ray — `DocXray.dc.html`

- **Pages:** the real document pages (PDF rendered to images server-side, or `pdf.js` in the browser, cached), side by side for the documents being compared.
- **Bounding boxes:** every field the crew read gets a box: green when it matches across documents, amber when it doesn't.
  - Mismatched boxes on both pages pulse.
  - An animated dashed connector links them with a label chip ("18,400 ≠ 18,040 · digits swapped").
  - A scanning beam sweeps each page once on open, then the boxes fade in in reading order.
- **Left rail:** the field list, with match states; hover or click highlights the boxes on every page. **Right rail:** the conclusion, the drafted correction and a thumbnail of any third document.
- **Toolbar:** zoom, "All boxes / Only problems", page switcher. Keyboard: arrow keys move between fields.
- **New data needed: field locations.**
  - Extend the document extraction so each field also returns its page number and a bounding box (normalised 0–1 coordinates), validated by zod and stored in the evidence record.
  - Gemini models can return bounding boxes for document content. Choose the production model that does, record the choice in DECISIONS.md, and add eval cases checking that boxes overlap the right text (IoU threshold).
  - Where a box is missing or low-confidence, show the field in the list without a box and say "location not found".
  - Scanned or rotated pages: normalise the rotation before rendering so the boxes line up.

## 4. Results — `/app/results` (`Results.dc.html`, `PhoneResults.dc.html`)

The owner's "what Marsa is worth" page.

- **Hero:** three big CountUp numbers — tasks the crew handled, AED caught before payment, median first reply to quotes (with the "before Marsa" baseline).
- **Speed wins jobs:** win rate by reply-speed bucket, as growing bars with a callout.
- **Where the work came from:** a ring chart by crew member.
- **Biggest catches:** a list with statuses and links. Include free-time warnings (§6) once they exist. Show an AED figure for a warning only when the per-day charge is known from the arrival notice or the carrier tariff in the tenant's data; otherwise show the days.
- **Daily tasks:** a Mon–Sun bar strip.
- **Period switcher:** week / month / since go-live. "Send to Mr. Khalid" sends via the approved internal WhatsApp path (`internalNotify`; the owner is an internal recipient). There is also "Download PDF".
- **Data rules, all computed in `packages/core`:**
  - **Tasks handled:** a count of finished crew tasks in the period, each linked to its record. **No time-saved or hours figures anywhere** (no minutes-per-task settings, no estimates of staff time). This also replaces the existing "~186 h of staff time freed" line in the weekly report and the WhatsApp brief: remove any hours-saved computation and its setting if it exists.
  - **Baseline:** captured during onboarding (a "before Marsa" period, e.g. the first replies from the 2 weeks before go-live) and stored per tenant. Until a baseline exists, hide the comparison rather than inventing one.
  - **Win rate by speed:** quotes grouped by first-reply time bucket, won / (won + lost).
- The weekly report and the WhatsApp brief link here.

## 5. Shipment map — `/app/map` (`ShipMap.dc.html`, `PhoneMap.dc.html`)

- **Dot-matrix world map:**
  - Generate it at build time from public-domain land data (Natural Earth, or the `global-land-mask` approach used for the design: 1.5° grid, equirectangular).
  - Ship it as one static SVG path asset; do not fetch map tiles.
  - Both themes use the map tokens in the design (`--map-bg`, `--map-dot`, `--map-port`).
- **Shipments:**
  - Every active shipment is an arc from origin to destination: sea solid, air dashed, road dotted, coloured by status.
  - Each moving shipment has a marker with a pulse, and flowing dashes show direction.
  - Selecting one highlights its arc (glow) and dims the rest.
  - The hub port (the tenant's home port, e.g. Jebel Ali) pulses.
- **Overlays:**
  - summary header with filters (needs attention / in transit / all; mode)
  - list panel of shipments on the map
  - zoom controls
  - selected-shipment card (route, customer, progress, key date, owner, one action)
  - legend
- **Phone:** the map on top and a bottom sheet with the selected shipment plus chips to switch.
- **Data:**
  - Port coordinates come from a UN/LOCODE reference table (seed the ports used by the tenant and add more on demand).
  - Marker position:
    - Use the latest real milestone from §6: departed, transhipped, arrived.
    - Between milestones, estimate progress along the arc from the schedule: `(now − ATD or ETD) / (ETA − ATD or ETD)`, clamped.
    - The card says which one it is: "Departed Ningbo 21 Oct · estimated position" or "Arrived Jebel Ali 09:40".
  - Live ship positions are **later and optional**. Ships broadcast their position over radio (AIS), and free feeds like aisstream.io exist.
    - Define the `VesselPositionProvider` interface with a fake and no real implementation yet.
    - When it exists, a real position overrides the estimate and shows "live · 12 min ago".
    - aisstream.io does not allow browser connections, so the feed would run server-side only.
  - Clustering: with more than about 60 shipments, aggregate arcs by lane (thicker arc + count) and show individual shipments when a lane is selected.

---

## 6. Tracking data: milestones and free time

**Today:**
- `shipments` has `etd`/`eta`/`atd`/`ata`, the B/L, booking and AWB numbers, and the containers.
- `shipment_events` is the shipment timeline, with no transport milestones yet.
- The arrival-notice extraction already returns `freeTimeDays`.
- `docs/PROGRESS.md` lists "No demurrage counting" as a known gap. This section closes it.

Read `docs/03-freight-domain.md` §9 (storage, demurrage, detention) first.

### 6.1 One milestone model, fed by email

- **Table:** add `transport_events` (tenant-scoped) for one shipment or container. Fields:
  - event type
  - location (UN/LOCODE)
  - vessel and voyage, or flight
  - `actual` / `estimated` / `planned`
  - event time
  - source, with source reference and evidence
- **Event types:** use the DCSA Track & Trace event model as the internal vocabulary.
  - Equipment events: gate-in, loaded, discharged, gate-out, empty returned.
  - Transport events: departed, arrived.
  - Map every source onto it with an explicit translation table, with unit tests per source.
  - Air and road use the same table with their own small set: booked, departed, arrived, delivered.
- **Duplicates and conflicts:**
  - Deduplicate on (shipment, container, type, location, rounded time).
  - When two emails or documents disagree, keep both. Prefer the document (arrival notice, delivery order) over a plain email, and the newer one over the older.
- **Updating the shipment:**
  - Update `shipments.atd`/`ata`/`eta` and the stage from these events in **code**.
  - Add a `shipment_events` timeline entry (new kind `transport_milestone`) so the existing timeline shows them.

**Source for now: the emails and documents Marsa already reads. Nothing else.**
- **Why email:** it's free and covers every carrier, including Gulf feeder lines and airlines.
  - Carrier notifications, arrival notices, delivery orders and airline status emails already arrive linked to shipments.
  - Classify them and extract milestones with the existing pipeline (`callAi()`, zod, evidence quotes).
- **Rules:**
  - Dates are extracted facts with evidence, never produced by the model.
  - Every milestone links back to the email or document it came from.
- **Tests:** golden fixtures and eval cases for at least five carrier email formats, including one Arabic and one airline.
- **Gaps are expected:** when no email arrives, there is no milestone.
  - The UI shows the last known milestone and its age ("Arrived Jebel Ali · from arrival notice, 2 days ago").
  - The schedule estimate is labelled as an estimate.

**Keep the door open, but build nothing more:**
- Put the email source behind a small `TrackingSource` interface, with a fake for tests, so other sources can be added later without touching the milestone model, the free-time engine or the UI.
- **Not built now, added once there are paying customers:**
  - a container-tracking aggregator
  - direct shipping-line APIs (DCSA)
  - live ship positions (AIS)
- No sign-ups, keys or adapters for these.

Per-tenant settings:
- tracking on or off
- the alert thresholds below
- default free days

### 6.2 What the crew does with it (all through existing approvals and notifications)

- **"Where is my shipment?" replies.**
  - The Customer Service Officer answers from the latest milestone plus the ETA, citing the source and time.
  - The reply is a draft awaiting approval, as today (D7).
  - If the newest data is older than a threshold (e.g. 48 h at sea, 12 h near arrival), the draft says so instead of sounding sure.
- **Delay warnings.** When a carrier ETA moves by more than N hours (tenant setting, default 24), the Shipment Controller drafts a short heads-up to the customer for approval and flags the shipment.
- **Free time (demurrage and detention).** Each container has its own free time, computed in `packages/core`:
  - Demurrage clock: starts at discharge (actual), ends at full gate-out. Last free day = discharge date + free days.
  - Detention clock: starts at full gate-out, ends at empty return.
  - Free days come from, in order:
    1. the arrival notice (`freeTimeDays`)
    2. a per-customer or per-carrier agreement in settings
    3. the tenant default
  - The source is always shown. With no free days known, show "free time unknown" and raise a task to ask; never assume.
  - Alerts at 3, 1 and 0 days left (tenant setting):
    - a notification, plus a task for the assignee
    - a chip on the Shipments list: "2 days free" turns orange, then red at 0
    - a "Free time" row in Shipment detail's key dates
    - for the customer, a draft for approval: "please arrange collection" or "please return the empty"
  - Daily cost: only when a per-day rate is in the tenant's data (arrival notice charges, carrier tariff, rate sheet). Otherwise show days only.
- **Triggers:**
  - arrived → check that the delivery order and customs documents are in (existing requirements)
  - delivered or empty returned → the invoice step can start
  - Use the existing jobs and rules; no new AI.
- **Live, Results, Map:** each milestone emits a crew event (`emitCrewEvent`), so it shows on Live. Results counts free-time warnings and containers collected or returned in time. The map uses milestones for positions (§5).

### 6.3 UI

Use the existing components and patterns of the redesign; no new screen:
- **Shipment detail:** a milestone timeline (actual solid, estimated hollow, source on hover) and the Free time key date.
- **Shipments:** the free-time chip and a "Free time ending" filter.
- **Home:** free-time warnings in "Coming up" (§7).
- **Settings › Tracking:** sources, thresholds and default free days.

Match the redesign's tokens and spacing. Status colours follow IMPLEMENTATION.md, with no yellow text.

## 7. Home, redesigned — `/app` (`Main.dc.html`, `PhoneHome.dc.html`)

Replaces the current home. The idea: an operations manager manages by exception, so the first thing Faisal sees is how many shipments are fine, which few are not, and how much money Marsa protected — then what needs his decision.

- **Decision bar** (top, full width): "7 decisions waiting · oldest waiting 1 h", the split by type, and "Start reviewing".
- **Today at a glance** (one panel under the decision bar):
  - **Three headline numbers side by side**, separated by thin dividers: "138 of 142" shipments on track (with "38 arriving this week"), "4 shipments need you today" in the accent colour (with the split, e.g. "1 urgent · 2 to check · 1 waiting on you", linking to the Shipments "Needs attention" tab), and "AED 3,120" money protected today in the success colour (with "AED 18,640 this month").
  - "On track" = active shipments whose status flag is ok (no open requirement past due, no mismatch, no free-time warning, ETA not slipped beyond the threshold) — computed in `packages/core`, same rule as the Shipments "Needs attention" tab, so the numbers always agree.
  - Money protected = the sum of concrete, linked catches: overcharges caught on supplier invoices, charges found that weren't billed to customers, free-time fees avoided (§6; only where the per-day rate is known). Shown as three small chips under the numbers. When a catch happens (crew event) the number counts up and one caption appears beside the chips ("+AED 410 · Accounts Payable Officer found an unbilled storage charge on KCS-10301"). Nothing estimated; on a day with nothing caught show "AED 0" quietly.
  - **One card per shipment that needs attention** (up to 4, then "All n →"): ref, mode, route, a thin route line with a ship / plane / truck badge at the current position (from §6 milestones + schedule estimate), the departure and arrival labels, the issue in its status colour, the crew member handling it, and "Open →".
  - No dot field, no long sentence.
- **Role-based order:** the owner role sees money protected as the first headline number. Store as a per-role preference; no separate page.
- **Small stats row:** quote requests answered today, median first reply to quotes, drafts approved without edits, documents checked.
- **Your crew right now:** one calm card per hired crew member: state (Needs you / Working / Idle), the current **task** (not every step), a slow progress bar and "for 2 min". Needs-you first, linking to the approval. A card changes only when its task changes, with a short soft highlight. No rotating step text.
- **Bottom:** Waiting for you (top 4); Just finished (last 5, one slides in per event, paced); Coming up (arrivals, sailings, free-time warnings from §6).
- **Pacing:** never two animated changes at the same moment; the hero caption, Just finished and crew cards share the pacing queue from §0.
- **Phone:** "Review 7 decisions" button, a "Today at a glance" card with the three numbers in a row and the money caption, the attention cards as a horizontal swipe row, crew right now (top 4), waiting for you (top 3).

## 8. Approvals, redesigned — `/app/approvals` (`Approvals.dc.html`, `PhoneApproval.dc.html`)

The approval detail shows the draft in the middle and its sources on the right (original email, chargeable-weight calculation, rate sheet row, margin rule, local charges, customer history).
- Every number in the draft that came from data is highlighted. Hovering one (or tapping, on phone) draws an animated dashed connector to its source and highlights the exact phrase / row / rule; other sources dim.
- On open, play through the traced numbers once at a calm pace (about 3.5 s each), then stop; hover takes over at any time. Reduced motion: no animation, first trace shown.
- The links come from the **evidence records** already stored with each draft (source quote + location, rate sheet row id, rule id, computed value) — the same data as Replay (§2). Never draw a connector to something that is not in the evidence. If a number has no evidence, it is not highlighted, and the footer says "8 of 9 traced".
- Footer: "Every number came from your data · 9 of 9 traced". Checks tick in on open.
- Actions unchanged (Reject, Ask customer, Edit draft, Approve and send, keyboard A/E/R, J/K), plus "Replay · 41 s".
- Phone: highlighted numbers; tapping opens a bottom sheet "Where this came from" with the source.

## 9. Page background — every app page

The main content area of every app screen (and the phone screen background) gets a faint 40 px grid with a warm orange glow in the top-right corner that fades out downwards (32 px grid on phone). It is the `.pg` class in the design files (tokens `--pg-grid`, `--pg-glow`, both themes). Cards and tables keep their solid surfaces on top. Implement once as a layout-level style in `packages/ui` (not per page); the map page keeps its own map background. No images, pure CSS, and it must not scroll-jank or repaint on scroll.

---

## 10. Order of work, quality and done

Work on branch `wow-features`, after the redesign is merged:
1. Shared blocks: events + SSE, step traces, motion kit.
2. Tracking data (§6): milestone model, email source, free-time engine, crew actions, UI.
3. Page background (§9), then Home (§7) and Approvals (§8), then the landing globe (§11).
4. Results.
5. Map.
6. Live.
7. Replay.
8. X-ray (it carries the extraction change and new evals).

Commit after each coherent step and keep every check green: `pnpm lint typecheck test test:integration build e2e`, `pnpm demo:check`, `pnpm eval --suite <changed>`.

**For each feature:**
- **Tests:**
  - unit tests for the core computations (tasks handled, baseline, win-rate buckets, map progress, arc geometry, free-time clocks, milestone dedup and source priority, carrier translation tables)
  - integration tests with the fake AI provider for event emission and step traces
  - a cross-tenant test for the SSE stream
  - Playwright tests at 1440 and 390 in both themes, including reduced motion
- **Screenshots:** compare against the reference renderer output for the design files, with animations paused at their final frame (`prefers-reduced-motion`).
- **Demo:** the demo scenarios in `docs/09-demo.md` must visibly drive Live, Replay and X-ray in offline mode. Add a demo step to the 20-minute script for each feature.
- **Performance:**
  - Live stays smooth with 13 lanes and 5 events per second, while still **reading calmly**: events are queued and shown at a human pace (see §1), never flickered through.
  - The map renders 150 shipments at 60 fps on a mid-range laptop.
  - No layout shift during count-ups.

**Done when:**
- All ten items work on real demo data in live and offline mode, at both widths and in both themes.
- Nothing in them is simulated.
- Free-time warnings fire correctly with a fake clock.
- `docs/PROGRESS.md` reports what was verified, with "No demurrage counting" removed from the known gaps.
- `docs/PROGRESS.md` lists every "Needs Nawfel" item:
  - when to add a tracking source beyond email (aggregator, shipping-line APIs, live positions), once customers ask for it
  - the baseline capture plan
  - the bounding-box model choice, if it changes cost

---

## 11. Landing hero globe (`Landing.dc.html`)

The landing page hero gets a slowly turning dotted globe behind the product card: land as dots, Jebel Ali as a pulsing orange hub, dotted arcs to the lanes Gulf forwarders run (Ningbo, Singapore, Mundra, Mombasa, Rotterdam, Santos by sea; Frankfurt, Shenzhen, New York, Almaty by air), small glowing ships (orange) and planes (blue) moving along them. One turn takes about 140 s; the product card and WhatsApp card become frosted glass so the globe shows through.

- The design file builds it with CSS 3D (one element per dot) so it plays on the canvas. **Do not ship it that way.** In the site, draw it on a single `<canvas>` (2D context, orthographic projection, ~4–5k land points at about 1.5° generated at build time from public-domain land data, the same source as the map in §5), redrawn with `requestAnimationFrame`. No WebGL/globe library unless one is already in the repo.
- Only draw the front hemisphere; arcs are great circles raised slightly above the surface (planes higher than ships); markers fade in/out at the ends of each route.
- Colours from the landing tokens in both themes; sized for devicePixelRatio; pauses when off-screen (IntersectionObserver) or the tab is hidden; `prefers-reduced-motion` draws one still frame centred on the Gulf with no markers.
- It is decoration: `aria-hidden`, no layout shift, the hero text and card stay readable on top, and it must not hurt Lighthouse performance on the marketing page (lazy-start after first paint; keep the canvas off the LCP path).
- Below 900 px wide it shrinks and fades behind the stacked hero.
