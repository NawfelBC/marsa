# Marsa — handover pack for Claude Code

This folder contains everything needed to build Marsa from scratch: the product, every feature, the architecture, the data model, the AI layer, the designs, the test strategy, the demo, and a milestone plan.

## How to use it

### Unattended run (recommended, e.g. overnight)

1. Unzip this folder somewhere on your computer (e.g. `~/marsa`), then inside it run `git init && git add -A && git commit -m "Handover pack"`.
2. Create a `.env` file at the root with your Gemini key: `GEMINI_API_KEY=...` (optional: without it, Claude Code builds on the fake AI provider and lists the live checks under "Needs Nawfel").
3. Start Docker Desktop (for the local Postgres). If it isn't available, Claude Code sets up an alternative itself.
4. In the morning, read `docs/PROGRESS.md` (where it is, what was verified, and the "Needs Nawfel" list) and `logs/overnight.log`. If it isn't finished, just run the script again: it resumes from `docs/PROGRESS.md`. To stop it early, create a file named `STOP` in the folder.

The script runs Claude Code with `--dangerously-skip-permissions`, which means it never stops to ask for permission to run commands or edit files. That is what makes an unattended run possible; only use it in this dedicated project folder.

### Interactive run

Open the folder with Claude Code and send: _"Read CLAUDE.md and every document it lists, look at all the designs in design/, then start Milestone M0."_ It works the same way (autonomous mode is always on), but in an interactive session Claude Code may still ask you to approve commands unless you allow them.

## Contents

| Path                        | What it is                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `CLAUDE.md`                 | Working rules for Claude Code: reading order, how to work, rules that must never be broken, conventions, commands  |
| `docs/DECISIONS.md`         | Decisions that resolve ambiguities found in review (D1–D32); they override other docs                              |
| `docs/01-product.md`        | What Marsa is, who it's for, the 13-role crew, principles, what we don't build, what "done" means                  |
| `docs/02-features.md`       | Detailed spec of every screen, platform feature and crew member, with edge cases and acceptance criteria           |
| `docs/03-freight-domain.md` | Freight forwarding primer: documents, reference formats, chargeable weight, charges, VAT, glossary                 |
| `docs/04-architecture.md`   | Tech stack, repository layout, runtime components, event flow, tenancy, auth, adapters, security, deployment       |
| `docs/05-data-model.md`     | Every table and column                                                                                             |
| `docs/06-ai-layer.md`       | Provider-agnostic AI layer (Gemini first), prompts and schemas, evidence, memory, cost, evals, switching providers |
| `docs/07-observability.md`  | Logging, tracing, the operator console, alerts and a debugging playbook                                            |
| `docs/08-design-system.md`  | Design tokens, components, layout and copy rules                                                                   |
| `docs/09-demo.md`           | Demo company seed, scenarios, demo controls, the 20-minute walk-in script                                          |
| `docs/10-testing.md`        | Test strategy, AI evals, edge-case catalogue, quality gates and the review ritual                                  |
| `docs/11-milestones.md`     | Build order M0–M13 with scope and gates                                                                            |
| `design/`                   | All screens as standalone HTML and PNG (desktop and mobile), the CSS kit, and a screen → route index               |

## Key decisions already made

- All-TypeScript monorepo (Next.js web app + Node worker, PostgreSQL + pgvector, pg-boss jobs, Drizzle).
- Google Gemini via API key, behind a provider interface so the AI provider can be switched per client.
- Client data stored in Azure UAE North; AI processing by Gemini outside the UAE; data not used for training.
- Human approval for everything outbound in v1; AI reads and writes, code calculates and checks.
- Demo adapters for email and WhatsApp so the full product can be demoed without connecting a client's systems, including a fully offline mode.
