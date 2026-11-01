# Marsa is done

Marsa, the AI operations platform for Gulf freight forwarders, is built from M0 to M13. Every milestone gate passed. The final verification report is in `docs/PROGRESS.md`.

- **The crew:** 13 members, from the Operations Coordinator to the Chief of Staff. Each works end to end on the demo tenant, live with Gemini and offline from recordings.
- **Nothing leaves without a person's approval.** Only the approval executor sends anything external. Internal messages go through `internalNotify`. Numbers used as facts are computed by code.
- **The 20-minute demo** in `09-demo.md` runs from the browser alone, on desktop and phone: reset, scenarios, live/offline, time controls. `pnpm demo:check` proves it before every deploy and every night with new commits (B218).
- **The operator console** gives full visibility: tenants, AI calls and replays, traces, jobs, errors, audit, quality, evals, demo controls.
- **Quality:**
  - tests at every level, including the tenancy suite and an authorization matrix;
  - live evals of all 32 prompts meeting their thresholds;
  - independent reviews at each milestone and over the whole product.

**Still needs Nawfel:** credentials, the Azure deployment, and a few checks only a person can make. They are listed under "Needs Nawfel" in `docs/PROGRESS.md`, with the known limitations.
