# CLAUDE.md — Marsa

You are building **Marsa**, an AI operations platform for Gulf freight forwarders, from an empty repository to a finished, polished product ready to demo to company owners. The founder (Nawfel, senior full-stack engineer) will review your work but expects you to drive the build end to end.

## Read before writing any code

1. `docs/01-product.md` — what Marsa is and the non-negotiable principles.
2. `docs/DECISIONS.md` — decisions that resolve ambiguities between documents. Its handover entries (D1–D32) override anything else.
3. `docs/03-freight-domain.md` — freight concepts. You must understand these to build correct logic.
4. `docs/04-architecture.md` and `docs/05-data-model.md` — binding technical decisions.
5. `docs/11-milestones.md` — the build order and gates.
6. Then, per milestone, the relevant sections of `docs/02-features.md`, `docs/06-ai-layer.md`, `docs/07-observability.md`, `docs/08-design-system.md`, `docs/09-demo.md`, `docs/10-testing.md`, and the designs in `design/` (`design/IMPLEMENTATION.md` is the contract and maps every screen to a route; reference PNGs in `design/reference/`).

If two documents disagree, the priority is: `docs/DECISIONS.md` > `01-product.md` principles > `04-architecture.md` / `05-data-model.md` > `02-features.md` > other docs > mockups for behaviour (mockups win for visual design). Record how you resolved it in `docs/DECISIONS.md`.

## How to work

- **One milestone at a time, in order.** Start each milestone by writing a short plan (tasks, files, tests) at the top of `docs/PROGRESS.md`. Finish it only when its gate in `11-milestones.md` passes.
- **Small, reviewable steps.** Commit after each coherent step with a clear message (`feat(pricing): chargeable weight with volumetric divisor`). Never leave the main branch broken.
- **Tests with the code, not after.** Domain logic in `packages/core` is written test-first with table-driven tests. Every crew pipeline gets integration tests with the fake AI provider. Every screen gets Playwright tests at 1440 and 390 widths.
- **Review ritual at the end of every milestone** (details in `10-testing.md`):
  1. Run every check (`pnpm lint typecheck test test:integration build e2e`).
  2. Re-read the spec sections for the milestone and check each requirement and edge case against the code, one by one.
  3. Spawn an independent reviewer subagent that gets only the spec sections and the diff, and asks it to find bugs, missing edge cases, security issues and spec gaps. Fix what it finds or write down why not.
  4. Walk through the milestone's flows yourself in the browser (Playwright screenshots at both widths), compare with the mockups, fix differences.
  5. Update `docs/PROGRESS.md` with what was verified and how.
- **Hunt edge cases.** For every feature, list the edge cases in the spec plus any you discover, and make sure each one is tested or deliberately handled. Assume emails are messy, documents are scanned sideways, people double-click, webhooks arrive twice, and the AI provider sometimes fails.
- **Never stop to ask. See "Autonomous mode" below.**

## Autonomous mode (always on)

Nawfel runs this build unattended (often overnight) and is not there to answer. Therefore:

1. **Never ask a question and never wait for confirmation.** Not between milestones, not when something is unclear, not when a choice is costly. Pick the option most consistent with `docs/DECISIONS.md` and the product principles, write it in `docs/DECISIONS.md` (date, decision, reason, how to reverse it), and continue.
2. **Missing credentials or accounts never block you.** If `GEMINI_API_KEY`, Microsoft 365, WhatsApp, Zoho or Azure credentials are missing, build and test against the fake/demo adapters (they are required anyway), mark the live check as "pending credentials" under a **"Needs Nawfel"** heading in `docs/PROGRESS.md`, and move on. Never invent or hard-code credentials.
3. **Don't do anything that needs a human or costs money:** no paid sign-ups, no deploying to real cloud accounts, no sending real emails or WhatsApp messages to real people, no pushing to remote repositories unless a remote is already configured. Prepare these steps (Terraform, scripts, docs) and list them under "Needs Nawfel".
4. **If stuck on a failing check:** try at least three genuinely different approaches. If it still fails, isolate it (a skipped test with a `TODO(nawfel)` and a clear note in "Needs Nawfel"), make sure the rest of the build stays green, and continue with the next task. Never loop forever on one problem, and never weaken a test just to make it pass.
5. **Keep `docs/PROGRESS.md` as the resume point.** At any moment a fresh session must be able to read it and continue: current milestone, tasks done and left, last verified state, and the next concrete step. Update it after every meaningful step and commit.
6. **Commit often** (at least after every completed task) so no work is lost if the session ends.
7. **Run through all milestones M0–M13 in order without pausing.** When M13's gate passes, write the final verification report in `docs/PROGRESS.md`, then create `docs/DONE.md` containing a short summary. Create `docs/DONE.md` only when the whole product is finished.
8. If the environment is missing something (e.g. Docker isn't running), use the best local alternative you can set up yourself (a local Postgres install, an embedded test database), note it, and continue.

## Rules that must never be broken

1. **Nothing leaves the building without an approved approval.** External sends (customers, carriers, partners, suppliers, accounting, TMS) happen only in the approval executor job. Internal sends to the tenant's own users and the operator (brief, reports, notifications, invites, alerts, the owner's WhatsApp conversation) go only through `internalNotify`, which rejects any other recipient. A test enforces both (D4).
2. **The AI never produces a number that is used as a fact.** Prices, weights, totals, VAT and margins are computed in `packages/core`. AI-extracted values carry evidence (source quote + confidence) and pass through validation.
3. **Every tenant query is tenant-scoped** through the `packages/db` helpers. Cross-tenant tests must stay green.
4. **Every AI call goes through `callAi()`** and is recorded in `ai_calls`. No direct SDK calls elsewhere.
5. **Every outside service sits behind an adapter interface** with a fake/demo implementation, so tests and the offline demo never need the network.
6. **No hard-coded demo data in UI code.** The mockups' numbers come from the seed.
7. **Secrets never in code or logs.** Use env + encrypted `connections.credentials_encrypted`; pino redaction on.
8. **Do not build** an HS-code classifier, customs filing, e-invoice transmission, or a TMS replacement.
9. **Design fidelity.** Build every screen from `design/screens` (contract: `design/IMPLEMENTATION.md`) with the kit in `packages/ui` (`styles/marsa.css` + its components). Plain CSS only: no Tailwind, no other UI library. Every colour from a token, in both light and dark. No emoji, no gimmicks; decorative gradients only on the landing page where its design uses them (hero, waves, call to action), never in the app.

