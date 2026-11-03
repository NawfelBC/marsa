# Marsa UI audit (before the polish pass)

Date: 2026-11-03. Commit audited: `47c51cee` (main). Scope: the signed-in app (`/app/**`), sign-in pages
(`/login`, `/login/forgot`, `/login/reset/*`, `/invite/*`), error pages, and, at lower priority, the operator
console (`/ops/**`) and the Outlook add-in pane. The public landing page was not audited.

## How this was done

- **Server:** the production build (`next start`, port 3300) on its own seeded database `marsa_uiaudit`
  (the canonical demo seed, fake data only), plus an empty company, "Empty Freight LLC", for empty states.
- **Accounts:** Faisal (manager), Khalid (owner) for owner-only pages, and the operator for `/ops`.
- **Captures:** `ui-audit/scripts/run-all.sh` runs these and writes everything to `ui-audit/before/`:
  - every route at 1440, 1280, 768 and 390 in the default theme (dark), and at 1440 and 390 in light;
  - 22 empty-company pages;
  - 29 interaction states at 1440 and 390 (validation, wrong password, menus, palette, focus, hover, slow
    navigation, 404, error page) in `before/states/`.
  - All captures use reduced motion. The first run did not, and two "defects" turned out to be entrance
    animations caught mid-frame (see "Claims checked and rejected").
- **Measurement:** `capture.ts` also records DOM measurements per page: the size and position of every
  heading, button and field, font sizes, overflow, tap targets under 24 px, unlabelled controls and text
  contrast. `analyse.py` writes the cross-page tables to `before/analysis.txt`. Numbers quoted below come
  from it.
- **Visual review:** four independent reviewers covered daily work, sales and crew, settings, and sign-in,
  empty states and ops. I checked their claims against the code and the measurements before keeping them.
  Each finding is tagged with its evidence:
  - **M**: measured;
  - **C**: confirmed in code;
  - **V**: seen in screenshots by a reviewer, not re-measured.

### Baseline checks (before any change)

| Check               | Result |
| ------------------- | ------ |
| `pnpm format:check` | pass   |
| `pnpm lint`         | pass   |
| `pnpm typecheck`    | pass   |
| `pnpm test`         | pass   |
| `pnpm build`        | pass   |

The last four were served from turbo's cache for this commit, which means they had passed on these exact
inputs. `test:integration` and `e2e` were not run for the baseline. They will be run on the pages touched.
Note that `apps/web/e2e/home-design.spec.ts` pixel-compares Home against `design/reference`, so any visual
change to Home must keep that test green or the reference must be updated (see decision D1).

### Things that are already good

- Every form field and icon button has an accessible name: 0 unlabelled controls on every page (M).
- Text contrast is measured on every page at 1440:
  - In the default dark theme, nothing falls below 4.5:1 (3:1 for large text).
  - In light, there is one failure: accent-coloured `.lnk` trace links on `/ops` at 4.43:1 (M).
- Submit buttons show a pending state (`loading`) in about 30 forms (C).
- Copy is mostly plain English, and the 404, error, expired-link and invite pages explain the next step.
- A large share of the app already shares one kit (`packages/ui`): buttons, panels, tabs, filters, badges.

## Severity

- **High:** confuses a new user, breaks the layout, or is a very visible inconsistency on a main page.
- **Med:** noticeable polish issue.
- **Low:** minor.

---

## 1. Systemic problems (root causes)

Most per-page problems trace back to these. Fixing them in the kit fixes many pages at once.

