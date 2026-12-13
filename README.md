# Marsa

**An AI operations platform for freight forwarders in the Gulf.**

Thirteen AI workers, each with a freight job title, take on the repetitive work in operations, sales and finance. They sort the inbox, read shipping documents, price quote requests, check supplier invoices and chase missing paperwork. Staff approve anything that leaves the company from one screen, Mission Control.

*Marsa* (مرسى) is Arabic for harbour.

## What it does

A freight forwarder's day is mostly email. Customers ask for prices, partners send bills of lading and invoices, carriers send bills, and staff copy data between emails, PDFs, spreadsheets and their core system. Marsa works on top of the tools they already use (Outlook, WhatsApp, their accounting software and TMS) and replaces none of them.

| Department | Crew member | What it does |
|---|---|---|
| Operations | Operations Coordinator | Links every email and attachment to the right shipment |
| | Documentation Officer | Reads shipping documents and catches mismatches before filing |
| | Shipment Controller | Tracks which documents each shipment still needs and drafts the chasers |
| Sales | Pricing Officer | Turns quote requests into priced draft replies from the company's own rates |
| | Procurement Officer | Asks suppliers for rates leg by leg, reads the replies (email, PDF, Excel, WhatsApp) and compares them all-in |
| | Sales Coordinator | Follows up open quotes and quiet customers |
| | Customer Service Officer | Answers the forwarder's customers on WhatsApp, within strict limits |
| | Tender Analyst | Prices large Excel tenders with hundreds of routes and flags the gaps |
| Finance | Accounts Payable Officer | Checks supplier invoices (totals, VAT, duplicates, expected cost), then posts them after approval |
| | Cost Controller | Finds costs never billed to customers and shipments below the margin floor |
| | Credit Controller | Sends polite reminders for overdue customer invoices |
| Management | Chief of Staff | Sends the owner a morning brief on WhatsApp and a weekly results report |
| | Knowledge Officer | Answers staff questions about company processes, with sources |

There is also **Disruption Watch**, which reads carrier advisories and matches them against open quotes and shipments with the cost impact, and an **operator console** that shows every tenant, AI call, job, trace and error.

## Design principles

These are enforced in code and covered by tests, not just written down.

- **Nothing leaves without a person's approval.** Only one component, the approval executor, can send an email, a WhatsApp message or a posting to accounting, and only for an approved request. Internal notifications go through a separate channel that refuses any outside recipient.
- **The AI reads and writes; code calculates.** Language models classify, extract and draft. Every price, weight, VAT amount, total and margin is computed by deterministic, unit-tested code in `packages/core`. Money is stored as integer minor units.
- **Evidence for every value.** Each field the AI extracts keeps the source quote and a confidence score, and the UI highlights where it came from in the email or document.
- **Strict tenant isolation.** Every query goes through tenant-scoped repository helpers, and a cross-tenant test suite guards it.
- **Every outside service sits behind an adapter** with a real and a fake implementation (AI, email, WhatsApp, accounting, TMS, storage). The test suite and a full offline demo run with no network.
- **Every AI call is recorded** with its input, output, model, tokens, cost and latency, and can be replayed from the operator console.

## Tech stack

| | |
|---|---|
| Language | TypeScript (strict, no `any`), Zod schemas shared by the database, API, UI and AI outputs |
| Monorepo | pnpm workspaces + Turborepo |
| Web | Next.js App Router, React Server Components, Server Actions, Auth.js |
| Database | PostgreSQL 16 + pgvector, Drizzle ORM with committed SQL migrations |
| Jobs | pg-boss (Postgres-backed queue, retries and cron; no Redis) |
| AI | Google Gemini behind a provider interface, structured outputs, embeddings, record/replay fixtures |
| Integrations | Microsoft Graph, Gmail, WhatsApp Cloud API, Zoho Books, SMTP |
| Observability | pino structured logs with redaction, trace IDs across requests, jobs and AI calls |
| Testing | Vitest (unit and integration), Playwright (end-to-end at desktop and phone widths), AI evals |
| Infra | Docker, Terraform on Azure (UAE North), GitHub Actions CI/CD |

## Repository layout

```
apps/
  web/            Next.js app: marketing site, client app, operator console, Outlook add-in, webhooks
  worker/         Background jobs and schedules (same Docker image, different command)
packages/
  core/           Pure domain logic: freight maths, pricing, VAT, checks, state machines
  crew/           The 13 crew members as idempotent job handlers
  ai/             Provider-agnostic AI layer, prompt registry, evals
  db/             Drizzle schema, migrations, tenant-scoped repositories, demo seed
  integrations/   Adapters for every outside service (real + fake)
  jobs/           Queue registry and pg-boss client
  observability/  Logging and run context
  ui/             Design system: CSS kit and React components
  fixtures/       Synthetic documents, emails and tenders for tests, evals and the demo
infra/            Terraform and Docker
docs/             Product spec, architecture, data model, AI layer, testing strategy, decisions log
design/           Every screen as HTML and reference PNGs, light and dark
video/            The demo video, rendered with Remotion from real screenshots
```

## Quality

- **Unit and integration tests** at every level, written test-first for the domain logic, plus a tenancy suite and an authorization matrix over every route and action.
- **Playwright end-to-end tests** for every screen at 1440 px and 390 px, and a script that pixel-compares each route with the reference designs in both themes.
- **AI evals** for all 32 prompts against labelled fixtures, each with a pass threshold.
- **Architecture tests** that fail the build if, for example, code outside the approval executor calls a send method or calls an AI SDK directly.
- **`pnpm verify`** runs every CI step on a clean worktree of a commit.

## Running it locally

Requirements: Node 22.12+, pnpm 10, Docker.

```bash
pnpm install
pnpm env:init            # creates .env from .env.example
docker compose up -d     # Postgres + pgvector
pnpm db:migrate
pnpm db:seed             # deterministic demo company
pnpm dev                 # web app + worker
```

Without a `GEMINI_API_KEY` the app runs on recorded AI responses, so the whole demo works offline.

```bash
pnpm lint && pnpm typecheck && pnpm test   # static checks and unit tests
pnpm test:integration                      # needs the database
pnpm e2e                                   # Playwright
pnpm eval --provider fake                  # AI evals on recorded responses
```

## Documentation

The `docs/` folder holds the full specification: [product](docs/01-product.md), [features](docs/02-features.md), [freight domain primer](docs/03-freight-domain.md), [architecture](docs/04-architecture.md), [data model](docs/05-data-model.md), [AI layer](docs/06-ai-layer.md), [observability](docs/07-observability.md), [testing](docs/10-testing.md), and a [decisions log](docs/DECISIONS.md) recording every design choice and why it was made.

## Author

Built by [Nawfel Bacha](https://github.com/NawfelBC).
