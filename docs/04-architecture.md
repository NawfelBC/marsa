# 04 — Architecture and tech stack

This document is binding (where it and `docs/DECISIONS.md` differ, DECISIONS.md wins). If you need to deviate (a library is abandoned, an API changed), write the reason in `docs/DECISIONS.md` first, then deviate.

## 1. Guiding principles

1. **One language, one repo.** Everything is TypeScript in a single pnpm monorepo. Zod schemas are shared between the database layer, the API, the UI and the AI structured outputs, so a field means the same thing everywhere.
2. **AI reads and writes; code decides.** Language models only classify, extract and draft. Every number (prices, chargeable weight, VAT, totals, margins) and every pass/fail check is deterministic code in `packages/core`, with unit tests. See `06-ai-layer.md`.
3. **Human approval for anything that leaves the building.** In v1 no email, WhatsApp message, posting to accounting or TMS write-back happens without an approved `approval` row. There is no code path that sends without one. This must be enforced in one place (the approval executor) and covered by tests.
4. **Configuration, not custom code.** Each client (tenant) is a row plus settings. A feature is never forked for one tenant. Country-specific rules (VAT rate, required documents, currency, weekend) live in a *country pack* (`packages/core/src/country/ae.ts`, later `sa.ts`).
5. **Everything is observable.** Every request, job and AI call carries a `traceId`. Every AI call is stored with input, output, model, tokens, cost and latency. The operator (Nawfel) can see, replay and debug any step from the Operator Console. See `07-observability.md`.
6. **Swappable edges.** Every outside dependency sits behind an interface with at least two implementations: a real one and a fake/demo one. AI provider, email, WhatsApp, file storage, accounting, TMS. The demo and all tests run on the fake/demo implementations.
7. **Portable containers.** Plain Docker images, plain PostgreSQL, a storage interface. Nothing ties the code to Azure; Azure is just where it is deployed.

## 2. Stack (pin exact versions in `package.json`; use current stable releases at build time)