| ID  | Sev  | Problem                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Evidence |
| --- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| S1  | High | **No spacing, type, radius or control-height tokens.** `marsa.css` has colour and shadow tokens only. Other values are hard-coded: about 1,218 px paddings, margins and gaps, 575 font sizes, 205 radii, 284 font weights and 307 heights.                                                                                                                                                                                                                                                    | M/C      |
| S2  | High | **Six different page-header structures, and the shared `PageHeader` is used on 1 of about 40 app pages.** Pages hand-write `<h1>` with 6 variants (`h1`, `h1 sm`, `h1 detail-title`, `h1 sd-title`, `ap-title-m`, `mp-title`). At 1440 the title takes 9 sizes (15, 17, 18, 20, 22, 24, 26, 28 and 34 px), starts at 10 different x positions (265 to 424 px) and has its top anywhere from 29 to 88 px. Moving between pages makes the title jump.                                           | M/C      |
| S3  | High | **Twelve `main-panel` modifiers, each with its own padding and gap.** The modifiers are `tight`, `sd`, `flush`, `crew`, `reports`, `results`, `home`, `map`, `live`, `set`, `fit` and the default. The padding comes in 6 variants (0, 20/32, 24/32, 28/40, 32/40 and 52/64), so the content edge moves by up to 36 px between pages.                                                                                                                                                         | M/C      |
| S4  | High | **The type scale is out of control.** The app has about 21 font sizes (10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 14.5, 15, 16, 17, 18, 20, 22, 24, 26, 28, 30, 34 and 56) and 5 weights (400, 500, 550, 600, 700), which make about 50 size/weight pairs. Section headings (h2) alone use 12.5, 13.5, 14.5, 15, 16, 18 and 20 px for the same role.                                                                                                                                             | M        |
| S5  | High | **Button heights for the same role are 24, 26, 28, 30, 32, 34 and 36 px.** The cause is the kit sizes (`btn-sm` 28, default 32, `btn-lg` 36) plus one-off buttons: filter pills 30/28, segmented options 24, the ops `btn-sm` at 26 and the date-picker buttons at 28. Fields are 32 or 34 px, and selects 28 or 34 px.                                                                                                                                                                       | M        |
| S6  | High | **Secondary and destructive actions often look like plain text.** In one header row there can be four styles: text with an icon, plain text, outlined and filled. Examples are approval detail, check detail and invoice detail. Risky actions ("Reject" in the reject dialog, "Post anyway", "Deactivate", "Remove") use neutral or ghost styles. The kit has a `danger` variant, but it is used only on `/ops/tenants/[id]` and `/dev/kit`.                                                 | V/C      |
| S7  | High | **No loading feedback during navigation.** There is no `loading.tsx` anywhere. On a slow network, after clicking Shipments the old page stays fully visible and only the sidebar highlight changes, so users click again.                                                                                                                                                                                                                                                                     | M/C/V    |
| S8  | Med  | **One colour does three jobs.** Accent orange is used for links, for the "needs you" or warning status (the `--warn` orange is a near neighbour), for the focus ring and for unread badges. Links and warnings therefore look alike. The status colour per state also differs between pages. For example, "missing" is red on Customers but grey on desktop Invoices and red on phone Invoices, and blue means "sent", "awaiting approval", "booking confirmed" and, on inbox detail, a link. | V        |
| S9  | Med  | **Small tap targets on phones.** Many inline text links (`.lnk`) are 17 to 20 px tall, for example "Review →", "All quotes", "See all", "Open" and "All rules". Toggle switches are 36×20 px. In the ops console the top search field is 20 px tall.                                                                                                                                                                                                                                          | M        |
| S10 | Med  | **Tables cut off on phones and tablets with no cue.** Content is clipped at 390 and/or 768 on these pages: Connections, Settings › Crew, Team, Documents, Invoices and VAT, Local charges, the Shipments list (768), the Invoices list (768), Crew (768) and the ops tables. On Team and Settings › Crew the Edit, Deactivate and Open actions are off-screen on a phone.                                                                                                                     | V        |
| S11 | Med  | **Empty states are not consistent.** Some have an icon, a title, a sentence and an action; others are a bare line. Wording differs for the same step ("Connect a mailbox", "Connect inbox", "Connections"). List pages keep their full table header, tabs with 0 counts and the pager under the empty message. Several empty pages have no next step at all: Quotes, Customers, Inbox, Approvals and Invoices.                                                                                | V        |
| S12 | Med  | **Form validation is inconsistent.** New customer and New quote rely on the browser's native "Please fill out this field" bubble, which covers the next label and has the OS look (no `noValidate`). Sign-in uses a banner above the form, which pushes the form down and is far from the field at fault, and no field is marked invalid. New shipment and Team invite use inline red text that shifts the layout.                                                                            | C/V      |
| S13 | Med  | **Content width is not consistent.** List pages are full-bleed. Other widths in use: Settings sub-pages are capped at about 780 px and left-aligned, the Settings index at 480 px, search at 900 px, the New customer form at 640 px left-aligned, and Notifications is an 820 px column centred at x424, the only centred page.                                                                                                                                                              | M/V      |
| S14 | Low  | **Two shells.** The ops console uses an 18 px title at x245 and 18/24 padding. The app uses 20 to 24 px titles and its own paddings.                                                                                                                                                                                                                                                                                                                                                          | M        |
| S15 | Low  | **Focus ring shapes differ.** It is rounded and thick in the sidebar and square on tabs, and on the Shipments "Active" tab it is clipped at the top and left.                                                                                                                                                                                                                                                                                                                                 | V        |

