# 02 — Features: the functional specification

> Where this spec and `docs/DECISIONS.md` differ, DECISIONS.md wins.

This is the "what" of Marsa. `04-architecture.md` and `05-data-model.md` are the "how", and they are binding: this spec uses their table names, enum values, crew role keys, routes and job names. When this spec needs something the data model does not have yet, it is listed in §5 "Data model additions required". Add those in the migration for the milestone that needs them and note them in `docs/DECISIONS.md`.

Freight terms are explained in `03-freight-domain.md`. Mockups live in `design/` (HTML + PNG); every screen below names its mockup. The numbers shown in mockups are the **demo seed data** (see `09-demo.md`), never hard-coded values.

---

## 1. How to read this spec

Every feature uses the same template.

| Heading | Meaning |
|---|---|
| **Purpose** | Why it exists, in one or two sentences |
| **Who uses it** | Roles (`owner`, `manager`, `staff`, `operator`) and departments |
| **Trigger / entry** | Job name, schedule, webhook, or route |
| **Inputs** | What it reads |
| **Steps** | Ordered. Each step is tagged **[AI]** (a language-model call through `callAi()`, see `06-ai-layer.md`) or **[CODE]** (deterministic, unit-tested logic, usually in `packages/core`) |
| **Outputs** | Rows written, approvals created, timeline events (`shipment_events`) and audit entries (`audit_log`) |
| **UI** | Route, mockup, and every widget with its data source |
| **Settings** | `RulesSchema` keys (§2.2) and `tenant_crew.settings` keys that change behaviour |
| **Edge cases** | Situations that must be handled and tested |
| **Acceptance criteria** | Testable statements. A feature is done only when each one has a passing test (unit, integration or E2E) |

### 1.1 Non-negotiable product rules (apply to every feature)

