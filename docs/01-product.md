# 01 — Product overview: Marsa

Read this first. It explains what we are building, for whom, and why, so that every technical decision serves the same goal.

## 1. One sentence

**Marsa turns independent Gulf freight forwarders into AI-first companies, and then runs the AI for them.** A crew of 13 AI workers with freight job titles does the repetitive work across operations, sales and finance; one Mission Control screen shows everything they did; the client's staff approve anything that leaves the building.

*Marsa* (مرسى) is Arabic for harbour, the place where ships arrive safely.

## 2. The customer

- **Who buys:** the owner or general manager of an independent, owner-run freight forwarder in the UAE with 50–250 staff. Later: local groups with 250–999 staff, then Saudi Arabia.
- **Who uses it daily:** operations coordinators and documentation staff, pricing/sales executives, accounts staff, department managers. Mostly on desktop (Outlook open all day), managers and the owner also on the phone.
- **What they care about:** replying to quote requests fast (the fastest forwarder often wins), not making document mistakes (they cause amendment fees, customs holds and storage costs), not paying wrong supplier invoices, and the owner knowing what is going on without chasing people.
- **What they fear:** AI that sends wrong things to customers, data leaving their control, having to change their systems, a tool nobody maintains.

## 3. What a freight forwarder does (30-second version)

A forwarder organises shipments for its customers: it buys space from airlines, shipping lines and truckers and resells it with a margin, and it handles the paperwork in between. A day is mostly email: customers ask for prices (quote requests), shippers and overseas partners send documents (bills of lading, invoices, packing lists), carriers send invoices, and staff copy data between emails, PDFs, spreadsheets and their core system (the TMS, e.g. CargoWise or Logi-Sys). `03-freight-domain.md` explains all terms.

## 4. How the product is structured

| Layer | What it is | What the client experiences |
|---|---|---|
| People | Owner, client staff, and our operator (Nawfel) | Owner reads a morning brief on WhatsApp; staff approve drafts; the operator watches quality and fixes odd cases |
| Mission Control | One web app per client (desktop + phone) | "Here is everything your crew did today, and the 7 things waiting for your OK" |
| The crew | 13 AI workers with freight role titles, grouped by department | Each has one clear job, like a new hire with a job title |
| Foundation | Shared platform: connectors, freight data model, document engine, rules, memory, audit log | Invisible. Every action is traceable |
| Their systems | Outlook/Gmail, WhatsApp, TMS, accounting software | Nothing to replace; Marsa works on top of them |

## 5. The crew (13 roles)

Role titles are shown with an icon, never with human first names. The interface always says a role *assists* a team ("assists your pricing team"); it never claims to replace a person.

| Role title | Package | Its job in one line |
|---|---|---|
| Operations Coordinator | Core | Links every email and attachment to the right shipment and sorts it |
| Documentation Officer | Core | Reads shipping documents and catches mismatches before filing |
| Shipment Controller | Core | Knows which documents each shipment still needs and drafts the chasers |
| Accounts Payable Officer | Core | Reads and checks supplier invoices (totals, VAT, tax number, duplicates, expected cost), then posts them after approval |
| Chief of Staff | Core | Morning WhatsApp brief for the owner and the weekly results report |
| Pricing Officer | Growth | Turns quote requests into priced draft replies from the client's own rates |
| Procurement Officer | Growth | Requests and compares prices from overseas partners when no rate exists |
| Sales Coordinator | Growth | Follows up open quotes and quiet customers |
| Customer Service Officer | Growth | WhatsApp assistant for the forwarder's customers, within strict limits |
| Cost Controller | Full | Finds costs never billed to customers and shipments below the margin floor |
| Credit Controller | Full | Polite reminders for overdue customer invoices |
| Tender Analyst | Full | Prices large Excel tenders with hundreds of routes and flags gaps |
| Knowledge Officer | Full | Answers staff process questions from company know-how, with sources |

Packages (commercial, not technical): **Core** = first five; **Growth** = Core + four sales roles; **Full** = all 13 + TMS write-back. Technically every tenant can have any combination enabled via `tenant_crew`.

## 6. Non-negotiable product principles

1. **Human approval in v1.** Nothing is sent to a customer, carrier or partner, and nothing is posted to accounting or a TMS, without a person approving it in Marsa (web, phone, Outlook add-in, or the owner on WhatsApp within limits).
2. **AI reads and writes; code calculates and checks.** Prices, weights, VAT and totals are computed by deterministic code from the client's own data. The AI never invents a number. Every AI-extracted value shows its source (the highlighted text in the email or document).
3. **Evidence everywhere.** Every draft shows why: the source email with highlights, the rate sheet row used, the checks that passed or failed, the margin.
4. **Every correction teaches.** When staff edit a draft or fix an extracted field, Marsa stores it as an example or rule for that client (memory) and uses it next time.
5. **Everything is logged.** Who or what did each action, when, from which document. The operator can trace and replay any step.
6. **Configuration, not custom code.** A new client goes live by configuration (rules, rate sheets, connections) in about two weeks. The platform is never forked for one client.
7. **Calm, premium, trustworthy design.** Quiet Geist type, lines rather than boxes, one dark button for the next action, in light and dark (orange only as the accent). No gimmicks, no emoji, plain English. See `08-design-system.md` and `design/`.
8. **Data:** stored in the UAE (Azure UAE North). AI processing uses Google Gemini through a paid API key; data is not used to train models. Clients can export their data if they leave.

## 7. What we deliberately do not build

| Not building | Why |
|---|---|
| An HS-code (customs tariff) classifier | Dubai Customs offers a free AI tool; we only read HS codes that appear on documents |
| Filing customs declarations | Requires a licensed customs broker account |
| E-invoice transmission | Only licensed providers can transmit UAE e-invoices |
| A replacement TMS | Clients keep their system; we work on top of it |
| Fully automatic sending in v1 | Trust first |
| One-off custom features | Every capability goes into the catalogue for all clients |

## 8. What "done" means for this build

A **finished, polished product that Nawfel can demo to forwarder owners in their offices**, and that can be switched on for a first paying client by configuration:

- All screens in `design/` implemented faithfully, desktop and phone, with real data from the database (no hard-coded numbers).
- All 13 crew members working end to end on the demo tenant with live Gemini, and in offline mode with recorded responses.
- Demo controls to reset the demo and trigger live scenarios (a new quote request arrives and is priced in under a minute; a weight mismatch is caught; a wrong invoice is flagged; the owner approves a quote from the WhatsApp brief).
- Real connectors ready for a first client: Microsoft 365 mail, WhatsApp Cloud API, Zoho Books, export to TMS.
- The operator console giving Nawfel full visibility: AI calls, jobs, errors, quality, traces, replay.
- Tests, evals and documentation as described in `10-testing.md`; deployable to Azure with Terraform.

## 9. Sales motion (context only)

Sold in person through walk-in visits: a free 20-minute assessment with a live demo, then a 30-day pilot (AED 7,500, one crew member on real emails against one agreed target, credited in full toward setup), then a package: Core AED 15,000 setup + 6,000/month, Growth AED 25,000 + 12,000/month, Full AED 40,000 + 20,000/month (excl. 5% VAT; 12-month contract; limits and terms in `docs/DECISIONS.md` B101). The demo is therefore the single most important deliverable: it must be fast, reliable (including offline), and impressive on both a laptop and a phone.
