# 08 · Design system ("Harbour dark")

Marsa's look is **calm, dark graphite with one orange accent**. It should feel like a quiet operations room: premium and trustworthy, never flashy. The users are owners, operations managers, pricing staff and accountants at Gulf freight forwarders. Many of them are on screens all day, and many approve things from their phone. Every design decision serves fast scanning and confident approving.

The source of truth is `design/css/marsa.css` (tokens + desktop components) and `design/css/marsa-mobile.css` (phone shell). The mockups in `design/screens/` show how the pieces combine.

---

## 1. Tokens

All tokens are CSS custom properties on `:root` in `marsa.css`. Never hard-code a colour that is not on this list. If a new shade seems necessary, it is almost always one of these at a different opacity.

### Colours

| Token | Value | Use |
|---|---|---|
| `--bg` | `#16171A` | Page background (body, app shell) |
| `--surface` | `#1E1F23` | Cards, nav pill bar, inputs on bg |
| `--surface-2` | `#25272C` | Rows inside cards, insets, fields, secondary buttons |
| `--surface-3` | `#2D2F35` | Hover on surface-2, muted chips, toggle track, selected segment |
| `--line` | `#2A2C31` | Card borders, dividers |
| `--line-2` | `#34373D` | Stronger borders (inputs, secondary buttons, avatar ring) |
| `--text` | `#F3F2EF` | Primary text |
| `--text-2` | `#D2D4D8` | Secondary text on dark surfaces, table cells |
| `--muted` | `#AEB1B8` | Descriptions, labels |
| `--faint` | `#9A9EA6` | Meta lines, timestamps, placeholders, table headers |
| `--accent` | `#F26B3A` | Primary buttons, fills, active dot, logo |
| `--accent-text` | `#FF8F63` | Accent-coloured text and links (higher contrast than `--accent` on dark) |
| `--accent-tint` | `#3A2418` | Background of accent chips, active pill, selected row |
| `--accent-line` | `#5E3523` | Border of selected/highlighted accent elements |
| `--on-accent` | `#1A0E08` | Text and icons on orange fills |
| `--warn` / `--warn-tint` | `#EBBE52` / `#342C17` | Mismatch, needs a check |
| `--crit` / `--crit-tint` | `#F4838A` / `#3B1F22` | Blocking, failed, missing |
| `--ok` / `--ok-tint` | `#6BD196` / `#1B2B22` | Passed, done, healthy |
| `--info` / `--info-tint` | `#93B6FF` / `#1D2539` | Neutral information (rare) |

Other fixed values in the mockups:

