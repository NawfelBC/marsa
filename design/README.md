# Marsa design reference

This folder holds the approved designs for Marsa: every app screen on desktop and phone, plus the marketing landing page. They are **reference mockups**, not production code. Build the real UI as React components (in `packages/ui`) that reuse the same CSS kit and look the same.

The names, numbers and companies in the mockups (Khaleej Cargo Services, Faisal Rahman, quote Q-1194, shipment KCS-10318, invoice INV-20931 and so on) are the **demo seed data**. The demo company must be seeded so the live app shows these same stories (see `docs/09-demo.md`). Everywhere else, live data replaces them.

## Folder layout

```
design/
  css/
    marsa.css           shared kit: tokens + desktop components (m-* classes)
    marsa-mobile.css    phone shell components (mm-* classes); always loaded after marsa.css
  screens/
    app-desktop/*.html  13 desktop screens (1440 px wide)
    app-mobile/*.html   12 phone screens (390 px wide)
    site/               landing-desktop.html, landing-mobile.html
  png/                  full-page screenshots of every HTML file, same sub-folders
```

## How to use these files

1. Open any HTML file in a browser. It loads Manrope and JetBrains Mono from Google Fonts and the kit CSS by relative path. Links between screens work, so you can click through the app.
2. Use the PNG files when you want to look at a screen without opening a browser. Desktop PNGs are 1x; phone PNGs are 2x.
3. Copy `css/marsa.css` and `css/marsa-mobile.css` into `packages/ui` as the global stylesheet. Wrap the classes in typed React components (catalogue in `docs/08-design-system.md`). Do not re-create the look with a different styling system: keeping the kit classes is what keeps every screen consistent.
4. Match spacing, colours, type sizes, radii and shadows closely. Inline `style=""` attributes in the mockups are one-off layout values. Fold them into component props or small CSS modules, never into new colours.
5. **Responsive rule:** each route is one page that renders the desktop layout at 768 px and wider, and the phone layout (from `app-mobile/`) below 768 px. There are no separate mobile routes, except `/app/more`, which only exists on phones.
6. The phone mockups show a fake iOS status bar (`mm-status`, "9:41"). That is mockup chrome only: do not render it in the real app.

## Screen index