| Concern | Choice | Notes |
|---|---|---|
| Language | TypeScript, `strict: true`, `noUncheckedIndexedAccess: true` | Node.js LTS (22.x or newer) |
| Monorepo | pnpm workspaces + Turborepo | |
| Web app | Next.js (App Router, React Server Components, Server Actions) | Marketing site, client app, operator console, Outlook add-in pages, webhooks, all in `apps/web` |
| Styling | The Marsa CSS kit (`design/css/marsa.css`, `marsa-mobile.css`) imported globally, wrapped in React components in `packages/ui` | Do not convert to Tailwind; keep the kit as the source of truth |
| Icons | `lucide-react` (stroke 1.8, matches mockups) | |
| Charts | Hand-built SVG/CSS bars as in the mockups; `recharts` only if a chart becomes complex | |
| Database | PostgreSQL 16 + `pgvector` | One database, all tenants, `tenant_id` on every tenant-owned row |
| ORM / migrations | Drizzle ORM + drizzle-kit (SQL migrations committed) | |
| Background jobs and schedules | `pg-boss` (Postgres-backed queue, retries, cron) | No Redis |
| Validation | Zod everywhere; `zod-to-json-schema` for AI response schemas | |
| Auth | Auth.js (NextAuth v5) with the **JWT session strategy** (required by the Credentials provider) + per-request user check (D23) | Email + password (argon2id); Microsoft Entra ID provider for real clients |
| AI | `@google/genai` SDK with a Gemini **API key** (Google AI Studio), behind `LlmProvider` interface | Key must be on a paid billing tier before any real client data (free tier data may be used by Google to improve products) |
| Embeddings | Gemini embedding model through the same provider interface | Dimension fixed in config; stored in pgvector |
| Email | Microsoft Graph (Outlook / Microsoft 365) first; Gmail API second; a `demo` adapter for demos and tests | Client mailboxes |
| System email | `SystemMailer`: SMTP (Azure Communication Services Email in production), Mailpit in dev, fake in tests | Invites, password resets, report emails, operator alerts — internal sends only (D4, D5) |
| WhatsApp | Meta WhatsApp Cloud API; a `simulator` adapter with an in-app phone UI for demos | |
| Accounting | Zoho Books API first (sandbox org for dev); CSV/Excel export adapter always available | |
| TMS | Adapter interface + `export` adapter (CSV/Excel, CargoWise-style XML sample) + `mock` adapter. Real CargoWise eAdaptor / Logi-Sys only when a paying client needs it | |
| Files | `StorageAdapter`: local filesystem (dev/test), Azure Blob Storage (prod) | Files addressed by `storageKey`, never by public URL; served through an authenticated route |
| PDFs in UI | `pdfjs-dist` / `react-pdf` for viewing; highlights drawn from extraction evidence | |
| Excel | `exceljs` (read rate sheets and tenders, write tender output) | |
| PDF generation (fixtures, statements) | `@react-pdf/renderer` or `pdf-lib` | |
| Logging | `pino` (JSON), `traceId` via AsyncLocalStorage | |
| Error tracking | Sentry (optional, env-gated) | |
| AI tracing | Built-in `ai_calls` table + Operator Console (primary). Langfuse optional, env-gated | |
| Unit / integration tests | Vitest; Postgres via docker compose test database (or Testcontainers) | |
| HTTP mocking | MSW for Graph, Meta, Zoho, Gemini HTTP in integration tests | |
| End-to-end tests | Playwright (desktop 1440 and mobile 390 viewports) | |
| Lint / format | ESLint (typescript-eslint, next), Prettier | |
| CI | GitHub Actions: install, lint, typecheck, unit, integration, build, E2E | |
| Local infra | docker compose: postgres+pgvector, mailpit (catches outbound SMTP in dev), optional langfuse | |
| Deployment | Docker images on Azure Container Apps (UAE North), Azure Database for PostgreSQL Flexible Server, Azure Blob Storage, Azure Key Vault; all via Terraform in `infra/terraform` | Covered by Microsoft for Startups credits |

## 3. Repository layout

```
marsa/
  CLAUDE.md                     # working rules (from the handover pack)
  docs/                         # the handover docs + PROGRESS.md + DECISIONS.md
  design/                       # mockups (HTML + PNG) and the CSS kit
  apps/
    web/                        # Next.js: marketing, client app, ops console, add-in, webhooks
      app/
        (marketing)/page.tsx                    # landing page
        login/
        app/                                    # client app (auth required)
          page.tsx                              # Mission Control
          approvals/  approvals/[id]/
          shipments/  shipments/[ref]/
          checks/[id]/                          # document cross-check
          invoices/   invoices/[id]/
          quotes/     quotes/[id]/
          tenders/    tenders/[id]/
          ask/                                  # Knowledge Officer chat
          customers/  customers/[id]/
          crew/       crew/[roleKey]/
          reports/    reports/[period]/
          settings/[section]/                   # sections incl. setup (onboarding checklist)
          search/                               # full results page for global search (Ctrl/Cmd K)
          more/                                 # mobile menu
        ops/                                    # operator console (operator role only)
          page.tsx  tenants/ ai-calls/ ai-calls/[id]/ traces/[traceId]/ jobs/ errors/ quality/ evals/ audit/
          demo/ demo/whatsapp/ demo/outbox/
        addin/outlook/                          # Office add-in task pane
        api/
          webhooks/graph/  webhooks/whatsapp/   # inbound events
          addin/*                               # Outlook add-in API (bearer token, D24)
          files/[id]/                           # authenticated file download/preview
          health/  health/ready/
      lib/                                      # server-only helpers: session, tenant context, actions
    worker/                     # pg-boss worker process: job handlers + cron schedules
      src/index.ts
      src/jobs/*.ts
  packages/
    config/                     # tsconfig, eslint, prettier presets
    core/                       # PURE domain logic, no IO: freight maths, pricing engine, checks, VAT,
                                # rules schema, country packs, crew catalogue, state machines, formatting
    db/                         # drizzle schema, migrations, tenant-scoped query helpers, seed scripts
    ai/                         # LlmProvider interface, Gemini + Fake providers, prompt registry,
                                # response schemas, call logger, cost table, retry/backoff
    integrations/               # adapters: email (graph, gmail, demo), whatsapp (cloud, simulator),
                                # accounting (zoho, export), tms (export, mock), storage (local, azure)
    crew/                       # the 13 crew members: pipelines combining core + ai + db + integrations
    ui/                         # React components implementing the Marsa kit
    fixtures/                   # synthetic document generator + golden evaluation set
  infra/
    docker/                     # Dockerfile (multi-stage, targets: web, worker)
    terraform/                  # Azure resources, one workspace per environment
  docker-compose.yml
  .github/workflows/ci.yml
```