- `<mark>` highlight: `rgba(242,107,58,.24)` background, text `#FFE3D6`
- Accent glow (`.m-glow`, `.mm-card--glow`): radial gradient of `rgba(242,107,58,.26)` into `--surface`, from the top-left corner. Use it on **at most one card per screen**: the most important number or the item that needs action.
- Avatar gradient: `linear-gradient(145deg, #3A3D44, #2A2C31)`
- Text on tinted accent (e.g. the owner's WhatsApp bubble): `#FFE3D6` on `#3A2418`

### Radii

| Token | Value | Use |
|---|---|---|
| `--r-lg` | 20px | Cards |
| `--r-md` | 14px | Rows, insets |
| `--r-sm` | 10px | Small elements |
| — | 12px | Inputs, fields, tiles (40px), table row ends |
| — | 16px | Large tiles (52px), phone list items |
| — | 999px | Buttons, chips, pills, search, segmented controls |

### Shadow

`--shadow: 0 1px 0 rgba(255,255,255,.04) inset, 0 10px 30px -12px rgba(0,0,0,.55)` on cards. Primary buttons add an orange glow: `0 6px 18px -8px rgba(242,107,58,.7)` plus a top inner highlight. No other shadows.

### Spacing

The layout uses an informal 2/4-px scale. Common values:

- Desktop page padding `20px 28px 48px`; gap between page sections `24px`
- Card padding `22px` (`.m-pad`); phone card padding `16px`
- Row padding `14px 16px`; row gap `14px`
- Phone body padding `18px 16px 28px`; gap between phone sections `22px`
- Gaps inside groups: 6 / 8 / 10 / 12 / 16px

---

## 2. Typography

**Manrope** (400, 500, 600, 700, 800) for everything. **JetBrains Mono** (400, 500) only for identifiers where character-exact reading matters: container numbers, B/L numbers, raw email addresses in technical views, and anything in the operator console. Shipment refs (KCS-10318) and quote numbers (Q-1194) use Manrope with tabular numerals in normal screens. Load both fonts from Google Fonts (or self-host via `@fontsource`).

Body uses `-webkit-font-smoothing: antialiased`. All numbers that line up in columns or change live use `font-variant-numeric: tabular-nums` (`.m-num`).

| Role | Desktop | Phone |
|---|---|---|
| Page title (`.m-h1` / `.mm-h1`) | 32px / 600 / -0.025em | 27px / 650 / -0.03em, line-height 1.12 |
| Section title (`.m-h2` / `.mm-sectitle`) | 18px / 650 | 16.5px / 700 |
| Card title (`.m-h3`) | 14.5px / 700 | 14.5px / 700 |
| Hero number (Mission Control "571") | 60px / 600 / -0.035em | 50px |
| Stat value (`.m-stat-value` / `.mm-stat-value`) | 34px / 600 | 26px / 650 |
| Body / row title | 14–14.5px / 650 for titles | same |
| Description (`.m-desc`) | 13px, `--muted` | 12.5px |
| Meta (`.m-meta`) | 12px / 600, `--faint` | 11.5px / 700 |
| Eyebrow (`.m-eyebrow`) | 12.5px / 600, `--faint` | same |
| Field label (`.m-field-label`) | 11.5px / 700, uppercase, 0.05em | same |
| Chip | 12px / 700 | same |
| Landing hero h1 | 64px / 700 / -0.04em | about 40px |
| Landing section h2 | 42px / 650 / -0.03em | about 30px |

---

## 3. Component catalogue

Each kit class maps to one component in `packages/ui`. Components render the kit classes; they do not restyle them. Props below are proposals: keep them small and typed.

### App frame (desktop)

| Class | Component | Props / notes |
|---|---|---|
| `.m-page`, `.m-wrap` | `<AppPage>` | Page padding and the 1320px max-width column with a 24px gap |
| `.m-top` | `<TopBar>` | Brand, nav, tools; wraps on narrow desktop |
| `.m-brand`, `.m-logo` | `<Brand size="md\|sm">` | Orange circle with the two-wave mark, plus the "Marsa" wordmark. The SVG is in every mockup. |
| `.m-pillnav`, `.m-pill`, `.is-on` | `<PillNav items active>` | Mission Control, Approvals (count), Shipments, Quotes, Invoices, Crew, Reports. Active = accent tint + inset accent line. |
| `.m-count` | `<CountBadge n>` | Orange pill; hidden when 0 |
| `.m-tools`, `.m-search`, `.m-kbd` | `<GlobalSearch>` | Ctrl K / ⌘K opens command search (shipments, quotes, invoices, customers) |
| `.m-iconbtn` | `<IconButton label icon badge?>` | 42px circle; `aria-label` required; optional orange dot |
| `.m-avatar` | `<Avatar initials>` | Initials, 42px |
| `.m-crumbs` | `<Breadcrumbs items>` | On detail pages |

### Headings and text

| Class | Component | Notes |
|---|---|---|
| `.m-eyebrow` | `<Eyebrow>` | Date · company line above titles |
| `.m-h1`, `.m-h2`, `.m-h3`, `.m-sub` | `<H1> <H2> <H3> <Sub>` | Use real heading levels in order |
| `.m-num` | `<Num>` / `formatNumber()` | Tabular numerals |
| `.m-mono` | `<Mono>` | IDs, containers |
| `.m-sr` | `<VisuallyHidden>` | Screen-reader-only labels |
| `mark` | `<Evidence>` | Highlighted source words the AI used (email text, document text) |

### Surfaces

| Class | Component | Props |
|---|---|---|
| `.m-card` + `.m-pad` | `<Card padded glow?>` | `glow` adds `.m-glow` (one per screen max) |
| `.m-head` | `<CardHeader title action?>` | Title left, link/button right |
| `.m-inset` | `<Inset>` | Surface-2 block inside a card (e.g. draft reply) |
| `.m-divider` | `<Divider>` | `<hr>` |

### Actions

| Class | Component | Props |
|---|---|---|
| `.m-btn` + `--primary / --secondary / --ghost` + `--lg / --sm` | `<Button variant size loading? disabled? asChild?>` | Primary = one per area, the main decision ("Approve & send"). Secondary for "Review", "Edit". Ghost for low-emphasis actions. Loading shows a spinner and keeps the width. |
| `.m-seg` + `button.is-on` | `<Segmented options value onChange>` | Period pickers (Today / Week / Month), small filters |
| `.m-tabs`, `.m-tab`, `.is-on` | `<Tabs>` | Page-level tabs (crew member, settings sections) |
| `.m-toggle`, `.is-on` | `<Switch checked onChange label>` | Must be a real `button role="switch"` with `aria-checked` |

### Status

| Class | Component | Props |
|---|---|---|
| `.m-chip` + `--accent / --warn / --crit / --ok / --info / --muted`, child `<i>` dot | `<Chip tone dot?>` | See status semantics in section 6 |
| `.m-tile` + tones, `--lg` | `<IconTile tone size icon>` | 40px (52px large) rounded square holding a crew-role or object icon |
| `.m-dot` | `<Dot tone>` | 8px status dot |
| `.m-check` | `<CheckLine status text>` | Tick, warning or cross icon plus text (checks passed/failed) |

### Data display

| Class | Component | Props |
|---|---|---|
| `.m-stat`, `.m-stat-label`, `.m-stat-value`, `.m-delta-up/down` | `<Stat label value delta? note?>` | KPI tile. The delta shows its comparison ("+12% vs last Tuesday"). |
| `.m-track`, `.m-fill`, `--thin` | `<Progress value thin?>` | The striped track is the default; thin is plain |
| `.m-row`, `.m-row-main`, `.m-meta`, `.m-title`, `.m-desc`, `.is-on` | `<ListRow tile meta title desc actions selected?>` | Core pattern for approvals, activity, invoices |
| `.m-tablewrap`, `.m-table`, `.m-right` | `<DataTable columns rows>` | "Pill row" table: rows are surface-2 capsules with 6px spacing. First column bold. Horizontal scroll inside the wrapper, never the page. |
| `.m-fields`, `.m-field`, `.m-field-label`, `.m-field-value` | `<FieldGrid>` / `<Field label value tone?>` | Extracted values. Auto-fit grid, min 140px. |
| `.m-tl`, `.m-tl-item`, `.m-tl-dot` (`.is-done / .is-now`), `.m-tl-line` | `<Timeline items>` | Shipment timelines and crew activity. Last item has no line. |

### Forms

| Class | Component | Notes |
|---|---|---|
| `.m-label` | `<Label>` | Wraps label text plus control |
| `.m-input` | `<Input>` | 42px, focus ring `2px rgba(242,107,58,.55)` |
| `.m-suffix` | `<InputWithSuffix suffix>` | e.g. "%", "kg", "AED" |
| `.m-search` input | `<SearchInput>` | Pill search field |

Also needed but not in the kit: `<Select>`, `<Textarea>` (draft editing), `<FileDrop>` (rate sheets, documents), `<Dialog>`, `<Toast>` and `<Skeleton>`. Build them from the same tokens: surface-2 fields, line-2 borders, 12px radius, the same focus ring, and dialogs as `--surface` cards on a `rgba(0,0,0,.6)` backdrop.

### Phone shell (`marsa-mobile.css`)

| Class | Component | Props / notes |
|---|---|---|
| `.mm-screen` | `<MobileShell>` | 390px design width; in production it is fluid (100% wide, up to 767px) |
| `.mm-status` | (mockup only) | Do not render: it is the fake iOS status bar |
| `.mm-top`, `.mm-toptitle` (`strong` + `span`) | `<MobileTopBar title subtitle back? actions>` | Sticky with a blurred background. Top-level screens show the logo on the left; detail screens show a back button. |
| `.mm-ib`, `.mm-ib--plain`, `.mm-pip` | `<MobileIconButton>` | 40px; pip = orange notification dot |
| `.mm-avatar` | `<Avatar size="sm">` | 36px |
| `.mm-body` | `<MobileBody>` | Padding plus 22px section gap |
| `.mm-hello`, `.mm-h1`, `.mm-sub` | `<MobileHello>` | Greeting block on Home |
| `.mm-section`, `.mm-sechead`, `.mm-sectitle`, `.mm-seclink`, `.mm-label` | `<MobileSection title link?>` | |
| `.mm-card`, `.mm-card--glow` | `<Card variant="mobile">` | |
| `.mm-grid2`, `.mm-stat*` | `<StatGrid>` / `<Stat compact>` | 2-column KPI grid |
| `.mm-scroll`, `.mm-filter`, `.is-on` | `<FilterChips>` | Horizontal scroller that bleeds to the screen edges |
| `.mm-search` | `<SearchInput size="lg">` | 46px |
| `.mm-list`, `.mm-item` (`.is-on`), `.mm-item-main`, `.mm-item-top`, `.mm-meta`, `.mm-title`, `.mm-desc`, `.mm-amount`, `.mm-chevron` | `<MobileListItem>` | Tappable card row; whole item is a link |
| `.mm-actions` | `<MobileItemActions>` | Inline buttons inside an item (Review / Approve) |
| `.mm-group`, `.mm-cell*` | `<GroupedList>` / `<Cell title desc value chevron>` | Settings-style grouped list |
| `.mm-kv` | `<KeyValue label value>` | Detail rows |
| `.mm-seg` | `<Segmented fullWidth>` | |
| `.mm-actionbar` | `<StickyActionBar>` | Detail screens only; replaces the tab bar; buttons 48px tall |
| `.mm-tabbar`, `.mm-tabbtn`, `.is-on`, `.mm-badge` | `<TabBar>` | Home, Approvals (count), Shipments, Invoices, More |
| `.mm-home` | (mockup only) | Fake iOS home indicator. Do not render; use `env(safe-area-inset-bottom)` padding instead. |

### Landing page only

The landing mockups add a few page-local classes (`l-sec`, `l-eyebrow`, `l-h2`, `l-lead`, `l-crew`, `l-step`, `l-stepnum`, `l-faq`, `l-li`, and `lm-*` on phones). Implement them as a marketing-only CSS module in the web app's `(marketing)` route group, not in `packages/ui`.

---

## 4. Layout rules

### Desktop (768px and wider)

- One column, max width 1320px, centred. The top bar holds the brand, pill nav, search, notifications, settings and avatar.
- Content is made of cards on `--bg`. Grids use `repeat(auto-fit, minmax(…, 1fr))` so they reflow without breakpoints.
- Wide tables scroll horizontally inside their card; the page itself must never scroll sideways.
- Detail pages show breadcrumbs above the title, then a two-column body where it helps: evidence/content on the left, decision panel on the right (see Approvals and Document check).

### Phone (below 768px)

- The same routes render the phone layout. No separate mobile site.
- Top-level screens (Home, Approvals list, Shipments, Invoices, More, Quotes, Crew, Reports, Settings) have a top bar with the logo and the bottom tab bar: **Home · Approvals (count) · Shipments · Invoices · More**. Quotes, Crew, Reports and Settings highlight "More".
- Detail screens (approval detail, shipment detail, document check, crew member) show a back button in the top bar and a sticky action bar with the main decision, and **no tab bar**.
- Tables become stacked list items or grouped cells. Side-by-side panels stack: summary first, then evidence, then the decision.
- Apply `env(safe-area-inset-top/bottom)` padding to the sticky bars.
- Touch targets are at least 44px.

### Breakpoint

Use one breakpoint at **768px**. Between 768 and about 1100px the desktop layout must still work (the nav wraps and grids reflow). Test at 390, 768, 1024, 1280 and 1440.

---

## 5. Icons

Mockups use inline stroke icons: 24px viewBox, `stroke-width` 1.8 (2–2.6 for small marks), round caps, `fill="none"`, `currentColor`. In code use **lucide-react** with `strokeWidth={1.8}` at 16–22px. Suggested mapping:

| Crew role / concept | lucide icon |
|---|---|
| Operations Coordinator | `Inbox` |
| Documentation Officer | `FileText` |
| Shipment Controller | `Send` |
| Accounts Payable Officer | `Receipt` |
| Chief of Staff | `Briefcase` |
| Pricing Officer | `Tag` |
| Procurement Officer | `ArrowLeftRight` |
| Sales Coordinator | `Repeat` |
| Customer Service Officer | `MessageCircle` |
| Cost Controller | `DollarSign` / `Coins` |
| Credit Controller | `CalendarClock` |
| Tender Analyst | `Table` |
| Knowledge Officer | `BookOpen` |
| Warning / mismatch | `TriangleAlert` |
| Passed check | `Check` |
| Search, Bell, Settings | `Search`, `Bell`, `SlidersHorizontal` |
| Tabs: Home, Approvals, Shipments, Invoices, More | `Home`, `CircleCheck`, `Package`, `Receipt`, `Ellipsis` |

Keep one icon per crew role, used consistently everywhere: list rows, crew pages, activity, approvals. Store the mapping once in the crew catalogue (`packages/core`). Decorative icons get `aria-hidden="true"`.

---

## 6. Status and colour semantics

| Tone | Meaning | Examples |
|---|---|---|
| **accent** (orange) | The AI prepared something that waits for a person; the primary action; "AI did this" | "Quote awaiting approval", "drafted in 41 s", approve buttons, active nav |
| **warn** (amber) | A mismatch or something to check; not yet blocking | "Weight mismatch on B/L", "AED 3,120 flagged", "4 mismatches" |
| **crit** (rose) | Blocking, missing, failed, overdue | "Commercial invoice missing", "VAT check failed", AI call failed |
| **ok** (green) | Passed, done, healthy | "4 checks passed", "All 8 crew members working", posted |
| **info** (blue) | Neutral information; use rarely | "Synced", informational notes |
| **muted** | Inactive, not in package, archived, filters | "Not in your package", tool name pills |

Rules:

- Status is never shown by colour alone: every chip has text, and checks have an icon.
- Orange is reserved for action and AI. Do not use it for decoration.
- One primary (orange) button per decision area.

---

## 7. Formatting

| Thing | Format | Example |
|---|---|---|
| Money | Currency code, space, thousands separator, no decimals unless needed | `AED 5,816`, `USD 1,240.50` |
| Money in a column of one currency | Number only, currency in the header | `4,416` |
| Big numbers | Thousands separator | `3,412 tasks` |
| Weights | Thousands separator plus `kg`; mismatches show both values | `18,400 kg vs 18,040 kg` |
| Dimensions | `120×80×100 cm` | |
| Dates | Day + short month; add the weekday when it helps | `27 Oct`, `Thu 29 Oct`, `Tuesday, 27 October` |
| Times | 24h | `09:42`, `07:30` |
| Relative time | Short | `4 min ago`, `1 h ago` |
| Durations | Short | `41 s`, `12 min`, `3 h 20 min` |
| Percentages | Integer unless precision matters | `86%`, `14%` |
| Routes | Arrow → between places; city names, or IATA/UN codes in compact places | `Dubai → Frankfurt`, `DXB → FRA` |
| References | As issued, never re-formatted | `KCS-10318`, `Q-1194`, `INV-20931`, `MSKU 4821930` (mockups show 4821937, which fails the ISO 6346 check digit; use 4821930) |

Implement all formatting in shared helpers (`packages/core/format`) with unit tests. Never format inline in components. Default locale `en-AE`; the tenant's time zone (Asia/Dubai for the demo) is used for every displayed time.

---

## 8. Copy tone

- **Role titles, not features.** Say "Pricing Officer drafted a quote", not "the quote module generated output".
- **Crew members assist people; they never replace them.** Each role's description says what it assists: "assists your pricing team". Never use human first names for crew members.
- **Plain English.** Short sentences; explain freight terms in tooltips or helper text where a manager might not know them.
- **Specific.** "B/L says 18,400 kg, packing list 18,040 kg" beats "Discrepancy detected".
- **The human decides.** Use verbs like "Approve & send", "Send chase", "Mark as resolved". Never imply something was sent without approval.
- **No emoji, no exclamation marks, no hype words** ("magic", "revolutionary"). No gradient washes, glassy blobs, neon or other gimmicks. The single orange glow on one card is the only decoration.
- **Empty states** state the fact and the next step: "No approvals waiting. Your crew will post new drafts here."

---

## 9. Accessibility

- Colour contrast was checked for the text tokens on their surfaces. Do not put `--faint` text on `--surface-3`, and never use `--accent` (not `--accent-text`) for small text.
- Keyboard: every interactive element is focusable, with a visible focus ring (`outline: 2px solid rgba(242,107,58,.55); outline-offset: 2px`). Add this globally for `:focus-visible`.
- Icon-only buttons need an `aria-label`. Form fields need labels (visible, or `.m-sr`).
- Switches use `role="switch"` and `aria-checked`. Tabs use the tablist pattern. The active nav item gets `aria-current="page"`.
- Live-updating regions (activity feed, approval count) use `aria-live="polite"` sparingly.
- Phone touch targets are at least 44×44px.
- Respect `prefers-reduced-motion`: disable transitions and skeleton shimmer.

---

## 10. States the mockups do not show

Every data view needs these four states:

1. **Loading.** Skeleton blocks in `--surface-2` with the same shapes as the content (rows, stats). A subtle shimmer is allowed (off with reduced motion). Show it only after 150ms, so fast loads don't flash.
2. **Empty.** A short sentence plus the next step, inside the normal card. Optionally a muted icon tile. No illustrations.
3. **Error.** An inline message in the card with a crit-tone icon, what failed in plain words, and a "Try again" secondary button. The technical detail (trace id) goes in a small `--faint` line, so staff can send it to Marsa support.
4. **Partial / AI unsure.** When an extracted value has low confidence, show it in a warn-tone field with "Check this value", plus the evidence.

Other states:

- Disabled buttons: 50% opacity, `cursor: not-allowed`, plus a tooltip saying why.
- Toasts: bottom-right on desktop and above the tab bar on phones. `--surface` card with a tone icon. Auto-dismiss after 5s; errors stay until dismissed.
- Optimistic approve: show an instant "Approved, sending…" state, then "Sent 09:44" or an error with a retry.

---

## 11. Designing the undesigned screens

Use only existing components and tokens. The patterns to copy:

- **List screens** (tenders, customers): copy Shipments. Page head (eyebrow, H1, sub, primary action right), filter chips or segmented control, then a pill-row `DataTable` on desktop and `MobileListItem`s on phones.
- **Detail screens**: copy Shipment detail and Approvals. Breadcrumbs, a summary card, and a two-column body (evidence left, decision right), stacked on phones with a sticky action bar.
- **Knowledge Officer chat** (`/app/ask`): one column, max width about 760px. Questions as right-aligned accent-tint bubbles; answers as `--surface` cards with numbered source chips that open the source document or SOP. Input pinned at the bottom (pill input plus orange send button, like the WhatsApp brief).
- **Tender detail**: summary stats (lanes, priced, gaps) on top, a lanes `DataTable` with status chips (priced = ok, gap = warn, needs partner rate = accent), and actions "Request partner rates for gaps" and "Download priced file".
- **Login**: centred 400px card on `--bg` with the Brand, H1 "Sign in", email and password fields, a primary button, a divider and a secondary "Sign in with Microsoft" button. No background art.
- **Onboarding checklist** (Settings → Setup): a vertical `Timeline` of the onboarding steps (connect mailbox, upload rate sheets, set rules, golden test, training, go-live mode), each with a status chip and an action button.
- **Operator console** (`/ops`): the same kit, denser. Desktop only is fine. A different eyebrow ("Marsa operator") and a muted top-bar label make it obvious this is the internal console, not a client's app. Use JetBrains Mono for IDs, prompts and JSON. Main views:
  - Tenants
  - AI calls (table, then a detail view with prompt, input, output, tokens, cost and latency)
  - Jobs (queued, running, failed, with retry)
  - Errors
  - Evals (scores per prompt version)
  - Demo controls (reset demo, inject scenario emails, WhatsApp simulator)