## 2. Page by page

Items already covered by a systemic ID are only listed when the page adds something specific.

### Sign-in (`/login`, forgot, reset, invite)

- [High] The error banner ("Enter a valid email address.", wrong password) appears above the form and pushes it down. The field at fault is not marked. Fix: show the error under the field with an invalid style and `aria-invalid`, and keep the banner only for server errors (S12). — C/V
- [Med] The form floats in a large empty page with no surface around it. Give it the standard panel and fixed top offset. The title also lands at a different height on login, forgot and reset (y282 / y365 / y345), because each is centred vertically. — V
- [Med] "Forgot password?" and the footer links are small tap targets. The footer text is low-contrast grey. — V
- [Med] Forgot, submitted: the only option is "Back to sign in". There is no "Use another email". — V (copy and link only)
- [Low] The reset and invite pages for a bad link use a red error box that repeats the heading. A neutral notice is enough. The invite page has no primary button, while the reset page does. — V
- Kept: the phone subtitle differs from the desktop one on purpose (`phoneSub`, from the design). It is listed in D4.

### Home (`/app`)

- [High] The title is 34 px at x301 with 52/64 padding, against 20 to 24 px at x265 to x277 everywhere else (S2, S3). Home is the signature screen and is pixel-tested against the design (D1). — M
- [Med] There is a large gap between each card's title and its figure. The card titles are not on the same baseline as the arrows. — V
- [Med] The "Shipments" and "Watch live →" links are 20 px tall on phone (S9). — M
- [High, empty company] Home is almost blank: one "Connect a mailbox" card and nothing else. It does not link to the Getting started checklist that exists in Settings › Setup. — V

### Approvals (list, detail, replay, reject dialog)

- [High] The detail action row mixes styles: "Reject" and "Ask customer" look like plain text, "Edit draft" is outlined and "Approve & send" is filled (S6). The `A` keyboard hint inside the primary button means nothing to a new user. — V
- [High] The "Original request" card has a 2 px orange border, heavier than any other card on the page, and it competes with the primary action. — V
- [Med] The reject dialog's confirm button is styled like Approve, not as a destructive action (S6). — V
- [Med] Replay: the title is 22 px at y88. There are large empty areas under short columns, and the page has two ways back (a button and a breadcrumb). — M/V
- [Med] At 768 the list stacks above the detail, and a keyboard-hint strip ("J K move…") shows on a touch layout. — V
- [Med, empty company] There are two empty blocks side by side ("Nothing here" without an icon, "All caught up" with one). For a brand-new account "All caught up" is misleading. — V

### Inbox (list, detail)

- [High] List rows vary from about 90 to 140 px tall because of stacked chips in three styles: grey, bordered and orange filled. The chips differ from the Approvals rows. — V
- [Med] Detail: three button styles in one row. The filled (primary) one is the less important action. "Quote awaiting approval" is the only blue link in the app (S8). — V
- [Med] The filter options differ by width: "Linked / Unlinked" on desktop, "Emails / WhatsApp" on phone. The phone tabs are cut off on the right. — V
- [Med, empty company] The empty state sits in a narrow left column next to a large blank right pane. — V

### Shipments (list, new, detail, activity, document, check, X-ray)

- [High] At 390 the list tab strip is cut off with no scroll cue. At 768 the table loses the Documents and Status columns with no cue (S10). — V
- [Med] The list title has its subtitle inline next to it, while other pages put the subtitle below the title (S2). — V
- [Med] Filter pills are dashed with no chevron, so they look like placeholders. The same pattern is on Quotes, Invoices and Customers. — V
- [Med] New shipment:
  - the primary button sits in a side card, away from the last field;
  - "Origin code" comes before "Origin", which is jargon-first;
  - the placeholders look like filled or disabled values;
  - errors shift the layout (S12).
    — V
- [Med] Detail: the 6-step progress bar uses 11 px labels. Section-header hints come in three different greys. — V
- [Med] Document page: the only action is "Mark not needed". There is no visible way to chase or upload, and the heading "Missing" repeats the status. — V (presentation only: the page has no other action to surface; listed in D3)
- [Med] Activity: the page title "All activity" differs from the tab name "Activity". — V
- [High] X-ray scrolls horizontally at 1280 (the document canvas is wider than the panel) and at 390 (the
  sticky "Send correction request" bar is 6 px too wide). — M
