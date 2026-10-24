# Progress

This file is the resume point. A fresh session reads it top to bottom and continues from "Next concrete step".

## Current state

- **Current milestone:** M0 complete (gate passed 2026-10-25). Next: **M1 — Data model, tenancy, auth, audit**.
- **Last verified state:** `main` at the "fix(m0): address independent review findings" commit; all local checks green and GitHub Actions CI green (see M0 log below).
- **Next concrete step:** write the M1 plan at the top of this file (tasks, files, tests from `docs/11-milestones.md` M1 and `docs/05-data-model.md`), then start with the Drizzle schema for every table.

### How to run (for a fresh session)

```sh
pnpm install
pnpm env:init                 # fills .env from .env.example, generates secrets (never overwrites)
docker compose up -d --wait   # postgres+pgvector (5432), postgres-test (5433, in memory), mailpit (1025/8025)
pnpm db:migrate
pnpm dev                      # web http://localhost:3000 (/dev/kit) + worker (health http://localhost:3001/health)
pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration && pnpm build && pnpm e2e
```

`pnpm test:integration` and `pnpm e2e` use the `postgres-test` service; the test database must be migrated first (`TEST_DATABASE_URL` is migrated automatically by the integration global setup).

## Notes carried into later milestones

- **M1:** `/api/health/ready` (07 §6: DB, migrations up to date, storage, pg-boss schema) is not built yet; add it with the migration metadata. `withRequestContext()` (`apps/web/lib/request-context.ts`) must wrap every route handler and server action; add `userId`/`tenantId` to it once sessions exist. `job_events` writes belong in `apps/worker/src/job-runner.ts`.
- **M2:** `packages/ui` renders plain `<a>` links (it cannot import `next/link`); add a small client-side link interceptor in the app shell so internal navigation is client-side. Both layouts render in one response (B4): avoid duplicate form fields inside a single `<form>` across the two layouts. The Mission Control "Crew output" card uses the `m-span-2` utility.
- **M3:** persist errors to `error_events` from `onRequestError` (`apps/web/instrumentation-node.ts`) and from the worker job wrapper; choose Gemini model ids and record them in DECISIONS.
- **M12/M13:** `X-Frame-Options: DENY` must be relaxed for `/addin/*` (Office hosts) together with the full CSP and HSTS. Docker images and Terraform are not started (`infra/` is empty). E2E is not sharded (suite runs in ~4 s).
- **Arabic font:** Manrope has no Arabic glyphs; Arabic content falls back to the system Arabic font. Consider adding an Arabic face before demos that show Arabic drafts (scenario 7).

## Needs Nawfel

- Nothing blocking. (`GEMINI_API_KEY` is present in `.env`; it will be used from M3. Pushing to GitHub is authorised, B8.)

## Milestone log

### M0 — Foundation and tooling · completed 2026-10-25

**Built**