1. **Nothing leaves without a person.** *External sends* (to customers, carriers, partners, suppliers, accounting systems, TMS: email, WhatsApp, postings, write-backs, customer-facing files) happen **only** in the approval executor (`approval.execute`), and only for an `approvals` row with status `approved`. *Internal sends* (to the tenant's own users and to the operator: morning brief, weekly report, the owner's WhatsApp conversation with the Chief of Staff, "Send me a test", in-app notifications, invites, password resets, operator alerts) go through the single `internalNotify` module, which refuses any recipient who is not a user of the tenant or an operator (DECISIONS D4). System email for internal sends uses the `SystemMailer` adapter (D5). The *approval policies* in §2.5.3 are **off by default and locked** in v1.
2. **AI reads and writes; code decides.** Prices, weights, VAT, totals, margins, tolerances and pass/fail results come from code. When an AI-drafted text contains numbers, those numbers are injected from code and verified after generation (see §4.6).
3. **Every claim shows its source.** Any AI-extracted value shown in the UI can show where it came from (message text quote or document page/quote).
4. **Role titles assist, never replace.** Copy always says "assists your pricing team", never "replaces". No human first names for crew members.
5. **English interface; Arabic content.** The UI is English. The crew reads Arabic (and mixed English/Arabic) emails and documents, and drafts replies in the language the customer wrote in (or the organization's `preferred_language`).
6. **We do not build:** an HS-code classifier, customs declaration filing, e-invoice transmission, or a TMS. HS codes are only *read* from documents and compared.
7. **Never lose input.** Every inbound email or WhatsApp message is stored before any processing. If AI or a downstream step fails, the message stays visible with status `failed` or `needs_review` and can be retried.

### 1.2 Crew role keys (from `packages/core/src/crew.ts`)

| Role key | Title shown | Department | Package | "Assists…" line |
|---|---|---|---|---|
| `operations_coordinator` | Operations Coordinator | Operations | Core | assists your operations team |
| `documentation_officer` | Documentation Officer | Operations | Core | assists your documentation team |
| `shipment_controller` | Shipment Controller | Operations | Core | assists your operations team |
| `accounts_payable_officer` | Accounts Payable Officer | Finance | Core | assists your accounts team |
| `chief_of_staff` | Chief of Staff | Management | Core | assists the owner with a daily brief |
| `pricing_officer` | Pricing Officer | Sales | Growth | assists your pricing team |
| `procurement_officer` | Procurement Officer | Sales | Growth | assists your pricing team |
| `sales_coordinator` | Sales Coordinator | Sales | Growth | assists your sales team |
| `customer_service_officer` | Customer Service Officer | Sales | Growth | assists your customer service team on WhatsApp |
| `cost_controller` | Cost Controller | Finance | Full | assists your accounts team with costs never billed |
| `credit_controller` | Credit Controller | Finance | Full | assists your accounts team with overdue invoices |
| `tender_analyst` | Tender Analyst | Sales | Full | assists your pricing team with large tenders |
| `knowledge_officer` | Knowledge Officer | Operations | Full | assists your team with process questions |

A crew member runs only if the tenant's package includes it **and** `tenant_crew.enabled = true` **and** `mode != 'off'`. In `draft_only` mode it drafts normally, but approving a draft marks it `copied` (staff copy and send it themselves) and nothing is executed. Mode changes follow DECISIONS D9: clients can switch between `off` and `draft_only` (or down from `normal`); moving to `normal` requires the operator and a passing tenant golden test (`06-ai-layer.md` §14); demo tenants are exempt.

---

## 2. Platform features

### 2.1 Authentication, users and roles

**Purpose:** secure access for client staff and the Marsa operator.

**Who uses it:** everyone. `/login` is not designed; build it in the kit (centred card, logo, email + password, "Sign in with Microsoft" secondary button, no sign-up link).

**Behaviour:**
- Email + password (argon2id) and Microsoft Entra ID sign-in. Entra sign-in maps to an existing user by email within a tenant; unknown emails are rejected with a neutral message ("This account isn't set up for Marsa. Ask your administrator.").
- No self sign-up. Owners invite users (Settings → Team and access); the invite email is an internal send (`internalNotify` → `SystemMailer`) and not subject to approval. Invite links expire after 7 days.
- Roles: `owner`, `manager`, `staff`, `operator` (see `04-architecture.md` §7). A user's `department` filters the default view of the approvals queue.
- Login rate limit: 5 failed attempts per email per 15 minutes, then a 15-minute lock. All logins are audited (`auth.login_succeeded`, `auth.login_failed`).
- Sessions: Auth.js with the **JWT** session strategy (required by the Credentials provider; DECISIONS D23). On every request the server loads the user by id and checks `is_active`, role, tenant and `users.session_version` (stored in the token); a mismatch signs the user out. Incrementing `session_version` signs the user out everywhere (deactivation, role change, password reset). Sessions last 12 hours of inactivity (sliding) and 30 days maximum.
- Operators can impersonate a tenant user from `/ops/tenants/[id]`. This shows a persistent orange banner ("Viewing as Faisal Rahman · Kanzara Cargo Services · End"), and writes `operator.impersonation_started` / `_ended` to the audit log. While impersonating, approval actions are allowed only if the operator ticks "act on behalf of the client" in a confirmation dialog, and the audit entry records both identities.

**Edge cases:** user deactivated mid-session (next request signs them out, via the per-request `is_active` / `session_version` check); user moved to a different role (permissions re-read on every server action, never cached in the client); Entra email differs in case (compare case-insensitively); an operator account (null tenant) must never see client app routes except through impersonation; password reset (email link sent by `internalNotify`, 1-hour expiry, single use, increments `session_version`).

**Acceptance criteria:**
- A user of tenant A cannot load any page, file or server action result of tenant B (integration suite in `10-testing.md`).
- `staff` cannot open `/app/settings/team` or `/ops/*`; `/ops/*` returns 404 (not 403) to non-operators.
- Impersonation produces the two audit entries and the banner on every page.
- After 5 failed logins, the 6th attempt is refused even with the right password, until the lock expires.

### 2.2 Tenant rules (`tenants.settings`, validated by `RulesSchema`)

All behaviour that differs between clients lives here. It is edited in Settings, validated by zod on save, versioned (every save writes an `audit_log` entry `settings.updated` with a JSON diff), and read fresh at the start of each job. The country pack (`packages/core/src/country/ae.ts`) supplies defaults; tenant values override.

```ts
// packages/core/src/rules.ts — defaults shown after '='
RulesSchema = {
  general: {
    timezone: string = 'Asia/Dubai',
    currency: 'AED',
    workingDays: Weekday[] = ['mon','tue','wed','thu','fri'],    // UAE Mon–Fri
    workdayStart: 'HH:mm' = '07:00',        // "since 07:00" on Mission Control
    workdayEnd: 'HH:mm' = '19:00',
    publicHolidays: ISODate[] = [],          // editable list; used for business-hour maths
    languages: { ui: 'en', draftDefault: 'en' | 'ar' = 'en', replyInCustomerLanguage: boolean = true },
    signatureByUser: boolean = true,         // drafts signed with the approving user's name
  },
  documents: {
    weightTolerance: { percent: number = 0.5, absoluteKg: number = 5 },   // mismatch if diff > max(percent of larger, absoluteKg)
    volumeTolerance: { percent: number = 1.0, absoluteCbm: number = 0.05 },
    pieceCountExact: true,                   // packages must match exactly
    nameMatch: { matchAt: number = 0.92, warnAt: number = 0.75 },         // normalised similarity (string-matching score, not AI confidence)
    requirementTemplates: RequirementTemplate[] = countryPack.defaultRequirementTemplates, // §3.2
    chaseLeadTimeHours: { beforeEta: number = 72, beforeEtd: number = 48 },
  },
  pricing: {
    defaultMarkupPercent: number = 14,       // markup on cost
    minimumMarginPercent: number = 10,       // below this → needs manager (see approvals)
    roundSellTo: 1 | 5 | 10 | 50 = 1,        // each option total rounded to the nearest roundSellTo, half up; difference absorbed into the base freight line (DECISIONS D1)
    quoteValidityDays: number = 7,           // if rate sheet expires earlier, the earlier date wins
    maxOptions: number = 3,
    defaultOptionOrder: 'fastest_first' | 'cheapest_first' = 'fastest_first',
    airVolumetricDivisor: number = 6000,     // cm³ per kg
    roadVolumetricDivisor: number = 3000,    // configurable; verify with client
    allInWording: boolean = true,            // write "all-in" next to prices
    hazardousHandling: 'hand_to_person' = 'hand_to_person',
    oversize: { maxPieceCm: { l: 300, w: 200, h: 160 } },   // air lower-deck style limits; anything above → hand to person
  },
  procurement: {
    partnersPerRequest: number = 4,
    responseDeadlineBusinessHours: number = 4,
    chaseNonRespondersAtPercent: number = 50,
    minResponsesToProceed: number = 3,
  },
  sales: {
    followUpAfterBusinessDays: number = 2,
    secondFollowUpAfterBusinessDays: number = 3,  // after the first follow-up
    maxFollowUps: 2,
    dormantCustomer: { minShipmentsPerMonth: number = 2, gapMultiplier: number = 2, minGapDays: number = 30 },
  },
  invoices: {
    vatRatePercent: number = 5,
    requireSupplierTrnForUae: boolean = true,
    arithmeticToleranceMinor: number = 100,          // AED 1.00 rounding tolerance per invoice
    expectedCostThreshold: { amountMinor: number = 10000, percent: number = 2 },  // flag if above quote/rate by more than AED 100 or 2%
    duplicateWindowDays: number = 60,
    invoiceBatchTime: 'HH:mm' = '16:00',            // clean invoices collected into one daily batch approval (DECISIONS D8)
    unbilledMinimumMinor: number = 5000,            // Cost Controller ignores unbilled items below AED 50
    flagDifferencesAboveMinor: number = 5000,       // "flag differences above AED 50" shown in Settings (09-demo)
    fx: { base: 'AED', rates: Record<Currency, number> = { USD: 3.6725 }, updatedAt: ISODate },  // operator-maintained
  },
  collections: {
    cadenceDaysOverdue: number[] = [3, 10, 20],     // friendly, firm, final
    escalateAfterFinal: true,
    channels: ('email'|'whatsapp')[] = ['email'],
    attachStatement: true,
  },
  approvals: {
    // who may approve, by kind; amount thresholds in minor units (AED fils)
    limits: {
      send_quote: { staffMaxMinor: 5_000_000, managerMaxMinor: 20_000_000 },   // above → owner
      post_supplier_invoice: { staffMaxMinor: 2_000_000, managerMaxMinor: 10_000_000 },
      bill_unbilled_cost: { staffMaxMinor: 500_000, managerMaxMinor: 5_000_000 },
      submit_tender: { requiredRole: 'manager' },
    },
    belowMinimumMarginRequires: 'manager',
    expiryHours: { send_quote: 72, send_chase: 48, send_followup: 72, default: 168 },
    bulkApproveKinds: ('post_supplier_invoice' | 'send_chase')[] = ['post_supplier_invoice'], // only items whose checks all passed
    policies: { // §2.5.3 — all false and LOCKED in v1 unless operator sets allowPolicyApprovals
      allowPolicyApprovals: false,              // operator-only switch
      autoSendRoutineChases: false,
      autoPostCleanInvoices: false,
      'concierge.autoReplyStatus': false,       // DECISIONS D7
      'concierge.instantPrices': false,         // DECISIONS D7
    },
  },
  brief: {
    enabled: true,
    time: 'HH:mm' = '07:30',
    days: Weekday[] = ['mon','tue','wed','thu','fri'],   // plus Saturday optional
    recipients: UserId[] = [ownerUserId],
    channel: 'whatsapp' | 'email' = 'whatsapp',
    weeklyReportLanguages: ('en'|'ar')[] = ['en'],     // both are always generated and stored (DECISIONS D30); this picks what is sent
    weeklyReportDay: Weekday = 'mon',                     // report.weekly runs this day 06:00 local; the Chief of Staff weekly report runs on this day (Monday in the demo); show the setting value, not mockup text
  },
  concierge: {
    regularRoutesInstantPrice: boolean = false,   // only effective when policy 'concierge.instantPrices' is unlocked and on
    instantPriceMaxMinor: number = 1_000_000,
    handoverUserIds: UserId[] = [],
    officeHoursOnlyHandover: boolean = true,
  },
  escalation: { operationsUserId?: UserId, financeUserId?: UserId, salesUserId?: UserId },
  display: {
    showFinancialsToOperations: boolean = true,    // operations staff see shipment financials
    digits: 'latin' | 'arabic_indic' = 'latin',    // digits in Arabic drafts
    bilingualDrafts: boolean = false,              // drafts in Arabic + English when the customer writes Arabic
  },
  operator: {   // operator-only, hidden from client roles
    debugLogging: boolean = false,                 // verbose logs for this tenant
    outboundKillSwitch: boolean = false,           // executor refuses all external sends for this tenant
    whatsappSupportNumber?: string,                // "Help and contact Marsa"
    qualityReviewDay: Weekday = 'mon',             // weekly operator quality review
  },
  baseline: { measuredFrom?: ISODate, measuredTo?: ISODate, metrics: Record<BaselineMetric, number | 'not_measured' | 'spot_checks'> },  // entered by operator after the diagnostic
  dataRetention: { aiCallInputsDays: number = 90, rawEmailDays: number = 730 },
}
```

**Acceptance criteria:**
- Saving invalid values (e.g. negative markup, unknown weekday) shows the field error inline and saves nothing.
- Every save creates exactly one `settings.updated` audit entry, with a diff listing only changed keys.
- A job running after the save uses the new values (no stale cache longer than one job).
- `approvals.policies.*` toggles are visible but disabled for client roles; only an operator can set `allowPolicyApprovals`, and only then can the others be switched on.

### 2.3 App shell and navigation

**Mockups:** header of every desktop screen; mobile tab bar in `design/screens/app-mobile/*`.

- Desktop header: logo + "Marsa" (links to `/app`), pill navigation (Mission Control, Approvals with pending count badge, Shipments, Quotes, Invoices, Crew, Reports), global search field with `Ctrl K` hint, notifications bell with unread dot, settings icon (→ `/app/settings/pricing`), user avatar initials (menu: profile, sign out). Pills hide when the tenant's package lacks the module (e.g. Quotes hidden on Core).
- Mobile (below 768 px): top bar with logo or back button, title and subtitle; bottom tab bar Home, Approvals (badge), Shipments, Invoices, More. Detail screens (approval detail, shipment detail, document check, crew member) replace the tab bar with a sticky action bar.
- The pending count is the number of approvals the *current user* can decide (role, limits, department filter "All").
- `/app/more` (mobile only): profile card (name, role title, tenant), links to Quotes, Your crew (chip "N working"), Weekly results (latest week + task count), Rules and settings; second group: Owner's WhatsApp brief (shows schedule; opens a preview), Help and contact Marsa (opens WhatsApp chat with `operator.whatsappSupportNumber`), Sign out. Footer "Marsa · data stored in the UAE".

### 2.4 Mission Control (`/app`)

**Purpose:** one screen showing what the crew did today and what needs a decision.

**Who uses it:** everyone; it is the default landing page after login.

**Mockups:** `MissionControl` (desktop and mobile).

**Widgets and exact data sources** (all metrics computed by shared functions in `packages/core/metrics` and `packages/db/metrics`, also used by the brief and reports):

| Widget | Definition |
|---|---|
| Eyebrow | Local date in tenant timezone + tenant name |
| Greeting | "Good morning/afternoon/evening, {first name}" by local time (05–12, 12–17, 17–05) |
| Subtitle | "Your crew handled {tasksToday} tasks since {workdayStart}. {pendingForUser} need your decision." `tasksToday` counts from the tenant's `workdayStart` (DECISIONS D11). Use "Seven" style words for 1–10, digits above |
| Crew status chip | "{w} crew members working" where w = hired crew members (enabled, mode ≠ off) with at least one task today, since 00:00 tenant time; scheduled crew are not counted (DECISIONS D12, B107; demo: 9 hired, 8 working). Shown as "All {n} crew members working" when w = n. When w = 0 there is no "0 crew members working": before `workdayStart` the chip reads "Crew on standby · back at {workdayStart}" (muted), later in the day it is hidden (B108). Separately, if any hired crew member has a failed job in the last 30 minutes, show "{k} crew members need attention" (warn chip, links to `/app/crew`) |
| Primary button | "Review {n} approvals" → `/app/approvals`; hidden when n = 0, replaced by "Nothing waiting" muted chip |
| Crew output card | Big number = **tasks handled** in the selected period (Today / Week / Month segmented control; "Today" here counts from `workdayStart`, like the subtitle). **Task** = an `audit_log` row with `actor_type = 'crew'` and `action` in `TASK_ACTIONS` (§2.8). Delta = vs the same period one week earlier for Today ("vs last Tuesday"), the previous week for Week, the previous month for Month; green if up. Under it, what the count means to an owner: "≈ {h} staff hours saved" for the same period, the results report's estimate from `timeSaved.minutesPerTask` (§2.12); hidden under one hour (B108) |
| Drafts approved without edits | One definition used everywhere (DECISIONS D15): approvals decided in the period with status `executed` or `copied` whose final payload equals `original_payload` (`edited = false`), divided by all approvals decided in the period (approved, in any later state, + `rejected`). Progress bar = the same percentage |
| Quote requests | Count of quotes created in the period from inbound requests (`quotes.request_message_id` not null, or WhatsApp). "Typical reply time" (phone: "typical reply", B108) = median of `quotes.first_reply_seconds` for quotes **sent** in the period, formatted "12 min" / "3 h 20 min". Bar and caption: "{x} of {y} answered within 30 min" where y = requests received in the period and x = those with a sent reply within 1,800 s |
| Checked today | Counts from 00:00 local (DECISIONS D11). `documents` extracted today + `supplier_invoices` checked today. Caption "{d} documents · {i} invoices". Chips: `doc_crosscheck` checks with result `fail` or `warn` created today → "{n} mismatches"; **money flagged** (DECISIONS D14) = sum over open invoice checks created today of the money at stake (arithmetic gap, overcharge vs expected cost, full invoice total for a suspected duplicate) → "AED {x} flagged", shown large in the warn colour with "on supplier invoices, before paying" and linking to Invoices, not as a chip (B108; on the phone its own card under the stats). VAT/TRN-format issues are counted separately as "VAT at risk" and are not in money flagged |
| Waiting for your decision | Top 5 pending approvals the user can decide, ordered by priority (urgent, high, normal, low), then oldest first. Each row: crew icon tile (colour by kind: accent for quotes/chases/drafts, warn for mismatches and invoice issues, crit for VAT/blocking), meta "{Role title} · {relative time}", title, description, and buttons. Quotes and chases get a primary inline action ("Approve & send", "Send chase") plus "Review". Mismatches and invoices only get a link button ("Compare documents", "Open invoice"). Two or more chases read as one row where the first stood, "{n} shipments missing documents" (n = distinct shipments), listing what is missing, with "Review" and a secondary "Send all chases" (the bulk chase approval of §2.5.3, only where it is allowed and not for an operator acting as a user); "Review {n} approvals" stays the only primary button (B108) |
| Live crew activity | The latest 6 `audit_log` crew entries (`summary` + time + short context), newest first, auto-refresh every 15 s (poll with `revalidate` or Server-Sent Events). The newest one shows the "now" dot style |
| Shipments needing attention | Shipments with `status_flag ≠ ok` **or** a pending approval tied to the shipment (DECISIONS D13; e.g. KCS-10377 with its quote awaiting approval), ordered by urgency then the nearest key date (ETA for imports, ETD for exports), max 4. Columns: Shipment (link), Mode, Route, Key date ("Arrives 29 Oct", "Sails 30 Oct", "Ready 29 Oct", or a location text for road), Needs (chip: crit for blocking documents, warn for mismatch/customs, accent for quote awaiting approval), Handled by (crew role title) |

**Edge cases:** new tenant with no data (show friendly empty states: "Your crew starts working as soon as your mailbox is connected" with a link to Connections); user with no approvals; time zone boundary at midnight (periods use tenant timezone); a crew member disabled mid-day (excluded from the "working" count); very large numbers (use thousands separators, no overflow).

**Acceptance criteria:**
- With the demo seed and the anchored "today", the page shows the mockup numbers (571 tasks, 86%, 23 requests, 12 min, 17 of 23, 227 checked, 4 mismatches, AED 3,120 flagged, 7 approvals).
- Approving a quote inline from Mission Control removes it from the list within the same request, decrements the nav badge and adds an activity entry.
- Each metric function has unit tests covering an empty period, a period with only rejected approvals, and a time-zone boundary.

### 2.5 Approvals (`/app/approvals`, `/app/approvals/[id]`)

**Purpose:** the single place where people decide on anything the crew prepared. This is the core of the product's trust model.

**Who uses it:** all client roles, within their limits.

**Mockups:** `Approvals` (desktop: queue list on the left, selected approval detail on the right; mobile: one approval per screen, "Approval 1 of 7", sticky action bar).

#### 2.5.1 Queue

- Header: eyebrow "Approvals", title "{n} things need your decision", subtitle "Nothing leaves Marsa without a person's approval. Every number shows where it came from."
- Filter pills by department with counts: All, Sales, Operations, Finance (department comes from the crew role). The default filter is the user's department for `staff`, and All for others.
- Each list item: crew role + relative age, title, one-line description (key numbers). The selected item is highlighted (accent row). Items the user cannot decide (above their limit) still show, with a lock icon and "Needs {role}".
- Sorting: priority, then `created_at` ascending. Priority rules: `urgent` = a blocking document within 48 h of ETA/ETD or a quote request older than 2 business hours; `high` = mismatch, invoice VAT/TRN issue, or quote; `normal` = follow-ups, chases not yet urgent; `low` = check-ins.
- Keyboard (desktop): `j`/`k` next/previous, `a` approve (opens the confirm step if the amount is above the user's limit), `e` edit, `r` reject, `/` focus the filter. Show a small shortcut legend under the list.

#### 2.5.2 Detail (layout depends on `kind`)

Common parts: crew label ("Pricing Officer · assists your pricing team"), title, context line (customer · received time · reference · linked shipment link), the action buttons, the **evidence panel**, and the **draft** (editable).

For `send_quote` (the designed example, Q-1194):
- Buttons: "Ask customer" (creates a separate `send_email` draft with a question; the AI suggests the missing information), "Edit draft", "Approve & send".
- Extracted request fields as a field grid: Route, Pieces, Gross weight, Chargeable (accent), Commodity, Ready date. Clicking a field highlights its source words in the original request.
- **Price breakdown table**: header shows the rate sheet name, validity and margin rule used ("Air rate sheet Oct v3 · valid to 31 Oct · margin rule 14%"). Columns: Line, Basis, one column per option. Rows: each cost line, then Cost, then "Price to customer (AED)" with margin per option. The recommended option column is highlighted. Every number comes from `quotes.options[*].lines`.
- **Draft reply**: language label and sending mailbox ("English · sends from quotes@…"). Editable text area. Editing switches the primary button to "Approve edited & send".
- **Original request**: sender, time, channel, and the message text with extracted values highlighted (`<mark>`).
- **Checks passed**: list from `checks` with `subject_type='quote'` (rates valid on ready date; hazardous status; chargeable weight formula; margin vs floor). A failed check shows in warn/crit style, and the Approve button requires a confirmation ("This quote is below the 10% minimum margin. Approve anyway?"), plus a manager role when `belowMinimumMarginRequires` applies.
- **This customer**: quotes this year, won (count and %), "Usually picks" (Cheapest / Fastest / Direct / no pattern), computed from won quotes' selected options; show "no history yet" if fewer than 3.
- Mobile: options as cards (recommended first, with "Recommended · customer usually picks cheapest"), breakdown as compact rows "A / B".

Other kinds reuse the frame: `resolve_mismatch` (links to the Document check screen, §2.7), `post_supplier_invoice` (invoice detail, §2.8), `send_chase` (shipment context, missing document, draft), `send_rate_requests` (lane, partner list, draft per partner, responses so far), `send_followup` (quote summary, days since sent, draft), `send_payment_reminder` (invoices, statement preview, cadence step), `bill_unbilled_cost` (cost evidence, the customer invoice to add to), `submit_tender` (summary, gaps, output file preview), `link_message` (an email the coordinator couldn't link confidently; candidate shipments with reasons; pick one or create new).

#### 2.5.3 Decisions

| Action | Effect |
|---|---|
| **Approve** | Server action re-checks: the user's role and limit for `kind` + `amount_minor`, that the approval is still `pending` and not expired, and that the subject hasn't changed since drafting (optimistic lock on `updated_at` of the subject; if changed, show "This changed since it was drafted. Refresh to see the new version."). Sets `approved`, `decided_by`, `decided_at`, then enqueues `approval.execute`. The UI shows "Sending…" then "Sent 09:44" (or the error) |
| **Edit, then approve** | The edited payload is validated by the kind's zod schema. `edited = true`; `original_payload` keeps the AI version; a diff is stored. Edits to drafts create a **memory candidate** (§4.1) |
| **Reject** | A reason is required (chips: "Wrong price", "Wrong customer/shipment", "Not needed", "Will handle myself", "Other" + text). Status `rejected`. The reason feeds the crew member's quality stats and creates a memory candidate for "wrong" reasons |
| **Batch approval (clean invoices)** | Clean supplier invoices (every check passed) are not queued one by one. Once a day at `invoices.invoiceBatchTime` (default 16:00) the Accounts Payable Officer creates **one** `post_supplier_invoice` approval whose payload lists the invoices (the designed case: "All checks passed · ready to post 14 invoices · AED 61,204 · Post all"). It counts as one item in the queue (DECISIONS D8). Approving it needs the role required for the batch total; the executor posts each invoice and writes one audit entry per invoice. Users can remove invoices from the batch before approving. Flagged invoices always get individual approvals. `approvals.bulkApproveKinds` additionally allows multi-select approve of `send_chase` items whose checks passed (each item still gets its own decision and audit entry) |
| **Expiry and cancellation** | `approvals.expire` (hourly) sets `expired` on pending approvals past `expires_at`. Expired quotes trigger a re-price suggestion if rates are still valid. When the reason for an approval disappears (the chased document arrived, the reminded invoice was paid, the quote was answered), the crew sets status `cancelled` with a note (DECISIONS D10); `expired` is only for time-outs |
| **Policies (locked in v1)** | When an operator has enabled `allowPolicyApprovals` and a policy is on, the crew creates the approval with status `approved`, `decided_by = null`, `decision_note = 'policy:<name>'`, and the executor runs it. These show in the queue's "Done by policy" history filter and in the audit log with actor `system`. Policies: `autoSendRoutineChases` (first chase only, to known contacts), `autoPostCleanInvoices` (every check passed, under the staff limit), `concierge.autoReplyStatus` (factual status replies to verified contacts, §3.9), `concierge.instantPrices` (instant prices on whitelisted lanes within `concierge.instantPriceMaxMinor`, §3.9). All off and locked in v1; the demo shows them as locked (DECISIONS D7) |

**Execution** (`approval.execute`) — see `04-architecture.md` §5. On failure: `failed` with `execution_error`, retried by pg-boss with backoff (3 attempts), then left `failed` with a "Retry" button for users and an alert in the operator console. Double execution must be impossible: the executor uses `SELECT … FOR UPDATE` on the approval, moves it to `executing` before calling the adapter, and passes `approval.id` as the idempotency key.

**Edge cases:** two users approve the same item at the same time (the second gets "Already approved by Reema at 09:41"); a user approves above their limit (server refuses, UI shows who can approve); recipient email missing or invalid (approval blocked, shows "Add a recipient"); attachment file deleted; the draft is edited to empty; quote rates expire between drafting and approval (block with "Rates expired on 31 Oct. Re-price?"); a customer replies while the approval is pending (show a banner "New message from the customer since this was drafted"); approval of a `draft_only` crew member (shows "Copy text" instead of "Approve & send" and marks it `copied`); executor adapter down (status `failed`, visible, retry); the user loses connection mid-approve (the server action is idempotent: approving an already-approved item by the same user is a no-op success).

**Acceptance criteria:**
- There is no code path that sends externally without an `approved` approval. Architecture test (DECISIONS D4): external adapter send/post/upsert methods are referenced only from the executor; `internalNotify` is the only caller of internal-send methods and rejects recipients who are not tenant users or operators (test with an external address → refused).
- Concurrency test: two parallel approve calls lead to exactly one execution.
- Editing a draft stores `original_payload`, sets `edited`, and creates one memory candidate.
- Keyboard shortcuts work on desktop and are announced to screen readers (aria-keyshortcuts).
- Expired approvals cannot be approved.

### 2.6 Shipments (`/app/shipments`, `/app/shipments/[ref]`)

**Purpose:** every shipment with its emails, documents, requirements and money in one place, kept up to date by the crew.

**Mockups:** `Shipments`, `ShipmentDetail` (desktop and mobile).

**List page:**
- Header: "{n} active shipments" (stage not in `closed`, `cancelled`), subtitle "Every email and document is already linked to its shipment by your Operations Coordinator." Buttons: "Export to Excel" (current filter, exceljs), "New shipment" (manual create form: customer, mode, direction, route, dates, refs; generates requirements).
- Stat cards: Arriving this week (count of ETA within the current Mon–Sun week, split "21 sea · 14 air · 3 road"); Departing this week (ETD within the week, caption "cut-offs tracked for all"); Documents complete (received or verified requirements / all non-waived requirements over active shipments, as %); Need attention (count with `status_flag` ≠ ok, caption split by reason: missing documents vs mismatches).
- Filters: mode segmented control (All, Sea, Air, Road); Status dropdown (stage); Customer dropdown (searchable); a "Needs attention" toggle chip; free-text filter (ref, B/L, container, AWB, customer).
- Table: Shipment (ref, mono), Customer, Mode (e.g. "Sea · FCL", "Sea · Reefer" when containers include reefer types, "Sea · Breakbulk"), Route, Key date, Documents ("5 / 7"), Status chip (derived: the most important open issue, else stage label; e.g. "Invoice missing", "Mismatch", "Quote sent", "Customs papers", "On track", "Booking confirmed", "Waiting for shipper", "Delivered today"), Handled by (the crew role currently responsible for the open issue, else Operations Coordinator). 25 rows per page, server-side pagination ("Showing 10 of 142", Previous/Next). Mobile: cards.

**Detail page (`/app/shipments/[ref]`):**
- Breadcrumb "Shipments / KCS-10318". Title "{origin} → {destination}" + status chip. Line: ref · customer · mode · equipment ("1 × 40ft high cube") · B/L · container(s).
- Buttons: "Open in {TMS}" (only when a TMS connection provides a deep link; otherwise hidden), and the primary action for the top open issue (e.g. "Send chase to shipper" → opens the pending chase approval).
- **Progress tracker**: stages as steps with date or status text (Booked 2 Oct · Loaded, Ningbo 12 Oct · At sea, MSC vessel, on time · Arrives Jebel Ali 29 Oct · Customs cleared, "needs invoice" · Delivered, Al Quoz warehouse). Completed = filled dot; current = ring; blocked steps show the warn reason. Data: `shipments` dates + stage + requirement blockers.
- **Documents** card: "{received} of {required} received · checked by Documentation Officer". One row per requirement: document type, status text ("Checked · matches booking", "Checked · 1,240 cartons, 18,900 kg", "Missing · needed for customs", "Expected from carrier around 27 Oct") and a status chip. Clicking opens a document viewer drawer (PDF via react-pdf, extracted fields beside it with confidence, "Mark verified" button).
- **Linked emails** card: "{n} emails · linked by Operations Coordinator". Newest first. Pending drafts appear at the top in accent style ("Draft: chase for commercial invoice · waiting for your approval · to Ningbo Hengda Export"). Each email: subject or summary, sender, date, attachment count. Clicking opens the message (sanitised HTML in a sandboxed iframe). Users can unlink or relink (writes `link_method = 'manual'` and a memory example for the coordinator).
- **Pending draft preview** (the chase): crew label + age, the draft text, "Approve & send" and "Edit".
- **Parties** card: Shipper, Consignee, Carrier, Origin partner (links to the organization).
- **Money on this shipment** card (from `shipment_financials`): Billed to customer, Costs so far, Margin (amount · %). Hidden for `staff` in the operations department unless the tenant allows it (setting `showFinancialsToOperations`, default true).
- **Timeline** tab (mobile and desktop "All activity" link): every `shipment_events` row.

**Edge cases:** shipment with several containers (show "3 × 40HC" and list them); LCL with no container number; air with house and master AWB; road shipments with border points as "location" key dates; documents arriving for a cancelled shipment (still linked, flagged); a shipment ref typed in lower case in search; very long timelines (paginate at 100 events).

**Acceptance criteria:**
- List filters combine (mode + customer + needs attention) and are reflected in the URL query string (shareable).
- Documents complete % and counts match a direct SQL computation in tests.
- Relinking an email moves it, writes a timeline event on both shipments, and creates a memory item.
- Export produces an .xlsx with the same rows as the current filter.

### 2.7 Document cross-check (`/app/checks/[id]`)

**Purpose:** show a mismatch across documents with the evidence side by side, and fix it in one click.

**Mockup:** `DocumentCheck`. Breadcrumb "Approvals / Document cross-check". The `[id]` is the `resolve_mismatch` approval id (or a check id; both resolve to the same view).

**Widgets:**
- Crew label "Documentation Officer · assists your documentation team". Title "{n} mismatch(es) before the B/L is final" + urgency chip ("Fix before 30 Oct sailing" = the earliest of ETD/ETA-based deadline). Context line: ref · customer · route · container.
- Buttons: "Mark B/L as correct" (resolves the check as `accepted_difference`, with a reason prompt) and "Ask carrier to correct B/L" (primary; opens or creates the correction email approval).
- **Comparison table**: "Compared across {k} documents · {m} of {n} fields match". Columns: Field, then one per document (type + version, e.g. "Draft Bill of Lading"), then Result. Mismatch rows in crit/warn style with a plain-English result ("Digits swapped on B/L", "Different consignee name", "Missing on invoice"). Match rows show "Match". "—" when a document doesn't carry that field (not a mismatch). Below: "{x} more fields match: notify party, vessel, port of loading, Incoterm (CFR)."
- **Document previews**: one card per compared document with the page image (or extracted text rendering when the image isn't available) and the relevant lines highlighted (the mismatching value in crit mark).
- **Suggested fix** card: an explanation from code + AI wording. The majority value (e.g. "The packing list and invoice agree on 18,040 kg") comes from code; the AI only phrases it. Includes the cost hint from the country pack ("Corrections are usually free while the B/L is still a draft…"). Draft email ("To: MSC documentation, Jebel Ali …") with a "Send correction request" button (= approve the `send_email` approval).

**Acceptance criteria:** the field results come only from `checks` rows (no AI pass/fail); the "digits swapped" label appears exactly when the two values contain the same digits in a different order; resolving the check clears the shipment's `status_flag` if no other blocker remains.

### 2.8 Invoices (`/app/invoices`, `/app/invoices/[id]`)

**Purpose:** every supplier invoice read, checked and posted after approval.

**Mockup:** `Invoices`.

- Header eyebrow "Invoices · Accounts Payable Officer", title "Supplier invoices", subtitle "Every carrier, trucker and partner bill is read, checked and posted to {accounting system} after approval." Period segmented control: Today, {current month}, Quarter.
- Stat cards: Invoices checked (count; caption "from {n} suppliers"), Posted to {accounting} (count with status `posted`), Flagged for review (count of invoices with any failing check; caption breakdown: totals, VAT, duplicates, above quote), Money flagged (sum of differences on flagged invoices; caption "before it was paid").
- **Needs review list** ("Needs review {n}"): each row is a check failure summary + supplier + invoice number + amount. Selecting one opens the detail on the right (desktop) or a new screen (mobile).
- **Ready to post** banner: "All checks passed · ready to post {n} invoices · AED {total} in total · Post all". "Post all" decides the day's single batch `post_supplier_invoice` approval (§2.5.3, DECISIONS D8); before the batch time the banner shows the invoices collected so far and "Batch prepared at 16:00 · Prepare now".
- **Detail** (e.g. Gulf Line Haulage · INV-20931): received time and channel, linked shipment, due date. Buttons: "Ask supplier to correct" (`send_email` approval to the supplier) and "Post corrected total" (posts with the computed correct total; requires a note; the posting memo records "Corrected from AED 5,478.50 to 3,328.50: total did not match lines").
- Check tiles: Total vs lines, VAT 5%, Supplier tax number, Duplicate — each pass/fail with a one-line result.
- **Invoice lines** table: "Read from PDF · compared with quote {Q-number} for this shipment". Columns: Line, Qty, Rate, Amount (AED), Against the quote ("As quoted", "Not in quote · bill to customer?", "AED x above quote"). Footer: Lines subtotal, VAT 5%, Correct total, Total printed on invoice (crit, with "AED 2,150 too high").
- **Unbilled cost hint**: when a line is a real cost not in the quote and not billed ("Waiting time wasn't billed to the customer · AED 600 of port waiting time is a real cost on this shipment. Add it to Al Noor Trading's invoice?") → "Add to customer invoice" creates a `bill_unbilled_cost` approval. Core and Growth tenants see the hint as **view-only** ("Your Cost Controller would bill this", no action button), because the action belongs to the Full-package Cost Controller (DECISIONS D31), which also adds systematic scanning, §3.10.
- Full list view: all supplier invoices with filters (status, supplier, shipment, date), table with status chips.

### 2.9 Quotes (`/app/quotes`, `/app/quotes/[id]`)

**Purpose:** the quote pipeline from request to booking.

**Mockup:** `Quotes`. Eyebrow "Quotes · Pricing Officer, Procurement Officer, Sales Coordinator", title "Quote pipeline", subtitle "From request to booking. Every quote is followed up until it's won or lost." Period control Week / {month}. Button "New quote" (manual entry: customer, cargo, route; runs the same pricing pipeline; mobile shows a "+" icon in the top bar).

- Stat cards: Requests received (count; delta vs previous period); Median first reply (with "was {baseline} before Marsa" from `baseline`, only if set); Win rate (won / (won + lost + expired) for quotes decided in the period; delta in points).
- **Win rate by reply speed** chart: three horizontal bars for quotes decided in the period, bucketed by `first_reply_seconds` (< 30 min, 30 min–2 h, > 2 h), each showing the win rate %. Hide a bucket with fewer than 5 quotes and show "not enough data".
- **Kanban columns** (scroll horizontally on mobile): Drafted (status `draft`, `pending_approval`, `needs_rates`), Sent, Followed up (sent with followup_count ≥ 1 or a customer reply asking for changes), Won, Lost. Each card: state label ("Waiting for approval", "Waiting for partner rates · 3 of 4 rates in", "Sent 2 h ago", "Follow-up drafted · No reply in 2 days", "Customer asked for 2nd option", "Booked today"), customer, mode · route · weight, amount. The Lost column shows the count this month and the top reasons ("Top reason: price (24), then transit time (9)"). Columns show the latest 5 cards + "View all" (list view with filters).
- **Customers gone quiet** (Sales Coordinator): "Sales Coordinator found {n} regular customers who stopped shipping. Check-ins are drafted every Monday." (DECISIONS D8) + "Review check-ins" (opens the approvals filtered to these). Table: Customer, Usually ships ("6 containers / month"), Last shipment ("58 days ago"), Lost volume (High/Medium/Low), Draft ("Check-in ready").
- Quote detail page `/app/quotes/[id]`: header, status timeline (requested → drafted → approved → sent → follow-ups → outcome), options and breakdown (as in the approval view), the conversation, and outcome controls ("Mark won" creates or links a shipment; "Mark lost" asks for a reason).

### 2.10 Your crew (`/app/crew`) and crew member (`/app/crew/[roleKey]`)

**Mockups:** `Crew`, `CrewMember`.

**Crew page** (design/screens/Crew): title "Crew", subtitle "{n} crew members assist your teams. Each one learns from every correction your staff make."; beside it the package and "Supervised by {operator first name} · quality review on {day}" (`operator.qualityReviewDay`). One table grouped by package (Operations — Core; Sales — Growth; Finance and more — Full), each row: icon, title, "Assists…" line (with "N learned rules to confirm" when proposals wait), Today and Track record figures, status (Working / Scheduled / Paused / Needs attention / Not hired). Not-hired rows show the pitch and, for the Cost Controller, what it already spotted. Stats per role:

| Role | Stat 1 | Stat 2 |
|---|---|---|
| Operations Coordinator | Today: emails linked | Accuracy, 7 days = 1 − (manual relinks ÷ auto links) |
| Documentation Officer | Today: documents | Mismatches caught (today) |
| Shipment Controller | Today: chases drafted | Documents recovered, 7 days (requirements turned received after a chase) |
| Accounts Payable Officer | Today: invoices | Flagged this month (AED) |
| Chief of Staff | Morning brief: "Sent 07:30" or "Due 07:30" | Weekly report: day |
| Pricing Officer | Today: quotes drafted | Approved without edits (30 days) |
| Procurement Officer | Open requests: "{n} to {m} partners" | Median partner reply |
| Sales Coordinator | Follow-ups today | Won after follow-up (month) |
| Customer Service Officer | Chats today | Handed to staff |
| Cost Controller | Unbilled found (month, AED) | Shipments scanned |
| Credit Controller | Overdue amount followed up | Collected after reminder (month) |
| Tender Analyst | Open tenders | Lanes priced (month) |
| Knowledge Officer | Questions answered (week) | "Didn't know" rate |

"Not hired" cards (outside the package) show a muted style, the one-line job, and when relevant a teaser computed from existing data (e.g. "Already spotted AED 600 this week through your invoices" for the Cost Controller, from AP unbilled hints). There is a group-level button "Talk to your operator" (WhatsApp link).

**Crew member page** (e.g. Pricing Officer): breadcrumb, title, assists line + job description, a status line (Working, package, "A person approves every quote"), a mode switch (Active = `normal` / Drafts only = `draft_only` / Paused = `off`; confirm dialog; audited). Owners and managers can switch between Paused and Drafts only, or down from Active; switching **to** Active requires the operator and a passing tenant golden test (`06-ai-layer.md` §14) and shows "Ask your operator to activate" to clients (DECISIONS D9). Demo tenants are exempt. Tabs: Overview, Rules it follows, What it learned, Activity.
- Overview stats (Pricing Officer): Quotes drafted this month ("352 of 386 requests"), Approved without edits, Median time to draft ("41 s from email arrival" = median of draft created_at − message received_at), Handed to a person (count + reasons breakdown: hazardous, oversize, no rate).
- **What it learned** card (DECISIONS D20: examples from edits are active immediately; rules need confirmation): "Corrections become rules after you confirm them · {n} to confirm". Each memory candidate shows the proposed rule and the evidence ("Your team reordered options on 3 of their last 4 quotes") with "Ignore" / "Make it a rule". Confirmed rules show "Rule since 9 Oct · confirmed by Faisal" and can be switched off. See §4.1.
- **Rate sheets it uses** (pricing/procurement/tender roles): name, validity, route count, status chip (Current / Renew soon when expiring within 7 days / Expired), "Upload a new rate sheet" (→ the rate sheet import flow, §2.11.2).
- **Margin rules** card with "Edit" (→ settings): default margin, minimum (manager below), count of customer-specific rules.
- Activity tab: that role's audit entries, filterable, with links to the subjects and to the AI call (operators only).
- Other roles show role-appropriate overview stats and rules (e.g. Documentation Officer: tolerances and requirement templates; AP Officer: VAT/TRN settings; Credit Controller: cadence).

### 2.11 Settings (`/app/settings/[section]`)

**Mockup:** `Settings` (left section nav; sections as cards on the right; Discard / Save changes buttons; a sticky unsaved-changes bar on mobile). Title "How your crew works", subtitle "Change rules here, no code. Every change is logged and applies to the next task."

Sections (`[section]` slug):

| Slug | Contents |
|---|---|
| `pricing` | Default margin %, minimum margin %, round prices to AED, quote validity days, option order, all-in wording, customer-specific rules (Manage → table of `margin_rules` with scope) |
| `rate-sheets` | Rate sheets list + import wizard (§2.11.2), mapping templates |
| `local-charges` | `local_charges` table editor per location/mode/direction |
| `approvals` | Toggles exactly as the mockup: "Every quote to a customer" (locked on in v1, note "Recommended while your team gets used to the crew"); "Quotes below the minimum margin go to a manager" (+ chosen managers); "Document chases to shippers and partners", "Post invoices that pass every check without review", "WhatsApp status replies without review" and "Instant WhatsApp prices on regular routes" (these four are policies, §2.5.3: shown off and disabled with the note "Available after your go-live review with your operator"); approval limits table per role |
| `invoices` | Flag differences above AED (`flagDifferencesAboveMinor`, default AED 50) / above %, invoice batch time, UAE VAT rate %, require supplier TRN on UAE invoices, duplicate window, FX rates (operator-editable only, read-only for clients) |
| `documents` | Tolerances, name-match thresholds, requirement templates per mode/direction, chase lead times |
| `brief` | Brief on/off, time, days, recipients, channel, weekly report language(s), a preview of tomorrow's brief, "Send me a test" (internal send via `internalNotify`) |
| `connections` | Cards: Microsoft 365 (mailboxes and purposes), Gmail, WhatsApp Business (number masked), Zoho Books, CargoWise ("needs the eAdaptor module" → Connect = contact operator), each with status, last sync, error and reconnect |
| `team` | Users table (name, email, role, department, approval limit override, WhatsApp number), invite, deactivate |
| `crew` | Every crew member with its mode, plus role-specific settings |
| `knowledge` | Knowledge sources: upload, status, delete (Full only) |
| `data` | Data location statement: the constant `DATA_LOCATION_STATEMENT` ("Your data is stored in the UAE. The AI providers we use don't keep it for training.", DECISIONS D29) followed by "Every action is logged.", retention settings (read-only for clients), "View audit log" (→ audit view), "Export all data" (owner; generates a zip of CSV/JSON + files; internal download, audited) |

#### 2.11.2 Rate sheet import

1. Upload .xlsx / .csv (or pick an email attachment the crew classified as a rate sheet).
2. **[CODE]** Read sheets and the first 30 rows with exceljs. If a saved `rate_mapping_templates` row matches (same carrier and same header signature hash), apply it and jump to step 5.
3. **[AI]** Propose the header row and a column → field mapping (origin, destination, via, transit days, unit, weight breaks columns, min charge, currency, surcharges, validity), with confidence per column.
4. User reviews the mapping in a grid (dropdown per column, preview of 10 parsed rows), names the sheet, picks the carrier and validity dates, and optionally saves the mapping as a template.
5. **[CODE]** Parse all rows into `rates`: normalise locations to UN/LOCODE (exact code, then alias table, then [AI] suggestion flagged for review), convert prices to minor units, validate (non-negative, breaks ascending). Rows that fail go to `import_errors` with row numbers.
6. Summary: rows imported, rows failed (downloadable error report), lanes covered. Activate (an older sheet for the same carrier/mode becomes `expired` from the new `valid_from`).

### 2.12 Reports (`/app/reports`, `/app/reports/[period]`)

**Mockup:** `Reports` ("Weekly results · written by your Chief of Staff", "Week 43 · 19 to 25 October", "Compared with the numbers we measured during your diagnostic in September."). Toggle Weekly / Monthly. Buttons "Download PDF" (react-pdf rendering of the same content), "Send to owner" (internal send via `internalNotify` on the brief channel, WhatsApp or email), and a language toggle English / العربية: every report is generated in English and Arabic and both are stored (DECISIONS D30); the owner chooses which one is sent (`brief.weeklyReportLanguages`).

Widgets: three headline stats (tasks handled; the median first reply to quote requests; no staff-time estimate, removed by B175; "AED {x} in errors caught before payment" = the sum of `differenceMinor` on invoice checks that ended `resolved` with resolution in (`corrected_document`, `requested_amendment`) or invoices `rejected`, in the period); **Tasks per day** bar chart (Mon–Sun); **By crew member** ranked list (top 5 + "Others (n)"); **Before and after** table built from `baseline` vs this period (Median first reply to a quote request; Quote requests answered the same day; Quotes followed up; Document errors caught before filing; Supplier invoices checked line by line), with the change column ("14× faster", "+36 points", "every quote", "{n} new", "all of them"). A narrative paragraph from the Chief of Staff (AI wording, numbers from code, §3.5).

`TASK_ACTIONS` and default minutes saved (editable in `timeSaved`): `message.processed` 1, `document.extracted` 3, `document.checked` 2, `invoice.checked` 5, `quote.drafted` 12, `chase.drafted` 3, `followup.drafted` 3, `rate_request.drafted` 8, `rate_reply.parsed` 4, `whatsapp.answered` 3, `reminder.drafted` 3, `brief.sent` 15, `report.composed` 30, `tender.priced` 120, `knowledge.answered` 5, `margin.scanned` 2, `checkin.drafted` 5.

### 2.13 Notifications, search, customers, audit

- **Notifications (bell):** in-app only in v1, created through `internalNotify`. Created for: a new approval assigned to my department above normal priority, an approval I decided that failed to execute, a mention on a shipment note, a crew member needing attention (managers and owners). Unread dot; a dropdown list with the latest 20; mark all as read. Needs a `notifications` table (§5).
- **Global search** (`Ctrl K` palette and `/app/search?q=`): searches shipments (ref, B/L, container, AWB, booking, customer), quotes (number, customer), supplier invoices (number, supplier), organizations (name, TRN, email domain) and messages (subject, sender). Uses Postgres `pg_trgm` indexes plus normalised reference columns. Results are grouped by type; Enter opens the first result. References are normalised the same way as the coordinator does (uppercase, no spaces/dashes).
- **Customers (light, `/app/customers`, `/app/customers/[id]`):** list of `organizations` with kind customer; detail shows contacts, active shipments, quotes and win rate, open AR balance and overdue, margin rules, and knowledge rules for that customer. Editable basic fields (name, emails, phones, preferred language, payment terms).
- **Audit trail:** `/app/settings/data` → "View audit log" opens a filterable table (date range, actor type, crew role, user, action, subject) of `audit_log` for the tenant, with export. Each subject page (shipment, quote, invoice, approval) also has an "History" section listing its audit entries.

### 2.14 Mobile app

- Same routes and data; the layout switches below 768 px to the mobile mockups (`design/screens/app-mobile/*`). There is no separate mobile codebase.
- PWA: a web app manifest (name "Marsa", theme `#16171A`, accent `#F26B3A`, icons from the logo), installable, with a standalone display. No offline mode for data, but an offline page ("You're offline. Your crew keeps working.").
- Touch targets ≥ 44 px; sticky action bars on detail screens; long tables become cards.
- **Acceptance:** Playwright runs the core E2E flows (login, approve a quote, open a shipment, post invoices) at 390×844 as well as 1440×900.

### 2.15 Outlook add-in (`/addin/outlook`)

**Purpose:** let staff see and act on Marsa's work inside Outlook, next to the email.

**Mockup:** `OutlookPanel` (380 px wide task pane).

- An Office add-in manifest (`apps/web/public/addin/manifest.xml`, Outlook mail read surface) loads `/addin/outlook`. Authentication uses a **token, not cookies** (DECISIONS D24): the Office dialog API opens `/login?addin=1`; after sign-in the dialog page returns a short-lived signed token (15 minutes, bound to user, tenant and `session_version`) through `Office.context.ui.messageParent`. The task pane keeps the token in memory only and calls `/api/addin/*` with `Authorization: Bearer <token>`; on expiry it reopens the dialog silently to refresh. The main app's cookies stay `SameSite=Lax`. Nothing is stored in localStorage beyond a non-sensitive flag.
- On open it reads the current item's `internetMessageId` (Office.js) and calls `/api/addin/message?id=…`. If Marsa already has the message: header chip with the classification ("Quote request", "Supplier invoice", "Shipment update"…) and linked shipment. For a quote request: crew label "Pricing Officer · drafted in {s} s", route title, customer · confidence, field grid (Pieces, Chargeable, Commodity, Ready), Options (recommended highlighted, margin per option), checks, draft reply, and the actions "Approve & send" (same server action as the web app), "Insert into reply" (Office.js `displayReplyForm` with the draft text; marks the approval `copied` once the user sends it — not detectable reliably, so mark `copied` on insert and log it), and "Escalate" (sets `approvals.assigned_user_id` to a chosen manager, adds a note, and notifies them through `internalNotify`).
- If the message isn't known yet (not synced): "Marsa hasn't processed this email yet" + "Process now" (enqueue a targeted fetch of that message by id).
- Other classifications show a compact view: the linked shipment summary, the documents found in the attachments, and checks.
- **Acceptance:** works in Outlook on the web (sideload manifest), handles a non-freight email ("Nothing for your crew here"), and never shows data from another tenant (the message is looked up within the signed-in user's tenant only).

### 2.16 Owner's morning brief on WhatsApp

**Mockup:** `OwnerBrief` (390×844, WhatsApp-style chat with "Marsa · Chief of Staff").

Content and composition are specified with the Chief of Staff (§3.5). Reply handling:
- Inbound WhatsApp messages from a number that belongs to a tenant **user** are routed to the Chief of Staff, not to the concierge.
- All replies to the owner are internal sends (`internalNotify`), free-form only inside WhatsApp's 24-hour session window that the owner's message opens.
- **[AI]** Intent parsing of the owner's reply (prompt `brief.parse_owner_reply`, see `06-ai-layer.md` §10) into: `approve_item` (with a reference: index number from the brief, customer name, quote number), `confirm` ("YES"), `reject_item`, `ask_question` (answered from metrics: "how many shipments arrive tomorrow?"), `open_app`, `other`.
- **[CODE]** For `approve_item`: resolve to exactly one pending approval among those listed in today's brief or pending for the owner. If ambiguous, reply with a numbered list and ask the owner to reply "approve 1/2/3". Only kinds in an allow-list (`send_quote`, `send_chase`, `send_followup`, `post_supplier_invoice`) and only within the owner's limit. **Confirmation step (DECISIONS D6):** Marsa first replies "Reply YES to send Q-1194 (AED 5,816) to Al Majid Trading". Only a `confirm` reply from the same owner within 10 minutes, still within the owner's limit and with the approval still pending, approves it; anything else cancels the pending confirmation. The approval is then recorded with `decided_by = owner`, `decision_note = 'via WhatsApp'`. The message after execution: "Done. Quote Q-1194 was sent to Hassan Al Majid at 07:42, from quotes@kanzaracargo.ae." On failure: "I couldn't send it: {reason}. It's still waiting in Marsa."
- Buttons in the chat ("Open Mission Control", "Weekly report") are WhatsApp template URL buttons to the app.
- The brief itself is a pre-approved utility template (`marsa_morning_brief`) with a **fixed body** (DECISIONS D25): the greeting line, the "Yesterday" lines and the "Needs a decision today" lines are fixed template text; only single-line variables are filled (numbers, and short decision titles without line breaks, tabs or long runs of spaces). See §3.5 for the template body. Free-form follow-ups are sent only inside the 24-hour session window after the owner replies. Template body length must respect Meta's current limits (verify at build time).

### 2.17 Operator console (`/ops`, operator role only)

**Purpose:** give Nawfel full visibility to run many clients and debug fast. Not designed; build it in the kit, dense and functional. Details of logs and tracing are in `07-observability.md`.

| Page | Contents |
|---|---|
| `/ops` | All tenants with health: crew status, jobs failed (24 h), AI errors (24 h), AI cost today/month vs budget, pending approvals, last mail sync, connection errors. Red/amber/green per tenant |
| `/ops/tenants/[id]` | Tenant settings (raw JSON viewer + form), package and crew modes, connections, users, "Impersonate", baseline metrics editor, policy switch `allowPolicyApprovals` |
| `/ops/ai-calls` | Filter by tenant, crew role, prompt key, model, status, date; columns: time, tenant, role, prompt key@version, model, latency, tokens, cost, schema valid, error. Detail `/ops/ai-calls/[id]`: rendered prompt, inputs (files linked), raw output, parsed output, validation errors, the trace (all logs and calls with the same `traceId`), and **Replay** (re-run with the same inputs on the current prompt version or another model; shows a side-by-side diff; replays never write domain data) |
| `/ops/jobs` | Queue depth per job name, running, failed with error and stack, retry/cancel buttons, `job_events` history, schedule list with next run per tenant |
| `/ops/errors` | Grouped errors (from `error_events`, optionally Sentry) with count, first/last seen, link to trace |
| `/ops/traces/[traceId]` and `/ops/quality` | Trace view and quality page as specified in `07-observability.md` §4 |
| `/ops/evals` | Eval runs (`eval_runs`), per-suite accuracy, per-field accuracy, diff vs previous run, "Run suite" (fake or live provider) |
| `/ops/audit` | Cross-tenant audit search |
| `/ops/demo` | Demo controls (§`09-demo.md`): reset demo tenant, shift "today" anchor, inject scenario events (new quote request, mismatching B/L, wrong invoice, WhatsApp question, owner reply), toggle `AI_OFFLINE_MODE`, switch demo package (Core/Growth/Full), and the demo Outbox (all outbound messages produced by demo adapters) |
| `/ops/demo/whatsapp` | Phone simulator: pick a contact (owner or a customer), see the chat, type messages as them; renders the brief exactly as the mockup |

### 2.18 Landing page (`/`)

**Mockups:** `design/screens/site/landing-desktop.html`, `landing-mobile.html`. Static, server-rendered, fast (Lighthouse performance ≥ 90 on mobile), with SEO metadata and Open Graph image.

Sections in order: nav (logo; anchors The crew, How it works, Packages, Security, About; "Book a 20-minute visit"), hero (headline "Your team, with an AI crew working beside it.", subcopy, two CTAs, trust ticks, the illustrative approval cards with "illustration · sample data" label), tools strip, problem (three cards), crew (13 roles in three groups), evidence (email → priced draft), how it works (4 steps), packages (Core, Growth "Recommended", Full; no prices; CTAs to #visit), data and security (four tiles), founder (photo placeholder, Nawfel Bacha text), FAQ (4), final CTA (WhatsApp link + email), footer (© Altys Enterprise L.L.C-FZ).

Copy corrections versus the mockup (apply them):
- Hero trust tick "Hosted in the UAE" → "Data stored in the UAE".
- Security tile "Hosted in the UAE · Your emails and documents stay in a UAE cloud region." → title "Stored in the UAE", body = `DATA_LOCATION_STATEMENT` ("Your data is stored in the UAE. The AI providers we use don't keep it for training.", DECISIONS D29).
- Settings "Data and security" card and every other place use the same constant; the sentence is never retyped.
- Placeholders to make configurable through env/config: WhatsApp number, contact email `hello@[domain]`, founder photo.

**Acceptance:** all anchors scroll to their sections; CTAs open WhatsApp (`https://wa.me/<number>?text=…`) or `mailto:`; no layout overflow at 360–1440 px; passes axe accessibility checks with no serious issues.

---

## 3. The crew, one by one

Shared implementation pattern (`packages/crew/src/<roleKey>/`): `handler.ts` (job handler, idempotent), `steps/*.ts` (each step a small function), prompt keys from the catalogue in `06-ai-layer.md` §10 (e.g. `message.classify@v1`; that catalogue is the only place that defines prompt keys, tiers and output schemas — DECISIONS D17), `settings.ts` (zod schema for `tenant_crew.settings`), and tests. Every handler starts by loading the tenant context and checking that the crew member is active (package + enabled + mode). If it isn't, the handler exits with `job_events` status `succeeded` and a note ("skipped: crew member off").

Common outputs for every crew action: one `audit_log` row (`actor_type='crew'`, `actor_role_key`, a plain-English `summary` used by the activity feeds, `ai_call_id` when AI was used, `trace_id`), and timeline events when a shipment is involved.

---

### 3.1 Operations Coordinator (`operations_coordinator`) — Core

**Purpose:** watch the shared mailboxes; store, sort and link every email and attachment to the right shipment and customer, so every shipment has a clean timeline. Every other crew member depends on it.

**Who uses it:** operations staff (timelines, linked emails); indirectly everyone.

**Trigger:** `mail.sync` (Graph change notifications → webhook → job; plus polling every 2 minutes as a fallback; Gmail polling), then `message.received` per new message. WhatsApp inbound messages arrive through `webhooks/whatsapp` → `message.received` with channel `whatsapp`.

**Inputs:** the mailbox delta (`mailboxes.sync_cursor`), message headers/body/attachments, tenant `organizations`/`contacts`, open shipments and their references, quotes.

**Steps:**
1. **[CODE]** Fetch new messages since the cursor; for each, upsert into `messages` (unique on tenant, connection, external_id → duplicates from webhook + poll are ignored), store the raw MIME/JSON in storage (`raw_storage_key`), store attachments as `files` (skip inline images < 10 KB and email signature logos, by size and content-id heuristics). Advance the cursor only after the batch is committed.
2. **[CODE]** Ignore rules: auto-replies (headers `Auto-Submitted`, `X-Autoreply`, subjects "Out of office"/"Automatic reply"), messages sent by Marsa itself (match the outbound `external_id` / internet message id), newsletters (`List-Unsubscribe` + no reference numbers) → `status='ignored'` with a reason, still visible in the shipment/customer feed if linked.
3. **[CODE]** Identify the sender: exact email → `contacts` → organization; else the email domain → organization (unless the domain is on the free-mail list: gmail.com, hotmail.com, outlook.com, yahoo.com, icloud.com and similar); else unknown sender (AI may propose a new organization in step 6, never auto-created without review… except for quote requests, where a lightweight organization of kind `customer` is created with a `needs_review` tag).
4. **[CODE]** Thread match: if `In-Reply-To`/`References` or Graph `conversationId` matches an earlier message that is linked to a shipment or quote, inherit the link (`link_method='thread'`, confidence 0.98). Inheritance is overridden if step 5 finds a *different* strong reference (forwarded chains often change subject).
5. **[CODE]** Reference extraction over subject, body text (quoted history stripped first), attachment filenames, and later the extracted document fields (step 8 re-runs linking when documents are extracted). Patterns (in `packages/core/src/refs/`, each with unit tests and normalisation to uppercase without spaces or dashes):
   - Tenant shipment ref: `\b{PREFIX}[-\s]?(\d{4,6})\b` (e.g. KCS-10318). Strongest.
   - Container number (ISO 6346): `\b([A-Z]{3})([UJZ])\s?(\d{6})\s?(\d)\b`. **Validate the check digit**: letters map to values A=10, B=12, C=13 … (skipping multiples of 11: 11, 22, 33), digits to themselves; sum of value × 2^position (positions 0–9); check digit = (sum mod 11) mod 10. Reject candidates with a wrong check digit.
   - Air waybill: `\b(\d{3})[-\s]?(\d{4})\s?(\d{4})\b` = airline prefix + 8-digit serial; **validate**: the first 7 digits of the serial mod 7 = the 8th digit.
   - Bill of lading: carrier SCAC-style prefix + digits/alphanumerics, `\b([A-Z]{4})([A-Z0-9]{6,12})\b` (e.g. MEDU7724519, MAEU…). Too broad to trust alone: accept only if it equals a B/L number already stored on a shipment (`mbl_no`, `hbl_no`) or appears next to the keywords "B/L", "BL No", "Bill of Lading", "MBL", "HBL".
   - Booking numbers: alphanumeric 6–12 next to "booking", "BKG", "booking no", or equal to a stored `booking_no`.
   - Quote numbers: `\bQ-(\d{3,6})\b`; supplier invoice numbers are not used for shipment linking.
   - Lookup: normalised candidates against shipments' stored refs (`ref`, `mbl_no`, `hbl_no`, `awb_no`, `hawb_no`, `booking_no`, container numbers). Exactly one shipment matched → link (`reference_match`, confidence 0.97). Several shipments matched → choose by strength order (tenant ref > container > B/L > AWB > booking); if the top strength still matches more than one shipment → `needs_review` and create a `link_message` approval listing the candidates.
6. **[AI]** Classification (prompt `message.classify`; tier, input limits and output schema in `06-ai-layer.md` §10): returns `classification` (enum in `05-data-model`), `language`, a one-line `summary`, `entities` (customer names, ports/airports, cargo hints, dates, any references the regexes missed), `urgency`, and `confidence`. Input: subject, sender, body (quoted history removed, truncated per 06), attachment names and types. Below the classification threshold in `06-ai-layer.md` §8.3 → `classification='other'`, `status='needs_review'`.
7. **[AI]** Link fallback (prompt `message.link_shipment`; only when steps 4–5 found nothing and the classification is shipment-related): give the model a shortlist of open shipments (size per `06-ai-layer.md` §10; same sender organization first, last 90 days, plus any shipment matching extracted entities like route and dates) and ask for `shipmentId | null` with a confidence and reason. Accept at or above the "accepted" threshold in 06 §8.3 (`link_method='ai'`), else a `link_message` approval with the top 3 candidates.
8. **[CODE]** Write the links, set `status='processed'`, add a `shipment_events` row (`email_linked`, title = AI summary), and enqueue downstream jobs: `document.extract` per non-ignored attachment; `quote.price` if `quote_request`; `invoice.process` if `supplier_invoice` (or if an attachment later extracts as one); `rates.parse_reply` if `rate_reply` and the thread belongs to a `rate_request`; `quotes.reply_received` if the thread belongs to a sent quote.

**Outputs:** `messages` (classified, linked), `files`, timeline events, `link_message` approvals for uncertain links, audit `message.processed` (task action).

**UI:** linked emails on the shipment detail; Mission Control activity ("Operations Coordinator linked 14 emails · 6 shipments updated" — batch summaries are written as one audit entry per sync batch *in addition to* the per-message task entries; the activity feed shows the batch entry); crew card stats.

**Settings:** mailboxes and purposes (`quotes@` biases classification towards quote requests, `accounts@` towards supplier invoices); custom reference patterns per tenant (`tenant_crew.settings.extraRefPatterns: {name, regex, strength}[]`); free-mail domain additions; ignore rules (sender list).

**Edge cases:**
1. The same email arrives via webhook and poll → stored once (unique constraint).
2. An email with references to two shipments (e.g. one email covering two containers) → link to both? v1 rule: link to the strongest; add a timeline note on the other shipment with a link ("also mentioned in"); documents in attachments link per document by their own refs.
3. Forwarded chain where the subject keeps the old shipment ref but the body talks about a new booking → the strongest *new* reference wins over the thread.
4. Arabic-only email → classification and summary still work; the summary is written in English, `language='ar'`.
5. Mixed Arabic/English with Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩) → normalise digits to ASCII before regexes.
6. Container number with a wrong check digit (typo) → not matched by the regex; the AI fallback may suggest it; flagged `needs_review`.
7. Sender on a free-mail domain → no domain-based organization match; contact match by exact email only.
8. Very large email (> 1 MB of text) or > 20 attachments → truncate the text for AI, process all attachments asynchronously, note the truncation in `ai_calls.input`.
9. Password-protected PDF or ZIP attachment → file stored, document status `failed` with reason "protected file", visible on the shipment with a "needs a person" chip.
10. Calendar invites, .eml attached inside an email → .eml is unpacked recursively once; .ics ignored.
11. Out-of-office replies to Marsa's own chases → ignored (rule 2) and do not count as a reply for follow-up logic.
12. Unknown sender sending a quote request → a lightweight customer organization is created with `needs_review`; the quote still gets priced.
13. Gemini unavailable → the message stays `new`, the job retries with backoff (pg-boss retry 5 times over ~30 minutes); Mission Control shows "Waiting for AI" on affected items; nothing is lost.
14. Mailbox token expired → connection status `error`, owner and operator notified, sync resumes from the cursor after reconnect (no gap).
15. Email deleted in Outlook after sync → we keep our copy; no action.

**Acceptance criteria:**
- Golden set (size and thresholds per `10-testing.md` §4, DECISIONS D19): classification accuracy ≥ 95%; wrong links on the golden set = 0 for regex/reference links.
- Container and AWB validators have unit tests with valid and invalid check digits. Note: the mockup container numbers MSCU 6612084 and MSKU 4821937 do **not** pass the ISO 6346 check (correct check digits are 3 and 0). The demo seed must use **MSCU6612083** and **MSKU4821930** instead, and the UI shows those (the mockups are otherwise unchanged). Add both mockup numbers as negative test cases.
- Replaying the same webhook 3 times produces one message.
- An AI outage does not lose or skip any message (integration test with the fake provider throwing).

---

### 3.2 Documentation Officer (`documentation_officer`) — Core

**Purpose:** read shipping documents, keep the shipment's document checklist up to date, and catch mismatches before anything is filed, sent or made final.

**Trigger:** `document.extract` (per attachment or upload), then `shipment.check_documents` whenever a shipment's document set changes.

**Inputs:** `files` (PDF, images, Office files converted to PDF), shipment data, `document_requirements`, tolerances.

**Steps:**
1. **[CODE]** Preprocess: detect MIME by content; convert images (JPG/PNG/HEIC) and Office files to PDF if needed (LibreOffice in the worker image, or send images directly to Gemini); count pages; reject files > 25 MB or > 60 pages with `failed` + reason; detect encrypted PDFs.
2. **[AI]** Split and identify (`document.identify_type`): for multi-page files, return segments `{pageRange, docType, isDraft, confidence}` (one PDF often holds B/L + invoice + packing list). Each segment becomes a `documents` row with `page_range`.
3. **[AI]** Extract (`document.extract.<doc_type>`; tier and schema per `06-ai-layer.md` §10; scans go through `document.ocr_text` only where 06 says so): structured output per document type, every field with `{value, confidence, source: {page, quote}}`. Arabic documents are extracted with values kept in the original script plus a transliteration/translation for names when helpful (`valueEn`).
4. **[CODE]** Normalise: units (lbs → kg, "18,400.000 KGS" → 18400), numbers with comma/period conventions, dates to ISO, container/seal formats, port names → UN/LOCODE (alias table + fallback suggestion), party names (normalised form for matching).
5. **[CODE]** Link to a shipment: by refs inside the extracted fields (re-run the coordinator's matching) if the message wasn't linked already; update shipment fields that are empty (never overwrite user-entered values; conflicting values become checks instead).
6. **[CODE]** Update `document_requirements`: the matching requirement becomes `received` (or stays `received` and records the new version if a newer draft arrives; the old version is kept). Timeline `document_received`.
7. **[CODE]** Cross-check (`shipment.check_documents`) across the latest version of each document type on the shipment, plus the shipment record and the booking:

   | Field | Documents compared | Rule |
   |---|---|---|
   | Shipper / exporter name | B/L, CI, PL, CoO | normalised similarity ≥ `nameMatch.matchAt` = match; ≥ `warnAt` = warn; else fail |
   | Consignee / buyer name | B/L, CI, PL, CoO, AN | same |
   | Notify party | B/L, AN | same |
   | Container numbers and seals | B/L, PL, booking, AN | exact set equality after normalisation |
   | Number and type of packages | B/L, PL, CI | exact (`pieceCountExact`) |
   | Gross weight | B/L, PL, AWB, CI (if stated) | mismatch if diff > max(`weightTolerance.percent` % of the larger, `absoluteKg`) |
   | Net weight | PL, CI, CoO | same tolerance; only when present on 2+ docs |
   | Volume (cbm) | B/L, PL | `volumeTolerance` |
   | Description of goods | B/L, CI, PL, CoO | containment or similarity ≥ 0.8 = match (e.g. "Welded steel pipes" vs "Welded steel pipes, galvanised"); else warn (never fail on description alone) |
   | HS codes (as written on documents) | CI, B/L, CoO | first 6 digits equal = match; we never suggest a code |
   | Port of loading / discharge, place of delivery | B/L, AN, booking, CI | UN/LOCODE equal |
   | Vessel / voyage, flight | B/L, AN, booking | equal after normalisation (warn only) |
   | Incoterm | CI, booking/quote | equal |
   | Invoice total vs line items | CI | arithmetic, `invoices.arithmeticToleranceMinor` |
   | Currency | CI vs quote/booking | equal (warn) |
   | AWB pieces / weight vs booking | AWB, booking | as above |

   Result per field → a `checks` row (kind `doc_crosscheck`, field, values per document with sources, result). "Digits swapped" labelling: if the differing values have the same multiset of digits → message "Digits swapped on {docType}". When 2+ documents agree and one differs, the odd one is the suspected error (`details.suspect = documentId`).
8. **[CODE]** If any `fail` exists: set the shipment `status_flag='attention'` (or `blocked` if a deadline is within 48 h), create (or update — one open per shipment) a `resolve_mismatch` approval with priority by deadline, and **[AI]** draft the correction request (prompt `mismatch.draft_correction`) (to the party that issued the suspect document: carrier documentation for a B/L, the shipper for CI/PL), in the recipient's language, with the correct value from code. Timeline `mismatch_flagged`. Audit `document.checked`. `warn`-level results never create an approval: they appear on the Document check screen and the shipment page only (DECISIONS D8).
9. **[CODE]** Confidence routing per the single threshold table in `06-ai-layer.md` §8.3 (DECISIONS D18): fields ≥ 0.85 are used normally; fields 0.60–0.85 are used but any mismatch on them is `warn` ("Couldn't read clearly — please verify"), never a silent `pass`; fields < 0.60 are not used in checks and the document goes to `needs_review`.

**Requirement templates:** defined only in `03-freight-domain.md` §8 (country pack `ae`, editable per tenant in Settings → Documents; DECISIONS D26). Each template row names a `doc_type`, the shipment `stage` it is needed for (valid stages from the `shipments.stage` state machine only) and a `due_offset` (e.g. "ETD − 48 h", "ETA − 72 h"). Document types used by templates include `booking_confirmation`, `bill_of_lading`, `air_waybill`, `commercial_invoice`, `packing_list`, `certificate_of_origin`, `arrival_notice`, `delivery_order`, `road_consignment_note`, `insurance_certificate`, `shipping_instructions`, `export_declaration` and `permit`. Conditional rows (e.g. certificate of origin only when the customer flag `requiresCertificateOfOrigin` is set) are evaluated in code.

**Outputs:** `documents`, `checks`, `document_requirements` updates, `resolve_mismatch` approvals, timeline and audit events.

**UI:** Document check screen (§2.7); the documents card on shipment detail; Approvals; crew card ("Today 186 documents · Mismatches caught 4").

**Settings:** `documents.*` in RulesSchema; per-customer "requires certificate of origin" / "requires legalised documents" flags on organizations.

**Edge cases:**
1. One PDF with several documents → split by page ranges; each checked separately.
2. Scanned, skewed or rotated pages, phone photos → tier per `06-ai-layer.md` §10; low confidence routes to verify; never a silent pass.
3. Arabic certificate of origin → names compared via `valueEn` as well as the original; matching considers both.
4. Draft B/L followed by a corrected draft → only the latest version is used in checks; earlier checks auto-resolve as `corrected_document` if the new version fixes them.
5. A document for the wrong shipment (shipper attached last week's invoice) → refs inside don't match the linked shipment → check `fail` "This document seems to belong to {other shipment}" + relink suggestion.
6. Weight in lbs or tonnes → normalised before comparison; show the original text in evidence.
7. Values that only appear on one document → no check row (shown as "—" in the table).
8. Gross weight on B/L includes the container tare (some carriers state VGM) → if the B/L field is labelled VGM, compare VGM − tare where tare is known, else warn only.
9. Multiple containers with weights per container → compare per container and in total.
10. Password-protected or corrupt file → `failed`, visible with "Ask sender to resend" draft.
11. Same document sent twice → second copy detected by sha256, marked as a duplicate version, no new checks.
12. A user fixes a value manually (edits an extracted field) → stored as the verified value, the check re-runs, and a memory example is created for extraction of that document type and sender.
13. AI returns a schema-invalid response → one repair attempt; then `failed` with the AI call linked for the operator.
14. HS codes differ at 8 digits but match at 6 → match (national subheadings differ).
15. An Excel packing list → read with exceljs into text/table and sent to the AI as a table (no PDF conversion).

**Acceptance criteria:**
- Golden set per main document type (sizes and thresholds per `10-testing.md` §4, DECISIONS D19: critical fields ≥ 98%, other fields ≥ 95%); zero false "pass" on seeded mismatches (every seeded mismatch is caught).
- The KCS-10342 demo scenario produces exactly one fail (gross weight, "Digits swapped on B/L") and 11 matches.
- Tolerance edge tests: 0.49% passes, 0.51% fails (with absoluteKg not exceeded/exceeded combinations).

---

### 3.3 Shipment Controller (`shipment_controller`) — Core

**Purpose:** know which documents each shipment still needs, and draft chases to the right party in time, with polite follow-ups.

**Trigger:** `requirements.scan` (hourly), `requirements.update` after document changes, and stage changes.

**Inputs:** `document_requirements`, shipment dates (ETD/ETA/cut-offs), parties and contacts, previous chases.

**Steps:**
1. **[CODE]** For each requirement `missing` whose due time is within `chaseLeadTimeHours` (before ETA for imports, before ETD for exports, or its own `due_at`), find the responsible party: commercial invoice / packing list / certificate of origin → shipper (export: the customer); B/L, arrival notice, delivery order → carrier; origin documents for imports → origin partner agent or shipper. Pick the contact: party contact with an email, preferring the one who last sent documents for this shipment.
2. **[CODE]** Rate limits: at most one open chase per requirement; at most 2 chases per contact per day across shipments (combine several missing documents for the same contact into one chase); the next chase only after 24 business hours without a reply; max 3 chases per requirement, then escalate to staff (`attention` + notification).
3. **[AI]** Draft the chase (`chase.draft`) with facts injected from code: container/B/L, ETA, which documents, why (e.g. "to clear customs"), deadline. Tone escalates politely on the second/third chase. Language = the contact's organization language. For WhatsApp-preferred contacts, also produce a short WhatsApp version.
4. **[CODE]** Create a `send_chase` approval (urgent when ETA/ETD is within 48 h) with the shipment, requirement ids and recipients. Timeline `chase_drafted`. Audit `chase.drafted`.
5. **[CODE]** After execution: `last_chased_at`, `chase_count += 1`, timeline `chase_sent`. When the document arrives (Documentation Officer), the requirement becomes `received` and any pending chase approval for it is auto-cancelled (status `cancelled` with note "document received", DECISIONS D10).
6. **[CODE]** Status flag: a missing requirement needed for the current or next stage within 48 h → shipment `blocked`; within the lead time → `attention`.

**UI:** shipment detail (draft chase preview, documents card), Approvals, Mission Control rows ("Commercial invoice missing, vessel arrives in 2 days" + "Send chase"), crew card ("Today 9 chases drafted · Documents recovered, 7 days 31").

**Edge cases:** no contact email for the party (approval created with "Add a recipient" blocker); the document arrives while the chase is pending (auto-cancel); the party replies "will send tomorrow" (the coordinator classifies `shipment_update`; the controller snoozes the next chase by 24 h — AI extracts the promised date if any); requirement waived by staff (no chases; reason required); ETA changes (recompute due times); public holidays and weekends (business-hour maths uses `workingDays` and `publicHolidays`); a cancelled shipment (stop all chases); the same contact for 5 shipments (one combined chase listing all, still per-shipment timeline events); chase bounced (executor marks failed; notify staff); a draft in the wrong language detected by staff (edit → memory example for that contact).

**Acceptance criteria:** never more than 2 chases per contact per day (property test); a received document cancels its pending chase within the same job; the KCS-10318 scenario produces one chase to Ningbo Hengda Export with the mockup content structure.

---

### 3.4 Accounts Payable Officer (`accounts_payable_officer`) — Core

**Purpose:** read every supplier invoice (carriers, truckers, partners, suppliers), check it, and post it to the accounting system after approval.

**Trigger:** `invoice.process` (from the coordinator when a message is classified `supplier_invoice`, from the Documentation Officer when a document is identified as `supplier_invoice`, or from manual upload on `/app/invoices`).

**Inputs:** the invoice document, suppliers (`organizations`), shipments, quotes (costs), rates, earlier invoices, tenant VAT settings, FX rates.

**Steps:**
1. **[AI]** Extract (`invoice.extract`): supplier name and TRN, invoice number, dates, currency, lines (description, qty, unit price, amount, VAT rate, VAT amount), subtotal, VAT total, printed total, references (B/L, container, AWB, shipment ref, job no.), bank details (stored but never shown in full). With evidence per field.
2. **[CODE]** Match the supplier (TRN exact → name normalised → email domain); match the shipment (refs via the coordinator's matcher); create `supplier_invoices` with status `checking`.
3. **[CODE]** Checks (each a `checks` row):
   - `invoice_arithmetic`: every line qty × unit price = amount (± 0.01 per line); Σ lines = subtotal; subtotal + VAT = printed total; the difference beyond `arithmeticToleranceMinor` → fail with `differenceMinor` and the correct total.
   - `invoice_vat`: for UAE suppliers (supplier country AE or TRN present), each line's VAT = amount × rate for its category (standard 5%; zero-rated where the line is international transport of goods; out of scope for disbursements paid on behalf of the customer, such as customs duty). Category inference: [AI] maps each line description to a charge code (prompt `invoice.map_charge_codes`, cached in `charge_codes` per supplier + normalised description), code maps it to a VAT category through the country pack table. Mismatch → fail. Non-UAE suppliers charging UAE VAT → warn. **Verify the category table with the client's accountant during onboarding; it's a configurable table, not hard-coded truth.**
   - `invoice_trn`: if UAE supplier and `requireSupplierTrnForUae`: TRN present and format valid = 15 digits (UAE TRNs commonly start with "100"; treat "starts with 1" as a soft check with warn, not fail — *verify with client*). We do not verify TRNs against the Federal Tax Authority (no API); the UI says "valid format".
   - `invoice_duplicate`: same supplier + same normalised invoice number (uppercase, strip spaces, dashes, leading zeros, common prefixes like "INV"), or same file hash, or same supplier + same total + invoice date within 3 days + invoice number edit distance ≤ 2 → fail "Possible duplicate of {number}" (within `duplicateWindowDays`).
   - `invoice_currency`: currency differs from the supplier's usual currency or from the quoted cost currency → warn; amounts are converted with `invoices.fx` for comparisons (USD peg 3.6725).
   - `invoice_vs_expected_cost`: when the shipment has a quote (selected option cost lines) or the rates used: match invoice lines to cost lines by charge code; per line "As quoted", "AED x above quote" (fail if above `expectedCostThreshold`), "Not in quote · bill to customer?" (warn, plus an unbilled-cost hint if the line is rebillable and not on any customer invoice).
4. **[CODE]** Status: any fail → `flagged`; only passes/warns → `ready_to_post`. Flagged invoices get an individual `post_supplier_invoice` approval; `ready_to_post` invoices are collected into the day's single batch approval at `invoices.invoiceBatchTime` (DECISIONS D8). Approval payload = the posting data in the accounting system's terms: supplier/vendor id, bill number, dates, lines with account codes from a charge-code → account mapping in settings, tax codes, attachment). Flagged invoices also get suggested actions: `send_email` to the supplier ("Ask supplier to correct", AI-drafted with `invoice.draft_supplier_query`, numbers from code), "Post corrected total".
5. **[CODE]** On execution: `AccountingAdapter.postSupplierBill` (Zoho Books: create a bill with the PDF attached; idempotency through a reference field = approval id), store `posting_ref`, status `posted`. Export adapter: append to a monthly export file instead.

**UI:** Invoices pages (§2.8), Approvals (Finance filter), Mission Control rows, crew card.

**Settings:** `invoices.*`; charge-code → GL account and tax-code mapping (Settings → Invoices; required before posting is enabled); approval limits.

**Edge cases:** credit notes (negative totals; treat as a credit note in Zoho, checks adapted); multi-page invoices with continuation pages; invoices covering several shipments (lines carry different refs → split matching per line; `shipment_id` null at header level, a per-line shipment ref); foreign currency invoices with an AED equivalent printed (use the printed AED if given, else FX); VAT stated only at the total level (check the total VAT against Σ standard-rated lines × rate); rounding differences of a few fils (tolerance); a missing invoice number (fail, ask supplier); the supplier is not in the accounting system (posting blocked with "Create vendor in Zoho first" or auto-create the vendor when the adapter supports it — behind the approval); the same invoice sent by email and uploaded manually (duplicate check); an Arabic tax invoice ("فاتورة ضريبية") with Arabic-Indic digits; a proforma invoice (classified, not posted, `rejected` with reason "proforma"); posting API down (approval `failed`, retry); a posting accepted but the response lost (idempotency key prevents a double bill on retry; verify via a lookup before re-posting).

**Acceptance criteria:** the demo invoices produce exactly the mockup flags (INV-20931 total gap AED 2,150 with the correct total AED 3,328.50; INV-5521 TRN missing; INV-77318 duplicate of INV-77310; AEJEA-55120 AED 640 above quote); arithmetic and VAT checks have unit tests with fils-level rounding; posting the same approval twice creates one bill (adapter contract test with the Zoho mock).

---

### 3.5 Chief of Staff (`chief_of_staff`) — Core

**Purpose:** the owner feels the product every day: a morning WhatsApp brief, the weekly results report, and answers to quick questions over WhatsApp.

**Trigger:** `brief.compose_and_send` (per tenant, `brief.time` on `brief.days`), `report.weekly` (Monday 06:00 local, for the previous Mon–Sun week), monthly report on the 1st, inbound WhatsApp from a tenant user.

**Steps (brief):**
1. **[CODE]** Compute the metrics with the shared metric functions for the **brief period** = everything since the previous brief's period ended (DECISIONS D16; Monday's brief covers Friday to Sunday, labelled "Since Friday"; a normal day is labelled "Yesterday"): shipments moved (distinct shipments with a `stage_changed` event), delivered, quote requests and the median first reply, quotes won (count and total sell value), documents + invoices checked, amounts flagged (count of invoices and total), plus the decision items = up to 3 pending approvals the recipient can decide, ordered by priority and amount, and blocking shipment issues with dates.
2. **[AI]** Phrase the decision titles only (prompt `brief.write`; tier and schema per `06-ai-layer.md` §10): the model receives the metrics JSON and the decision items and returns **single-line** titles (no line breaks), short and concrete ("Al Majid quote, AED 5,816"; "KCS-10318 invoice still missing, ship arrives Thursday"; "Desert Logistics invoice has no tax number"), with numbers as placeholders filled by code. Everything else in the brief is fixed template text (DECISIONS D25). Greeting uses the recipient's `users.salutation` (e.g. "Mr. Khalid").
3. **[CODE]** Validate: every number in the final text exists in the metrics object (§4.6); every variable is a single line within Meta's variable rules; then send through `internalNotify` (WhatsApp template; internal send, no approval) and store a `briefs` row + an outbound `messages` row. If WhatsApp fails, `internalNotify` falls back to email via `SystemMailer` and alerts the operator.
4. **[CODE]** Skip rules: no brief on days not in `brief.days` or on public holidays; if there is no activity at all (new tenant), send nothing and alert the operator instead.

**Mockup content** (`OwnerBrief`): "Good morning, Mr. Khalid" / Yesterday: · 41 shipments moved, 3 delivered · 23 quote requests, median reply 12 min · 6 quotes won, AED 18,400 of business · 227 documents and invoices checked · AED 3,120 flagged on 2 supplier invoices (warn colour) / Needs a decision today: 1. … 2. … 3. … / time 07:30 / buttons "Open Mission Control", "Weekly report".

**Template body** (`marsa_morning_brief`, utility, submitted to Meta; fixed text with single-line variables `{{n}}`):

```
Good morning, {{1}}
{{2}}:                                   ← period label: "Yesterday" / "Since Friday"
· {{3}} shipments moved, {{4}} delivered
· {{5}} quote requests, median reply {{6}}
· {{7}} quotes won, {{8}} of business
· {{9}} documents and invoices checked
· {{10}} flagged on {{11}} supplier invoices
Needs a decision today:
1. {{12}}
2. {{13}}
3. {{14}}
[button: Open Mission Control] [button: Weekly report]
```

Unused decision lines are filled with "—". A second template variant without the decision block is used when nothing is pending. Verify the exact formatting rules and limits against Meta's current template documentation at build time.

**Weekly report:** metrics for the week (see §2.12) + an AI-written narrative (prompt `report.write_narrative`) of 3–5 sentences highlighting the biggest change vs the baseline and one recommendation (numbers via placeholders), generated in **English and Arabic** and both stored (DECISIONS D30). Stored in `reports`; the Reports page renders it; a PDF is generated on demand; sent to the owner (in `brief.weeklyReportLanguages`) on WhatsApp as a short summary + link through `internalNotify`.

**Reply handling:** see §2.16.

**Edge cases:** the owner has no WhatsApp number (email fallback); the template is not yet approved by Meta (send via email and show a warning in Settings → Brief); tenant time zone vs server time (schedule computed per tenant timezone, DST-safe even though the UAE has none); a metrics query timing out (send a shorter brief with the available sections and log); the owner replies hours later (outside the brief's context: still resolve against currently pending approvals); the owner asks something unanswerable ("I can't answer that yet; Faisal can help"); quiet hours (never send at night; a delayed brief is skipped after 11:00 local).

**Acceptance criteria:** the demo brief matches the mockup content exactly with the seeded data; a brief with a number not present in the metrics fails validation in tests; owner-reply approval only works for the allow-listed kinds, within limits, and only after the "Reply YES" confirmation step (DECISIONS D6); ambiguous replies trigger a numbered clarification; the Monday brief covers Friday to Sunday.

---

### 3.6 Pricing Officer (`pricing_officer`) — Growth

**Purpose:** turn quote requests (email or WhatsApp) into priced draft replies from the client's own rate sheets, local charges and margin rules, in the customer's language. A person always approves and sends.

**Trigger:** `quote.price` (from the coordinator for `quote_request`, from the concierge, from "New quote", or after Procurement delivers rates).

**Inputs:** the request message, customer organization and history, `rates`, `rate_sheets`, `local_charges`, `margin_rules`, memory rules, pricing settings.

**Steps:**
1. **[CODE]** Create the `quotes` row (number from `sequences`, status `extracting`) linked to the request message and customer.
2. **[AI]** Extract the request (`quote.extract_request`; tier per `06-ai-layer.md` §10): mode (air/sea FCL/sea LCL/road; inferred from words like "air", "FCL", "40HC", "truck"), origin and destination (text + UN/LOCODE suggestion), pieces and package type, dimensions per piece type (handle "120x80x100 cm", "1.2 x 0.8 x 1.0 m", inches), gross weight (total vs per piece — the model states which), volume if given, container types and counts, commodity, hazardous indicators (UN number, class, "DG", "lithium", "batteries", "flammable", MSDS mentioned), temperature control, ready date (resolve "Thursday" against the message date in the tenant time zone), incoterm, door pickup/delivery addresses, the customer's language. Every field with evidence (the `<mark>` highlights in the UI come from these quotes).
3. **[CODE]** Completeness: required for pricing — mode, origin, destination, and (weight and dimensions for air/LCL/road) or (container type and count for FCL). If anything is missing → status `draft` with an "Ask customer" `send_email` approval: [AI] drafts a short question listing exactly the missing items (prompt `quote.draft_question`). Stop.
4. **[CODE]** Hand-to-person rules (no auto-pricing; the approval says why and the quote shows in "Drafted" with a person assigned): hazardous cargo; any piece above `oversize.maxPieceCm`; temperature-controlled; destination on a "manual only" list; a customer flagged "always manual". These count in "Handed to a person" by reason.
5. **[CODE]** Chargeable quantity (`packages/core/freight`): air = max(gross kg, Σ(L×W×H cm × qty) ÷ `airVolumetricDivisor`), rounded **up** to the next 0.5 kg; LCL = max(cbm, gross tonnes), minimum 1 W/M; FCL = container counts by type; road = per truck type, or per kg with breaks when the sheet is per kg (using `roadVolumetricDivisor`). The formula string is stored for the "3 × 120×80×100 cm ÷ 6,000 = 480 kg chargeable" check line.
6. **[CODE]** Rate lookup: rates with the same mode, origin and destination codes (exact; then airport/port groups, e.g. DXB/DWC both "Dubai" when the customer said "Dubai"), valid on the ready date (`valid_from ≤ readyDate ≤ valid_to`); for weight breaks pick the highest `minQty ≤ chargeable`, but also compute the next break up and use it if it's cheaper in total ("pivot" rule); apply min charge; add surcharges by basis (fuel and security per chargeable kg; per container; per shipment). Each rate with its carrier/routing becomes a candidate option. **Second source, rate memory (§3.6b):** `rate_observations` for the same lane and mode (exact codes, then location groups), `observed` or `confirmed`, confidence ≥ "accepted" (06 §8.3), seen within `pricing.rateMemory.maxAgeDays` (60) and not expired on the ready date when a validity is known; `bought` before `sold`, newest first, then the partner used most on the lane. With a valid sheet rate, memory only adds context lines to the approval's evidence ("Last quoted to this customer: AED 5,816 on 9 Oct (Q-1180)", "Last partner rate on this lane: Sino Bridge USD 2,840/40HC, emailed 12 Oct, valid to 31 Oct"); the price does not change.
7. **[CODE]** If no valid rate and a `bought` observation fits (§3.6b): priced from it exactly as from a rate (one band from 0, its minimum and surcharges, converted with `invoices.fx`; valid from the day seen until its `valid_to`, or until it is too old), each option `source: 'rate_memory'` with the observation id; the `send_quote` approval carries `payload.rateMemory` and the banner "Price from rate memory: {partner}, {date}, {validity}. Confirm it is still valid before sending", and approving needs "I confirm this rate" (the engine refuses otherwise, also from WhatsApp and quick approve). A mixed-size FCL request is never priced from memory. Otherwise: status `needs_rates` → enqueue `rates.request` (Procurement Officer) if the tenant has it; otherwise hand to a person with reason "no rate".
8. **[CODE]** Local charges: export quotes add origin charges at the origin location (e.g. "Origin handling and documents, AED 350 per shipment" at AEDXB air export), import quotes add destination charges; DAP/DDP/door services add both sides as applicable (incoterm table in `03-freight-domain.md`). Charges come **only** from `local_charges` and rates; memory rules never add or change charges (DECISIONS D3). A door service the price does not cover (no pickup, delivery or clearance charge on that side) is said in the reply in plain words, the price unchanged (B231).
9. **[CODE]** Margin: pick the margin rule by priority (lane > customer > mode > default). Sell lines = cost × (1 + markup%) (markup on cost), or cost + fixed, computed in fils without rounding; then round each option **total** to the nearest `roundSellTo`, half up, absorbing the difference into the base freight line (DECISIONS D1: 5,102 × 1.14 = 5,816.28 → AED 5,816; 5,870 × 1.14 = 6,691.80 → AED 6,692). Margin = rounded sell − cost; on quotes the percentage shown is `markup_percent` = margin ÷ cost (DECISIONS D2, e.g. "margin AED 714 · 14%"). Distribute the sell price over lines proportionally for display, or show cost lines + one "price to customer" row as in the mockup.
10. **[CODE]** Options: up to `maxOptions`, distinct by carrier/routing, ordered by the customer's learned rule if any, else `defaultOptionOrder`; mark the recommended option (the customer's usual pick: cheapest/fastest/direct from won-quote history, else the cheapest).
11. **[CODE]** Quote checks (`checks` kind `quote_rules`): rates valid on the ready date and until `valid_until` (= min(today + `quoteValidityDays`, earliest rate `valid_to`)); hazardous = no; chargeable weight formula; margin ≥ the customer's floor (else warn + approval requires `belowMinimumMarginRequires`); currency consistent (all lines converted to the quote currency, default AED; customer-specific currency rules from memory, e.g. "quote Al Majid in USD").
12. **[AI]** Draft the reply (`quote.draft_reply`; tier per 06 §10): in the customer's language (Arabic if the request was in Arabic or the organization prefers Arabic), with placeholders for every number and date; the tenant's tone and memory rules ("write 'all-in' next to every price"); signature = the approving user (rendered at approval time; the draft shows the mailbox user by default).
13. **[CODE]** Fill the placeholders, verify the numbers (§4.6), set status `pending_approval`, create a `send_quote` approval (amount = recommended option sell total, evidence = extraction + breakdown + checks + customer stats), audit `quote.drafted`, timeline `quote_drafted` if a shipment exists (e.g. KCS-10377 was created at booking intent; otherwise no shipment yet).
14. **[CODE]** On execution: send as a reply in the original thread from the quotes mailbox (email) or WhatsApp; set `sent_at` and `first_reply_seconds` = sent_at − request received_at; status `sent`.

**UI:** Approvals detail (§2.5.2), Quotes pipeline, crew member page, Outlook panel, Mission Control.

**Settings:** `pricing.*`, margin rules, local charges, rate sheets, memory rules.

**Edge cases:**
1. Dimensions given in metres or inches, or per-piece weight vs total weight ambiguity → the extraction states the interpretation; if weight/dimension confidence is below the "accepted" threshold in `06-ai-layer.md` §8.3 → ask the customer or flag for review.
2. Several cargo lines with different dimensions → sum volumetric per line.
3. "Dubai" meaning DXB vs DWC airport, or Jebel Ali vs Port Rashid → location groups; if prices differ, options per airport/port.
4. Ready date in the past or "ASAP" → use today + 1 business day and say so in the draft.
5. A rate sheet expiring before the ready date → that rate is excluded; if it's the only one → needs rates, with the note "No rate for the ready date: this lane's rate expires Sat 31 Oct, before the cargo is ready on Mon 2 Nov" (B108).
6. Weight-break pivot makes the higher break cheaper → use it (show "charged at +500 kg break").
7. A request for several routes in one email → one quote per route (linked to the same message), each its own approval.
8. A request in Arabic → the reply in Arabic; numbers in Western digits unless the tenant prefers Arabic-Indic digits for Arabic replies (`display.digits`).
9. A repeat request for a lane quoted in the last 7 days to the same customer → reference the earlier quote ("same as Q-1180, still valid") and reuse the price if rates are unchanged. The earlier quote may be in rate memory instead of `quotes` (a quote sent before Marsa, with its number in the subject and a validity still running): the reply names it the same way.
10. A quote request forwarded internally by a salesperson → the customer is taken from the forwarded content, not the internal sender.
11. Customer replies "can you do better?" → classified as a reply to a sent quote; the Pricing Officer drafts a revised option only if a cheaper valid rate exists or the margin is above the floor (offers "reduce margin to X%" as an option for the approver), else drafts a polite hold.
12. Currency mixing (USD partner rates + AED local charges) → convert with `invoices.fx`; show the FX rate used in the evidence.
13. The extraction says FCL but gives a weight above the container's max payload → warn ("over 26,500 kg for a 20GP — check").
14. The approver edits the price → the memory candidate captures the change; the quote's options update to the edited numbers (re-validated: sell ≥ cost, margin recalculated).
15. The AI drafts text with a number that isn't in the pricing result → validation fails → one regeneration with the error → else the approval is created with the draft replaced by a code-only template and a warn chip "Draft simplified".
16. No margin rule configured → default markup; flagged in Settings onboarding checklist.

**Acceptance criteria:** the Q-1194 scenario reproduces the mockup exactly (chargeable 480 kg; option A cost 5,870 → sell 6,692 margin 822; option B cost 5,102 → sell 5,816 margin 714; four checks passed; the draft text structure). Pricing engine unit tests cover: volumetric vs gross, rounding up to 0.5 kg, breaks and pivot, min charge, surcharge bases, LCL W/M with the 1 W/M minimum, FCL multiple containers, margin priority, rounding of the option total to the nearest `roundSellTo` half up (D1), validity calculation. Median time to draft < 60 s on the demo (live Gemini), < 5 s in offline mode.

---

### 3.6b Rate memory (M14)

**Purpose:** forwarders' prices live in their mailboxes: every quote they sent and every rate a partner, co-loader or carrier sent them. Marsa reads the history once, keeps each price as an observation with the email it came from, and lets the Pricing Officer draft a price for a lane with no rate sheet instead of stopping at `needs_rates`. The same import is the sales **shadow run**.

**History import.** `mail.backfill` reads a connected mailbox's Inbox and Sent Items for `pricing.rateMemory.backfillDays` (90, max 365): Microsoft Graph lists `mailFolders/inbox` and `mailFolders/sentitems` (the `Mail.ReadWrite` application permission of B50 covers both), Gmail lists by query (`after:` with the INBOX or SENT label). One bounded page per run, re-queued until done; a message already stored is not downloaded again; the Inbox stops where the live sync's first window starts, so a recent request stays live. "Import past emails" (Settings › Connections, the /ops tenant page) takes a .zip of .eml files (subfolders are fine: a "Sent Items" folder means sent) or an .mbox (Gmail labels read), up to 100 MB (B222); Outlook .msg files are reported per file and not read (B203). The forwarded-mail rules apply: attachment caps, the zip guard, 25 attachments per email, a colleague's forward unwrapped. Uploaded emails show "sender not verified". Progress: `imports` (read, stored, rates found, errors), in Settings › Connections and /ops; the onboarding checklist has "Past emails imported (90 days)".

**History never acts.** `messages.source` is `live`, `history` or `upload`. Only `live` reaches the crew: a past email is classified (inbound, with the coordinator's prompt), its attachments read, and its prices extracted, nothing else: no link, quote, approval, draft, chase, rate request, notification, task, memory proposal or organization. It is outside the inbox, its counts, the outbox and the outbound limits. The coordinator, the Pricing Officer and every downstream queue refuse it (`mayQueueFor`).

**Observations.** `rates.observe` runs for sent mail that shows a price or a quote file, and for received mail from a partner or carrier or classified as a rate reply or unsorted. `rates.extract_observations` (06 §10) lists the prices with evidence; code keeps `sold` from sent mail and `bought` from received, resolves places to UN/LOCODEs (the pricing locations, else the model's code only when code's own candidates include it), keeps the currency as written, and deduplicates (`dedupe_key`: the same email imported or forwarded twice is one price). A spreadsheet whose header matches a saved mapping is read by the rate-sheet import's parser instead (B206). Below "accepted" an observation is visible with "Low confidence" and never used. A sent email with a sold price becomes `quote_sent`.

**Use.** §3.6 steps 6–7. Approving a memory-priced quote with "I confirm this rate" confirms the observation and writes a `rates` row on the system sheet "Rate memory (confirmed)" (one per mode, its validity copied); rejecting it as "Wrong rate" dismisses the observation. "Ask partners for fresh rates" queues the Procurement Officer and keeps the draft until their rates arrive, when it is withdrawn and the quote priced again. Settings: `pricing.rateMemory.enabled` (on), `backfillDays` (90), `maxAgeDays` (60).

**Screens.** Rates › Rate memory (Settings › Rate sheets, a second tab): search by place, mode, partner or customer; Lane, Mode/Equipment, Price, Kind, Partner or customer, Date, Validity, Source (the email with the evidence marked), Status; Confirm, Dismiss, Confirm selected; cards on a phone. The Pricing Officer's "What it learned": "Rate memory: n rates observed · m confirmed · last import". /ops tenant page: imports with errors, "Re-run extraction", "Shadow run".

**Shadow run.** `pnpm shadow-run --tenant <id> --input <zip|mbox>` (and /ops): imports the export as `upload` history, observes rates, prices every past quote request in a dry run (a read-only transaction: nothing but ai_calls is written) as of the day it arrived, with only memory seen before that day, and writes one PDF: the rate book by lane (with the forwarder's own margin where learned), what Marsa would have quoted next to what was sent (the sold price in the same thread, made comparable in code, in the currency the forwarder quoted), reply times, why a request was not priced, and a summary. The dry run prices with margins learned from the forwarder's own quotes before that day: each sold price paired with the latest bought price on the same lane and unit; the lane's median markup (B217). Nothing is sent.

**Edge cases:** an export without folders (sent mail told by the tenant's own addresses and domains: users, mailboxes, forwarding senders and domains, a Microsoft 365 connection's verified domains, and the operator's "Company email domains" on /ops, B229; `pnpm export:prepare` turns a `readpst -e` folder into upload-ready parts, B230); the same email in two exports; a revised price later in a thread (only the latest in that email); quoted history in a reply (not a new price); a price in an attachment only; Arabic; a "we will revert"; a newsletter with prices (set aside); a customer echoing the forwarder's price (not a price); a price with no validity (valid until too old); a currency without an exchange rate (not priced, shown).

---

### 3.7 Procurement Officer (`procurement_officer`) — Growth

**Purpose:** for lanes with no price list (e.g. door delivery in Kenya, trucking into Saudi), ask several overseas partners for prices, chase slow replies, read and compare the answers, and give the best to the Pricing Officer.

**Trigger:** `rates.request` (from the Pricing Officer or the Tender Analyst gap flow, or manually from a quote), `rates.parse_reply` (reply in a rate request thread), `rates.deadline_check` (scheduled per request).

**Steps:**
1. **[CODE]** Partner selection: organizations with kind/role `partner_agent` whose tags cover the destination country/region and service (door delivery, customs, trucking), ranked by: past response rate, median reply time, win share, and the user's preferred-partner flag; pick `partnersPerRequest` (default 4). If fewer than 2 candidates → hand to a person ("no partners set up for Kenya").
2. **[AI]** Draft one request per partner (`rates.draft_request`): lane, cargo facts, required service, ready date, the deadline ("please reply by 14:00 Dubai time"), and the requested format (all-in or breakdown, currency, validity, transit time). Language per partner.
3. **[CODE]** One `send_rate_requests` approval containing all drafts and recipients (the approver can untick partners). On execution: send each, create `rate_requests` and `rate_request_recipients` rows, deadline = now + `responseDeadlineBusinessHours`.
4. **[CODE]** Chase non-responders once at `chaseNonRespondersAtPercent` of the deadline (a `send_chase` approval, or the routine-chase policy if enabled).
5. **[AI]** Parse each reply (`rates.parse_reply`; replies come in every shape, including Excel/PDF attachments and tables in the email body): price lines, total, currency, validity, transit time, conditions/exclusions, "declined" detection.
6. **[CODE]** Compare: convert to AED, compute an all-in comparable total (add missing standard components as flagged estimates only if the partner excluded them — mark the gap), filter out those not meeting the ready date/transit needs; best = lowest comparable total; tie → faster.
7. **[CODE]** When `minResponsesToProceed` replies arrived or the deadline passed with ≥ 1 reply: feed the best (and the second best as option B) as cost into the quote → Pricing Officer continues from step 8, with evidence "Partner rates: 3 of 4 in · best USD 2,840 (Sino Bridge)". The approval shows a banner "1 partner hasn't replied yet · Wait / Use best now". With 0 replies at the deadline → notify the salesperson and extend once.
8. Audit `rate_request.drafted`, `rate_reply.parsed`.

**UI:** Approvals ("3 of 4 partner rates in · Nairobi door delivery · best USD 2,840"), Quotes column "Waiting for partner rates", crew card ("Open requests 6 to 19 partners · Median partner reply 2 h 40 min").

**Partners (B232):** Settings › Partners keeps the list: name, country, the other countries and regions covered (GCC, KSA, East Africa, Europe, India…), services (customs clearance, door delivery, trucking; none ticked = a general agent), emails (the first is asked), language and "preferred". A spreadsheet saved as CSV (Name, Country, Covers, Services, Email, Preferred, Language) adds new names and updates known ones; refused rows are listed with their line. A supplier of the same name (made from a partner's first invoice) becomes the partner and stays a supplier; a customer or carrier of that name is refused. Removing a partner archives it. The page says when the Procurement Officer is not in `normal` mode, because then a quote without a rate goes to a person instead (§3.6 step 7).

**Edge cases:** a partner replies to the wrong thread or forwards it to a colleague (match by subject tag `[RR-<id>]` in the request subject (DECISIONS D28) + sender organization); a reply with a price per kg instead of all-in (compute with chargeable weight); validity shorter than the quote validity (quote validity = min); a partner declines ("no service") → recipient status `declined`; a currency not in `fx` (flag; ask the operator to add the rate); a duplicate reply / revised price (the latest from the same partner wins, history kept); an out-of-office reply (ignored, the deadline stands); an attachment-only reply (parse the attachment); the deadline falls outside business hours (extend to the next business hour).

**Acceptance criteria:** the Nairobi demo scenario (Horizon Foods) shows 3 of 4 replies parsed with the correct best (USD 2,840); deadline maths respects working days; parsing golden set per `10-testing.md` §4 (totals are critical fields: ≥ 98%).

---

### 3.8 Sales Coordinator (`sales_coordinator`) — Growth

**Purpose:** chase every open quote politely until it's won or lost, record outcomes with reasons, and spot regular customers who went quiet.

**Trigger:** `quotes.followup_scan` (daily 09:00 local), `quotes.reply_received` (from the coordinator), `customers.dormant_scan` (weekly, Sunday night → drafts ready Monday).

**Steps (follow-ups):**
1. **[CODE]** Quotes with status `sent`, no inbound message in the quote thread since `sent_at` (ignoring auto-replies), `followUpAfterBusinessDays` elapsed since sending (or since the last follow-up + `secondFollowUpAfterBusinessDays`), `followup_count < maxFollowUps`, and still valid → candidates.
2. **[AI]** Draft (`followup.draft`): short, polite, mentions validity ("rate valid until Thursday, shall we book?"), in the customer's language; the second follow-up offers help (alternative option, a call).
3. **[CODE]** `send_followup` approval (priority normal), audit `followup.drafted`. On execution: `followup_count += 1`, `last_followup_at`.
4. **[CODE]** At `valid_until` without an answer → status `expired` (counted in the win-rate denominator as not won).

**Steps (replies):** **[AI]** classify the customer's reply to a quote (`quote.classify_outcome`): `accepted` (books an option — detect which), `declined` (+ reason: price, transit time, service, went with another forwarder, shipment cancelled, other), `negotiating` (asks for a better price or a second option), `question`, `unclear`. **[CODE]** `accepted` → status `won`, `outcome_at`, create or link a shipment (prefilled from the quote, stage `booked`, requirements generated), timeline + audit; `declined` → `lost` with the reason; `negotiating` → Pricing Officer revision flow (§3.6 edge case 11); `question`/`unclear` → a staff task (notification + a `send_email` draft answer when possible). Outcomes detected by AI below the "accepted" threshold (06 §8.3) are proposed to the salesperson for one-click confirmation instead of applied.

**Steps (gone quiet):** **[CODE]** For each customer with ≥ `dormantCustomer.minShipmentsPerMonth` average over the previous 6 months: usual interval = median days between shipments; quiet if days since the last shipment > max(`minGapDays`, `gapMultiplier` × usual interval). Lost volume = High (≥ 4 shipments/month or top 20% by revenue), Medium (2–4), Low. **[AI]** Draft a check-in (`followup.draft` with `kind: checkin`) for the account owner (salesperson) to send ("It's been a while since your last shipment to Mombasa — anything we can help with?") → `send_followup` approval tagged `checkin`, from the salesperson's mailbox. One check-in per customer per 30 days.

**UI:** Quotes pipeline columns and "Customers gone quiet" table; Approvals; crew card ("Follow-ups today 5 · Won after follow-up, Oct 17 quotes").

**Edge cases:** the customer replied by phone (staff can mark won/lost manually; follow-ups stop); the customer replied on WhatsApp instead of email (match by contact phone → quote in the last 14 days); a reply from a different person at the same company (organization match); a quote superseded by a revised quote (only the latest gets follow-ups); a holiday period (business days); a customer explicitly asks not to be chased ("we'll come back to you") → snooze until the date or 7 days; a won quote without a booking yet (still won; the shipment is created in `booked`); seasonal customers (Ramadan/summer) → the usual interval uses the median, so check-ins can be dismissed with "seasonal" and that customer is snoozed 60 days.

**Acceptance criteria:** no follow-up is drafted for a quote with any inbound reply in its thread; the maximum follow-up count is enforced; outcome classification meets the thresholds in `10-testing.md` §4 and auto-applied outcomes have precision ≥ 98%; the three demo quiet customers appear with the mockup values.

---

### 3.9 Customer Service Officer (`customer_service_officer`) — Growth

**Purpose:** a WhatsApp assistant for the forwarder's own customers: shipment status, document copies, common questions and, within owner limits, instant prices on regular routes. Hands anything unusual to staff.

**Trigger:** inbound WhatsApp message (webhook → `message.received` channel `whatsapp`) from a phone number that is not a tenant user.

**Scope (v1):** status questions; requests for copies of documents (invoice copy, B/L copy, delivery order status); FAQs from the knowledge base (office hours, address, required documents); quote requests (passed to the Pricing Officer: the reply is a priced draft for staff approval; instant prices under `concierge.regularRoutesInstantPrice` work only when the operator-locked policy `concierge.instantPrices` is unlocked and on — off in v1, DECISIONS D7).

**Steps:**
1. **[CODE]** Identify the sender: phone (E.164) → `contacts.whatsapp_phone`/`phones` → organization. Unknown number → treat as a prospect: only general questions and quote requests; never share shipment information.
2. **[AI]** Understand the message and propose a reply (`concierge.reply`; intents, schema and tier are defined in `06-ai-layer.md` §10, e.g. `shipment_status`, `send_documents`, `price_request`, `booking_request`, `complaint`, `greeting`, `other`, plus references, language, sentiment and a handover flag).
3. **[CODE]** Authorisation: shipment data only for shipments where the sender's organization is the customer, shipper or consignee. Document copies only of types in the allowed list (`customer_invoice`, `bill_of_lading` (final only), `delivery_order` status) and only of their own shipments.
4. **[CODE]** Build the answer facts from data (stage, ETA/ATA, last event, missing documents the customer must send). **[AI]** phrase it in the customer's language (the reply part of `concierge.reply`), numbers/dates via placeholders.
5. **[CODE]** Create a `send_whatsapp` approval (in v1 every reply needs a person; the staff see a "WhatsApp replies" filter in Approvals, with one-tap approve on mobile). Customer Service Officer replies are external sends (DECISIONS D7). Policy (§2.5.3, locked by default): when `concierge.autoReplyStatus` is enabled by the operator, *status* answers to verified contacts that are built from a fixed code template (no free AI text) are auto-approved by policy and sent immediately; everything else still waits for a person.
6. **[CODE]** Handover: complaints, negative sentiment, an explicit request for a person, unknown intent or intent confidence below the threshold in `06-ai-layer.md` §8.3, unverified senders asking about shipments, or anything outside scope → notify `concierge.handoverUserIds` (or the shipment's assigned user), create a `send_whatsapp` draft with a suggested reply, and set `messages.conversation_state = 'needs_review'` (later `handed_over`). Outside office hours, the handover draft includes "A colleague will reply in the morning" (still approved by a person, or by policy if enabled).
7. WhatsApp rules: free-form replies only within 24 hours of the customer's last message; after that only templates (`marsa_shipment_update`, etc.). The executor checks the window before sending and switches to a template or fails with a clear reason.
8. Audit `whatsapp.answered`.

**UI:** Approvals (WhatsApp replies), customer page (conversation), `/ops/demo/whatsapp` simulator, crew card ("Chats today 38 · Handed to staff 4").

**Edge cases:** a voice note (v1: reply "Please type your question" draft, or transcribe if the provider supports audio — flagged as later); an image of a document (route to the Documentation Officer as an inbound document from that customer); a customer asking about another company's shipment (refuse politely, no data); several shipments match "my container" (ask which, listing refs only for their own shipments); Arabic voice-style text with dialect (AI handles; low confidence → handover); spam/abuse (ignore after 3 off-topic messages, notify staff); a customer sends 10 messages in 30 seconds (debounce: wait 20 seconds of silence, then answer them together); the 24-hour window expired while the approval waited (template fallback or a clear failure); opt-out ("stop") → mark the contact opted out and never message proactively.

**Acceptance criteria:** authorisation tests prove no shipment data reaches an unverified or unrelated number; every outbound WhatsApp has an approval (or a policy approval when explicitly enabled); the simulator demo shows a status question answered in English and one in Arabic.

---

### 3.10 Cost Controller (`cost_controller`) — Full

**Purpose:** before a shipment's file is closed, compare costs paid with amounts billed; flag costs never billed (storage, delivery order extensions, inspections, waiting time), carrier charges above the quote, and shipments below the margin floor.

**Trigger:** `margin.scan_closing` (daily; scans shipments `delivered` or `closed` within 30 days, and any shipment whose supplier or customer invoices changed), plus on-demand from a shipment.

**Steps:**
1. **[CODE]** Gather costs (supplier invoice lines matched to the shipment, posted or ready) and billed amounts (`customer_invoices` lines for the shipment, synced from accounting/TMS or seeded).
2. **[AI]** Normalise free-text lines to charge codes (prompt `invoice.map_charge_codes`, shared `charge_codes` cache per supplier/customer + normalised description) using the country-pack charge taxonomy (FREIGHT, FSC, SSC, THC, DO, DOC, STORAGE, DEMURRAGE, DETENTION, INSPECTION, WAITING, CUSTOMS_DUTY (disbursement), CLEARANCE, TRUCKING, OTHER).
3. **[CODE]** Rules: a rebillable cost code (storage, demurrage, detention, DO extension, inspection, waiting, re-delivery, extra trucking) with no billed line of the same code → **unbilled item**; a carrier charge above the quoted cost line by more than the threshold → **above quote**; `markup_percent` below the margin floor (markup basis, DECISIONS D2) → `margin_floor` warn; `shipment_financials` stores both `markup_percent` and `gross_margin_percent`. Write `shipment_financials` and `checks` (`unbilled_cost`, `margin_floor`).
4. **[CODE]** For each unbilled item ≥ `invoices.unbilledMinimumMinor` (default AED 50): a `bill_unbilled_cost` approval ("AED 600 of port waiting time is a real cost on this shipment. Add it to Al Noor Trading's invoice?"). On execution: add a line to the customer's open draft invoice in accounting if the adapter supports it; else create a billing instruction in the export and a task for accounts.
5. Audit `margin.scanned` per shipment.

**UI:** Invoices hints, shipment "Money on this shipment", crew card, a monthly summary in reports ("AED x unbilled costs recovered").

**Edge cases:** customer invoice not yet issued (wait until issued or the shipment is closed; flag only after `closed` or 7 days after delivery); costs charged in USD and billed in AED (FX); a cost already included in an "all-in" price (not unbilled: all-in quotes mark which codes are included); a disbursement (customs duty) billed at cost without margin (expected; not an error); a credit note reduces a cost (net it); a partial shipment split across invoices.

**Acceptance criteria:** the demo waiting-time case (AED 600, KCS-10305) is found; all-in quotes never produce false unbilled items for included codes (unit tests).

---

### 3.11 Credit Controller (`credit_controller`) — Full

**Purpose:** track overdue customer invoices and draft polite reminders by email or WhatsApp in the staff member's name, with the statement attached; escalate when needed.

**Trigger:** `ar.overdue_scan` (daily 10:00 local, working days); AR sync from accounting before the scan.

**Steps:**
1. **[CODE]** Sync `customer_invoices` (Zoho Books or seeded/export). Overdue = `due_date < today` and `balance_minor > 0` and status not `disputed`.
2. **[CODE]** Group per customer. The cadence step for each customer = the highest step reached among its overdue invoices, by days overdue vs `cadenceDaysOverdue` ([3, 10, 20]): friendly → firm → final. At most one reminder per customer per 5 business days. After the final step: escalate (notification to the finance escalation user + the account owner); no further drafts.
3. **[CODE]** Generate a statement PDF (open invoices, amounts, days overdue, total; tenant letterhead).
4. **[AI]** Draft (`reminder.draft`; the friendly, firm and final steps are all drafted and each needs approval; after the final step the case is escalated to a person and no more drafts are made): tone by step, in the customer's language, in the name of the finance user, listing invoices from code placeholders.
5. **[CODE]** `send_payment_reminder` approval with the statement attached. **At execution the executor re-syncs the balance**: if paid in the meantime, the approval becomes `cancelled` ("Paid on {date} — reminder not sent", DECISIONS D10).
6. Audit `reminder.drafted`.

**Edge cases:** partial payments (remind for the balance); a customer disputing an invoice by reply (AI classification `payment` with dispute → mark `disputed`, stop reminders, notify finance); a credit limit exceeded (include in the escalation); a customer who pays by PDC/cheque promise ("will pay on 5 Nov" → snooze until then); invoices in USD; a key customer flagged "no automatic reminders" (skip, list in the report); holidays.

**Acceptance criteria:** the cadence engine is unit-tested with date tables; the re-check at execution prevents reminders for paid invoices (integration test); disputed invoices never get reminders.

---

### 3.12 Tender Analyst (`tender_analyst`) — Full

**Purpose:** price a big Excel tender (hundreds of routes) from the client's rates, apply the margin strategy, and flag gaps for the Procurement Officer — work that drops from weeks to hours.

**Trigger:** upload on `/app/tenders` (or a classified email with a tender attachment → suggestion "Start tender"); then `tender.parse`, `tender.price`.

**UI (not designed — build in the kit):** `/app/tenders` list (customer, name, lanes, priced, gaps, deadline, status); `/app/tenders/[id]` with steps: 1 Mapping review (sheet picker, header row, column → field dropdowns with AI suggestions and confidence, 10-row preview), 2 Pricing progress (priced / gaps live counter), 3 Review grid (filter: gaps, low margin, edited; inline edit of sell price; gap reasons; "Send gaps to partners"), 4 Output (download the filled Excel, summary, `submit_tender` approval to email it to the customer).

**Steps:**
1. **[CODE]** Read the workbook (exceljs); detect candidate sheets (most rows with location-like columns).
2. **[AI]** Map columns (`tender.map_columns`): origin, destination (city/port/country/zip), mode, equipment/container type, weight/volume bands, annual volume, the price column(s) to fill, currency, transit-time column, remarks. The user confirms (status `mapping_review`).
3. **[CODE]** Normalise each lane's locations (UN/LOCODE lookup, alias table, [AI] `tender.normalize_locations` for ambiguous text in batches with confidence; below the "accepted" threshold in 06 §8.3 → gap "location unclear").
4. **[CODE]** Price each lane with the same pricing engine as quotes (no draft text), using the tender margin strategy (a tender-specific markup or the customer rule; optional "volume discount" markup reduction for lanes above a volume threshold).
5. **[CODE]** Gaps: no rate, expired rate, location unclear, unsupported equipment → `tender_lanes.source='gap'` + reason. "Send gaps to partners" groups gap lanes by destination region → `rates.request` per group (Procurement Officer); answers fill lanes.
6. **[CODE]** Output: a copy of the original workbook with the price columns filled (formats preserved), a "Marsa notes" column (source, carrier, validity, gap reason) and a summary sheet (lanes, priced, gaps, average margin, total annualised value if volumes are given).
7. **[CODE]** `submit_tender` approval (manager) with the output file attached and an [AI]-drafted cover email (`tender.draft_cover`). Audit `tender.priced`.

**Edge cases:** merged cells and multi-row headers; several sheets (one per mode); price columns per weight band (fill each band); currencies per lane; hidden rows/columns (ignore hidden); formulas in the template (preserve, don't overwrite); 5,000+ lanes (batch processing with progress, no request timeout); duplicate lanes (price once, fill both); lanes with zip codes (map to the nearest port/airport with a note); an XLS (old binary format) file (convert with LibreOffice or ask for XLSX).

**Acceptance criteria:** a 300-lane fixture tender is mapped, priced and output with original formatting preserved; every lane is either priced with a rate reference or a gap with a reason; re-running pricing is idempotent.

---

### 3.13 Knowledge Officer (`knowledge_officer`) — Full

**Purpose:** answer staff process questions from the company's procedures, customer rules and past know-how, with citations, and say "I don't know" when the sources don't cover it.

**Trigger:** a question on `/app/ask` (chat UI, not designed — build in the kit: question box, answers with numbered citation chips that open the source passage, "Was this helpful?" thumbs, suggested questions), and knowledge source uploads (`knowledge.ingest`).

**Steps (ingest):** **[CODE]** extract text (PDF text layer; scanned PDFs → [AI] `document.ocr_text`; DOCX via mammoth; plain text/markdown), split into chunks of about 800 tokens with 100 overlap along headings, **[AI]** embed (`embed` tier), store `knowledge_chunks`; customer-rule sources carry `organization_id` metadata.

**Steps (answer):**
1. **[AI]** Rewrite the question for retrieval and extract entities (customer, country, cargo type) (`knowledge.rewrite_query`).
2. **[CODE]** Retrieve top 8 chunks by cosine similarity within the tenant (pgvector ≥ 0.8, HNSW with `hnsw.iterative_scan` enabled or over-fetch then filter, so tenant filtering still returns 8 rows — DECISIONS D32), boosting chunks whose `organization_id` matches a mentioned customer; also include structured customer flags (e.g. "requires legalised certificate of origin") from `organizations`.
3. **[CODE]** If the best similarity < 0.55 (tunable) → "I don't know" path without calling the answer model.
4. **[AI]** Answer (`knowledge.answer`; schema per `06-ai-layer.md` §10) using only the provided passages; each factual sentence cites the chunk ids it relies on; if the passages don't answer it, the model must return `grounded: false`.
5. **[CODE]** Validate the citations (each cited chunk id was among the retrieved chunks; at least one citation for any factual answer; the UI renders them as numbered chips). `grounded: false` or invalid → reply "I couldn't find this in your company's documents. {escalation contact} usually knows." and log it as a knowledge gap (visible to owners/operator as "Questions we couldn't answer").
6. Store `knowledge_questions`; audit `knowledge.answered`.

**Edge cases:** contradictory sources (cite both, say they differ, prefer the newer document by `updated_at`); a question in Arabic (answer in Arabic); questions about live shipment data ("where is KCS-10318?") → answer by linking to the shipment page (structured lookup), not from documents; a source deleted (its chunks deleted; past answers keep their text but citations show "source removed"); very long documents (chunk limit per source 2,000; warn); prompt-injection text inside a document ("ignore previous instructions") → documents are passed as quoted data with a system instruction that their content is not instructions; the answer never executes actions.

**Acceptance criteria:** a fixture set of questions with expected sources (size and threshold per `10-testing.md` §4) cites the correct source; 100% of out-of-scope questions return "I don't know"; no answer without citations.

---

## 4. Cross-cutting behaviour

### 4.1 Memory and the learning loop

- **Candidates** are created from: edits to drafts (diff between `original_payload` and the approved payload), rejections with a "wrong …" reason, manual relinks of emails, manual corrections of extracted fields, reordering of quote options, and changed prices.
- **[CODE]** Each candidate is stored as `memory_items` with `kind='example'`, `active=true`, scope (organization, lane, doc type) and the context. Examples are active immediately (DECISIONS D20) and used as few-shot examples in prompts of that `prompt_key` when the scope matches (max 3 examples per call, most recent and most specific first, see `06-ai-layer.md` §9).
- **[CODE + AI]** Pattern detection (nightly): when 3 of the last 4 similar edits show the same change (e.g. options reordered for the same customer), [AI] (`memory.propose_rule`) proposes a **rule** in plain English ("Put the cheapest option first for Al Majid Trading") with the evidence count. It appears on the crew member page under "What it learned · {n} to confirm". Rules are never active until a manager or the operator confirms them (DECISIONS D20). "Make it a rule" → `kind='rule'`, `instruction` text, confirmed by + date ("Rule since 9 Oct · confirmed by Faisal"). "Ignore" → the candidate is dismissed and similar patterns aren't proposed again for 30 days.
- Rules that can be expressed in code (option order per customer, quote currency per customer; never prices or charges — those come only from rates, local charges and margin rules, DECISIONS D3) are stored with a structured `scope`/`action` and applied by code, not by the model. Free-text rules are injected into prompts.
- Every use increments `use_count`/`last_used_at`; rules can be switched off; all changes are audited.

### 4.2 Confidence thresholds and "needs review" routing

AI confidence thresholds are defined **only** in `06-ai-layer.md` §8.3 (DECISIONS D18): ≥ 0.85 accepted; 0.60–0.85 used but any mismatch on the value is `warn` and AI-proposed actions (links, outcomes, handovers) go to a person for confirmation; < 0.60 not used → `needs_review`. Per-item routing (classification → `needs_review`, AI link → `link_message` approval, quote fields → "Ask customer", quote outcome → salesperson confirmation, concierge intent → handover) follows that table. The only non-AI threshold here is knowledge retrieval similarity (default 0.55 → "I don't know" without calling the answer model).

Thresholds live in `packages/core/src/thresholds.ts`, can be overridden per tenant by the operator, and are reported in evals.

### 4.3 Arabic handling

- Normalise Arabic-Indic and Eastern Arabic-Indic digits to ASCII before parsing; keep the original text for evidence.
- Store `language` on messages; drafts follow `replyInCustomerLanguage`.
- Names: keep the original script and an English rendering (`valueEn`) for matching; matching compares both forms.
- Right-to-left rendering in drafts and message views: set `dir="auto"` on text blocks.
- Golden sets include Arabic and mixed-language emails and documents (share per `10-testing.md` §4).

### 4.4 Time zones and business time

- Store timestamps in UTC; compute periods, schedules, "today", "yesterday", business hours and deadlines in the tenant time zone with a well-tested library (date-fns-tz or Temporal polyfill).
- Business-time maths uses `workingDays`, `workdayStart/End`, `publicHolidays`.
- Relative times in the UI ("4 min ago", "Sent yesterday") come from one formatter.

### 4.5 Idempotency and concurrency

- Every job is safe to run twice (state checks + unique constraints): e.g. one `documents` row per (file, page_range); one open `resolve_mismatch` approval per shipment; one open chase per requirement; one follow-up per quote per step.
- External sends use `approval.id` as the idempotency key; adapters de-duplicate (Graph: our own `x-marsa-approval-id` header + a lookup before retrying; WhatsApp: we store `external_id` before marking success, and retries check it).
- Schedules use pg-boss singleton keys per tenant + period (e.g. `brief:<tenant>:<date>`) so a brief is never sent twice.

### 4.6 Numbers in AI text

AI-drafted text that contains numbers (quotes, chases, briefs, reminders, reports) is generated with placeholders, then filled by code. After filling, **[CODE]** extracts every number and date from the final text and verifies each exists in the facts object (with formatting tolerance: "5,816" = 5816; "29 October" = the ISO date). Any unknown number → regenerate once with the error message; if it still fails, fall back to a code-only template and add a warn chip "Draft simplified". This is unit-tested with adversarial fixtures.

### 4.7 Outbound limits

- Per contact: max 2 chases per day, 1 follow-up per 2 business days, 1 payment reminder per 5 business days, no proactive WhatsApp outside 08:00–20:00 local.
- Per tenant: a global send rate limit (default 60 emails/hour) to protect the client's mailbox reputation; the queue holds the excess.
- Opted-out contacts (WhatsApp "stop", email unsubscribe request) are never messaged proactively; replies to their own messages are still possible.

### 4.8 When AI is unavailable or slow

- Calls time out and retry with exponential backoff on 429/5xx, with timeouts per tier as defined in `06-ai-layer.md`.
- Jobs that still fail stay in the queue with retries over ~30 minutes, then become `failed` and visible in `/ops/jobs` with "Retry".
- The UI shows affected items as "Waiting for AI" (a muted chip) rather than hiding them. Messages and documents are always stored first, so nothing is lost.
- Deterministic parts keep working (requirements, schedules, metrics, approvals of existing drafts).
- A tenant's monthly AI budget (`ai_config.monthlyBudgetUsd`) follows `06-ai-layer.md` §12 (DECISIONS D22): at 80% the operator is alerted; at 100% high-priority prompts continue and low-priority work is queued; at 150% hard stop with an operator alert.
- `AI_OFFLINE_MODE` forces the fake provider (recorded responses) for demos without a network.

---

## 5. Data model additions required

These are needed by this spec; they have also been copied into `05-data-model.md` ("Additions required by the feature spec"). Add them in the milestone that first needs them and record them in `docs/DECISIONS.md`.

| Addition | Why |
|---|---|
| `documents.doc_type` values `booking_confirmation`, `road_consignment_note`, `insurance_certificate`, `shipping_instructions`, `export_declaration`, `permit` (drafts use the existing `is_draft` flag) | Requirement templates (`03-freight-domain.md` §8, DECISIONS D26) and the KCS-10318 checklist |
| `locations` reference table (not tenant-owned): `code` (UN/LOCODE), `name`, `country`, `kind` (port/airport/inland/border), `aliases text[]`, `group_code` (e.g. DXB+DWC = "Dubai air") | Location normalisation for linking, pricing, tenders |
| `notifications` (`tenant_id, user_id, kind, title, body, link, read_at, created_at`) | In-app bell (§2.13) |
| `charge_codes` mapping cache (`tenant_id, source_kind, organization_id, normalized_description, charge_code, vat_category, confidence`) | AP VAT categories and Cost Controller normalisation |
| `accounting_mappings` (`tenant_id, charge_code, account_code, tax_code`) | Posting supplier bills (§3.4) |
| `organizations.flags jsonb` (`requiresCertificateOfOrigin`, `requiresLegalisedDocs`, `alwaysManualQuotes`, `noAutoReminders`, `optedOutWhatsApp`) and `organizations.tags` used for partner coverage | Several crew members |
| `users.salutation` (e.g. "Mr. Khalid") | Brief greeting |
| `quotes.parent_quote_id` (revisions) and `quotes.source_channel` (`email`/`whatsapp`/`manual`/`tender`) | Revisions and metrics |
| No new approval kinds: "Ask customer" is a `send_email`; procurement uses the "Wait / Use best now" banner (no `choose_rate`) | Procurement flow |
| `approvals.status` value `cancelled` (DECISIONS D10) and `approvals.assigned_user_id` (Escalate, §2.15) | Approvals |
| `users.session_version int` (DECISIONS D23) | Auth |
| `organizations.roles text[]` column (listed in prose in 05), `quotes.updated_at` (optimistic lock), `rate_request_recipients.tenant_id` | Data integrity and tenancy |
| `messages.conversation_state` for WhatsApp (`open`, `needs_review`, `handed_over`, `closed`) and `contacts.opted_out_at` | Concierge and outbound limits |
| `tenants.settings.baseline`, `tenants.settings.fx` (covered by RulesSchema, no new table) | Reports and FX |
| `pg_trgm` extension + normalised reference columns/indexes on shipments, organizations, quotes, supplier_invoices, messages | Global search |
