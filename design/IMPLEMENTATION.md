# Marsa design — implementation guide

This folder holds the approved redesign of Marsa: every app screen (desktop and phone), the operator console, the Outlook panel, the owner's WhatsApp brief, empty/loading/error states, the foundations sheet and the landing page. It replaced the earlier "Harbour dark" look, which has been removed from the repository (git history keeps it).

The redesign changes **presentation only**. Routes, server actions, data, permissions, crew pipelines, approvals and every rule in `CLAUDE.md` ("Rules that must never be broken") stay exactly as they are.

---

## 1. Files in this folder

```
design/
  IMPLEMENTATION.md      this guide (the contract)
  canvas.json            layout of the design canvas (ignore, except for titles)
  screens/*.dc.html      one file per screen — the visual source of truth
```

### How to read a `.dc.html` file

Each file is a self-contained HTML page written for a design-canvas runtime. Read it as plain HTML + CSS, with these conventions:

- `<helmet>…</helmet>` holds the page's `<link>` to Google Fonts and its `<style>`. **That CSS is the design spec**: tokens, class rules, sizes.
- Inline `style="…"` attributes are exact layout values (padding, gap, font-size, widths). Copy them into component props or CSS modules; do not round them.
- `<x-dc>` wraps the markup. `{{name}}` is a template hole filled by `renderVals()` in the `<script type="text/x-dc">` block at the bottom (for example `class="{{themeClass}}"` becomes `app dark` or `app light`).
- `<sc-if value="{{cond}}">` renders its children only when `cond` is truthy; `<sc-for list="{{items}}" as="item">` repeats its children.
- `data-props='{…}'` on the script tag declares the design's tweak defaults (all app screens: `"theme"` default `"dark"`; landing: default `"light"`) and `$preview` (the frame size: 1440 wide for desktop pages, 390×844 for phones, 380×900 for the Outlook panel).
- `<a href="Other.dc.html">` links show the navigation between screens; map them to routes using §3.
- `<script src="./support.js">` is the canvas runtime. It is not in this folder and is not needed.

Every desktop app screen repeats the same sidebar and the same CSS block; differences between files are page-specific additions at the end of the `<style>`.

---

## 2. Step 0 — build a reference renderer (do this first)

To work pixel-perfectly you need reference screenshots. Write `scripts/design-render.ts` (run with `pnpm design:render`) that, for every file in `design/screens/`, for both themes:

1. Loads the file in Playwright (Chromium is installed in the repo's e2e setup).
2. In the page: reads the `data-props` JSON; evaluates the `class Component extends DCLogic` script with a tiny shim (`class DCLogic { constructor(p){ this.props = p; this.state = {}; } setState(){} }`), passing the prop defaults with `theme` overridden to `light` / `dark`; calls `renderVals()`.
3. Walks the `<x-dc>` DOM: expands `<sc-for>`, keeps or drops `<sc-if>` branches, replaces `{{path}}` holes in text and attributes (drop attributes whose value is a function, e.g. `onClick`), moves `<helmet>` children into `<head>`, unwraps `<x-dc>`.
4. Takes a full-page screenshot at the `$preview` width (desktop 1440; phone 390 with `deviceScaleFactor: 2`) into `design/reference/<Name>.<theme>.png`.

Commit the renderer and the PNGs. Every later comparison uses them (§9).

---

## 3. Screen → route map

Desktop layout renders at ≥ 768 px; the phone layout (from the `Phone*` file) renders below 768 px on the **same route**. There are no separate mobile routes except `/app/more`.

| Design file(s) | Route(s) | Notes |
|---|---|---|
| `Main` · `PhoneHome` | `/app` | Home (was "Mission Control"). Greeting, one "Start reviewing" primary, Waiting for you, Shipments needing attention, Today metrics, Crew activity. |
| `Approvals` · `PhoneApprovals`, `PhoneApproval` | `/app/approvals`, `/app/approvals/[id]` | Desktop: header + team filter, queue column (340 px) + detail in one view. Phone: list, then detail with sticky action bar. |
| `Shipments` · `PhoneShipments` | `/app/shipments` | View tabs with counts replace the old KPI cards. |
| `ShipmentDetail` · `PhoneShipmentDetail` | `/app/shipments/[ref]` | "Next step" panel at the top, progress steps, tabs, documents, emails, right rail. Also restyle `/activity` and `/documents/[id]` sub-routes in the same system. |
| `DocumentCheck` · `PhoneDocumentCheck` | `/app/checks/[id]` | Comparison table with the mismatch row first. |
| `Quotes` · `PhoneQuotes` | `/app/quotes`, `/app/quotes/all`, `/app/quotes/checkins` | |
| `QuoteNew` | `/app/quotes/new` | |
| `QuoteDetail` | `/app/quotes/[id]` | |
| `Invoices` · `PhoneInvoices` | `/app/invoices`, `/app/invoices/all` | |
| `InvoiceDetail` · `PhoneInvoiceDetail` | `/app/invoices/[id]` | |
| `Customers` | `/app/customers` (and `/app/customers/new` in the same system) | |
| `CustomerDetail` | `/app/customers/[id]` | |
| `Crew` · `PhoneCrew` | `/app/crew` | |
| `CrewMember` · `PhoneCrewMember` | `/app/crew/[roleKey]` | |
| `Reports` · `PhoneReports` | `/app/reports`, `/app/reports/[period]` | |
| `Inbox` · `PhoneInbox` | `/app/inbox`, `/app/inbox/[id]` | |
| `Notifications` · `PhoneNotifications` | `/app/notifications` | |
| `SearchPalette` · `PhoneSearch` | global ⌘K / Ctrl K palette; `/app/search` | The palette is a component opened from the sidebar Search button and the shortcut; `/app/search` results page uses the same row styles. |
| `Settings` · `PhoneSettings` | `/app/settings/*` | The file shows Pricing rules. Apply the same layout (section list inside the main panel + form) to every section: profile, team, connections, rate-sheets, pricing, local-charges, approvals, invoices, email, documents, brief, crew, knowledge (+ `[id]`), data, audit. Locked auto-send switches stay off and locked (D7). |
| `Onboarding` | `/app/settings/setup` | |
| `Tenders`, `TenderDetail` | `/app/tenders`, `/app/tenders/[id]` | |
| `Ask` | `/app/ask` | |
| `PhoneMore` | `/app/more` | Phone only; holds the visible Light/Dark switch on phones. |
| `Login` · `PhoneLogin` | `/login` | Restyle `/login/forgot`, `/login/reset/[token]`, `/invite/[token]` with the same centred-card pattern. |
| `Ops` | `/ops` | Operator console has its own "Marsa Ops" sidebar. |
| `OpsTenants`, `OpsTenant` | `/ops/tenants`, `/ops/tenants/[id]` (+ `/new` in the same system) | |
| `OpsAiCalls`, `OpsAiCall` | `/ops/ai-calls`, `/ops/ai-calls/[id]` | |
| `OpsTraces` | `/ops/traces/[traceId]` | |
| `OpsJobs`, `OpsErrors`, `OpsEvals`, `OpsQuality`, `OpsAudit`, `OpsDemo` | `/ops/jobs` (+`[id]`), `/ops/errors` (+`[fingerprint]`), `/ops/evals` (+`[id]`), `/ops/quality`, `/ops/audit`, `/ops/demo` (+ `outbox`) | `/ops/requests` and `/ops/search`: same system, closest pattern. |
| `OwnerBrief` | `/demo/whatsapp`, `/ops/demo/whatsapp` | WhatsApp simulator. Generic chat UI, no WhatsApp branding. |
| `OutlookPanel` | `/addin/outlook` (+ `/sign-in`) | 380 px task pane. |
| `States` | every screen | Empty, loading (skeleton) and error (short message + trace code + Retry) states, plus inline integration errors. |
| `Foundations` | `/dev/kit` | Rebuild the kit page to show the tokens and components. |
| `Landing` | `/` | Marketing page with its own light/dark switch. `/privacy` and `/terms` use the landing header/footer. |

---

## 4. Tokens

Put these in `packages/ui/styles/marsa.css` as CSS custom properties under `:root[data-theme="light"]` and `:root[data-theme="dark"]`. These values are canonical; if a screen file disagrees, this table wins.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#F2F1EE` | `#0F1012` | App background, sidebar |
| `--surface` | `#FFFFFF` | `#16171A` | Main panel, panels, inputs |
| `--subtle` | `#F7F7F5` | `#1A1B1E` | Row hover, evidence boxes |
| `--hover` | `#ECEBE7` | `#232428` | Active nav item, segmented track, avatar |
| `--line` | `#E6E5E0` | `#25262B` | Dividers, panel borders |
| `--line-2` | `#D6D5CF` | `#323339` | Input and secondary button borders |
| `--text` | `#18191B` | `#EDEDEB` | Primary text |
| `--text-2` | `#3E4045` | `#C9CACE` | Body text, table cells, status words |
| `--muted` | `#64676F` | `#8F929A` | Meta, labels, table headers |
| `--ink` / `--on-ink` | `#18191B` / `#FFFFFF` | `#EDEDEB` / `#121315` | Primary button |
| `--accent` | `#EE6A35` | `#F2753F` | Logo, count badges, "needs you" dots, progress |
| `--accent-text` | `#B9470F` | `#FF9466` | Links, accent text |
| `--accent-tint` | `#FDEFE7` | `#2B1B13` | Accent badge background |
| `--crit` / `--crit-tint` | `#B42318` / `#FDECEA` | `#F98A80` / `#2B1716` | Blocking problems |
| `--warn` / `--warn-tint` | `#A9430A` / `#FDF0E6` | `#FF9C5B` / `#2B1A10` | Needs a check (amber-orange; **never yellow**) |
| `--ok` / `--ok-tint` | `#16794A` / `#E9F5EE` | `#5FD39A` / `#13251C` | Done, passed |
| `--info` / `--info-tint` | `#1F5BC4` / `#EBF2FD` | `#8FB4FF` / `#152034` | Waiting, neutral info |
| `--mark` | `#FBDCCA` | `#4A2A1A` | `<mark>` evidence highlight |
| `--shadow` | `0 1px 2px rgba(16,17,19,.05)` | `none` | Secondary buttons |
| `--card-shadow` | `0 1px 2px rgba(16,17,19,.04), 0 4px 12px -6px rgba(16,17,19,.08)` | `none` | Lift for panels, groups, home cards and the main panel (light only) |
| `--scrim` | `rgba(0,0,0,.45)` | `rgba(0,0,0,.6)` | Dialog / palette backdrop |
| `--pop` | `0 24px 64px -16px rgba(16,17,19,.35)` | `0 24px 64px -16px rgba(0,0,0,.7)` | Palette, menus, dialogs |

Count badge text on `--accent` is always `#1A0E08`.

**Landing page tokens** (`.lt` / `.dk` in `Landing.dc.html`) add: `--hero-a/--hero-b` (hero gradient), `--gridline`, `--wave`, `--wave-accent`, `--hairline`, `--glow/--glow2`, `--band`, `--cta-bg/--cta-line`, and slightly different neutrals (`--bg #FBFBFA` light, `#111214` dark). Copy them exactly from that file.

### Typography
- **Geist** (400, 500, 550, 600, 700) for everything; **Geist Mono** (400, 500) only for identifiers (container numbers, B/L numbers, trace codes, prompt keys, job names, kbd hints). Self-host both (OFL) with `next/font/local` in `apps/web/app/fonts/`, replacing Manrope and JetBrains Mono. Keep the system fallbacks shown in the files.
- `font-variant-numeric: tabular-nums` on every number that lines up or changes (`.num`).
- App scale: page title 20–24 / 600 / −0.02em; section title 14.5 / 600; body and table 13.5–14; meta 12.5 `--muted`; table header 12 / 500 `--muted`; big metric 30 / 600 / −0.03em. Phone: body 15, titles 22–24, tab labels 11. Landing: h1 58 / 600 / −0.04em (40 on phones), h2 38 / 600 / −0.032em, lead 18.

### Shape and spacing
- Radii: 6 px controls (buttons, inputs, nav items), 8 px panels, 10 px the main app panel, 4 px badges, 9 px count badges; phone panels 12 px, phone buttons 10 px. No pill-shaped buttons.
- Heights: desktop buttons 32 (sm 28), nav items 32, table rows 44–46, table header 34–36; phone touch targets ≥ 44, primary buttons 48.
- App shell: sidebar 236 px on `--bg`; main panel = `--surface`, 1 px `--line` border, 10 px radius, 8 px gap to the window edges; content padding 20–32 px × 28–40 px.
- Structure comes from 1 px dividers and spacing. Use a bordered panel only where content needs grouping. No card shadows (only `--shadow` on secondary buttons and `--pop` on overlays).

---

## 5. Components to (re)build in `packages/ui`

Replace the old `m-*` / `mm-*` kit with these components. Keep the public names where a component already exists (`Button`, `Tabs`, `Segmented`, `Switch`, `Select`, `Dialog`, `Toast`, `FileDrop`, states…) so screens migrate cleanly; update their styles and props.

- **AppShell** (desktop): sidebar with company switcher (logo tile + "Kanzara Cargo"), notifications bell with unread dot, Search button (⌘K), nav groups (Home, Approvals with count, Inbox · Work: Shipments with count, Quotes, Invoices, Customers · Your crew: Crew with "N working", Reports), footer (Settings, Help, user row with name, role and the **theme switch**). Active item: `--hover` background, weight 550.
- **OpsShell**: the "Marsa Ops" sidebar from `Ops.dc.html`.
- **MobileShell**: 56 px top bar, 84 px tab bar (Home, Approvals with count, Shipments, Invoices, More), sticky action bar on detail screens, back button. No fake status bar.
- **Button** (primary = ink, secondary, ghost; sizes sm/md/lg; phone 48 px), **IconButton** (aria-label required), **Kbd**.
- **StatusDot** (`.st`): coloured 6 px dot + **neutral** `--text-2` word for warn/ok/info/muted/accent tones; only `crit` keeps red text. **Badge** (tinted, 4 px radius) — reserve for the one key status in a page header.
- **CountBadge**, **Panel**, **Divider**, **ListRow** (icon square, title, meta, right-aligned age and one action), **DataTable** (hairline rows, sticky header option, right-aligned money, horizontal scroll inside its box), **ViewTabs** (underline tabs with counts), **Segmented**, **FilterButton** (dashed until set), **SearchField**, **FactsStrip** (`.facts` grid with 1 px gaps), **KeyValue** (`.kv`), **ProgressSteps** (`.steps`), **Timeline** (`.tl`), **Evidence** (`<mark>`), **CheckList** (green ticks), **CommandPalette**, **Skeleton**, **EmptyState**, **ErrorState** (with trace code), **ThemeToggle**.
- Icons: keep `lucide-react`. The designs draw lucide-style 1.7–1.8 stroke icons at 15–16 px (desktop) and 19–21 px (phone); map each to the matching lucide icon (House, CircleCheck, Inbox, Package, Tag, ReceiptText, Users, LayoutGrid, ChartColumn, SlidersHorizontal, CircleHelp, Search, Bell, Sun, Moon, ChevronRight, ChevronDown, Send, FileText, TriangleAlert, Check, X, Clock, Mail, ExternalLink, Plus, Download, Ellipsis, MessageCircle, Pencil…).

---

## 6. Light / dark mode

- One preference for the whole product, stored in a cookie (`marsa-theme=light|dark`) and in the signed-in user's profile when available. Read it in the root layout on the server and set `<html data-theme>` so there is **no flash** on load.
- With no stored preference, every page defaults to **dark**, the landing page included (DECISIONS, 2026-10-30).
- Switches: desktop app sidebar footer (sun/moon icon next to the user), ops sidebar footer, Outlook panel header, login header, landing page header (next to Sign in), phone More screen and phone Settings ("Appearance: Light / Dark" segmented control). Changing it updates the cookie and the page immediately, without a reload.
- Both themes must pass WCAG AA contrast (4.5:1 for text). Every colour comes from a token.

---

## 7. Content and data rules

- **No hard-coded demo data in UI code** (CLAUDE.md rule 6). Every name, number and date in the designs comes from the demo seed (`docs/09-demo.md`) or live data. The demo company is **Kanzara Cargo Services** (`kanzaracargo.ae`); Faisal Rahman is **Operations Manager** (not owner); the owner who receives the WhatsApp brief is **Mr. Khalid**. If a design file still shows another value, the seed wins.
- Values shown as `[n]`, `[AED]`, `[date]`, `[id]`, `[ms]`, `[traceId]` are placeholders: render the real value; if the data does not exist yet, leave that element out rather than inventing it.
- Some content in the designs is **illustrative only**: the error groups and messages in `OpsErrors`, the span bar lengths in `OpsTraces`, the settings JSON in `OpsTenant`, one WhatsApp chat in `Inbox`, the "AI service busy" notice in `States`, the supplier correction email in `InvoiceDetail`, and the notification list. Implement the layout with real data.
- A design may show information the backend does not have yet (for example a field on a list). Wire it if the data exists. If not, omit it, and list it under "Needs Nawfel" in `docs/PROGRESS.md` with what would be needed. Do not add business logic or AI behaviour to fill a design gap without recording a decision.
- Keep every existing feature reachable. If the old UI has an action the new design does not show, place it where the design's pattern suggests (header actions, row menu, settings section) and note it in `docs/PROGRESS.md`.

**Logo.** The mockups still draw the old two-wave mark; it is replaced everywhere by the Breakwater logo.
Its geometry, sizes, placements and rules are in `docs/08-design-system.md` §12 and win over the mockups.

---

## 8. Rules that do not change

All of `CLAUDE.md` still applies: approvals, `internalNotify`, numbers from `packages/core`, tenant scoping, `callAi()`, adapters, secrets, the "do not build" list. Two style rules are updated by this redesign. Record both in `docs/DECISIONS.md` as one new decision, "The redesign replaces Harbour dark":
- The kit is now `marsa.css` + the components in `packages/ui` (still plain CSS; still no Tailwind and no other UI library).
- Decorative gradients are allowed only where the landing page uses them (hero grid/glow, waves, call-to-action), and nowhere in the app.

Update `CLAUDE.md` rule 9, `docs/08-design-system.md` (rewrite it from §4–§6 of this guide) and `design/README.md`. Delete the old Harbour design files, the old `m-*` / `mm-*` kit and every transitional bridge: at the end the code reads as if there had never been another design, with no "v2" naming anywhere.

---

## 9. How to work

Work on a branch `redesign-v2`, in this order, committing after every coherent step and keeping every check green:

1. **R0 Foundations.** Reference renderer and PNGs (§2); Geist fonts; `marsa.css` tokens; theme cookie + `data-theme` + no-flash; ThemeToggle; rebuild `/dev/kit` to match `Foundations`.
2. **R1 Shells.** AppShell, MobileShell, OpsShell, CommandPalette (⌘K / Ctrl K, keyboard navigation, recent items, grouped results), notifications entry.
3. **R2 Core components.** Everything in §5, with unit tests. Remove the old `m-*` classes only after the last screen moves.
4. **R3 Daily work.** Home, Approvals (+ detail), Shipments, Shipment detail (+ sub-routes), Document check — desktop and phone.
5. **R4 Everything else in the app.** Quotes, Invoices, Customers, Crew, Reports, Inbox, Notifications, Search, Settings (all sections), Setup, Tenders, Ask, More, Login family, Outlook panel, WhatsApp simulator, all empty/loading/error states.
6. **R5 Operator console.** All `/ops` routes.
7. **R6 Landing page.** `/`, `/privacy`, `/terms`, with its own theme switch and the hero background.
8. **R7 QA.** See below, then write the verification report in `docs/PROGRESS.md`.

For every screen, at **1440 and 390 widths in both themes**:
- Take Playwright screenshots of the real route (demo tenant, anchor date `2026-10-27`) and compare them with `design/reference/` using pixelmatch.
- Fix differences in spacing, sizes, colours, alignment and typography until only data-driven differences remain. Record each screen's remaining diff and why it remains.
- Check keyboard navigation and focus rings, real buttons and links, aria-labels on icon buttons, and AA contrast.
- Update the Playwright specs in `apps/web/e2e/` that assert old classes or copy. Never weaken an assertion just to make it pass.

Run `pnpm lint typecheck test test:integration build e2e` and `pnpm demo:check` at the end of each stage. Then spawn an independent reviewer subagent with this guide and the diff, and fix what it finds.

**Definition of done:** every route in §3 matches its design at both widths in both themes, and the theme switch works everywhere without a flash. All checks are green, and the 20-minute demo in `docs/09-demo.md` runs end to end on the new UI. `docs/PROGRESS.md` ends with an honest report listing every remaining difference and every "Needs Nawfel" item.