Dependency direction (enforce with eslint `import/no-restricted-paths` or dependency-cruiser):
`core` ← `db` ← `ai` ← `integrations` ← `crew` ← `apps/*`. `core` imports nothing internal. `ui` imports only `core` (for formatting/types). Apps never import a concrete adapter directly; they get adapters from a factory that reads tenant connection config.

## 4. Runtime components

```
                ┌──────────────────────────┐        ┌────────────────────────┐
 Browser ──────►│ web (Next.js container)  │        │ worker (Node container)│
 Outlook add-in │ pages, server actions,   │        │ pg-boss handlers       │
 Meta / Graph ─►│ webhooks, file routes    │        │ cron schedules         │
 webhooks       └───────────┬──────────────┘        └──────────┬─────────────┘
                            │ enqueue jobs / read+write         │
                            ▼                                   ▼
                    ┌──────────────────────────────────────────────┐
                    │ PostgreSQL (+pgvector, + pg-boss schema)     │
                    └──────────────────────────────────────────────┘
                            │                                   │
                     Blob storage (files)            Gemini API, Graph, Meta, Zoho
```

- **web** handles user interactions and webhooks. Webhooks only validate, store the raw event and enqueue a job; they never do slow work inline (Graph and Meta require fast acknowledgements).
- **worker** runs every slow or AI step. Same Docker image, different command (`node apps/worker/dist/index.js`).
- Both read tenant config from the database at the start of each unit of work.

## 5. Event flow (how the crew is wired)

Crew members are **job handlers** reacting to domain events. A job carries `{ tenantId, traceId, ...payload }`. Handlers are idempotent (they check state before acting; unique constraints guard duplicates).

Main pipeline for an inbound email:

```
mail.sync (cron/webhook)          → stores message + attachments          [integrations/email]
  └─ message.received             → Operations Coordinator: classify, link shipment/customer, timeline event
       ├─ document.extract (per attachment) → Documentation Officer: identify type, extract fields
       │     └─ shipment.check_documents   → cross-checks (code) → checks rows → approval if mismatch
       │     └─ requirements.update        → Shipment Controller: mark received / still missing
       ├─ (classification = quote_request)    → quote.price → Pricing Officer → approval(send_quote)
       │     └─ (no rate found)               → rates.request → Procurement Officer → approval(send_rate_requests)
       ├─ (classification = supplier_invoice) → invoice.process → Accounts Payable Officer → checks → approval(post_supplier_invoice)
       ├─ (classification = rate_reply)       → rates.parse_reply → Procurement Officer
       └─ (classification = customer_query)   → handled by Customer Service Officer if WhatsApp, else staff task
```

Scheduled jobs (pg-boss cron, tenant timezone aware, per-tenant schedule rows):