- [Med] Check detail: four button styles in one header row (S6). The same action has three names: "Mark B/L as correct", "B/L is correct" and "Not a mismatch". — V
- [Low] The breadcrumb and title y position differ between the detail, activity and document pages. — M

### Map, Live

- [High] The Map title is 17 px in a floating card, the smallest page title in the app (S2). The legend, list and detail cards overlap the map labels. — M/V
- [Med] Live: idle crew cards ("No task yet today") are as tall as active ones. "Review →" links are small (S9). Duplicate initials such as "PO" (Pricing and Procurement Officer) and "SC" make the avatars ambiguous. — V
- [Med] Live at 390: the "Chief of Staff" card title wraps one word per line, and the stat grid leaves one orphan tile. — V
- [Low] Live at 768: "Waiting for you" drops to the bottom, about 2,000 px down. — V

### Quotes (list, all, check-ins, new, detail)

- [Med] The list title row mixes a 20 px h1 with an inline grey stats sentence, and the right rail repeats the stats. The rail's top (y130) does not line up with the table's top (y124). — M/V
- [Med] Check-ins: the title is 24 px at x277 with an empty band above it (S2). It is the only app page using the shared `PageHeader`. — M/C
- [Med] New quote for a role that cannot create: a bare "Only the owner, management or sales can request a quote" with no way back and no hint of who to ask. The check-ins footnote ("Only the owner… can send or dismiss") has no action either. — V
- [Med] New quote: native validation bubbles (S12), and the "Mode" control has no default. — C/V
- [Med] Detail: section headings are 16 px while "Next step" is a small orange caption. Number columns have no currency except the last row. "recommended" is tiny grey text on desktop but an orange pill on phone. — V
- [Low] Check-ins: the Arabic draft's bidi rendering garbles "Shanghai → Jebel Ali". Fix with `dir="auto"` or `<bdi>` around the embedded runs. — V

### Tenders, Invoices

- [Med] Tenders: the empty state is stacked over a dashed drop zone, and the upload action appears three times. — V
- [High] Invoice detail: "Post anyway" (risky) is styled as a harmless ghost button next to the recommended action (S6). — V
- [Med] Invoices list: the Review button and the status text share an unlabelled column with different alignment. — V
- [Med] The same issue has a different colour by width: grey on desktop, red on phone (S8). — V
- [Med] Invoice detail on phone: the page title is partly highlighted orange, which desktop does not do. — V

### Customers (list, new, detail)

- [High] New customer:
  - a 640 px form pinned left, with 60% of the screen blank (S13);
  - native validation bubbles (S12);
  - no required markers;
  - no examples for Emails, Phones or Payment terms.
    — C/V
- [Med] List: the "gone quiet" banner pushes the table down. The Notes column mixes red, orange and blue dots with no legend (S8). — V
- [Med] Detail: the empty Shipments and WhatsApp blocks are large (about 180 px) and push "Recent quotes" and the contacts down. On phone the contacts are below 1,300 px. — V

### Crew, crew member, Results, Ask, Reports

- [Med] Crew: the header's right block (package, supervisor, "Talk to your operator") is small and crowded. Three label styles are used for headers: table head, section pill and status. — V
- [Med] Crew member: the Active / Drafts only / Paused control is unexplained and sits at the very bottom on phone. KPI labels have mixed case ("accuracy" next to "Tasks"). — V
- [Med] Results: the 24 px title sits under a grey line, the reverse of the other pages (S2). The coloured square bullets have no legend. The donut looks empty. — M/V
- [Med] Ask (package not included): the only page with an icon in its title and a divider under the header. It says the feature is in the Full package but offers no action. — V
- [Med] Reports: the action cluster mixes a segmented control with two buttons of different heights. The bar colours differ from the Results chart. The "Earlier reports" list is 560 px wide, with the right half blank. — V
- [Med, empty company] Crew: all 14 rows say "Not hired", with the meaning only in the subtitle. — V

### Search, Notifications, More

- [Med] Notifications: the only centred page (an 820 px column at x424) (S13). On phone the tabs disappear. — M/V
- [Med] Search: the title is at x277, a 900 px column, and 11 px grey group labels. — M/V
- [Low] `/app/more` is a phone menu. At desktop widths it renders a 480 px column that repeats the sidebar, with no visible h1. — M

