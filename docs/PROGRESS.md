# Progress

This file is the resume point. A fresh session reads it top to bottom and continues from "Next concrete step".

## Current state

- **Current milestone:** M0 — Foundation and tooling (in progress)
- **Last verified state:** handover pack committed (`80fe4f6`); nothing built yet.
- **Next concrete step:** scaffold the monorepo (task 1 below).

## M0 plan — Foundation and tooling

Gate (11-milestones.md): `docker compose up` + `pnpm dev` runs web and worker; `/dev/kit` renders every component and visually matches the kit at both widths; CI green.

| # | Task | Files | Tests | Status |
|---|---|---|---|---|
| 1 | Monorepo: pnpm workspaces, Turborepo, shared tsconfig presets, Prettier, ESLint flat config with dependency rules between packages, `no-console` | `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `packages/config/*`, `eslint.config.mjs`, `.prettierrc` | lint rule test: a forbidden import fails lint | todo |
| 2 | Package skeletons with READMEs: `core`, `observability`, `db`, `ai`, `integrations`, `crew`, `ui`, `fixtures` | `packages/*/package.json`, `README.md`, `src/index.ts` | typecheck | todo |
| 3 | Local infra: `docker-compose.yml` (postgres+pgvector dev, postgres-test, mailpit), `.env.example` (every variable in 04 §10), `scripts/init-env.mjs` (adds missing dev values with generated secrets) | root | — | todo |
| 4 | Zod env loader that fails fast (`packages/core/src/env.ts`) | core | unit: valid env, missing var names the var, conditional requirements (gemini key, production-only vars) | todo |
| 5 | Core basics used by M0: trace ids (ULID + `MR-XXXX-XXXX` short code), `DATA_LOCATION_STATEMENT`, number/money formatting basics, crew catalogue (titles, departments, packages, icons) | `packages/core/src/{trace,copy,crew}.ts`, `format/` | unit, table-driven | todo |
| 6 | Logging: pino with redaction + AsyncLocalStorage context (`runWithContext`, `getContext`), mixin adds traceId/tenantId/userId/job/crewRole | `packages/observability` | unit: context propagation, redaction of secrets/emails/bodies | todo |
| 7 | DB foundation: Drizzle + `pg`, migrations folder, extensions migration (vector, pg_trgm), `worker_heartbeats` table, `pnpm db:migrate`, `db:seed` entry point | `packages/db` | integration: migrate on test DB | todo |
| 8 | `packages/ui`: CSS kit copied verbatim + `marsa-app.css` (focus ring, reduced motion, fluid phone shell, responsive switch, Select/Textarea/FileDrop/Dialog/Toast/Skeleton/states); every component in 08 §3 | `packages/ui/src/*.tsx`, `packages/ui/styles/*` | unit: server-render each component, a11y attributes (switch role, aria-current, aria-label required) | todo |
| 9 | `apps/web`: Next.js App Router, kit CSS loaded globally, Manrope + JetBrains Mono via `next/font/local` (self-hosted, offline-safe), `/dev/kit` (404 outside development/test), `/api/health`, proxy that sets `x-trace-id` | `apps/web` | e2e: `/dev/kit` at 1440 and 390, no horizontal scroll, axe no serious violations; health returns ok | todo |
| 10 | `apps/worker`: pg-boss start, `worker.heartbeat` cron job + direct 30 s heartbeat row, `/health` on internal port, graceful shutdown | `apps/worker` | integration: worker boots against test DB, heartbeat row written, job processed | todo |
| 11 | Playwright installed (desktop 1440×900 + mobile 390×844 projects), `pnpm e2e` | `apps/web/playwright.config.ts`, `apps/web/e2e/` | — | todo |
| 12 | GitHub Actions CI running all checks | `.github/workflows/ci.yml` | run every step locally | todo |
| 13 | Placeholder commands for later milestones (`eval`, `fixtures:*`, `seed:verify`, `demo:*`) that fail with a clear "arrives in Mx" message | root `package.json`, `scripts/` | — | todo |
| 14 | Review ritual: all checks, spec re-read, independent reviewer, browser walkthrough at both widths vs kit, screenshots in `docs/screenshots/`, PROGRESS update | — | — | todo |

## Needs Nawfel

- Nothing yet.

## Milestone log

(Entries are added here when a milestone's gate passes.)