| Job | When | Crew member |
|---|---|---|
| `mail.sync` | every 2 min (fallback to webhooks) | Operations Coordinator |
| `requirements.scan` | hourly | Shipment Controller (drafts chases for missing docs approaching deadlines) |
| `brief.compose_and_send` | tenant setting, default 07:30 local, working days | Chief of Staff |
| `report.weekly` | Monday 06:00 local | Chief of Staff |
| `quotes.followup_scan` | daily 09:00 | Sales Coordinator |
| `customers.dormant_scan` | weekly | Sales Coordinator |
| `ar.overdue_scan` | daily 10:00 | Credit Controller |
| `margin.scan_closing` | daily | Cost Controller |
| `approvals.expire` | hourly | system |
| `invoices.batch_ready` | tenant `invoiceBatchTime`, default 16:00 | Accounts Payable Officer (one batch approval for clean invoices, D8) |
| `rates.deadline_check` | every 15 min | Procurement Officer |
| `metrics.rollup` | nightly 00:10 local | system (`metric_snapshots`) |
| `report.monthly` | 1st of month 06:00 local | Chief of Staff |
| `memory.detect_patterns` | nightly | system (`memory.propose_rule`) |
| `graph.subscriptions_renew` | every 12 h | system |
| `ops.alerts_check` | every 5 min | system |
| `ai_calls.purge` | nightly | system (retention, skips pinned) |
| `demo.reset` | on demand | system (demo tenant only) |

Event-driven jobs not listed in the pipeline above: `quotes.reply_received`, `tender.parse`, `tender.price`, `knowledge.ingest`, `knowledge.reindex`, `eval.run`, `approval.execute`.

