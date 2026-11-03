# 07 — Observability, quality tracking and debugging

Where this document and `docs/DECISIONS.md` differ, DECISIONS.md wins.

Nawfel runs every client himself. He must be able to answer three questions in under two minutes, for any tenant, at any time:

1. **Is it working?** (mail syncing, jobs running, AI responding, briefs going out)
2. **Is it good?** (are drafts approved without edits, are extractions right, are checks catching real problems)
3. **What exactly happened?** (for one email, quote, invoice or complaint: every step, every AI call, every decision, in order)

This document defines the plumbing (trace IDs, logs, tables) and the Operator Console (`/ops`) that answers those questions. Table names follow `05-data-model.md`.

## 1. Trace IDs

### 1.1 What a trace is

A **trace** is one unit of cause and effect, identified by a `traceId` (ULID string, 26 chars, sortable by time). Examples:

- One inbound email: `mail.sync` stores it → `message.received` → `document.extract` ×3 → `shipment.check_documents` → approval created. One trace.
- One user action: Faisal clicks "Approve & send" → server action → `approval.execute` job → Graph `send` → timeline events. One trace.
- One scheduled run: `brief.compose_and_send` for one tenant. One trace.

A trace may span many jobs. A job created by another job **inherits** the parent's `traceId` and also records `parentJobId`. A user action that acts on something created by an earlier trace starts a **new** trace and stores `causedByTraceId` in the job payload and audit details, so the two can be linked in the Trace view.

### 1.2 Propagation

Implement in `packages/core/src/trace.ts` (types and ULID generation, no IO) and `packages/db` / `apps/*` (wiring):

| Hop | How the traceId travels |
|---|---|
| Browser → web | Next.js middleware creates a `traceId` per request (or accepts a valid `x-trace-id` header from our own client code) and sets it in `AsyncLocalStorage`. Returned in response header `x-trace-id`. |
| Server action / route handler → DB | Repository helpers read the current `TenantContext`, which includes `traceId`; `audit_log.trace_id` and `approvals.trace_id` are filled automatically. |
| web → job | `enqueue(jobName, payload)` always adds `{ traceId, parentJobId: null, tenantId }`. Calling `enqueue` without a context is a type error. |
| job → job | The worker wraps every handler in `runWithContext({ traceId: payload.traceId, tenantId, job })`; child `enqueue` calls inherit it and set `parentJobId`. |
| job → AI | `callAi()` reads the context and writes `ai_calls.trace_id`, `job_id`, `crew_role_key`. |
| job → adapter | Every adapter call is wrapped by `withAdapterLog(adapter, method)`, which logs start/end with `traceId`, duration and result kind (never payload bodies at info level). Outbound HTTP adds `x-marsa-trace-id` header where the remote API allows custom headers (Graph allows `client-request-id`: set it to the traceId). |
| webhook → job | Webhook handlers create a new trace, store the raw event (Graph notification / Meta payload) in the job payload, and enqueue. |
| logs | The pino logger is created with a mixin that reads `AsyncLocalStorage` so every log line carries `traceId`, `tenantId`, `userId`, `job`, `crewRole` automatically. |

### 1.3 The short code shown to clients

Every user-facing error (toast, error boundary, failed approval execution) shows:

> Something went wrong on our side. Your data is safe. Try again, or send the trace code to your Marsa operator. Trace **MR-7K2Q-9XH4**

The reference is a human-friendly rendering of the traceId: `MR-` + the last 8 characters of the ULID, grouped 4-4, uppercase, Crockford base32 (no I, L, O, U). The Trace view search accepts either the full ULID or the short code (lookup by suffix, scoped to the last 30 days; if several match, list them). The client can paste it in WhatsApp to Nawfel and he opens the full trace in one step.

Approval cards that failed to execute also show the reference next to the error.

## 2. Logs

### 2.1 Schema

JSON lines via pino, one object per event:

| Field | Type | Notes |
|---|---|---|
| `ts` | ISO string | pino `timestamp: pino.stdTimeFunctions.isoTime` |
| `level` | `trace`/`debug`/`info`/`warn`/`error`/`fatal` | |
| `service` | `web` / `worker` | |
| `env` | `development`/`test`/`demo`/`production` | |
| `traceId` | string | from context; absent only for process-level logs |
| `tenantId` | uuid or null | |
| `userId` | uuid or null | |
| `job` | `{ name, id, attempt }` or null | |
| `crewRole` | role key or null | |
| `event` | dot.case string, e.g. `mail.sync.completed`, `ai.call.failed`, `approval.execute.succeeded` | always present; this is what you filter on |
| `durationMs` | number | on `*.completed`/`*.failed` events |
| `err` | `{ type, message, stack, code, cause }` | pino `err` serializer |
| `...` | event-specific fields | small, flat, no bodies |

Rule: **every log line has an `event`**. Free-text messages go in `msg` but are never the only information.

### 2.2 Redaction

Configure pino `redact` with paths for: `*.password`, `*.token`, `*.accessToken`, `*.refreshToken`, `*.authorization`, `*.apiKey`, `*.credentials*`, `*.email`, `*.phone`, `*.whatsappPhone`, `*.body`, `*.bodyText`, `*.bodyHtml`, `*.attachments`. Email addresses that must be logged for debugging are logged as a hashed form: `h:` + first 10 hex of sha256(lowercased address), so the same address can be correlated across lines without being readable. The full content of emails and AI prompts is only in the database (`messages`, `ai_calls`), visible to operators.

### 2.3 Level policy

| Level | Use for | Production default |
|---|---|---|
| `error` | A unit of work failed and will not be retried, or a user saw an error | on, alerts may fire |
| `warn` | Retried failures, degraded behaviour (AI repair retry, fallback model used, webhook signature mismatch, slow query > 1 s) | on |
| `info` | Lifecycle events: job started/completed, mail sync summary, approval decided/executed, AI call summary (prompt key, model, tokens, latency, cost) | on |
| `debug` | Detailed steps inside a pipeline (matching candidates and scores, rule evaluation) | off; enable per tenant via `/ops` (stored in `tenants.settings.debugLogging` until a set time, max 24 h) |
| `trace` | Very noisy internals | dev only |

`LOG_LEVEL` sets the global default. The per-tenant debug switch makes the logger emit debug lines only when `tenantId` matches.

Where logs go: stdout → Azure Log Analytics in production (Container Apps does this by default); stdout pretty-printed (`pino-pretty`) in development. The Operator Console does **not** depend on Log Analytics: everything it shows comes from database tables, so it works the same locally.

## 3. Structured records in the database

| Table | What it answers | Written by |
|---|---|---|
| `job_events` | Did each job run, how long, how many attempts, why it failed | worker wrapper around every handler (`started`, `succeeded`, `failed`, `retrying`) |
| pg-boss tables (`pgboss.job`, `pgboss.archive`) | What is queued/active/failed right now, payloads, retry state | pg-boss |
| `ai_calls` | Every model call: prompt, files, output, schema validity, tokens, cost, latency, errors | `callAi()` only |
| `audit_log` | Business history: who or what did what to which object | domain code (repositories / crew pipelines / server actions) |
| `checks`, `approvals`, `memory_items` | Quality signals: what was flagged, what humans approved/edited/rejected, what was learned | domain code |
| `eval_runs`, `eval_results` | Offline quality of each prompt version against golden sets | `pnpm eval` |
| `metric_snapshots` | Daily rollups for dashboards and quality trends | nightly job `metrics.rollup` (also recomputed on demand) |

### 3.1 Logs vs audit log

They are different things and both are required:

| | Logs (pino) | `audit_log` |
|---|---|---|
| Audience | Nawfel, debugging | Clients and Nawfel; part of the product ("every action logged") |
| Content | Technical events, timings, errors | Business actions in plain English: "Pricing Officer drafted quote Q-1194 for Al Majid Trading", "Faisal Rahman approved and sent Q-1194" |
| Retention | 30 days (Log Analytics) | Life of the tenant; exported on exit |
| Mutability | n/a | Append-only, never updated or deleted by application code |
| Shown in UI | Never | Crew activity feed, shipment timeline, audit explorer in settings and `/ops` |