### Settings (index and 17 sub-pages)

- [High] Every sub-page's h1 is "Settings" (`settings/_components/frame.tsx:112`), not the page name. The name shows only in the sub-nav highlight. Fix: page name as h1, with "Settings" as the eyebrow or breadcrumb. — C/M
- [High] Tables clipped at 390 with their actions off-screen (S10):
  - Team: Edit and Deactivate are unreachable on phone;
  - Settings › Crew: Open is unreachable on phone;
  - Connections, Documents, Invoices and VAT, Local charges: tables clipped.
    — V
- [Med] Two toggle looks: bright green with a white knob on Approvals, Documents and Tracking, and muted green with a grey knob on Brief, Invoices and Pricing. To check: the muted ones may be disabled for this role. Either way, the disabled look is not clearly distinct. — V
- [Med] Read-only values sit right-aligned in the same place as inputs. Locked toggles look interactive. — V
- [Med] Row actions: "Open", "Edit", "Deactivate", "Read again" and "Remove" are all 18 to 20 px text links. "Remove" and "Deactivate" are not styled as destructive (S6, S9). — M/V
- [Med] Settings index: no visible title (the h1 is `sr-only`), a 480 px column and 32/40 padding, unlike the sub-pages. — M/C
- [Med] At 768 the sub-nav stacks above the content and pushes it about 460 px down. — V
- [Med] Setup: the h2 is 18 px and the h3 13.5 px (elsewhere 15 px). Step links are grey text that does not look clickable. — M/V
- [Med] Approval limits: amounts show without thousands separators (50000, 200000). — V (to check whether these are inputs; formatting an input's value changes how it is parsed, see D3)
- [Med] Brief: the "Who gets it" checkboxes wrap in a ragged 2-column flow. — V
- [Low] Department shows "operations" in lower case. Charge codes are shown in monospace caps before their description. — V

### Light theme (sample of 12 pages)

Overall solid: borders are one hairline weight, cards read well, and text passes contrast. Light-specific issues:

- [Med] On Settings › Pricing, the "on" switches are a washed green and look disabled. Off and locked are
  hard to tell apart (it relates to the two toggle looks under Settings). Editable selects and inputs have
  value text close to the border grey, so they also look disabled. — V
- [Med] The "Waiting for you" status uses the accent orange used by links and CTAs, on Live and Approvals
  (S8). The "LIVE" pill is a grey dot on a grey chip. — V
- [Med] The Results chart bars and empty tracks are pale grey on a near-white card, at about 1.3:1, which
  is a non-text contrast problem. The donut legend has three series that look alike: brown and two
  greys. — V
- [Low] Dashed filter chips are too faint on white. The disabled "Previous" pager button is nearly
  invisible. The "Check-in ready" badge has pale green text on a pale green tint. The Connect (CargoWise)
  ghost button looks disabled. — V
- [Low] The top-right header glow (`--pg-glow` radial gradient on `.main-panel`) reads as a stain in light.
  The project's rule allows decorative gradients only on the landing page (DECISIONS: "never in the app").
  It is a candidate for removal (D1). — C/V
- [Low] The Map's near-black dots dominate, and the route arcs are faint. — V

### Operator console (`/ops`, lower priority)

- [High] `/ops/tenants/[id]` scrolls horizontally at 1440, 1280 and 390: a long "Nothing connected yet…" line does not wrap. — M
- [Med] At 390, the `/ops/ai-calls` filter inputs overflow, and the `/ops/errors` action button row
  (`ops-btns`) overflows too. — M
- [Med] On phone the sidebar renders as a long block, so the page starts about 330 px down. Tables are clipped with no cue. — V
- [Low] The title, padding and font sizes follow their own scale (S14). — M

### Outlook add-in (`/addin/outlook`, outside Outlook)

- [Low] There is no logo and no hint of how to open it in Outlook. Its icon buttons are about 24 px. — V

### Error and 404 pages

- [Med] The 404 page drops the sidebar. "Go to the home page" on 404 and "Back to Home" on the error page phrase the same thing differently, and their button styles differ. — V
- [Low] The trace code is small monospace text with no copy button. — V

---

## 3. Claims checked and rejected

| Claim                                                                  | Why rejected                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "The bottom tab bar covers content on Home, Results and More"          | Artefact of full-page screenshots, which draw the fixed bar at the viewport position. Phone pages reserve 110 px of bottom padding (`marsa.css:1860`).                                                                                    |
| "The Home 'Protected' card shows a lone dash" and "ghost text on Live" | Entrance animations caught mid-frame. Re-shot with reduced motion, both render complete.                                                                                                                                                  |
| "Profile and other settings cannot be saved on phone"                  | The save bar is hidden only while nothing has changed (`save-bar.tsx:94`). It appears once a field is edited.                                                                                                                             |
| "Light secondary text is about 4:1"                                    | Measured, it passes 4.5:1 on every page at 1440, apart from the one `/ops` link noted above.                                                                                                                                              |
| "Grey secondary text is low contrast in dark" (several reviewers)      | Measured, it passes 4.5:1 everywhere. It is dim but legible. The real problem is that hint text uses 3 greys at 11 to 13 px, which is a hierarchy issue (S4), not contrast.                                                               |
| "Every screenshot is dark although it was meant to be light"           | True of the first capture. The default theme is dark (`DEFAULT_THEME`, cookie `marsa-theme`). The capture now shoots the default (dark) at 4 widths plus light at 1440 and 390.                                                           |
| States not captured                                                    | These 6 steps did not run: the select picker on New quote and the Ask textarea (the owner's company has no Ask package or picker at that step), plus the workspace menu and the slow-nav Customers link at 390 (neither exists on phone). |

## 4. Not presentation: left for you

These came up but would change behaviour, data or the product, so they are out of scope unless you say so:

- Results and Reports show different totals for the same week (4,578 tasks and AED 12,064.37 vs 3,412 tasks
  and AED 6,910). Either the definitions differ or there is a bug. This needs a data check.
- The Crew header shows "Supervised by Nawfel" to the customer. That is product copy from the seed or
  settings.
- Showing the Settings › Setup checklist on an empty Home is a new feature on Home.
- Hiding filters, the table header and the pager when a list has no data at all changes what renders by
  data state. It is low risk, but it is behaviour.
- Phone and desktop information architecture differs on Quotes (different tabs) and Inbox (different
  filters). Aligning them is a workflow change.
- A Results line shows cents (AED 12,064.37), unlike elsewhere. That is formatting in `packages/core/format`.

## 5. Decisions needed before Phase 3

- **D1. Design contract vs consistency.**
  - The conflict: the repo's CLAUDE.md says the mockups in `design/` win for visual design, and
    `home-design.spec.ts` pixel-compares Home against `design/reference`. Several inconsistencies come from
    the mockups themselves: per-screen title sizes, paddings, and Home's 34 px greeting.
  - **My recommendation:** make the app consistent even where it departs from a mockup. Keep Home's large
    greeting as the one deliberate exception, since it is the welcome screen, but put it on the shared
    padding and type tokens. Keep `home-design.spec.ts` green by keeping Home's look; if a token change
    moves it beyond tolerance, re-render its reference.
  - Departures from the mockups are recorded in `docs/DECISIONS.md`.
- **D2. Branch.** Other sessions work in this checkout on `main`. I will create `ui-polish` in a separate
  git worktree (`../marsa-ui-polish`), so this checkout and `main` stay untouched. There is no push.
- **D3. Small presentation changes that touch behaviour.** I plan to do these unless you say no:
  - a `loading.tsx` for app routes, with a top progress bar and a skeleton in the page frame;
  - inline field errors instead of the browser's bubbles on New customer and New quote. This means
    `noValidate` plus a client-side check that shows the same "required" rules inline. Server validation
    is unchanged.
  - phone tables that scroll inside their card, with a fade cue, instead of clipping. This is CSS only.
  - destructive actions in the `danger` style, with the existing confirm flows unchanged.
  - Not planned: reformatting numbers inside inputs, because that changes how a value is parsed.
- **D4. Phone-only copy that differs from desktop by design** (`phoneSub` on login, the phone tab names):
  kept unless you want them aligned.
- **D5. Operator console.** It gets the shared tokens and the overflow fixes, but no page-by-page redesign.
  It is an internal tool.

---

## 6. Status after the polish pass (branch `ui-polish`, 2026-11-03)

Measured again on the same seed, server and scripts (`ui-audit/after/analysis.txt`):

- **Page titles at 1440:**
  - before: 9 sizes at 10 x positions;
  - after: 22 px at x269 on 56 app pages.
  - Exceptions: Home's 34 px greeting (D1), the Map's floating card, and pages whose title has an avatar
    in front of it (customer and crew member).
- **Horizontal overflow** (7 page/width cases before): none at any width.
- **Font sizes:** about 30 values before, 10 tokens after; weights 5 → 3.
- **Buttons:** 7 heights before. After, 28 and 32 px for every kit button, and 36 and 44 px on phones.

Visual before/after: `ui-audit/highlights/`. Every screen at every width: `sh ui-audit/scripts/run-all.sh`.

### Systemic

| ID                  | Status              | Notes                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S1 tokens           | Fixed               | `--space-*`, `--fs-*`, `--fw-*`, `--radius-*`, `--control-*`, `--page-*` (UI1). Raw values remain only in the landing block, for structural sizes (fixed bar heights, map and X-ray geometry) and for hairlines.                                                                                                                                 |
| S2 page headers     | Fixed               | One title size, one inset, the description under the title (app and ops), and breadcrumbs 10 px above the title. Pages with a breadcrumb or eyebrow still put their title one line lower, which is intended. Hand-written headers were aligned through shared classes rather than all moved onto `PageHeader`, so nothing in their markup moved. |
| S3 paddings         | Fixed               | The `tight`, `sd`, `crew`, `reports` and `home` paddings are gone. Split views use the same inset.                                                                                                                                                                                                                                               |
| S4 type scale       | Fixed               | 10 sizes, 3 weights. Phones keep their larger sizes, through the same tokens.                                                                                                                                                                                                                                                                    |
| S5 control heights  | Fixed               | Buttons, fields, selects and filters are 28/32 px (36/44 px on phones). `btn-lg` is the same as the default. Icon buttons stay 32 px.                                                                                                                                                                                                            |
| S6 button hierarchy | Fixed where flagged | Approval Reject and Ask customer are outlined. Reject, Deactivate, Remove and Post anyway confirm in solid red; their row triggers stay neutral. Four-style header rows on check and invoice detail are left (see D6).                                                                                                                           |
| S7 loading feedback | Fixed               | NavProgress (UI4).                                                                                                                                                                                                                                                                                                                               |
| S8 colour roles     | Partly              | The status palette is pinned by tests and by an earlier decision ("warnings amber-orange, never yellow"), so the tokens were not changed. Usage fixes: the danger style for destructive actions, solid filters, and the currency on Results. Links and the "needs you" state still share the orange; changing that is a brand decision (D7).     |
| S9 tap targets      | Fixed               | 44 px hit areas for phone links and switches (UI3).                                                                                                                                                                                                                                                                                              |
| S10 phone tables    | Fixed               | Tables already scrolled; now they show a scroll cue. Team and Settings › Crew actions are reached by scrolling, not stacked rows (D8).                                                                                                                                                                                                           |
| S11 empty states    | Fixed               | UI5 (except Invoices), "Connect a mailbox" wording, and the Get set up card.                                                                                                                                                                                                                                                                     |
| S12 validation      | Fixed               | InlineValidity (UI4). The rules are unchanged.                                                                                                                                                                                                                                                                                                   |
| S13 content width   | Partly              | The Notifications column is left-aligned, and the Settings index uses the form width. Search, Notifications and Reports keep their narrow reading columns.                                                                                                                                                                                       |
| S14 two shells      | Partly (D5)         | Ops gets the tokens, the description under its titles, and the overflow fixes. Its 18 px titles and compact density are kept on purpose, since it is an internal tool.                                                                                                                                                                           |
| S15 focus rings     | Fixed               | Tab rings are drawn inside the tab.                                                                                                                                                                                                                                                                                                              |

### Pages (only what changed or was decided)

- **Sign-in, forgot, reset:**
  - Fixed: inline field errors, and the banner only for server errors.
  - Not changed (D4): the floating form, the footer link size and the phone subtitle.
- **Home:**
  - Fixed: shared padding, no glow, the empty company's "Get set up" card.
  - Not changed: the card art of the Decide/Watch/Protected doors. Home is the pixel-tested signature
    screen.
- **Approvals:**
  - Fixed: the button hierarchy, the red reject confirm, and no team filter or empty column when nothing is
    waiting.
  - Kept: the evidence ring linking a number to its source (UI7).
  - Not changed: the `A` key hint in Approve, since it is a feature.
- **Inbox:**
  - Fixed: the header, and no filters before the first message.
  - Not changed: the chip styles inside list rows, and desktop vs phone filters (left as Nawfel decided).
- **Shipments:**
  - Fixed: the header, empty chrome, solid filters, the X-ray overflow at 1280 and 390, and the phone action
    bars.
  - Not changed: the "Origin code" order on New shipment, because reordering form fields is a workflow
    change (D9).
- **Quotes, Customers, Tenders:** empty chrome fixed.
  - Not changed: the right rail on an empty Quotes page still shows its zeros (D10).
- **Invoices:**
  - Fixed: "Post anyway" is styled as the risky action it is.
  - Not changed: the empty chrome, because there is no total count (UI5).
- **Results:**
  - Fixed: the catches show their currency.
  - Not changed: the cents, which are exact invoice amounts (see FOLLOWUPS for the Results/Reports totals).
- **Ask:** the icon in front of the title is removed. The locked page keeps its copy.
- **Settings:**
  - Fixed: titled by the page (UI6), a description per page, the index header, quiet row actions, and no
    duplicated headings.
  - Not changed: the two toggle looks. The muted one is the disabled look for roles that cannot edit,
    which is correct; giving the disabled state a clearer look is a later kit change.
- **Live, Notifications, Map:**
  - Live and Notifications are on the page frame.
  - Map keeps its floating title card over the map.
- **Ops:**
  - Fixed: the overflows (tenant detail, filters, error buttons) and titles with the description under
    them.

### Left for you to decide

- **D6.** On the check and invoice detail pages, four actions sit in one header row. Making one primary and
  moving the rest into a "More" menu changes where people find actions.
- **D7.** Links and the "needs you" state share the accent orange. A neutral link style (text colour with
  underline) would separate them, but it is a brand change.
- **D8.** Phone tables (Team, Settings › Crew, Connections) could become stacked cards instead of
  scrolling. That is new phone markup per page.
- **D9.** New shipment asks for codes before place names. Swapping them changes the form's order.
- **D10.** Empty Quotes and Invoices pages could hide their stats rails until the first data exists.
- **Home's design reference.** `home-design.spec.ts` fails (desktop 2.7%, phone 2.9%) because of the agreed
  padding and the glow removal. Before/after is in `ui-audit/highlights/0-home-*`. Re-rendering the
  reference means updating `design/screens/Main` and `PhoneHome` to the new padding and no glow, then
  `pnpm design:render`. It waits for your yes.

### Final pass (all pages, 1440 / 1280 / 768 / 390)

Two more independent reviews of `after/`, one per width group and one comparing pages with each other.

Fixed in this pass:

- **Settings at 768:** the 16-link section list stacked above the page and pushed the content about 600 px
  down. It now stays beside the page from 768 to 1023 px.
- **Table insets:** list tables put their first and last cells on the page inset, so column text lines up
  with the title (x269, was x265).
- **Divider spacing:** the double divider under an empty list's header is gone, and the empty-list header
  gets its room from the list's own line.

Checked and kept:

- **Customer detail** keeps its column headers over "Nothing moving right now". Those tables are subsets
  (active shipments, recent quotes, unpaid invoices), not "no data at all".

Still open, mostly pre-existing, for you (in addition to D6–D10):

- **D11.** The same state has different colours across pages. "Quote awaiting approval" is blue on
  Shipments and orange on Quotes. "Sent" is blue on Quotes. One status-to-tone map across lists would fix
  it. The tones are product meaning (what needs a person), so this is your call.
- **D12.** Four filter and tab styles:
  - underlined tabs (lists);
  - a boxed segmented control (Approvals, Inbox, Notifications);
  - phone chips;
  - a phone segmented bar.
    Unifying them changes how filters behave on some pages.
- **D13.** The primary action differs by page and role:
  - Faisal (manager) sees no "New quote" or "Add customer", by permission, so those lists have no main
    action for him;
  - Invoices' "Upload invoice" is outlined, not primary;
  - Results' Send and Download sit at the bottom of the page while Reports puts them at the top.
- **D14.** On tablets, wide tables (Shipments, Quotes, Reports, Settings tables) scroll with a soft-edge
  cue. Choosing which columns to hide at 768 is a per-table product decision.
- **D15.** Home's three cards are squeezed at 768 ("AED 3,1…"). Home is the pixel-tested screen. Fixing it
  goes with the Home reference decision above.
- **Low, left as they are:**
  - the Replay timeline's end labels touch at 768;
  - Results' "Speed wins jobs" card has empty space beside the taller donut;
  - row heights differ by list density (one-line vs two-line rows, on purpose).