- pnpm + Turborepo monorepo per 04 §3: `apps/web`, `apps/worker`, `packages/{config,core,observability,db,ai,integrations,crew,ui,fixtures}` (ai/integrations/crew/fixtures are documented skeletons). Shared tsconfig presets, Prettier, one ESLint flat config that enforces the dependency direction, allow-lists for `core` and `ui`, no cross-package relative imports, no IO/network/dynamic imports in `core`, no concrete adapters in apps, no `console` (B3, B12).
- `docker-compose.yml` (pgvector 0.8.7 on PG16, an in-memory test database, Mailpit), `.env.example` with every variable of 04 §10 (plus `STORAGE_LOCAL_PATH`, `WORKER_HEALTH_PORT`, `MARSA_VERSION`, `MARSA_COMMIT`, `TEST_DATABASE_URL`), `pnpm env:init`.
- `@marsa/core`: zod env loader that fails fast and lists every bad variable (conditional rules for Gemini, Azure storage, production mail, no fake AI in production — B13); ULID trace ids, `MR-XXXX-XXXX` short codes and parsing; money formatting in integer minor units (2/3/0-decimal currencies, bigint, parse round-trip) and number/percent formatting; crew catalogue with package gating and icons; clock; Result; `DATA_LOCATION_STATEMENT`.
- `@marsa/observability`: pino JSON logs with `ts`, `event`, service/env, redaction (camel/snake/Capitalised, 4 levels deep, HTTP-client error shapes), AsyncLocalStorage run context and the mixin that stamps traceId/tenantId/userId/job/crewRole.
- `@marsa/db`: Drizzle + `pg`, committed SQL migrations (extensions `vector` + `pg_trgm`; `worker_heartbeats`), `pnpm db:migrate`, `pnpm db:seed` entry point (seed v1 arrives in M1), heartbeat helpers.
- `@marsa/ui`: the kit CSS copied byte-for-byte (diff-tested) plus `marsa-app.css` (focus ring, reduced motion, fluid phone shell, safe areas, responsive switch, ≥ 44 px phone hit areas, select/textarea/file drop/dialog/toast/skeleton, empty/error/loading states) and every component of 08 §3: app frame (TopBar, PillNav, CountBadge, GlobalSearch, IconButton, Avatar, Breadcrumbs, PageHead), typography, Card/CardHeader/Inset/Divider, Button (variants, sizes, loading, accessible disabled reasons, link buttons), Segmented, Tabs (links or ARIA tablist), Switch, Chip/IconTile/Dot/CheckLine, Stat, Progress, ListRow, DataTable, FieldGrid/Field, Timeline, Label/Input/InputWithSuffix/SearchInput/Select/Textarea, FileDrop, Dialog, Toast, Skeleton, EmptyState/ErrorState/LoadingRows, the phone shell (MobileShell, MobileTopBar, MobileIconButton, MobileBody, MobileHello, MobileSection, MobileCard, StatGrid, MobileStat, FilterChips, MobileList/Item, GroupedList/Cell, KeyValue, StickyActionBar, TabBar), DesktopOnly/MobileOnly (B4), crew icons.
- `apps/web`: Next 16 App Router; kit CSS global; self-hosted Manrope/JetBrains Mono subsets that include "→" (B5); `/dev/kit` (every component, every variant; 404 outside development/test); `/api/health`; proxy assigning `x-trace-id` + `mr_trace` cookie (B10); `withRequestContext()`; env validated at start; `onRequestError` logging traceId + digest; kit-styled not-found and error boundary showing the MR- reference; baseline security headers.
- `apps/worker`: pg-boss 12, `worker.heartbeat` cron job through the queue, 30 s direct heartbeat, `/health` that fails when heartbeats stop (B14), migration check at start, graceful shutdown, job wrapper restoring the trace context; esbuild bundle with all dependencies (no node_modules needed at runtime).
- Playwright (desktop 1440×900, mobile 390×844) and GitHub Actions CI: install, format, lint + architecture rules, typecheck, unit, migrate, integration, build, bundle secret scan, E2E, dependency audit.

**Verified (and how)**

| Check | Result |
|---|---|
| `pnpm format:check`, `lint`, `typecheck` | pass (10/10 packages) |
| `pnpm test` | 207 unit tests (core 126 with ≥ 95 % coverage thresholds enforced, ui 63, observability 10, worker 4, web 4) + 28 architecture guard tests |
| `pnpm test:integration` | 9 tests against the real test database (migrations idempotent, extensions present incl. pgvector ≥ 0.8, heartbeat upsert/prune, worker processes a pg-boss job with the trace in its logs, refuses an unmigrated database) |
| `pnpm build` | web and worker build with no warnings; bundled worker started and answered `/health`, stopped cleanly on SIGTERM |
| `pnpm e2e` | 27 tests at 1440 and 390: every kit section and component renders, fonts and tokens load, no horizontal scroll, axe has no serious/critical violations, switches/tabs/dialog/toasts/segmented work, disabled reasons are focusable and announced, phone touch targets hit-test at ≥ 44 px, trace header kept/replaced correctly, not-found page, server error shows the matching MR- reference |
| Gate: `docker compose up` + `pnpm dev` | web served `/dev/kit` (200) and `/api/health`; worker healthy; the scheduled `worker.heartbeat` cron job ran through pg-boss |
| Gate: kit matches the mockups at both widths | side-by-side screenshot review against `design/png` (top bar, page head, stats, rows, table, chips, buttons, forms, tabs, phone shell); fixes made: route arrow glyph (font subset), button-tab underline clipping, native button appearance, loading-button opacity and name, wrapping top-bar tools. Records: `docs/screenshots/m0-kit-desktop.png`, `m0-kit-mobile.png` |
| Gate: CI green | GitHub Actions run on `main` green (all steps incl. E2E) |
| Independent review | a reviewer subagent with only the spec sections and the diff reported 20 findings; all fixed except the deferrals below |

**Review findings deferred, with reasons:** E2E sharding (suite takes ~4 s); Docker build in CI and `/api/health/ready` (no images or migration metadata yet: M1/M13); CSP, HSTS and the add-in frame exception (M13 security pass); `parseMoneyToMinor` returns `number` (amounts above 2^53 minor units are out of any realistic range and return null).

**Known limitations:** the landing page is a placeholder until M12; `/login` and `/app` do not exist until M1/M2; no Arabic font face yet.