| Screen | Desktop | Phone | Target route | Notes |
|---|---|---|---|---|
| Landing page | `screens/site/landing-desktop.html` · `png/site/landing-desktop.png` | `screens/site/landing-mobile.html` · `png/site/landing-mobile.png` | `/` | Marketing page. Copy is final, except placeholders (`[your domain]`, founder photo, WhatsApp link) and the data-location wording (see `docs/01-product.md`). |
| Login | not designed | not designed | `/login` | Build in the kit: centred card on `--bg`, logo, email + password, "Sign in with Microsoft". |
| Mission Control | `screens/app-desktop/MissionControl.html` · `png/app-desktop/MissionControl.png` | `screens/app-mobile/MissionControl.html` · `png/app-mobile/MissionControl.png` | `/app` | Home. Every number is live (counts, approvals, activity). "7 approvals" and "8 crew working" are seed values. |
| Approvals | `screens/app-desktop/Approvals.html` · `png/app-desktop/Approvals.png` | `screens/app-mobile/Approvals.html` · `png/app-mobile/Approvals.png` | `/app/approvals` and `/app/approvals/[id]` | The design shows the queue plus the detail of quote approval Q-1194 with its evidence. On phones, `/app/approvals` is the list and `/app/approvals/[id]` is the detail with the sticky action bar. |
| Shipments | `screens/app-desktop/Shipments.html` · `png/app-desktop/Shipments.png` | `screens/app-mobile/Shipments.html` · `png/app-mobile/Shipments.png` | `/app/shipments` | List with search and filters. |
| Shipment detail | `screens/app-desktop/ShipmentDetail.html` · `png/app-desktop/ShipmentDetail.png` | `screens/app-mobile/ShipmentDetail.html` · `png/app-mobile/ShipmentDetail.png` | `/app/shipments/[ref]` | Example KCS-10318: missing commercial invoice and a drafted chase. |
| Document check | `screens/app-desktop/DocumentCheck.html` · `png/app-desktop/DocumentCheck.png` | `screens/app-mobile/DocumentCheck.html` · `png/app-mobile/DocumentCheck.png` | `/app/checks/[id]` | Example KCS-10342: B/L 18,400 kg vs packing list 18,040 kg. |
| Invoices | `screens/app-desktop/Invoices.html` · `png/app-desktop/Invoices.png` | `screens/app-mobile/Invoices.html` · `png/app-mobile/Invoices.png` | `/app/invoices` and `/app/invoices/[id]` | Example INV-20931: total AED 2,150 above its lines. |
| Quotes | `screens/app-desktop/Quotes.html` · `png/app-desktop/Quotes.png` | `screens/app-mobile/Quotes.html` · `png/app-mobile/Quotes.png` | `/app/quotes` and `/app/quotes/[id]` | On phones, "New quote" is a "+" icon button in the top bar. |
| Crew | `screens/app-desktop/Crew.html` · `png/app-desktop/Crew.png` | `screens/app-mobile/Crew.html` · `png/app-mobile/Crew.png` | `/app/crew` | All crew members grouped by department; only the client's package members are active. |
| Crew member | `screens/app-desktop/CrewMember.html` · `png/app-desktop/CrewMember.png` | `screens/app-mobile/CrewMember.html` · `png/app-mobile/CrewMember.png` | `/app/crew/[roleKey]` | Example: Pricing Officer. Phone tabs are shortened to Overview / Rules / Learned / Activity. |
| Reports | `screens/app-desktop/Reports.html` · `png/app-desktop/Reports.png` | `screens/app-mobile/Reports.html` · `png/app-mobile/Reports.png` | `/app/reports` and `/app/reports/[period]` | Example: week 43, 3,412 tasks. |
| Settings | `screens/app-desktop/Settings.html` · `png/app-desktop/Settings.png` | `screens/app-mobile/Settings.html` · `png/app-mobile/Settings.png` | `/app/settings/[section]` | Rules and settings. On phones, Save sits in the top bar. |
| More (phone only) | none | `screens/app-mobile/More.html` · `png/app-mobile/More.png` | `/app/more` | Phone menu: Quotes, Crew, Reports, Settings, owner brief, help, sign out. On desktop, redirect to `/app`. |
| Owner's WhatsApp brief | `screens/app-desktop/OwnerBrief.html` · `png/app-desktop/OwnerBrief.png` | (it is a phone screen) | WhatsApp template message; preview in `/ops/demo/whatsapp` | Not a web page in production: it is the message content sent to the owner. The simulator renders it in this phone frame for demos. |
| Outlook side panel | `screens/app-desktop/OutlookPanel.html` · `png/app-desktop/OutlookPanel.png` | none | `/addin/outlook` | Office add-in task pane, about 380 px wide inside Outlook. |

## Screens that are not designed

Build these in the same kit, following `docs/08-design-system.md` ("Designing the undesigned screens"):

- `/login`
- `/app/ask`: Knowledge Officer chat (questions, answers with cited sources)
- `/app/tenders` and `/app/tenders/[id]`: tender list and the priced-lanes table with gaps
- `/app/customers`: a light customer list and detail (quotes, shipments, balance)
- Onboarding checklist, inside Settings
- `/ops`: operator console for Marsa staff (tenants, AI calls, jobs, errors, evals, demo controls)
- Empty, loading and error states for every screen


## Known differences between the mockups and the spec

The mockups are the visual reference. Where their content differs from the spec, build what the spec says (see `docs/DECISIONS.md`):

- **Container numbers:** `MSKU 4821937` and `MSCU 6612084` fail the ISO 6346 check digit. Use `MSKU4821930` and `MSCU6612083` in the seed (D27).
- **Data location copy:** "hosted in the UAE" / "stay in a UAE cloud region" becomes the `DATA_LOCATION_STATEMENT` constant: "Your data is stored in the UAE. The AI providers we use don't keep it for training." (D29).
- **Auto-send switches in Settings** (auto-send chases, auto-post clean invoices, round-the-clock WhatsApp answers) are shown **off and locked**; only the operator can unlock them, and not in v1 (D7, `02-features.md` approval policies).
- **Owner approval from WhatsApp** needs a "Reply YES" confirmation step (D6). The Owner brief mockup's direct "Done" reply skips it.
- **Small number fixes** in `09-demo.md` take precedence: Approvals tab counts (Sales 3 / Operations 2 / Finance 2), Q-1194 received at 09:41, week 43 = 19–25 Oct, weekly report on Mondays.
- **"Crew members working" / "Today"** follow the metric definitions in D11 and D12.
