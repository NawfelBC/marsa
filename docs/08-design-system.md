# 08 · Design system

The design is in `design/screens/*.dc.html` (rendered into `design/reference/`), and `design/IMPLEMENTATION.md`
is its contract. This document is the working summary: tokens, type, shape, the components in `packages/ui`,
light and dark, and the rules every screen follows. Decision B169 records the change from the earlier look.

Five rules (design/screens/Foundations):

1. **The next action is always obvious.** Every screen opens with what needs a person, and one dark button to do it.
2. **Lines, not boxes.** Rows are divided by 1 px lines. A panel border only when content needs grouping.
3. **Say it once.** No duplicated titles, no KPI cards repeating what a tab count already says.
4. **Numbers line up.** Tabular figures, right-aligned money, units always shown.
5. **Evidence beside the decision.** The source text and the checks sit next to the draft, never on another page.

---

## 1. Tokens

All in `packages/ui/styles/marsa.css` on `:root[data-theme="light"]` and `:root[data-theme="dark"]`. Every
colour in the product comes from one of these; a test (`kit-css.test.ts`) fails on any literal colour outside
the token blocks.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#F6F6F4` | `#0F1012` | App background, sidebar |
| `--surface` | `#FFFFFF` | `#16171A` | Main panel, panels, inputs |
| `--subtle` | `#F8F8F6` | `#1A1B1E` | Row hover, evidence boxes |
| `--hover` | `#EDEDE9` | `#232428` | Active nav item, segmented track, avatar |
| `--line` | `#E8E7E3` | `#25262B` | Dividers, panel borders |
| `--line-2` | `#D9D8D3` | `#323339` | Input and secondary button borders |
| `--text` | `#18191B` | `#EDEDEB` | Primary text |
| `--text-2` | `#3E4045` | `#C9CACE` | Body text, table cells, status words |
| `--muted` | `#686B73` | `#8F929A` | Meta, labels, table headers |
| `--ink` / `--on-ink` | `#18191B` / `#FFFFFF` | `#EDEDEB` / `#121315` | Primary button |
| `--accent` | `#EE6A35` | `#F2753F` | Logo, count badges, "needs you" dots, progress |
| `--accent-text` | `#B9470F` | `#FF9466` | Links, accent text, focus ring |
| `--accent-tint` | `#FDF0E9` | `#2B1B13` | Accent badge background |
| `--crit` / `--crit-tint` | `#B42318` / `#FDEEEC` | `#F98A80` / `#2B1716` | Blocking problems |
| `--warn` / `--warn-tint` | `#B54708` / `#FEF0E6` | `#FF9C5B` / `#2B1A10` | Needs a check (amber-orange, never yellow) |
| `--ok` / `--ok-tint` | `#16794A` / `#EAF6EF` | `#5FD39A` / `#13251C` | Done, passed |
| `--info` / `--info-tint` | `#1F5BC4` / `#EDF3FE` | `#8FB4FF` / `#152034` | Waiting, neutral info |
| `--mark` | `#FCE1D2` | `#4A2A1A` | `<mark>` evidence highlight |
| `--shadow` | `0 1px 2px rgba(16,17,19,.05)` | `none` | Secondary buttons only |
| `--scrim` | `rgba(0,0,0,.45)` | `rgba(0,0,0,.6)` | Dialog and palette backdrop |
| `--pop` | `0 24px 64px -16px rgba(16,17,19,.35)` | `0 24px 64px -16px rgba(0,0,0,.7)` | Palette, menus, dialogs, toasts |
| `--on-accent`, `--knob` | `#1A0E08`, `#FFFFFF` | same | Count text on accent, switch knob |

The landing page adds its own tokens (hero gradient, grid lines, waves, glow, band, call to action) and
slightly different neutrals; they are copied from `design/screens/Landing.dc.html`.

## 2. Typography

- **Geist** (400, 500, 550, 600, 700) for everything; **Geist Mono** only for identifiers: container and B/L
  numbers, trace codes, prompt keys, job names, keyboard hints (`.mono`). Both self-hosted (`apps/web/app/fonts`).
- `.num` (tabular figures) on every number that lines up or changes.
- App scale: page title 20–24 / 600 / −0.02em (`.h1`); section title 14.5 / 600 (`.h2`); body and tables
  13.5–14; meta 12.5 `--muted` (`.meta`); table header 12 / 500 `--muted`; big metric 30 / 600 / −0.03em.
- Phone: body 15, titles 22–24, tab labels 11, meta 13.
- Operator console: one step denser (body 13, buttons 30 px, table rows 36 px), under `.ops`.
- Landing: h1 58 / 600 / −0.04em (40 on phones), h2 38 / 600 / −0.032em, lead 18.

## 3. Shape and spacing

