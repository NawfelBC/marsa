# Marsa is done

Marsa, the AI operations platform for Gulf freight forwarders, is built from M0 to M13. Every milestone gate passed. The final verification report is in `docs/PROGRESS.md`.

- **The crew:** 13 members, from the Operations Coordinator to the Chief of Staff. Each works end to end on the demo tenant, live with Gemini and offline from recordings.
- **Nothing leaves without a person's approval.** Only the approval executor sends anything external. Internal messages go through `internalNotify`. Numbers used as facts are computed by code.
- **The 20-minute demo** in `09-demo.md` runs from the browser alone, on desktop and phone: reset, scenarios, live/offline, time controls. `pnpm demo:check` proves it before every deploy (B218).
- **The operator console** gives full visibility: tenants, AI calls and replays, traces, jobs, errors, audit, quality, evals, demo controls.
- **Quality:**
  - tests at every level, including the tenancy suite and an authorization matrix;
  - live evals of all 32 prompts meeting their thresholds;
  - independent reviews at each milestone and over the whole product.

**Still needs Nawfel:** credentials, the Azure deployment, and a few checks only a person can make. They are listed under "Needs Nawfel" in `docs/PROGRESS.md`, with the known limitations.

## M15–M18 (2026-11-05): rate procurement, Disruption Watch, landing, demo prep

- **Rate procurement (M15, B251–B263).** The Procurement Officer prices a job leg by leg. It picks
  suppliers per leg from the company's own history, drafts one email each for a single batch approval,
  and reads the replies (email, PDF, Excel, pasted WhatsApp text or a screenshot) with every amount linked
  to its source. It compares them all-in in AED with flags, follows up after 4 working hours and then
  flags to a person, and hands the best of each leg to the Pricing Officer. Late replies go to rate
  memory and can raise "Better rate arrived". The supplier scorecard is at `/app/suppliers`.
- **Disruption Watch (M16, B264–B266).** Carrier advisories are detected in the inbox, or added as a PDF
  or pasted text, and read into changes with their source lines. Code matches them against open quotes,
  active shipments and open supplier offers, with the AED impact. A notice to each customer and a
  revised quote (surcharge at cost) are drafted for approval. A real public carrier advisory PDF was read
  live.
- **Landing (M17, B265):** leads with rate procurement; every claim checked against the code.
- **Demo (M18):** scenarios 11–13 offline, `docs/demo-script-rate-procurement.md`. The deployed run waits
  for Nawfel's yes to deploy.