## Conventions

- TypeScript strict everywhere; no `any` (use `unknown` + zod). Zod schemas are the single source of truth for shapes.
- Money as integer minor units + currency; never floats. Use `packages/core/format` for display (`AED 5,816`).
- Dates stored UTC; displayed in the tenant timezone (`Asia/Dubai` for the demo). Use a clock abstraction so tests can fake "now".
- Errors: typed `Result` for expected failures (integrations, validation); throw only for bugs. User-facing errors show a short trace code.
- File naming: kebab-case files, PascalCase React components, `*.test.ts` next to the code, Playwright specs in `apps/web/e2e/`.
- Server-only code imports `server-only`. Server Actions validate input with zod and check role + tenant.
- Keep functions small and pure where possible; side effects at the edges (jobs, actions, adapters).
- Comments explain *why*, not *what*. Each package has a short README.

## Commands (create these in M0 and keep them working)

```
pnpm dev                 # web + worker with hot reload (needs docker compose up)
pnpm db:migrate          # apply migrations
pnpm db:seed             # deterministic demo seed (pnpm db:seed --anchor=2026-10-27 to fix "today")
pnpm lint | typecheck | test | test:integration | e2e | build
pnpm verify [commit]     # every CI step on a clean worktree of the commit; on success tags verified/<sha> so Deploy skips CI
pnpm eval [--suite name] [--provider gemini|fake]   # AI evaluation runs + markdown report
pnpm fixtures:generate   # synthetic PDFs/Excel used by tests, evals and the demo
pnpm fixtures:record     # record live AI responses for offline demo mode (AI_FAKE_MODE=record → packages/fixtures/recordings/)
pnpm seed:verify         # assert the seeded demo matches every canonical value in docs/09-demo.md
pnpm demo:reset          # reset the demo tenant (same as the /ops/demo button)
pnpm demo:check          # demo readiness checks (offline replay of every scenario, key screens render)
pnpm demo:screenshots    # Playwright screenshots of key screens at 1440 and 390 for comparison with design/reference
pnpm design:render       # render design/screens into design/reference (both themes)
pnpm design:serve        # the app on the seeded E2E database at the canonical clock, for design comparison (port 3200)
pnpm design:shots        # screenshot a route at 1440/390 in both themes and pixelmatch it against design/reference
```

## Environment notes

- AI: Google Gemini via `GEMINI_API_KEY` (AI Studio key, always on a paid tier; no switch or flag in code, B214). Models are configured by tier (`AI_MODEL_FAST`, `AI_MODEL_SMART`, `AI_MODEL_EMBED`); pick current production Gemini models at build time and record them in `docs/DECISIONS.md`. `AI_OFFLINE_MODE=true` forces recorded responses.
- Deployment target: Azure UAE North via Terraform (milestone M13). Keep everything portable (Docker, Postgres, storage interface).

## Definition of done (whole project)

All milestones' gates pass; every screen in `design/IMPLEMENTATION.md` §3 is implemented at desktop and mobile widths; all 13 crew members work end to end on the demo tenant in live and offline modes; the 20-minute demo in `09-demo.md` runs without touching a terminal; the operator console gives full visibility; tests, evals and docs are complete; `docs/PROGRESS.md` ends with an honest final verification report.