- Radii: 6 px controls (buttons, inputs, nav items), 8 px panels, 10 px the main panel, 4 px badges, 9 px count
  badges; phone panels 12 px, phone buttons 10 px. No pill-shaped buttons.
- Heights: desktop buttons 32 (sm 28, lg 36), nav items 32, table rows 44–46, table header 34–36; phone touch
  targets at least 44, primary buttons 48.
- App shell: sidebar 236 px on `--bg`; the main panel is `--surface` with a 1 px `--line` border, 10 px radius
  and 8 px from the window edges; content padding 32 × 40 px (20–32 × 28–40 on denser pages).
- Structure comes from 1 px dividers and spacing. No card shadows: only `--shadow` on secondary buttons and
  `--pop` on overlays.

## 4. Components (`packages/ui`)

| Area | Components |
|---|---|
| Shells | `AppShell` (sidebar + main panel; `variant="ops"`), `SideNav`, `SideUser`, `DesktopOnly` / `MobileOnly`, `MobileShell`, `MobileTopBar`, `MobileBody`, `TabBar`, `StickyActionBar` |
| Logo | `Logo` (lockup, `bilingual`), `LogoMark`, `LogoTile`, `LogoAvatar` (§12) |
| Actions | `Button` (primary · secondary · ghost · danger; sm · md · lg; `href`; `disabledReason`), `IconButton` (label required), `Kbd`, `ConfirmButton`, `Menu` / `MenuLink` / `MenuButton`, `ThemeToggle` |
| Status | `StatusDot` (dot + neutral word; only `crit` colours the word), `Badge` (the one key status of a page header), `CountBadge` |
| Structure | `PageHeader`, `Section` (titled, count, action), `Panel`, `Divider`, `Stack`, `Cluster`, `Grid` |
| Data | `ListRow` (icon square, title, meta, age, one action), `IconTile`, `Avatar`, `DataTable` (hairline rows, right-aligned money, scroll in its box, sticky header option), `FactsStrip` / `Fact`, `KeyValue`, `ProgressSteps`, `Timeline`, `CheckList` / `CheckLine`, `Stat`, `Progress`, `Evidence`, `Num`, `Mono` |
| Controls | `Tabs` (view tabs with counts, or the tablist pattern), `Segmented`, `Switch`, `Select` (native control, kit list on fine pointers), `Label`, `Input`, `InputWithSuffix`, `Textarea`, `SearchField`, `Checkbox`, `FileDrop` |
| Overlays | `Dialog`, `PaletteDialog` (the ⌘K / Ctrl K command palette), `ToastProvider` / `useToast` |
| States | `EmptyState`, `ErrorState` (plain words, trace code, Retry), `Notice` (inline integration problem), `Skeleton`, `LoadingRows` |

Screens use these components and the classes in `marsa.css`; page-specific layout stays in the page.

## 5. Light and dark

- One preference for the whole product: the `marsa-theme` cookie and `users.theme`. The root layout reads the
  cookie on the server and renders `<html data-theme>`, so a page never flashes the other theme.
- Without a choice, the app, console, Outlook panel and sign-in open dark; the landing and legal pages open light.
- Switches: the sidebar foot (app and console), the Outlook panel header, the sign-in header, the landing
  header, phone More and phone Settings ("Appearance: Light / Dark"). A switch changes the page in place,
  sets the cookie, and saves the choice to the profile; every sign-in copies the saved choice to the cookie.
- Both themes meet WCAG AA: 4.5:1 for text, 3:1 for the focus ring and control borders.

## 6. Layout

- Each route renders the desktop layout from 768 px and the phone layout below, on the same URL (`/app/more`
  is the only phone-only route). Forms render once for both widths (the sidebar hides below 768 px).
- Desktop: the sidebar is sticky; pages scroll inside the window. Tables scroll sideways inside their own box;
  the page never does.
- Phone: 56 px top bar (logo and company on Home, search and the bell on top-level screens, back and a
  centred title on details), 84 px tab bar (Home, Approvals with its count, Shipments, Invoices, More), and a
  sticky action bar on detail screens instead of the tab bar.

## 7. Icons

`lucide-react` only, 1.7–1.8 stroke: 15–16 px on desktop, 19–21 px on phones. Sidebar: House (Home),
CircleCheck (Approvals), Inbox, Package (Shipments), Tag (Quotes), FileStack (Tenders), ReceiptText (Invoices),
Users (Customers), LayoutGrid (Crew), MessageCircleQuestion (Ask), ChartColumn (Reports), SlidersHorizontal
(Settings), CircleHelp (Help). Crew members keep their own icons (`CrewIcon`).

---

## 8. Formatting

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
| References | As issued, never re-formatted | `KCS-10318`, `Q-1194`, `INV-20931`, `MSKU 4821930`  |

Implement all formatting in shared helpers (`packages/core/format`) with unit tests. Never format inline in components. Default locale `en-AE`; the tenant's time zone (Asia/Dubai for the demo) is used for every displayed time.