**Two kinds of sending (D4).** *External sends* (customers, carriers, partners, suppliers, accounting, TMS) happen only in the approval executor. *Internal sends* (the tenant's own users and the operator: brief, weekly report, owner WhatsApp conversation, notifications, invites, password resets, alerts) go through `internalNotify`, which refuses any recipient who is not a user of the tenant or an operator.

**Approval executor.** `approval.execute` is the single job that performs external side effects. It loads the approval, verifies `status = approved`, checks the tenant crew mode is `normal` (in `draft_only` it marks as `copied` and does nothing), calls the right adapter with an idempotency key (`approval.id`), records the result, writes the audit log and timeline events. No other code calls external `send*`/`post*`/`upsert*` adapter methods. Add a test asserting that external adapter send methods are referenced only from the executor and that `internalNotify` rejects non-user recipients.

## 6. Multi-tenancy

- Every tenant-owned table has `tenant_id uuid not null` with an index, and every unique constraint includes `tenant_id`.
- All data access goes through `packages/db` helpers that require a `TenantContext` (`{ tenantId, userId|null, role, traceId }`). There is no exported way to query a tenant table without it. Raw `db` access is limited to migrations, seed, and the operator console's explicitly cross-tenant queries (which require role `operator`).
- Optional hardening milestone: Postgres Row-Level Security with `set_config('app.tenant_id', …)` per transaction. Write the helpers so this can be added without touching callers.
- Tests: a dedicated integration test suite creates two tenants and asserts that every repository function, server action and file route refuses cross-tenant access.

## 7. Auth and roles

| Role | Who | Can |
|---|---|---|
| `owner` | Client owner / GM | Everything in their tenant, incl. settings and users; receives the brief |
| `manager` | Department heads | Approve within limits; edit rules for their department |
| `staff` | Client employees | View, approve items assigned to their team within approval limits, edit drafts |
| `operator` | Marsa (Nawfel) | Operator console, all tenants, impersonate a tenant user (logged), never shown to clients |

- Approval limits come from the tenant RulesSchema (`02-features.md` §2.2, defaults there). Enforced server-side in the approve action, not only hidden in UI.
- Sessions (D23): Auth.js JWT strategy in an httpOnly, Secure, `SameSite=Lax` cookie; on every request the server loads the user and checks `is_active`, role, tenant and `session_version` (increment to sign out everywhere). CSRF protection via Server Actions defaults. Rate-limit login.
- Outlook add-in (D24): no cookies. The Office dialog signs in at `/login?addin=1` and returns a short-lived signed token via `Office.context.ui.messageParent`; the task pane keeps it in memory and calls `/api/addin/*` with `Authorization: Bearer`.
- Microsoft Entra sign-in maps users by email to existing users in the tenant (no self-signup).
- Impersonation by operators writes an audit log entry and shows a visible banner.

## 8. Integrations (adapter interfaces)

Define interfaces in `packages/integrations/src/*/types.ts`. Each adapter method takes `TenantContext` and returns typed results or typed errors (`Result<T, IntegrationError>`); never throw raw HTTP errors upward.

```ts
interface EmailAdapter {
  listNewMessages(cursor: string | null): Promise<{ messages: InboundEmail[]; nextCursor: string }>;
  getAttachment(messageExternalId: string, attachmentId: string): Promise<Buffer>;
  send(draft: OutboundEmail, idempotencyKey: string): Promise<{ externalId: string }>;   // executor only
  replyInThread(threadExternalId: string, draft: OutboundEmail, idempotencyKey: string): Promise<{ externalId: string }>; // executor only
}
interface WhatsAppAdapter {
  sendTemplate(to: string, template: TemplateMessage, idempotencyKey: string): Promise<{ externalId: string }>; // executor + brief only
  sendText(to: string, text: string, idempotencyKey: string): Promise<{ externalId: string }>;
  parseWebhook(body: unknown, signature: string): InboundWhatsAppEvent[];
}
interface AccountingAdapter {
  listCustomerInvoices(since: Date); getCustomerBalance(orgRef: string);
  findOrCreateVendor(org, key); findBillByReference(supplierRef: string, invoiceNumber: string);
  postSupplierBill(bill, key); postCreditNote(note, key);
  addCustomerInvoiceLine(invoiceRef: string, line, key);   // Cost Controller: bill_unbilled_cost
}
interface TmsAdapter { listShipments(since: Date); upsertShipment(s, key); attachDocument(ref, file, key); }
interface StorageAdapter { put(key, data, mime); get(key); signedReadUrl?(key, ttl); delete(key); }
interface SystemMailer { send(to: TenantUserOrOperator, mail: SystemMail): Promise<void>; }   // used only by internalNotify
```

Implementations: `email/graph`, `email/gmail`, `email/demo`; `mailer/smtp`, `mailer/fake`; `whatsapp/cloud`, `whatsapp/simulator`; `accounting/zoho`, `accounting/export`; `tms/export`, `tms/mock`; `storage/local`, `storage/azure`.

The **demo adapters** are first-class: `email/demo` reads from and writes to the `messages` table directly (outbound messages appear in an Outbox in `/ops/demo`, and can optionally be forwarded to Mailpit in dev); `whatsapp/simulator` writes to the same tables and powers the phone simulator page.

Secrets for connections are encrypted at rest (AES-256-GCM, key from env / Key Vault), stored in `connections.credentials_encrypted`.

## 9. AI provider layer (summary — details in 06-ai-layer.md)

```ts
interface LlmProvider {
  id: 'gemini' | 'fake' | string;
  generateStructured<T>(req: StructuredRequest<T>): Promise<LlmResult<T>>;  // zod schema in, typed object out
  generateText(req: TextRequest): Promise<LlmResult<string>>;
  embed(req: EmbedRequest): Promise<LlmResult<number[][]>>;
}
```

- Model **tiers** instead of model names in code: `fast` (classification, simple extraction), `smart` (hard documents, drafting, tenders, briefs), `embed`. The tier → model mapping lives in config (env defaults + per-tenant override in `tenants.ai_config`). Switching provider = adding a class + changing config.
- All calls go through `callAi()` in `packages/ai`, which: renders a versioned prompt, injects tenant memory examples, calls the provider with timeout + retry/backoff, validates the response with zod (one repair retry on schema failure), records an `ai_calls` row, emits logs with `traceId`, and returns `{ data, aiCallId, confidence }`.
- `FakeLlmProvider` returns fixture responses keyed by prompt key + input hash, so CI and the offline demo never need the network.

## 10. Configuration and environments

- `packages/core/src/env.ts`: a zod-validated env loader. The app refuses to start with missing/invalid env and prints which variable is wrong.
- Environments: `development` (docker compose), `test` (CI), `demo` (the deployed demo, demo adapters, seeded tenant), `production` (real clients). One deployment can host many tenants; the demo tenant can live in production with demo adapters.
- Env vars (complete list; keep `.env.example` in sync): `APP_ENV` (`development|test|demo|production`), `DATABASE_URL`, `AUTH_SECRET`, `APP_URL`, `ENCRYPTION_KEY`, `STORAGE_DRIVER` (`local|azure`), `AZURE_STORAGE_CONNECTION_STRING`, `GEMINI_API_KEY`, `AI_PROVIDER` (`gemini|fake`), `AI_MODEL_FAST`, `AI_MODEL_SMART`, `AI_MODEL_EMBED`, `AI_OFFLINE_MODE` (force fake provider with recorded fixtures), `MS_CLIENT_ID/SECRET/TENANT`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_WHATSAPP_TOKEN`, `ZOHO_*`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`, `OPERATOR_ALERT_EMAIL`, `OPERATOR_ALERT_WHATSAPP`, `GEMINI_PAID_TIER_CONFIRMED` (must be `true` to process non-demo tenants, unless the /ops switch is set, B168), `GEMINI_INLINE_MAX_BYTES`, `AI_MAX_PDF_PAGES_PER_CALL`, `AI_MAX_CONCURRENCY`, `AI_EMBED_BATCH`, `EMBED_DIM`, `AI_FAKE_MODE` (`replay|record`), `AI_PRICING_JSON`, `AI_CALLS_RETENTION_DAYS`, `MEMORY_EXAMPLE_MAX_CHARS`, `DEMO_PASSWORD`, `DEMO_SEED`, `DEMO_LOGIN_KEY`, `DEMO_DAILY_AI_CALL_LIMIT`, `SENTRY_DSN`, `LANGFUSE_*`, `LOG_LEVEL`.
- Provide `.env.example` with every variable documented.

## 11. Security baseline

- OWASP basics: parameterised queries (Drizzle), output escaping (React), strict Content-Security-Policy (allow the Outlook add-in host only on `/addin/*`), secure headers, no secrets in client bundles (`server-only` imports).
- File uploads: size limits (25 MB default), MIME sniffing, store under random keys, never execute or render HTML from uploads; email HTML bodies rendered sanitised (DOMPurify) inside a sandboxed iframe.
- Webhooks verify signatures (Meta `X-Hub-Signature-256`, Graph client state + validation token).
- Personal data minimisation in logs: pino redaction for emails/phones/tokens; full AI inputs are stored in `ai_calls` (needed for debugging) but only visible to operators, with a retention setting (default 90 days, purge job).
- Audit log is append-only (no update/delete in application code).
- Backups: managed Postgres point-in-time restore; storage soft-delete enabled.

## 12. Deployment (Azure, UAE North)

Terraform in `infra/terraform` creates per environment: resource group, Log Analytics workspace, Container Apps environment, two container apps (`web` with ingress, `worker` without ingress, min replicas 1 for worker so cron runs), PostgreSQL Flexible Server (Burstable tier to start, `pgvector` extension enabled), Storage account + private container, Key Vault, and a container registry (or GitHub Container Registry). GitHub Actions builds images, runs migrations as a one-off job, then deploys. Document the exact commands in `docs/DEPLOY.md` as you build it.

Data location statement for the product: client data (database, files, logs) is stored in the UAE (Azure UAE North). AI processing uses Google Gemini via API and is not in the UAE; Gemini paid-tier terms do not use API data for training. Make the landing page and settings copy say exactly this, from one constant `DATA_LOCATION_STATEMENT` in `packages/core/src/copy.ts`: "Your data is stored in the UAE. The AI providers we use don't keep it for training." (Update the landing mockup copy "Your emails and documents stay in a UAE cloud region" accordingly.)