Every audit row also stores `trace_id`, which is the bridge from "what happened" to "how it happened".

### 3.2 `ai_calls` details

Recorded for every call, including failed ones and repair retries (each attempt is its own row; retries share `trace_id` and have `repair_attempted = true`):

- `input`: the rendered prompt as structured parts (system instructions, memory examples injected, user content, file references by `files.id` with page ranges), plus the request config (temperature, response schema name and version).
- `output_raw`: exactly what the provider returned (text). `output_parsed`: after zod validation.
- `schema_valid`, `error_kind`, `error_message`.
- `tokens_in`, `tokens_out`, `cost_usd` (computed from the cost table in `packages/ai/src/cost.ts` (overridable by `AI_PRICING_JSON`), keyed by model; update when Google changes prices), `latency_ms`.
- `subject_type` / `subject_id` (e.g. `quote` / Q-1194 id) so you can jump from a quote to all AI calls about it.
- Retention: `ai_calls.input` and `output_raw` purged after `AI_CALLS_RETENTION_DAYS` (default 90) by a nightly job, except rows referenced by golden-set cases or open incidents (flag `pinned`). Metadata rows are kept.

## 4. Operator Console (`/ops`)

Only role `operator`. Same Marsa kit, denser layout (tables, filters). Desktop-first; must remain usable on a phone for the Overview and Trace view (Nawfel will check from his phone in a client's office). Every list is filterable by tenant, sortable, paginated (cursor), and every row links to its trace.

Global header: tenant switcher ("All tenants" or one), environment badge (`DEMO` / `PROD`), search box that accepts a trace short code, a full traceId, a shipment ref, a quote number, an invoice number or an email address, and jumps to the right page.

### 4.1 Overview (`/ops`)

One card per tenant with a status dot (green / amber / red, computed from the thresholds in §5), showing:

| Metric | Source | Amber / red when |
|---|---|---|
| Last mail sync per mailbox (time ago) | `mailboxes`, `job_events` | > 5 min / > 15 min |
| Queue depth (created + retry) and oldest queued job age | pg-boss | oldest > 5 min / > 15 min |
| Failed jobs, last 24 h (count, top job name) | `job_events` | > 3 / > 10 |
| AI error rate, last 15 min and 24 h | `ai_calls` | > 2% / > 5% |
| AI spend this month vs `tenants.ai_config.monthlyBudgetUsd` (bar) | `ai_calls.cost_usd` | > 80% / > 100% |
| Approvals pending, oldest pending age | `approvals` | oldest > 4 business hours / > 1 business day |
| Items in `needs_review` (messages, documents) | `messages`, `documents` | > 10 / > 25 |
| Brief: last sent time, next scheduled time | `briefs`, `schedules` | missed today's brief = red |
| Connections status | `connections` | any `error` = red |

Below the cards: a combined "Recent problems" feed (last 50 failed jobs, AI errors, execution failures, webhook signature failures), each linking to its trace.

### 4.2 Trace view (`/ops/traces/[traceId]`)

Reachable by search (short code or ULID) and by a "Trace" link on every operator-visible object: AI call, job, approval, audit row, message, document, quote, supplier invoice. Shows a vertical, time-ordered timeline merging:

1. **Request** that started it (route, user, IP, duration, status) — from a lightweight `request_log` table written by middleware only for mutating requests and errors (`tenant_id, trace_id, method, path, user_id, status, duration_ms, created_at`; add it to the data model).
2. **Jobs**: name, attempt, start/end, duration, status, payload (collapsible JSON), error with stack, link to the pg-boss job.
3. **AI calls**: prompt key + version, model, tier, tokens, cost, latency, schema valid; expanding shows rendered prompt (sections collapsible), attached files (thumbnails, open in viewer at the referenced page), raw output, parsed output, zod errors highlighted.
4. **Adapter calls**: adapter + method, duration, result kind, external id, HTTP status on failure.
5. **Domain writes**: audit rows in this trace (plain English), plus records created (approval, quote, checks, documents) with links.
6. **Linked traces**: `causedByTraceId` parent and children (e.g. the approval click trace that followed the drafting trace).

A Gantt-style strip at the top shows parallel jobs and where time was spent. Buttons: "Copy as Markdown" (paste into an issue or into Claude Code for debugging), "Pin" (protect AI inputs from retention purge), "Re-run from step" (re-enqueue a chosen job with the same payload in a **new** trace; disabled for `approval.execute` to prevent double sends).

### 4.3 AI calls explorer (`/ops/ai-calls`)

Table: time, tenant, crew role, prompt key, version, model, tier, latency, tokens in/out, cost, schema valid, error kind, subject. Filters: tenant, crew role, prompt key, prompt version, model, error kind, schema invalid only, latency > X ms, cost > X, date range, subject type, free text in output. Aggregates above the table for the current filter: count, error rate, p50/p95 latency, total cost.

Detail page (`/ops/ai-calls/[id]`):

- Rendered prompt (with injected memory items listed and linked), files with page previews, request config.
- Raw output, parsed output, schema errors.
- What happened next: the downstream record (e.g. the quote or check) and whether a human later edited it (diff of `approvals.original_payload` vs final `payload` when this call produced a draft).
- **Replay**: choose a prompt version (any version in the registry) and/or a model or tier, run against the same input (same files), show the new output side by side with the original, field-level diff for structured outputs and a text diff for drafts. Replays are stored as `ai_calls` with `subject_type = 'replay'` and never change production data.
- **Add to golden set**: opens a form with the input pre-filled and the expected output pre-filled from the human-corrected version (if any) or the parsed output; the operator corrects it and saves. It writes a case file into the golden set store (`eval_cases` table: `id, suite, prompt_key, input_ref, expected jsonb, tags, created_from_ai_call_id, created_at`; add to data model) which `pnpm eval` reads in addition to the repo fixtures. Inputs are pinned (excluded from retention purge).

### 4.4 Jobs (`/ops/jobs`)

Tabs: Queued, Active, Failed, Completed (last 24 h), Scheduled (cron per tenant from `schedules`). Columns: job name, tenant, trace, created, started, attempt / retry limit, state, duration. Actions: view payload, retry now (failed only), cancel (queued/retry only), open trace. Bulk retry for a filtered set (confirmation dialog showing count). `approval.execute` retry requires typing the approval reference, and the executor's idempotency key prevents duplicate sends regardless.

### 4.5 Errors (`/ops/errors`)

Errors grouped by **fingerprint** = hash of (error type, normalised message with numbers/ids stripped, top 3 in-app stack frames). Each group: first seen, last seen, count 24 h / 7 d, affected tenants, job names or routes, latest trace link, status (`open`, `resolved`, `ignored`), and a note field. Source: errors are written to an `error_events` table (`fingerprint, tenant_id, trace_id, service, kind, message, stack, context jsonb, created_at`) by the job wrapper, server action wrapper, route error handler and adapter wrapper; groups are a query. If Sentry is configured, errors also go to Sentry, but this page must work without it.

### 4.6 Quality (`/ops/quality`)

The page that tells Nawfel whether the crew is good. Per tenant and across tenants, for a date range:

| Signal | Definition | Breakdown |
|---|---|---|
| Approved without edits | approvals `executed` or `copied` with final payload = original payload / all decided (approved + rejected), per D15 | by crew role, by `kind`, by prompt key + version that produced the draft |
| Edit rate and edit size | share edited; median diff size (characters changed in body, fields changed in structured payloads) | same |
| Rejection rate and reasons | `rejected` / decided; `decision_note` grouped (reasons are picked from a short list in the reject dialog: wrong data, wrong price, wrong recipient, not needed, tone, other) | same |
| Needs review rate | messages/documents set to `needs_review` / processed | by classification, by doc type |
| Extraction corrections | fields changed by humans on `documents` (verified edits) | by doc type and field |
| Check outcomes | checks resolved as `false_positive` vs real | by check kind |
| Linking accuracy | messages manually re-linked / linked | by link method |
| Eval history | pass rate per suite over time, per prompt version (line chart, one point per `eval_run`) | by suite |
| Memory | memory items created per week, rules confirmed vs ignored, most-used items | by crew role |
| Latency to first draft | median time from message received to approval created | by crew role |

Each figure links to the underlying list (e.g. "edited approvals for prompt `quote.draft_reply@v3`"), and each list row links to the trace and the AI call. Weekly quality review (Thursdays, as shown in the Crew mockup) uses this page.

### 4.7 Audit explorer (`/ops/audit`)

Searchable `audit_log`: filters by tenant, actor type, user, crew role, action, subject, date. Operator-only actions (impersonation, settings changed by operator, demo resets, manual re-runs) are highlighted. Export CSV. Clients see their own tenant's audit log under Settings → Data and security ("View audit log").

### 4.8 Impersonation (`/ops/tenants/[id]`)

Tenant detail page: settings JSON (read-only view with diff history from audit), crew modes, connections and their last errors, users. "View as" a chosen user starts impersonation: writes `operator.impersonation_started` to `audit_log`, sets a signed impersonation cookie (max 2 hours), shows a persistent amber banner "Viewing as Faisal Rahman (operator) — End". Actions taken while impersonating are recorded with `actor_type = 'operator'` and `details.impersonatedUserId`. Approving or sending while impersonating requires an extra confirmation ("You are about to send as Faisal").

Also on this page: per-tenant debug logging switch (§2.3), AI provider/model overrides (`tenants.ai_config`), monthly AI budget, crew mode switches, pause all outbound (kill switch that makes `approval.execute` refuse with a clear message).

### 4.9 Demo controls (`/ops/demo`)

Specified in `09-demo.md`: reset, date shift, scenario injection, live/offline AI mode, demo outbox, WhatsApp phone simulator (`/ops/demo/whatsapp`).

### 4.10 Evals (`/ops/evals`)

List of `eval_runs` (suite, provider, model map, prompt versions, pass rate, cost, duration). Run detail shows failed cases with expected vs actual field diffs, each linking to its `ai_calls` row. Button to start a run for a suite (enqueues `eval.run`; same code path as `pnpm eval`).

## 5. Alerts

Evaluated by a cron job `ops.alerts_check` every 5 minutes. Thresholds live in `packages/core/src/ops/alerts.ts` with env overrides; alerts are deduplicated (same alert key re-fires at most once per 30 min while active; a missed brief is sent once, B226) and send a "resolved" message when cleared. Delivery goes through `internalNotify` (D4): email via `SystemMailer` to `OPERATOR_ALERT_EMAIL` and WhatsApp to `OPERATOR_ALERT_WHATSAPP` (in dev/demo, the simulator). Every alert includes tenant, metric, value, threshold and a link to the relevant `/ops` page.

| Alert key | Condition (default) |
|---|---|
| `jobs.failure_spike` | ≥ 5 failed jobs for one tenant in 10 min, or ≥ 3 consecutive failures of the same job name |
| `mail.sync_stalled` | a mailbox with no successful sync for > 15 min during 06:00–22:00 tenant local time |
| `ai.error_rate` | AI error rate > 5% over the last 15 min with at least 20 calls |
| `ai.budget` | monthly AI spend ≥ 80% of budget (warning) and ≥ 100% (critical) |
| `webhook.signature_failures` | ≥ 3 webhook signature verification failures in 10 min (possible misconfiguration or attack) |
| `brief.missed` | the brief for a tenant not sent within 15 min of its scheduled time |
| `approval.execute_failed` | any `approval.execute` failure after final retry (immediate, these are client-visible) |
| `connection.error` | a connection switched to `error` status (e.g. Graph token revoked) |
| `queue.backlog` | oldest queued job > 15 min |

## 6. Health and readiness

- `GET /api/health` (liveness): returns 200 `{ status: 'ok', service, version, commit }` if the process is running. No dependencies checked. Used by Container Apps liveness probe.
- `GET /api/health/ready` (readiness): checks database connection (simple query, 1 s timeout), migrations up to date (compare latest applied migration with the build's expected one), storage reachable (head on a sentinel key), pg-boss schema present. Returns 200 or 503 with per-check results. Used by the readiness probe and by the deploy pipeline after migrations.
- Worker health: the worker writes a heartbeat row (`worker_heartbeats: instance_id, started_at, last_beat_at, version`) every 30 s and exposes a tiny HTTP server on an internal port with `/health` for the Container Apps probe. The Overview shows a red banner if no worker heartbeat in 2 min.
- The version and commit are injected at build time and shown in the `/ops` footer.

## 7. Optional integrations

- **Sentry** (`SENTRY_DSN` set): initialise `@sentry/nextjs` in web and `@sentry/node` in worker; set `traceId`, `tenantId`, `jobName` as tags; scrub PII with the same redaction list; do not send AI prompts. The in-app Errors page remains the primary tool.
- **Langfuse** (`LANGFUSE_*` set): `callAi()` also emits a Langfuse trace/generation with the same `traceId` as session id and the prompt key as name. Useful for prompt analytics later. Never required; `ai_calls` stays the source of truth.

## 8. Debugging playbook

Each incident: symptom → where to look → likely causes → fix.

### 8.1 An email was not linked to its shipment

1. Search the email address or subject in `/ops` → open the message → Trace.
2. Check the `message.received` job: classification result, and the linking step's debug output (candidate references found, matches tried). If debug was off, enable per-tenant debug, then use "Re-run from step" on `message.received` (safe: linking is idempotent).
3. Likely causes: reference format not recognised (e.g. container number with spaces or a check-digit failure, a booking number pattern not in the tenant's reference patterns), the shipment doesn't exist yet in Marsa (not synced from TMS), or the AI fallback had low confidence and left it `needs_review`.
4. Fix: link manually in the UI (this creates a memory example for the Operations Coordinator); if it's a pattern, add the reference regex to tenant settings or fix the normaliser in `packages/core/src/refs.ts` with a unit test using the real string.

### 8.2 A field was extracted wrongly from a document

1. Open the document → Trace → the `document.extract` AI call.
2. Look at the file preview at the referenced page: is the value really there? Is the page rotated or low quality? Was the right page range sent?
3. Replay with the `smart` tier or a newer prompt version; compare.
4. Fix: if the prompt is at fault, create a new prompt version, add the case to the golden set ("Add to golden set" with the corrected value), run `pnpm eval` for the suite, and only then switch the active version. If the scan is unreadable, the document should have been routed to `needs_review` because of low confidence: check the confidence threshold for that doc type.

### 8.3 A quote price is wrong

1. Open the quote → Price breakdown shows rate sheet, rate rows used, surcharges, local charges, margin rule. Open Trace.
2. Separate AI from code: were the extracted inputs right (route codes, weight, dimensions, commodity, hazardous flag)? Check the extraction AI call. If inputs are right, the bug is in the pricing engine or the rate data.
3. Reproduce in a unit test: build the same inputs and rate rows (the Trace "Copy as Markdown" includes them) in `packages/core/src/pricing/__tests__`. Fix the engine or the rate sheet import mapping.
4. Common causes: wrong weight break chosen (boundary condition ≥ vs >), volumetric divisor wrong for mode, rate sheet currency not converted, expired rate still used because of a timezone bug on `valid_to`, margin rule priority (customer rule should beat default), rounding rule applied before instead of after margin.

### 8.4 The morning brief was not sent

1. `/ops` Overview shows `brief.missed`. Open the tenant's Jobs → Scheduled: is the schedule enabled, with the right time zone and working days?
2. Find the `brief.compose_and_send` job for today: failed? retrying? never created (cron not registered because the worker was down → check worker heartbeat)?
3. If composed but not sent: WhatsApp adapter error. Common: template not approved by Meta, recipient phone not opted in, 24-hour customer service window rules (the brief must use an approved template), or token expired.
4. Fix and use "Send now" on the tenant's brief settings (enqueues a new trace; the job is idempotent per `(tenant, for_date, recipient)` so it won't double-send).

### 8.5 WhatsApp webhook failing

1. `webhook.signature_failures` alert or no inbound WhatsApp messages. Check `/ops/errors` for `webhook.whatsapp.*`.
2. Signature failures: `META_APP_SECRET` mismatch (rotated in Meta dashboard?) or the raw body is being parsed before verification (the route must read the raw body). Verification challenge failing: `META_VERIFY_TOKEN` mismatch.
3. No requests at all: callback URL wrong in Meta app config, or app not subscribed to the WhatsApp Business Account `messages` field.
4. Use the Meta dashboard "Test" button and watch `request_log` + logs with event `webhook.whatsapp.received`.

### 8.6 Microsoft Graph token expired or revoked

1. `connection.error` alert; mailbox sync stalled; connection shows `error` with `invalid_grant` or 401.
2. Causes: client secret expired (they expire, put the expiry date in the connection config and alert 30 days before), admin consent revoked by the client's IT, user password change for delegated auth.
3. Fix: renew the secret / ask client IT to re-consent; reconnect from Settings → Connections. On reconnect, sync resumes from the stored cursor; Graph subscriptions (webhooks) are re-created by the `graph.subscriptions_renew` job (subscriptions expire every few days and must be renewed on schedule regardless).

### 8.7 Duplicate approvals for the same thing

1. Two approval cards for the same quote/chase. Open both traces.
2. Causes: webhook delivered twice and the message stored twice (missing unique `(tenant_id, connection_id, external_id)` or the job not checking existing state), the same document attached to two emails, a retried job that created the approval before failing.
3. Fix: approvals need a natural idempotency key per kind (e.g. `send_quote:{quoteId}`, `send_chase:{requirementId}:{date}`) with a unique partial index on `(tenant_id, idempotency_key) where status in ('pending','approved','executing')`. Add the column if missing and a regression test that replays the job twice.

### 8.8 Pages are slow

1. `request_log` durations and Log Analytics `durationMs` for the route. Next.js server timing.
2. Usual causes: N+1 queries in a server component (look for queries inside `.map`), missing index (`tenant_id, created_at` patterns), `metric_snapshots` not used (computing dashboards from raw tables), large JSON columns selected unnecessarily (`ai_calls.input`, `extracted`).
3. Fix with `EXPLAIN ANALYZE` on the demo dataset; add indexes in a migration; add a performance test assertion for the page (budget in `10-testing.md`).

### 8.9 Gemini 429 / rate limits

1. `ai.error_rate` alert with `error_kind = 'rate_limited'`.
2. Causes: burst of jobs (e.g. 300 emails after reconnecting a mailbox), API key tier limits.
3. Built-in mitigation: `callAi()` retries with exponential backoff and jitter honouring `Retry-After`; pg-boss concurrency per job name is capped (config `AI_MAX_CONCURRENCY`, default 4 per worker) and a global token bucket limits requests per minute per model.
4. Fix: lower concurrency, raise the API key's limits in Google AI Studio (paid tier), or route `fast` tier to a cheaper model with higher limits. Backlogs drain automatically; no manual retry needed unless jobs exhausted their retries (then bulk-retry from Jobs).

### 8.10 Migration failure during deploy

1. The deploy pipeline runs migrations as a one-off job before rolling out new images; readiness stays red if migrations are behind.
2. Read the migration job logs. Common causes: a migration that locks a big table, a non-nullable column added without default, an enum value added inside a transaction in a way Postgres rejects.
3. The old version keeps running (new images are not rolled out if migration fails). Fix the migration (never edit an already-applied migration; write a new one), test it against a copy of the demo database (`pnpm db:migrate:test-copy`), redeploy.
4. Rules: migrations must be backward compatible with the previous app version for one deploy (expand → migrate data → contract in a later release).