---

## 9. Copy tone

- **Role titles, not features.** Say "Pricing Officer drafted a quote", not "the quote module generated output".
- **Crew members assist people; they never replace them.** Each role's description says what it assists: "assists your pricing team". Never use human first names for crew members.
- **Plain English.** Short sentences; explain freight terms in tooltips or helper text where a manager might not know them.
- **Specific.** "B/L says 18,400 kg, packing list 18,040 kg" beats "Discrepancy detected".
- **The human decides.** Use verbs like "Approve & send", "Send chase", "Mark as resolved". Never imply something was sent without approval.
- **No emoji, no exclamation marks, no hype words** ("magic", "revolutionary"). No gradient washes, glassy blobs, neon or other gimmicks. In the app nothing is decorative; only the landing page's hero, waves and call to action use gradients.
- **Empty states** state the fact and the next step: "No approvals waiting. Your crew will post new drafts here."

---

## 10. Accessibility

- Text tokens meet 4.5:1 on their surfaces in both themes; the focus ring (`--accent-text`) and input borders 3:1.
- Every interactive element is a real button or link with a visible focus ring; icon-only buttons have an
  `aria-label`; form fields have labels (visible, or `.sr-only`).
- Landmarks: the sidebar is a labelled `aside` with one `nav "Main"`; the phone tab bar is the phone's `nav "Main"`;
  the page body is the `main`. A skip link leads to it.
- Switches use `role="switch"` and `aria-checked`; tabs the tablist pattern or `aria-current` links; the
  current nav item `aria-current="page"`; counts are read as words ("7 waiting for you").
- Phone touch targets are at least 44×44 px. `prefers-reduced-motion` stops the skeleton pulse.

## 11. States

Every screen has the same three (design/screens/States): **empty** says what will appear and the one thing to
do; **loading** keeps the layout still with grey blocks; **errors** say what failed in plain words, give the
short trace code and offer Retry. Integration problems appear inline as a `Notice` where the work is affected.

## 12. Logo

The logo is **Breakwater**: a harbour seen from above. A thick curved sea wall wraps almost all the way
round, open at the lower right (the harbour entrance), with an orange dot (a ship) safe inside. "Marsa" means
harbour in Arabic. Components in `packages/ui/src/logo.tsx`; static files in `apps/web/public/brand/` and the
`apps/web/app/` icon files, all rendered by `pnpm brand:icons` (`scripts/brand/export-icons.mjs`).

- **Mark** (master, 48 × 48): wall `M28.45 36.22A13 13 0 1 1 37 24`, stroke 5, round caps; dot at the centre,
  r 4. The wall takes the text colour (`--text`, white on dark tiles); the dot is always `--accent`. No other
  colours, gradients or shadows.
- **Wordmark**: `marsa`, lowercase, Geist 600, letter-spacing −0.05em from 32 px, −0.04em below. In sentences
  the product is still "Marsa".
- **Lockup** (`Logo size`): mark at the font size, gap 0.27 × font size, vertically centred.
  **Bilingual** (`Logo bilingual`): then a 1 px `--line-2` divider 0.85 × font size tall and **مرسى** in IBM
  Plex Sans Arabic 600 at 0.85 × font size, gaps 0.27 × font size. Only on the marketing site, which loads
  the Arabic font (`apps/web/app/fonts-arabic.ts`); the app never downloads it.
- **Tile** (`LogoTile`): the mark at 2/3 on `--ink` (`--on-ink` wall), radius 0.23 × size; it inverts in the
  dark theme. **Avatar** (`LogoAvatar`): the tile as a circle, for chat.

| Place | Use |
|---|---|
| Company switcher (sidebar), phone Home top bar | `LogoTile` 24 / 26 before the company name |
| Ops sidebar | `Logo size={17}` + "Ops" in `--muted`, 500 |
| Sign-in pages, error and not-found pages | `Logo size={24}`; on a phone the sign-in pages show `Logo size={18}` |
| Marketing header / footer | `Logo size={20} bilingual` (English lockup on a phone) / `Logo size={18} bilingual` |
| WhatsApp simulator chat header | `LogoAvatar size={36}` |
| Outlook panel header | `LogoTile size={20}` + "Marsa" |
| Empty and loading screens | `LogoMark` in `--muted` (the dot stays orange) |

Rules: minimum sizes are 16 px for the mark, 14 px font size for the English lockup and 16 px for the
bilingual one; below 16 px use the favicon file, not the component. Keep clear space of at least the dot's
diameter around it. Never place it on photos or on `--accent` (an orange tile, white wall and `#18191B` dot,
is allowed only as an app-icon variant, never in the product UI). Never rotate the mark (the opening always
faces lower right), stretch or outline it, recolour the dot, close the gap in the wall, or set the wordmark in
another font or in title case.
